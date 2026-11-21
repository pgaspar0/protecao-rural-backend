import { Injectable } from '@nestjs/common';
import { NotificationStatus, PaymentOrderStatus, Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AuthExternalPort,
  IdentityValidationResult,
  IssuanceExternalPort,
  IssuanceRegistrationInput,
  IssuanceRegistrationResult,
  NotificationDispatchInput,
  NotificationDispatchResult,
  NotificationExternalPort,
  OtpRequestResult,
  OtpVerifyResult,
  PaymentExternalPort,
  PaymentStatusResult,
  PaymentSubmitInput,
  PaymentSubmitResult,
} from './ports';

interface StoredOtp {
  code: string;
  expiresAtMs: number;
}

@Injectable()
export class LocalSimulatedAuthAdapter implements AuthExternalPort {
  private readonly otpStore = new Map<string, StoredOtp>();
  private readonly otpTtlMs = 10 * 60 * 1000;

  constructor(private readonly clockService: ClockService) {}

  async requestOtp(phone: string): Promise<OtpRequestResult> {
    const now = await this.clockService.now();
    const expiresAtDate = await this.clockService.nowPlusMs(this.otpTtlMs);
    const otpCode = String(randomInt(100000, 1000000));
    this.otpStore.set(phone, { code: otpCode, expiresAtMs: expiresAtDate.getTime() });

    return {
      phone,
      otpCode,
      expiresAt: expiresAtDate.toISOString(),
      reference: `SIM-OTP-${now.getTime()}-${randomInt(1000, 9999)}`,
    };
  }

  async verifyOtp(phone: string, otpCode: string): Promise<OtpVerifyResult> {
    const entry = this.otpStore.get(phone);
    if (!entry) {
      return { valid: false, reason: 'OTP_NOT_FOUND' };
    }
    const now = await this.clockService.now();
    if (now.getTime() > entry.expiresAtMs) {
      this.otpStore.delete(phone);
      return { valid: false, reason: 'OTP_EXPIRED' };
    }
    if (entry.code !== otpCode.trim()) {
      return { valid: false, reason: 'OTP_MISMATCH' };
    }
    this.otpStore.delete(phone);
    return { valid: true };
  }

  async validateIdentity(
    documentId: string,
    _fullName: string,
  ): Promise<IdentityValidationResult> {
    const trimmed = documentId.trim();
    return {
      valid: trimmed.length >= 6,
      documentId: trimmed,
      source: 'LOCAL_SIMULATED',
    };
  }
}

@Injectable()
export class LocalSimulatedIssuanceAdapter implements IssuanceExternalPort {
  constructor(private readonly clockService: ClockService) {}

  async registerPolicyIssuance(
    input: IssuanceRegistrationInput,
  ): Promise<IssuanceRegistrationResult> {
    const now = await this.clockService.now();
    const suffix = randomInt(1000, 9999);
    return {
      externalIssuanceRef: `NOSSA-SIM-ISS-${input.policyNumber}-${suffix}`,
      issuedAtIso: now.toISOString(),
      provider: 'LOCAL_SIMULATED',
    };
  }
}

@Injectable()
export class LocalSimulatedNotificationAdapter
  implements NotificationExternalPort
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
  ) {}

  async dispatchNotification(
    input: NotificationDispatchInput,
  ): Promise<NotificationDispatchResult> {
    const now = await this.clockService.now();
    const created = await this.prisma.notification.create({
      data: {
        userId: input.userId,
        policyId: input.policyId ?? null,
        channel: input.channel,
        phoneNumber: input.phoneNumber ?? null,
        messageType: input.messageType,
        summaryText: input.summaryText,
        payloadJson: (input.payloadJson ?? {}) as Prisma.InputJsonValue,
        status: NotificationStatus.SIMULATED,
      },
    });

    return {
      notificationId: created.id,
      status: NotificationStatus.SIMULATED,
      dispatchedAtIso: now.toISOString(),
    };
  }
}

@Injectable()
export class LocalSimulatedPaymentAdapter implements PaymentExternalPort {
  constructor(private readonly clockService: ClockService) {}

  async submitPaymentOrder(
    input: PaymentSubmitInput,
  ): Promise<PaymentSubmitResult> {
    const now = await this.clockService.now();
    const state = await this.clockService.getState();
    const failures =
      (state.injectedFailuresJson as Record<string, unknown> | null) ?? {};

    const failFlag =
      failures.PAYMENT_FAIL === true ||
      failures.type === 'PAYMENT_FAIL' ||
      (typeof failures.PAYMENT_FAIL === 'object' &&
        failures.PAYMENT_FAIL !== null);

    if (failFlag) {
      return {
        status: PaymentOrderStatus.FALHADO,
        errorMessage: 'Falha simulada no canal de pagamento (PAYMENT_FAIL).',
        processedAtIso: now.toISOString(),
      };
    }

    return {
      status: PaymentOrderStatus.CONFIRMADO,
      externalPaymentRef: `NOSSA-SIM-PAY-${input.referenceCode}-${randomInt(100, 999)}`,
      processedAtIso: now.toISOString(),
    };
  }

  async checkPaymentStatus(referenceCode: string): Promise<PaymentStatusResult> {
    const now = await this.clockService.now();
    return {
      referenceCode,
      status: PaymentOrderStatus.CONFIRMADO,
      externalPaymentRef: `NOSSA-SIM-PAY-${referenceCode}`,
      checkedAtIso: now.toISOString(),
    };
  }
}

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  ClaimStatus,
  NotificationChannel,
  PaymentChannel,
  PaymentOrder,
  PaymentOrderStatus,
  Prisma,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService, PrismaTx } from '../../common/prisma/prisma.service';
import {
  PAYMENT_EXTERNAL_PORT,
  PaymentExternalPort,
} from '../integration/ports';
import { NotificationsService } from '../notifications/notifications.service';
import { QueryPaymentsDto } from './dto/payments.dto';

export interface PaymentActor {
  id?: string | null;
  role: string;
}

export interface CreatePaymentForClaimInput {
  id: string;
  policyId: string;
  netPayableKz: number;
  userId?: string;
  phoneNumber?: string | null;
  policyNumber?: string;
  channel?: PaymentChannel;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @Inject(PAYMENT_EXTERNAL_PORT)
    private readonly paymentExternalPort: PaymentExternalPort,
  ) {}

  private serializeOrder(order: PaymentOrder & Record<string, unknown>) {
    return {
      ...order,
      createdAt:
        order.createdAt instanceof Date
          ? order.createdAt.toISOString()
          : String(order.createdAt),
      updatedAt:
        order.updatedAt instanceof Date
          ? order.updatedAt.toISOString()
          : String(order.updatedAt),
    };
  }

  private buildReferenceCode(claimId: string, randomFallback = false): string {
    if (randomFallback) {
      return `P-${randomBytes(4).toString('hex').toUpperCase()}`;
    }
    const trimmed = claimId.trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        trimmed,
      );
    if (isUuid) {
      return `P-${trimmed.replace(/-/g, '').slice(-8).toUpperCase()}`;
    }
    return `P-${randomBytes(4).toString('hex').toUpperCase()}`;
  }

  async findAll(query: QueryPaymentsDto = {}) {
    const where: Prisma.PaymentOrderWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }
    if (query.policyId) {
      where.policyId = query.policyId;
    }
    if (query.claimId) {
      where.claimId = query.claimId;
    }

    const rows = await this.prisma.paymentOrder.findMany({
      where,
      include: {
        claim: {
          select: {
            id: true,
            settlementPhase: true,
            dekadKey: true,
            status: true,
            netPayableKz: true,
            campaignMode: true,
          },
        },
        policy: {
          select: {
            id: true,
            policyNumber: true,
            season: true,
            campaignMode: true,
            userId: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((r) => this.serializeOrder(r));
  }

  async createAndDispatchForClaim(
    claimInput: CreatePaymentForClaimInput,
    actor?: PaymentActor,
    tx?: PrismaTx,
  ) {
    const db: PrismaService | PrismaTx = tx ?? this.prisma;

    const existing = await db.paymentOrder.findUnique({
      where: { claimId: claimInput.id },
    });
    if (existing) {
      return this.serializeOrder(existing);
    }

    if (claimInput.netPayableKz <= 0) {
      return null;
    }

    let userId = claimInput.userId;
    let phoneNumber = claimInput.phoneNumber ?? null;
    let policyNumber = claimInput.policyNumber;

    if (!userId || !policyNumber) {
      const policy = await db.policy.findUnique({
        where: { id: claimInput.policyId },
        include: { user: { select: { id: true, phone: true } } },
      });
      if (policy) {
        userId = userId ?? policy.userId;
        phoneNumber = phoneNumber ?? policy.user?.phone ?? null;
        policyNumber = policyNumber ?? policy.policyNumber;
      }
    }

    const now = await this.clockService.now();
    const channel = claimInput.channel ?? PaymentChannel.SIMULATED_PAY;
    let referenceCode = this.buildReferenceCode(claimInput.id, false);
    let createdOrder: PaymentOrder;

    if (tx) {
      createdOrder = await tx.paymentOrder.create({
        data: {
          claimId: claimInput.id,
          policyId: claimInput.policyId,
          amountKz: claimInput.netPayableKz,
          channel,
          status: PaymentOrderStatus.PENDENTE,
          attemptCount: 1,
          referenceCode,
          createdAt: now,
          updatedAt: now,
        },
      });
    } else {
      try {
        createdOrder = await this.prisma.paymentOrder.create({
          data: {
            claimId: claimInput.id,
            policyId: claimInput.policyId,
            amountKz: claimInput.netPayableKz,
            channel,
            status: PaymentOrderStatus.PENDENTE,
            attemptCount: 1,
            referenceCode,
            createdAt: now,
            updatedAt: now,
          },
        });
      } catch (err: unknown) {
        const prismaErr = err as { code?: string; meta?: { target?: unknown } };
        if (prismaErr?.code === 'P2002') {
          const raceExisting = await this.prisma.paymentOrder.findUnique({
            where: { claimId: claimInput.id },
          });
          if (raceExisting) {
            return this.serializeOrder(raceExisting);
          }
          referenceCode = this.buildReferenceCode(claimInput.id, true);
          createdOrder = await this.prisma.paymentOrder.create({
            data: {
              claimId: claimInput.id,
              policyId: claimInput.policyId,
              amountKz: claimInput.netPayableKz,
              channel,
              status: PaymentOrderStatus.PENDENTE,
              attemptCount: 1,
              referenceCode,
              createdAt: now,
              updatedAt: now,
            },
          });
        } else {
          throw err;
        }
      }
    }

    const submitRes = await this.paymentExternalPort.submitPaymentOrder({
      claimId: claimInput.id,
      policyId: claimInput.policyId,
      amountKz: claimInput.netPayableKz,
      channel,
      referenceCode: createdOrder.referenceCode,
      phoneNumber,
    });

    const isConfirmed = submitRes.status === PaymentOrderStatus.CONFIRMADO;
    const finalNow = await this.clockService.now();

    const applyFinalWrites = async (writeDb: PrismaTx) => {
      const updated = await writeDb.paymentOrder.update({
        where: { id: createdOrder.id },
        data: {
          status: submitRes.status,
          externalPaymentRef: submitRes.externalPaymentRef ?? null,
          lastError: isConfirmed
            ? null
            : submitRes.errorMessage ?? 'Falha simulada no canal de pagamento.',
          updatedAt: finalNow,
        },
      });

      if (isConfirmed) {
        await writeDb.claim.update({
          where: { id: claimInput.id },
          data: { status: ClaimStatus.PAGO },
        });

        await this.auditService.record(writeDb, {
          actorId: actor?.id ?? null,
          actorRole: actor?.role ?? 'SYSTEM',
          action: 'PAYMENT_CONFIRMED',
          entityType: 'PaymentOrder',
          entityId: updated.id,
          ruleCode: 'RN-70',
          payloadJson: {
            claimId: claimInput.id,
            policyId: claimInput.policyId,
            amountKz: claimInput.netPayableKz,
            referenceCode: updated.referenceCode,
            externalPaymentRef: updated.externalPaymentRef,
            attemptCount: updated.attemptCount,
          },
        });
      } else {
        await this.auditService.record(writeDb, {
          actorId: actor?.id ?? null,
          actorRole: actor?.role ?? 'SYSTEM',
          action: 'PAYMENT_FAILED',
          entityType: 'PaymentOrder',
          entityId: updated.id,
          ruleCode: 'RN-71',
          payloadJson: {
            claimId: claimInput.id,
            policyId: claimInput.policyId,
            amountKz: claimInput.netPayableKz,
            referenceCode: updated.referenceCode,
            attemptCount: updated.attemptCount,
            lastError: updated.lastError,
          },
        });
      }

      return updated;
    };

    const updatedOrder = tx
      ? await applyFinalWrites(tx)
      : await this.prisma.$transaction((trx) => applyFinalWrites(trx));

    if (isConfirmed) {
      if (userId) {
        const policyRef = policyNumber ?? claimInput.policyId;
        await this.notificationsService.sendClientNotification({
          userId,
          policyId: claimInput.policyId,
          channel: NotificationChannel.SMS,
          phoneNumber,
          messageType: 'PAYOUT_CONFIRMED',
          summaryText: `Pagamento da apólice ${policyRef} confirmado: ${claimInput.netPayableKz} Kz. Referência ${updatedOrder.referenceCode}.`,
          payloadJson: {
            claimId: claimInput.id,
            paymentOrderId: updatedOrder.id,
            referenceCode: updatedOrder.referenceCode,
            amountKz: claimInput.netPayableKz,
          },
        });
      }
    } else {
      const policyRef = policyNumber ?? claimInput.policyId;
      await this.notificationsService.notifyManagers(
        'PAYMENT_FAILED_ALERT',
        `Falha no pagamento ${updatedOrder.referenceCode} da apólice ${policyRef} (${claimInput.netPayableKz} Kz). Requer nova tentativa.`,
        {
          claimId: claimInput.id,
          paymentOrderId: updatedOrder.id,
          referenceCode: updatedOrder.referenceCode,
          lastError: updatedOrder.lastError,
        },
        claimInput.policyId,
      );
    }

    return this.serializeOrder(updatedOrder);
  }

  async retryPayment(paymentId: string, actor: PaymentActor) {
    const now = await this.clockService.now();

    const claimOutcome = await this.prisma.$transaction(async (tx) => {
      const claimResult = await tx.paymentOrder.updateMany({
        where: {
          id: paymentId,
          status: {
            notIn: [PaymentOrderStatus.CONFIRMADO, PaymentOrderStatus.ENVIADO],
          },
          attemptCount: { lt: 3 },
        },
        data: {
          attemptCount: { increment: 1 },
          status: PaymentOrderStatus.ENVIADO,
          updatedAt: now,
        },
      });

      if (claimResult.count === 0) {
        const existing = await tx.paymentOrder.findUnique({
          where: { id: paymentId },
          include: {
            claim: true,
            policy: {
              include: {
                user: { select: { id: true, phone: true } },
              },
            },
          },
        });

        if (!existing) {
          return { kind: 'NOT_FOUND' as const };
        }
        if (existing.status === PaymentOrderStatus.CONFIRMADO) {
          return { kind: 'ALREADY_CONFIRMED' as const };
        }
        if (existing.status === PaymentOrderStatus.ENVIADO) {
          return { kind: 'IN_PROGRESS' as const };
        }
        if (existing.attemptCount < 3) {
          return { kind: 'IN_PROGRESS' as const };
        }

        await this.auditService.record(tx, {
          actorId: actor.id ?? null,
          actorRole: actor.role,
          action: 'PAYMENT_RETRY_EXHAUSTED',
          entityType: 'PaymentOrder',
          entityId: existing.id,
          ruleCode: 'RN-71',
          payloadJson: {
            claimId: existing.claimId,
            policyId: existing.policyId,
            attemptCount: existing.attemptCount,
            referenceCode: existing.referenceCode,
          },
        });

        return { kind: 'EXHAUSTED' as const, order: existing };
      }

      const claimed = await tx.paymentOrder.findUnique({
        where: { id: paymentId },
        include: {
          claim: true,
          policy: {
            include: {
              user: { select: { id: true, phone: true } },
            },
          },
        },
      });

      if (!claimed) {
        return { kind: 'NOT_FOUND' as const };
      }

      return { kind: 'CLAIMED' as const, order: claimed };
    });

    if (claimOutcome.kind === 'NOT_FOUND') {
      throw new RuleException(
        'PAYMENT_ORDER_NOT_FOUND',
        'Ordem de pagamento não encontrada.',
        'RN-70',
        HttpStatus.NOT_FOUND,
      );
    }

    if (claimOutcome.kind === 'ALREADY_CONFIRMED') {
      throw new RuleException(
        'PAYMENT_ALREADY_CONFIRMED',
        'Ordem de pagamento já confirmada; não é possível repetir.',
        'RN-70',
        HttpStatus.CONFLICT,
      );
    }

    if (claimOutcome.kind === 'IN_PROGRESS') {
      throw new RuleException(
        'PAYMENT_RETRY_IN_PROGRESS',
        'Nova tentativa de pagamento já está em curso.',
        'RN-70',
        HttpStatus.CONFLICT,
      );
    }

    if (claimOutcome.kind === 'EXHAUSTED') {
      const exhaustedOrder = claimOutcome.order;
      await this.notificationsService.notifyManagers(
        'PAYMENT_RETRY_EXHAUSTED',
        `Pagamento ${exhaustedOrder.referenceCode} atingiu o limite máximo de 3 tentativas sem confirmação.`,
        {
          paymentOrderId: exhaustedOrder.id,
          claimId: exhaustedOrder.claimId,
          policyId: exhaustedOrder.policyId,
          attemptCount: exhaustedOrder.attemptCount,
        },
        exhaustedOrder.policyId,
      );

      throw new RuleException(
        'PAYMENT_MAX_RETRIES_EXCEEDED',
        'Limite máximo de 3 tentativas de pagamento atingido.',
        'RN-71',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const claimedOrder = claimOutcome.order;
    const nextAttempt = claimedOrder.attemptCount;

    let submitRes: Awaited<ReturnType<PaymentExternalPort['submitPaymentOrder']>>;
    try {
      submitRes = await this.paymentExternalPort.submitPaymentOrder({
        claimId: claimedOrder.claimId,
        policyId: claimedOrder.policyId,
        amountKz: claimedOrder.amountKz,
        channel: claimedOrder.channel,
        referenceCode: claimedOrder.referenceCode,
        phoneNumber: claimedOrder.policy?.user?.phone ?? null,
      });
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Erro inesperado no canal de pagamento.';
      const errNow = await this.clockService.now();
      await this.prisma.$transaction(async (tx) => {
        await tx.paymentOrder.update({
          where: { id: claimedOrder.id },
          data: {
            status: PaymentOrderStatus.FALHADO,
            lastError: errMsg,
            updatedAt: errNow,
          },
        });
        await this.auditService.record(tx, {
          actorId: actor.id ?? null,
          actorRole: actor.role,
          action: 'PAYMENT_RETRY_FAILED',
          entityType: 'PaymentOrder',
          entityId: claimedOrder.id,
          ruleCode: 'RN-71',
          payloadJson: {
            claimId: claimedOrder.claimId,
            policyId: claimedOrder.policyId,
            attemptCount: nextAttempt,
            status: PaymentOrderStatus.FALHADO,
            referenceCode: claimedOrder.referenceCode,
            externalPaymentRef: null,
            lastError: errMsg,
          },
        });
      });
      throw err;
    }

    const isConfirmed = submitRes.status === PaymentOrderStatus.CONFIRMADO;
    const finalNow = await this.clockService.now();

    const updatedOrder = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.paymentOrder.update({
        where: { id: claimedOrder.id },
        data: {
          status: submitRes.status,
          externalPaymentRef:
            submitRes.externalPaymentRef ?? claimedOrder.externalPaymentRef,
          lastError: isConfirmed
            ? null
            : submitRes.errorMessage ?? 'Falha simulada na nova tentativa de pagamento.',
          updatedAt: finalNow,
        },
      });

      if (isConfirmed) {
        await tx.claim.update({
          where: { id: claimedOrder.claimId },
          data: { status: ClaimStatus.PAGO },
        });
      }

      await this.auditService.record(tx, {
        actorId: actor.id ?? null,
        actorRole: actor.role,
        action: isConfirmed ? 'PAYMENT_RETRY_CONFIRMED' : 'PAYMENT_RETRY_FAILED',
        entityType: 'PaymentOrder',
        entityId: claimedOrder.id,
        ruleCode: 'RN-71',
        payloadJson: {
          claimId: claimedOrder.claimId,
          policyId: claimedOrder.policyId,
          attemptCount: nextAttempt,
          status: submitRes.status,
          referenceCode: claimedOrder.referenceCode,
          externalPaymentRef: submitRes.externalPaymentRef ?? null,
        },
      });

      return updated;
    });

    if (isConfirmed && claimedOrder.policy?.userId) {
      await this.notificationsService.sendClientNotification({
        userId: claimedOrder.policy.userId,
        policyId: claimedOrder.policyId,
        channel: NotificationChannel.SMS,
        phoneNumber: claimedOrder.policy.user.phone,
        messageType: 'PAYOUT_CONFIRMED',
        summaryText: `Pagamento da apólice ${claimedOrder.policy.policyNumber} confirmado: ${claimedOrder.amountKz} Kz. Referência ${claimedOrder.referenceCode}.`,
        payloadJson: {
          claimId: claimedOrder.claimId,
          paymentOrderId: updatedOrder.id,
          referenceCode: updatedOrder.referenceCode,
          amountKz: claimedOrder.amountKz,
        },
      });
    }

    return this.serializeOrder(updatedOrder);
  }
}

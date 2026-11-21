import { NotificationChannel, PaymentChannel, PaymentOrderStatus } from '@prisma/client';

export const AUTH_EXTERNAL_PORT = Symbol('AUTH_EXTERNAL_PORT');
export const ISSUANCE_EXTERNAL_PORT = Symbol('ISSUANCE_EXTERNAL_PORT');
export const NOTIFICATION_EXTERNAL_PORT = Symbol('NOTIFICATION_EXTERNAL_PORT');
export const PAYMENT_EXTERNAL_PORT = Symbol('PAYMENT_EXTERNAL_PORT');

export interface OtpRequestResult {
  phone: string;
  otpCode: string;
  expiresAt: string;
  reference: string;
}

export interface OtpVerifyResult {
  valid: boolean;
  reason?: string;
}

export interface IdentityValidationResult {
  valid: boolean;
  documentId: string;
  source: string;
}

export interface AuthExternalPort {
  requestOtp(phone: string): Promise<OtpRequestResult>;
  verifyOtp(phone: string, otpCode: string): Promise<OtpVerifyResult>;
  validateIdentity(documentId: string, fullName: string): Promise<IdentityValidationResult>;
}

export interface IssuanceRegistrationInput {
  policyId: string;
  policyNumber: string;
  productCode: string;
  productVersion: number;
  capitalKz: number;
  season: string;
}

export interface IssuanceRegistrationResult {
  externalIssuanceRef: string;
  issuedAtIso: string;
  provider: string;
}

export interface IssuanceExternalPort {
  registerPolicyIssuance(
    input: IssuanceRegistrationInput,
  ): Promise<IssuanceRegistrationResult>;
}

export interface NotificationDispatchInput {
  userId: string;
  policyId?: string | null;
  channel: NotificationChannel;
  phoneNumber?: string | null;
  messageType: string;
  summaryText: string;
  payloadJson?: Record<string, unknown>;
}

export interface NotificationDispatchResult {
  notificationId: string;
  status: 'SENT' | 'SIMULATED';
  dispatchedAtIso: string;
}

export interface NotificationExternalPort {
  dispatchNotification(
    input: NotificationDispatchInput,
  ): Promise<NotificationDispatchResult>;
}

export interface PaymentSubmitInput {
  claimId?: string;
  policyId: string;
  amountKz: number;
  channel: PaymentChannel;
  referenceCode: string;
  phoneNumber?: string | null;
}

export interface PaymentSubmitResult {
  status: PaymentOrderStatus;
  externalPaymentRef?: string;
  errorMessage?: string;
  processedAtIso: string;
}

export interface PaymentStatusResult {
  referenceCode: string;
  status: PaymentOrderStatus;
  externalPaymentRef?: string;
  checkedAtIso: string;
}

export interface PaymentExternalPort {
  submitPaymentOrder(input: PaymentSubmitInput): Promise<PaymentSubmitResult>;
  checkPaymentStatus(referenceCode: string): Promise<PaymentStatusResult>;
}

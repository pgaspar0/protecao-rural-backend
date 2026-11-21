import { Global, Module } from '@nestjs/common';
import {
  LocalSimulatedAuthAdapter,
  LocalSimulatedIssuanceAdapter,
  LocalSimulatedNotificationAdapter,
  LocalSimulatedPaymentAdapter,
} from './local-simulated.adapters';
import {
  AUTH_EXTERNAL_PORT,
  ISSUANCE_EXTERNAL_PORT,
  NOTIFICATION_EXTERNAL_PORT,
  PAYMENT_EXTERNAL_PORT,
} from './ports';

@Global()
@Module({
  providers: [
    LocalSimulatedAuthAdapter,
    LocalSimulatedIssuanceAdapter,
    LocalSimulatedNotificationAdapter,
    LocalSimulatedPaymentAdapter,
    {
      provide: AUTH_EXTERNAL_PORT,
      useExisting: LocalSimulatedAuthAdapter,
    },
    {
      provide: ISSUANCE_EXTERNAL_PORT,
      useExisting: LocalSimulatedIssuanceAdapter,
    },
    {
      provide: NOTIFICATION_EXTERNAL_PORT,
      useExisting: LocalSimulatedNotificationAdapter,
    },
    {
      provide: PAYMENT_EXTERNAL_PORT,
      useExisting: LocalSimulatedPaymentAdapter,
    },
  ],
  exports: [
    AUTH_EXTERNAL_PORT,
    ISSUANCE_EXTERNAL_PORT,
    NOTIFICATION_EXTERNAL_PORT,
    PAYMENT_EXTERNAL_PORT,
    LocalSimulatedAuthAdapter,
    LocalSimulatedIssuanceAdapter,
    LocalSimulatedNotificationAdapter,
    LocalSimulatedPaymentAdapter,
  ],
})
export class IntegrationModule {}

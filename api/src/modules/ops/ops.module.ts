import { Module } from '@nestjs/common';
import { FarmsModule } from '../farms/farms.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ObservationsModule } from '../observations/observations.module';
import { PaymentsModule } from '../payments/payments.module';
import { OpsController } from './ops.controller';
import { OpsService } from './ops.service';

@Module({
  imports: [ObservationsModule, PaymentsModule, NotificationsModule, FarmsModule],
  controllers: [OpsController],
  providers: [OpsService],
  exports: [OpsService],
})
export class OpsModule {}

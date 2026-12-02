import { Module } from '@nestjs/common';
import { FarmsModule } from '../farms/farms.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ObservationsModule } from '../observations/observations.module';
import { PaymentsModule } from '../payments/payments.module';
import { SourcesModule } from '../sources/sources.module';
import { EvaluationController } from './evaluation.controller';
import { EvaluationService } from './evaluation.service';

@Module({
  imports: [
    SourcesModule,
    ObservationsModule,
    PaymentsModule,
    NotificationsModule,
    FarmsModule,
  ],
  controllers: [EvaluationController],
  providers: [EvaluationService],
  exports: [EvaluationService],
})
export class EvaluationModule {}

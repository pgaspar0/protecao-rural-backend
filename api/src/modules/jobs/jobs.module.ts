import { Module } from '@nestjs/common';
import { EvaluationModule } from '../evaluation/evaluation.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OutlookModule } from '../outlook/outlook.module';
import { PaymentsModule } from '../payments/payments.module';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

@Module({
  imports: [EvaluationModule, PaymentsModule, NotificationsModule, OutlookModule],
  controllers: [JobsController],
  providers: [JobsService],
})
export class JobsModule {}

import { Module } from '@nestjs/common';
import { ResendModule } from '../../common/resend/resend.module';
import { PolicyRequestsController } from './policy-requests.controller';
import { PolicyRequestsService } from './policy-requests.service';

@Module({
  imports: [ResendModule],
  controllers: [PolicyRequestsController],
  providers: [PolicyRequestsService],
})
export class PolicyRequestsModule {}

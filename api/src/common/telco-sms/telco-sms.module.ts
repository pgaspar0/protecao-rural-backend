import { Module } from '@nestjs/common';
import { TelcoSmsService } from './telco-sms.service';

@Module({
  providers: [TelcoSmsService],
  exports: [TelcoSmsService],
})
export class TelcoSmsModule {}

import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TelcoSmsModule } from '../../common/telco-sms/telco-sms.module';
import { ResendModule } from '../../common/resend/resend.module';

@Module({
  imports: [TelcoSmsModule, ResendModule],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule { }

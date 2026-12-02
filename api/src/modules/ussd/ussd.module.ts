import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SourcesModule } from '../sources/sources.module';
import { UssdController } from './ussd.controller';
import { UssdService } from './ussd.service';

@Module({
  imports: [NotificationsModule, SourcesModule],
  controllers: [UssdController],
  providers: [UssdService],
  exports: [UssdService],
})
export class UssdModule {}

import { Module } from '@nestjs/common';
import { FarmsModule } from '../farms/farms.module';
import { SourcesModule } from '../sources/sources.module';
import { OutlookController } from './outlook.controller';
import { OutlookService } from './outlook.service';

@Module({
  imports: [FarmsModule, SourcesModule],
  controllers: [OutlookController],
  providers: [OutlookService],
  exports: [OutlookService],
})
export class OutlookModule {}

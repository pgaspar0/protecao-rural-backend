import { Module } from '@nestjs/common';
import { AngolaClimateDataService } from './angola-climate-data.service';
import { FarmsController } from './farms.controller';
import { FarmsService } from './farms.service';

@Module({
  controllers: [FarmsController],
  providers: [FarmsService, AngolaClimateDataService],
  exports: [FarmsService, AngolaClimateDataService],
})
export class FarmsModule {}

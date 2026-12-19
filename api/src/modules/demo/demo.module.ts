import { FarmsModule } from '../farms/farms.module';
import { Module } from '@nestjs/common';
import { EvaluationModule } from '../evaluation/evaluation.module';
import { ObservationsModule } from '../observations/observations.module';
import { SourcesModule } from '../sources/sources.module';
import { DemoModeGuard } from './demo-mode.guard';
import { DemoController } from './demo.controller';
import { DemoService } from './demo.service';

@Module({
  imports: [SourcesModule, ObservationsModule, EvaluationModule, FarmsModule],
  controllers: [DemoController],
  providers: [DemoService, DemoModeGuard],
  exports: [DemoService],
})
export class DemoModule {}

import { Module } from '@nestjs/common';
import { FarmsModule } from '../farms/farms.module';
import { ObservationsModule } from '../observations/observations.module';
import { SourcesModule } from '../sources/sources.module';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';

@Module({
  imports: [SourcesModule, ObservationsModule, FarmsModule],
  controllers: [PortfolioController],
  providers: [PortfolioService],
  exports: [PortfolioService],
})
export class PortfolioModule {}

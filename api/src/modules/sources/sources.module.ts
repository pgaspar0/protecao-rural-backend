import { Module } from '@nestjs/common';
import { GenericCacheAdapter } from './generic-cache.adapter';
import { SourcesController } from './sources.controller';
import { SourcesService } from './sources.service';

@Module({
  controllers: [SourcesController],
  providers: [GenericCacheAdapter, SourcesService],
  exports: [GenericCacheAdapter, SourcesService],
})
export class SourcesModule {}

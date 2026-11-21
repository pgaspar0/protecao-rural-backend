import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/auth/roles.decorator';
import { SourcesService } from './sources.service';

@ApiTags('sources')
@ApiBearerAuth()
@Controller('admin/sources')
@Roles('MANAGER')
export class SourcesController {
  constructor(private readonly sourcesService: SourcesService) {}

  @Get()
  @ApiOperation({ summary: 'Estado e metadados de todas as fontes de dados (RN-30, RN-35)' })
  findAll() {
    return this.sourcesService.findAll();
  }

  @Get('hierarchy')
  @ApiOperation({ summary: 'Hierarquia oficial das fontes de decisão, confirmação e evidência (RN-35)' })
  getHierarchy() {
    return this.sourcesService.getHierarchy();
  }

  @Get('comparison')
  @ApiOperation({ summary: 'Comparação fonte principal vs confirmação (viés, correlação e conflitos, RN-36)' })
  @ApiQuery({ name: 'pixel', required: false })
  @ApiQuery({ name: 'season', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  getComparison(
    @Query('pixel') pixel?: string,
    @Query('season') season?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.sourcesService.getComparison({ pixel, season, from, to });
  }
}

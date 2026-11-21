import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import {
  CombinedObservationsQueryDto,
  IngestObservationsDto,
  QueryObservationsDto,
} from './dto/observations.dto';
import { ObservationsService } from './observations.service';

@ApiTags('observations')
@ApiBearerAuth()
@Controller('admin/observations')
@Roles('MANAGER')
export class ObservationsController {
  constructor(private readonly observationsService: ObservationsService) {}

  @Post('ingest')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Ingerir observações climáticas canónicas (ou carregar da cache verificada) com RN-31 e RN-32',
  })
  ingest(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: IngestObservationsDto,
  ) {
    return this.observationsService.ingestObservations(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Consultar observações gravadas por fonte, píxel e período' })
  findAll(@Query() query: QueryObservationsDto) {
    return this.observationsService.findAll(query);
  }

  @Get('combined')
  @ApiOperation({ summary: 'Série da fonte combinada (CHIRPS corrigido com âncora INAMET)' })
  getCombined(@Query() query: CombinedObservationsQueryDto) {
    return this.observationsService.getCombinedSeries(query);
  }
}

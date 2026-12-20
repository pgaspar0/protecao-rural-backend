import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/auth/roles.decorator';
import {
  AdminPoliciesQueryDto,
  DashboardQueryDto,
  IndicatorsQueryDto,
  QuadrantsQueryDto,
  SecondOpinionFlagsQueryDto,
  StressQueryDto,
} from './dto/portfolio.dto';
import { PortfolioService } from './portfolio.service';

@ApiTags('Portfolio & Analytics')
@ApiBearerAuth()
@Controller('admin')
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) {}

  @Get('dashboard')
  @Roles('MANAGER')
  @ApiOperation({
    summary: 'KPIs de carteira isolados por campaignMode (PRODUCTION vs REPLAY, RN-92)',
  })
  getDashboard(@Query() query: DashboardQueryDto) {
    return this.portfolioService.getDashboard(query);
  }

  @Get('policies')
  @Roles('MANAGER')
  @ApiOperation({
    summary: 'Lista apólices da carteira filtradas por estado, município, época e modo',
  })
  listPolicies(@Query() query: AdminPoliciesQueryDto) {
    return this.portfolioService.listAdminPolicies(query);
  }

  @Get('policies/summary')
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Resumo da carteira: contagens por estado, produto e província (mesmos filtros da lista)' })
  getPoliciesSummary(@Query() query: AdminPoliciesQueryDto) {
    return this.portfolioService.getAdminPoliciesSummary(query);
  }

  @Get('policies/:id')
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Detalhe administrativo de uma apólice' })
  getPolicy(@Param('id', ParseUUIDPipe) id: string) {
    return this.portfolioService.getAdminPolicyById(id);
  }

  @Get('portfolio/stress')
  @Roles('MANAGER')
  @ApiOperation({
    summary: 'Teste de stress da carteira PRODUCTION (pior ano, com e sem subsídio)',
  })
  getStress(@Query() query: StressQueryDto) {
    return this.portfolioService.getStress(query);
  }

  @Get('quadrants')
  @Roles('MANAGER')
  @ApiOperation({
    summary: 'Matriz dos 4 quadrantes (acerto, falso positivo, falso negativo, rejeição correcta)',
  })
  getQuadrants(@Query() query: QuadrantsQueryDto) {
    return this.portfolioService.getQuadrants(query);
  }

  @Get('indicators')
  @Roles('MANAGER', 'OPERATOR')
  @ApiOperation({
    summary: 'Indicadores complementares de evidência (NDVI, SPI-3, CDD, P30, solo, relevo)',
  })
  getIndicators(@Query() query: IndicatorsQueryDto) {
    return this.portfolioService.getIndicators(query);
  }

  @Get('second-opinion/flags')
  @Roles('MANAGER', 'OPERATOR')
  @ApiOperation({
    summary: 'Sinalizações da Segunda Opinião explicável (k >= 3 de 6 indicadores, RN-85)',
  })
  getSecondOpinionFlags(@Query() query: SecondOpinionFlagsQueryDto) {
    return this.portfolioService.getSecondOpinionFlags(query);
  }
}

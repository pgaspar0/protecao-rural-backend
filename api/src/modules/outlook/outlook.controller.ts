import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { DashboardQueryDto } from '../portfolio/dto/portfolio.dto';
import { OutlookService } from './outlook.service';

/**
 * Chuva esperada até ao fim da época (RN-85). Aviso antecipado: nunca decide pagamentos.
 */
@ApiTags('Rain Outlook (previsão informativa)')
@ApiBearerAuth()
@Controller()
export class OutlookController {
  constructor(private readonly outlookService: OutlookService) {}

  @Get('policies/:id/rain-outlook')
  @Roles('CLIENT', 'MANAGER', 'OPERATOR')
  @ApiOperation({
    summary: 'Chuva medida + chuva esperada até ao fim da janela e escalão projectado (RN-85, não decide pagamentos)',
  })
  getPolicyOutlook(
    @Param('id', ParseUUIDPipe) policyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.outlookService.getPolicyOutlook(policyId, user);
  }

  @Get('admin/portfolio/rain-outlook')
  @Roles('MANAGER')
  @ApiOperation({
    summary: 'Apólices activas por escalão projectado e reserva estimada, isoladas por campaignMode (RN-85, RN-92)',
  })
  getPortfolioOutlook(@Query() query: DashboardQueryDto) {
    return this.outlookService.getPortfolioOutlook(query.campaignMode);
  }

  @Get('admin/sources/rain-outlook')
  @Roles('MANAGER', 'OPERATOR')
  @ApiOperation({
    summary: 'Modelo de chuva esperada: estações, concordância com as normais INAMET e estações excluídas',
  })
  getSourceInfo() {
    return this.outlookService.getSourceInfo();
  }
}

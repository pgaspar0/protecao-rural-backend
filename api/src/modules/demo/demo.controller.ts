import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { DemoModeGuard } from './demo-mode.guard';
import { DemoService } from './demo.service';
import {
  InjectFailureDto,
  RunReplayDto,
  SetClockDto,
  SmsInboxQueryDto,
  SmsOutboxQueryDto,
} from './dto/demo.dto';

@ApiTags('Demo & Historical Replay')
@ApiBearerAuth()
@UseGuards(DemoModeGuard)
@Controller('demo')
export class DemoController {
  constructor(private readonly demoService: DemoService) {}

  @Get('clock')
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Consulta o estado actual do relógio (REAL vs SIMULADO)' })
  getClock() {
    return this.demoService.getClock();
  }

  @Post('clock')
  @Roles('MANAGER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Define ou avança o relógio simulado do sistema (RN-90)' })
  setClock(
    @Body() dto: SetClockDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.demoService.setClock(dto, { id: user.id, role: user.role });
  }

  @Post('replay')
  @Roles('MANAGER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Executa replay histórico por época/década em modo isolado REPLAY (RN-91, RN-92)',
  })
  runReplay(
    @Body() dto: RunReplayDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.demoService.runReplay(dto, { id: user.id, role: user.role });
  }

  @Get('replay/status')
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Consulta estado do replay histórico e sinistros gerados' })
  getReplayStatus() {
    return this.demoService.getReplayStatus();
  }

  @Post('failures')
  @Roles('MANAGER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Injecta ou limpa falhas sintéticas acumuláveis (fonte indisponível, pagamento, conflito)',
  })
  injectFailure(
    @Body() dto: InjectFailureDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.demoService.injectFailure(dto, {
      id: user.id,
      role: user.role,
    });
  }

  @Post('reset')
  @Roles('MANAGER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Limpa registos REPLAY/SIMULATED preservando apólices PRODUCTION e cadeia AuditLog (RN-93)',
  })
  resetDemo(@CurrentUser() user: AuthenticatedUser) {
    return this.demoService.resetDemo({ id: user.id, role: user.role });
  }

  @Get('sms-outbox')
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Lista caixa de SMS simulados (OTP, apólices, pagamentos, USSD)' })
  getSmsOutbox(
    @Query() query: SmsOutboxQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.demoService.getSmsOutbox(query, user);
  }

  /**
   * Caixa de SMS simulada de um telefone (o agricultor vê aqui o código de acesso, porque não há
   * envio real de SMS). Pública, mas só em DEMO_MODE (guarda do controlador) e só os últimos 15 min.
   */
  @Get('sms-inbox')
  @Public()
  @ApiOperation({ summary: 'Caixa de SMS simulada de um telefone (só DEMO_MODE, últimos 15 min)' })
  getSmsInbox(@Query() query: SmsInboxQueryDto) {
    return this.demoService.getSmsInbox(query.phone);
  }
}

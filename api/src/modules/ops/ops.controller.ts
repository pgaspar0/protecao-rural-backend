import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { OperatorDecisionDto, QueryExceptionsDto } from './dto/ops.dto';
import { OpsService } from './ops.service';

@ApiTags('Ops Exceptions')
@ApiBearerAuth()
@Controller('ops/exceptions')
@Roles('OPERATOR', 'MANAGER')
export class OpsController {
  constructor(private readonly opsService: OpsService) {}

  @Get()
  @ApiOperation({ summary: 'Lista fila de excepções para análise do Operador' })
  findAll(@Query() query: QueryExceptionsDto) {
    return this.opsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Consulta detalhe e evidências de uma excepção' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.opsService.findOne(id);
  }

  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Regista decisão auditável de excepção com justificação obrigatória (RN-81, RN-82)',
  })
  decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OperatorDecisionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.opsService.decide(id, dto, {
      id: user.id,
      role: user.role,
    });
  }
}

import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  AuditService,
  AuditVerifyResult,
  SerializedAuditEntry,
} from '../../common/audit/audit.service';
import { Roles } from '../../common/auth/roles.decorator';

@ApiTags('audit')
@ApiBearerAuth()
@Roles('MANAGER')
@Controller('admin/audit')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @ApiOperation({ summary: 'Listar registos da trilha de auditoria (RN-52)' })
  @ApiQuery({ name: 'entity', required: false, type: String })
  @ApiQuery({ name: 'entityId', required: false, type: String })
  @ApiQuery({ name: 'action', required: false, type: String })
  @ApiQuery({ name: 'ruleCode', required: false, type: String })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  async list(
    @Query('entity') entity?: string,
    @Query('entityId') entityId?: string,
    @Query('action') action?: string,
    @Query('ruleCode') ruleCode?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<SerializedAuditEntry[]> {
    return this.auditService.findAll({
      entity,
      entityId,
      action,
      ruleCode,
      from,
      to,
    });
  }

  @Get('verify')
  @ApiOperation({
    summary: 'Verificar integridade da cadeia criptográfica SHA-256 do AuditLog (RN-52)',
  })
  async verify(): Promise<AuditVerifyResult> {
    return this.auditService.verifyChain();
  }
}

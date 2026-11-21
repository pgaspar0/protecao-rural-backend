import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/auth/roles.decorator';
import { ClaimsService } from './claims.service';
import { QueryClaimsDto } from './dto/claims.dto';

@ApiTags('claims')
@ApiBearerAuth()
@Controller('admin/claims')
@Roles('MANAGER', 'OPERATOR')
export class ClaimsController {
  constructor(private readonly claimsService: ClaimsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar avaliações e indemnizações com filtros por estado, época ou campanha' })
  findAll(@Query() query: QueryClaimsDto) {
    return this.claimsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalhe auditável de indemnização com fontes, regra, recibo SHA-256 e leituras' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.claimsService.findOne(id);
  }
}

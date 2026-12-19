import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { CreatePolicyRequestDto } from './dto/create-policy-request.dto';
import { UpdatePolicyRequestDto } from './dto/update-policy-request.dto';
import { PolicyRequestsService } from './policy-requests.service';

@ApiTags('policy-requests')
@Controller()
export class PolicyRequestsController {
  constructor(private readonly service: PolicyRequestsService) {}

  @Post('auth/request-apolice')
  @Public()
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Registar pedido de apólice via USSD ou canal digital' })
  create(@Body() dto: CreatePolicyRequestDto) {
    return this.service.create(dto);
  }

  @Get('policy-requests')
  @ApiBearerAuth()
  @Roles('MANAGER', 'OPERATOR')
  @ApiOperation({ summary: 'Listar pedidos de apólice para a equipa' })
  list(@Query('status') status?: string) {
    return this.service.list(status);
  }

  @Get('policy-requests/:id')
  @ApiBearerAuth()
  @Roles('MANAGER', 'OPERATOR')
  @ApiOperation({ summary: 'Consultar os detalhes de um pedido de apólice' })
  async detail(@Param('id') id: string) {
    const request = await this.service.findOne(id);
    if (!request) throw new NotFoundException('Pedido de apólice não encontrado.');
    return request;
  }

  @Patch('policy-requests/:id')
  @ApiBearerAuth()
  @Roles('MANAGER', 'OPERATOR')
  @ApiOperation({ summary: 'Actualizar o estado de um pedido de apólice' })
  update(@Param('id') id: string, @Body() dto: UpdatePolicyRequestDto) {
    return this.service.update(id, dto);
  }
}

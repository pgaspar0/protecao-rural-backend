import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExceptionReason, ExceptionStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class QueryExceptionsDto {
  @ApiPropertyOptional({ enum: ExceptionReason })
  @IsOptional()
  @IsEnum(ExceptionReason)
  reason?: ExceptionReason;

  @ApiPropertyOptional({ enum: ExceptionStatus })
  @IsOptional()
  @IsEnum(ExceptionStatus)
  status?: ExceptionStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  policyId?: string;
}

export class OperatorDecisionDto {
  @ApiProperty({ enum: ['APROVAR', 'RECUSAR', 'AGUARDAR'] })
  @IsIn(['APROVAR', 'RECUSAR', 'AGUARDAR'])
  decision!: 'APROVAR' | 'RECUSAR' | 'AGUARDAR';

  @ApiPropertyOptional({ example: 'ERA5_LAND' })
  @IsOptional()
  @IsString()
  chosenSourceCode?: string;

  @ApiPropertyOptional({
    description: 'Justificação obrigatória validada em OpsService (RN-81)',
    example: 'Confirmação física ERA5-Land consistente com stress vegetativo.',
  })
  @IsOptional()
  @IsString()
  justification?: string;

  @ApiPropertyOptional({
    description:
      'Resposta para o cliente, em linguagem simples (RN-89). Obrigatória ao APROVAR ou RECUSAR uma RECLAMACAO (RN-83).',
    example: 'Verificámos a chuva medida na sua lavra: ficou acima do mínimo para receber, por isso não há pagamento.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  clientReply?: string;

  @ApiPropertyOptional({ example: '2027-04-20T10:00:00Z' })
  @IsOptional()
  @IsString()
  deadlineAt?: string;

  @ApiPropertyOptional({ description: 'Proibido por RN-82; rejeitado no serviço' })
  @IsOptional()
  overrideIndemnityKz?: unknown;

  @ApiPropertyOptional({ description: 'Proibido por RN-82; rejeitado no serviço' })
  @IsOptional()
  overrideRainfallMm?: unknown;

  @ApiPropertyOptional({ description: 'Proibido por RN-82; rejeitado no serviço' })
  @IsOptional()
  overrideFormula?: unknown;
}

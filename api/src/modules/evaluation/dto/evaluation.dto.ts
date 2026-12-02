import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CampaignMode, SettlementPhase } from '@prisma/client';
import { Allow, IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export class RunEvaluationDto {
  @ApiPropertyOptional({ example: '2026/27' })
  @IsOptional()
  @IsString()
  season?: string;

  @ApiPropertyOptional({ enum: CampaignMode })
  @IsOptional()
  @IsEnum(CampaignMode)
  campaignMode?: CampaignMode;

  @ApiPropertyOptional({ example: 'JANELA_UNICA' })
  @IsOptional()
  @IsString()
  windowId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  policyId?: string;

  @ApiPropertyOptional({ enum: SettlementPhase })
  @IsOptional()
  @IsEnum(SettlementPhase)
  settlementPhase?: SettlementPhase;

  @ApiPropertyOptional({ example: '2027-02-D2' })
  @IsOptional()
  @IsString()
  dekadKey?: string;
}

export class RuleErrorDto {
  @ApiProperty({ example: 'INVALID_RECEIPT_PAYLOAD' })
  code!: string;

  @ApiProperty({ example: 'Payload do recibo de verificação inválido ou vazio (RN-96).' })
  message!: string;

  @ApiProperty({ example: 'RN-96' })
  rule!: string;
}

export class VerifyReceiptDto {
  @ApiPropertyOptional({ example: '1.0' })
  @Allow()
  @IsOptional()
  receiptVersion?: string;

  @ApiPropertyOptional({ example: 'NS-PAR-2026-000001' })
  @Allow()
  @IsOptional()
  policyNumber?: string;

  @ApiPropertyOptional({ example: 'PROD_A_CUNENE' })
  @Allow()
  @IsOptional()
  productCode?: string;

  @ApiPropertyOptional({ example: 1 })
  @Allow()
  @IsOptional()
  productVersion?: number;

  @ApiPropertyOptional({ example: '100000' })
  @Allow()
  @IsOptional()
  capitalKz?: string;

  @ApiPropertyOptional({ type: Object })
  @Allow()
  @IsOptional()
  windowConfig?: Record<string, unknown>;

  @ApiPropertyOptional({ example: 'FINAL_SETTLEMENT' })
  @Allow()
  @IsOptional()
  settlementPhase?: string;

  @ApiPropertyOptional({ example: '0' })
  @Allow()
  @IsOptional()
  alreadyPaidKz?: string;

  @ApiPropertyOptional({ type: [Object] })
  @Allow()
  @IsOptional()
  observations?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({ example: 121 })
  @Allow()
  @IsOptional()
  expectedDays?: number;

  @ApiPropertyOptional({ example: '2027-02-D2' })
  @Allow()
  @IsOptional()
  dekadKey?: string;

  @ApiPropertyOptional({ example: '120.0' })
  @Allow()
  @IsOptional()
  accumulatedMm?: string;

  @ApiPropertyOptional({ example: '130.0' })
  @Allow()
  @IsOptional()
  p95RemainingMm?: string;

  @ApiPropertyOptional({ example: '45000' })
  @Allow()
  @IsOptional()
  evaluatedLossKz?: string;

  @ApiPropertyOptional({ example: 'PARAMETRIC_AUTOMATIC' })
  @Allow()
  @IsOptional()
  settlementModel?: string;

  @ApiPropertyOptional({ example: '10' })
  @Allow()
  @IsOptional()
  deductiblePct?: string;

  @ApiPropertyOptional({ type: Object })
  @Allow()
  @IsOptional()
  observationsSummary?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String], example: ['RN-50', 'RN-56', 'RN-57', 'RN-96'] })
  @Allow()
  @IsOptional()
  ruleCodesApplied?: string[];

  @ApiPropertyOptional({ example: '91.76' })
  @Allow()
  @IsOptional()
  indemnityPct?: string;

  @ApiPropertyOptional({ example: '91760' })
  @Allow()
  @IsOptional()
  indemnityKz?: string;

  @ApiPropertyOptional({ example: '91760' })
  @Allow()
  @IsOptional()
  netPayableKz?: string;

  @ApiPropertyOptional({ example: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
  @Allow()
  @IsOptional()
  receiptHash?: string;
}

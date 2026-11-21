import { ApiPropertyOptional } from '@nestjs/swagger';
import { CampaignMode, ClaimStatus, SettlementPhase } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export class QueryClaimsDto {
  @ApiPropertyOptional({ enum: ClaimStatus })
  @IsOptional()
  @IsEnum(ClaimStatus)
  status?: ClaimStatus;

  @ApiPropertyOptional({ enum: CampaignMode })
  @IsOptional()
  @IsEnum(CampaignMode)
  campaignMode?: CampaignMode;

  @ApiPropertyOptional({ example: '2018/19' })
  @IsOptional()
  @IsString()
  season?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  policyId?: string;

  @ApiPropertyOptional({ enum: SettlementPhase })
  @IsOptional()
  @IsEnum(SettlementPhase)
  settlementPhase?: SettlementPhase;
}

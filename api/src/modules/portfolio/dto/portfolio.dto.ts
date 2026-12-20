import { ApiPropertyOptional } from '@nestjs/swagger';
import { CampaignMode, PolicyStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export class DashboardQueryDto {
  @ApiPropertyOptional({ enum: CampaignMode, default: CampaignMode.PRODUCTION })
  @IsOptional()
  @IsEnum(CampaignMode)
  campaignMode?: CampaignMode;
}

export class AdminPoliciesQueryDto {
  @ApiPropertyOptional({ enum: PolicyStatus })
  @IsOptional()
  @IsEnum(PolicyStatus)
  status?: PolicyStatus;

  @ApiPropertyOptional({ example: 'Cela' })
  @IsOptional()
  @IsString()
  municipio?: string;

  @ApiPropertyOptional({ enum: CampaignMode, default: CampaignMode.PRODUCTION })
  @IsOptional()
  @IsEnum(CampaignMode)
  campaignMode?: CampaignMode;

  @ApiPropertyOptional({ example: '2026/27' })
  @IsOptional()
  @IsString()
  season?: string;

  @ApiPropertyOptional({ example: 'CS-MILHO', description: 'Código do produto.' })
  @IsOptional()
  @IsString()
  product?: string;

  @ApiPropertyOptional({ example: 'Cuanza Sul' })
  @IsOptional()
  @IsString()
  province?: string;

  @ApiPropertyOptional({ example: 'NS-PAR-2026', description: 'N.º da apólice, nome ou telefone do cliente.' })
  @IsOptional()
  @IsString()
  q?: string;
}

export class StressQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  product_id?: string;

  @ApiPropertyOptional({ example: 'worst_year' })
  @IsOptional()
  @IsString()
  scenario?: string;
}

export class QuadrantsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  product_id?: string;

  @ApiPropertyOptional({ example: '2018/19' })
  @IsOptional()
  @IsString()
  season?: string;
}

export class IndicatorsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  policy_id?: string;

  @ApiPropertyOptional({ example: '2026/27' })
  @IsOptional()
  @IsString()
  season?: string;
}

export class SecondOpinionFlagsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  claim_id?: string;
}

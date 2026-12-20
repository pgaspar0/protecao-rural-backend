import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SettlementModel } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class CreateProductVersionDto {
  @ApiPropertyOptional({ enum: SettlementModel, default: SettlementModel.PARAMETRIC_AUTOMATIC })
  @IsOptional()
  @IsEnum(SettlementModel)
  settlementModel?: SettlementModel;

  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  configJson!: Record<string, unknown>;

  @ApiProperty({ example: 'Condições Gerais v1.0...' })
  @IsString()
  @IsNotEmpty()
  termsText!: string;
}

export class CreateProductDto {
  @ApiProperty({ example: 'IB-MANDIOCA' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({ example: 'Seguro de Cheias — Mandioca (Icolo e Bengo)' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPilot?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ type: CreateProductVersionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateProductVersionDto)
  initialVersion?: CreateProductVersionDto;
}

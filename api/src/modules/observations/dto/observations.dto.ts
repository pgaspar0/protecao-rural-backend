import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObservationVariable, QualityFlag } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class ObservationItemDto {
  @ApiProperty({ example: 'AO-CUN-OMBADJA-01' })
  @IsString()
  @IsNotEmpty()
  pixelId!: string;

  @ApiPropertyOptional({ example: 'INAMET-ONDJIVA-01' })
  @IsOptional()
  @IsString()
  stationId?: string;

  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  @IsNotEmpty()
  observedDate!: string;

  @ApiProperty({ enum: ObservationVariable, example: ObservationVariable.PRECIP_MM })
  @IsEnum(ObservationVariable)
  variable!: ObservationVariable;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'number' }],
    example: '12.5',
  })
  @IsDefined()
  valueDecimal!: string | number;

  @ApiPropertyOptional({ example: 'mm', default: 'mm' })
  @IsOptional()
  @IsString()
  unit?: string;

  @ApiPropertyOptional({ example: 'chirps-v3.0.2026-12.cog' })
  @IsOptional()
  @IsString()
  rawFileRef?: string;

  @ApiPropertyOptional({ example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' })
  @IsOptional()
  @IsString()
  rawFileSha256?: string;
}

export class IngestObservationsDto {
  @ApiProperty({ example: 'CHIRPS_V3_FINAL' })
  @IsString()
  @IsNotEmpty()
  sourceCode!: string;

  @ApiPropertyOptional({ example: 'v3.0-2026' })
  @IsOptional()
  @IsString()
  datasetVersion?: string;

  @ApiPropertyOptional({ example: 'AO-CUN-OMBADJA-01' })
  @IsOptional()
  @IsString()
  pixelId?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isSimulated?: boolean;

  @ApiPropertyOptional({ type: [ObservationItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ObservationItemDto)
  observations?: ObservationItemDto[];
}

export class QueryObservationsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  pixel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({ enum: ObservationVariable })
  @IsOptional()
  @IsEnum(ObservationVariable)
  variable?: ObservationVariable;

  @ApiPropertyOptional({ enum: QualityFlag })
  @IsOptional()
  @IsEnum(QualityFlag)
  qualityFlag?: QualityFlag;
}

export class CombinedObservationsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  pixel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;
}

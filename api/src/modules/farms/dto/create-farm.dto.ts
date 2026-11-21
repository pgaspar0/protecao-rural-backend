import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ClimateZoneCode } from '@prisma/client';
import {
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateFarmDto {
  @ApiProperty({ example: 'Lavra Ombadja Piloto' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: 'Cunene' })
  @IsString()
  @IsNotEmpty()
  province!: string;

  @ApiProperty({ example: 'Ombadja' })
  @IsString()
  @IsNotEmpty()
  municipality!: string;

  @ApiProperty({ example: -16.7467 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  lat!: number;

  @ApiProperty({ example: 14.98 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  lon!: number;

  @ApiProperty({ example: 1.5 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  declaredAreaHa!: number;

  @ApiProperty({ example: 'massango' })
  @IsString()
  @IsNotEmpty()
  declaredCrop!: string;

  @ApiPropertyOptional({ enum: ClimateZoneCode })
  @IsOptional()
  @IsIn(Object.values(ClimateZoneCode))
  climateZone?: ClimateZoneCode;
}

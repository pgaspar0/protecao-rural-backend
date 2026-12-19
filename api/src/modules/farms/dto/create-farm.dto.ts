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
  @ApiProperty({ example: 'Lavra Piloto da Cela' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: 'Cuanza Sul' })
  @IsString()
  @IsNotEmpty()
  province!: string;

  @ApiProperty({ example: 'Cela' })
  @IsString()
  @IsNotEmpty()
  municipality!: string;

  @ApiProperty({ example: -11.3 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  lat!: number;

  @ApiProperty({ example: 15.05 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  lon!: number;

  @ApiProperty({ example: 1.5 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  declaredAreaHa!: number;

  @ApiProperty({ example: 'milho' })
  @IsString()
  @IsNotEmpty()
  declaredCrop!: string;

  @ApiPropertyOptional({ enum: ClimateZoneCode })
  @IsOptional()
  @IsIn(Object.values(ClimateZoneCode))
  climateZone?: ClimateZoneCode;
}

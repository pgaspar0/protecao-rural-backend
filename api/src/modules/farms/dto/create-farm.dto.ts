import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ClimateZoneCode } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

/** Um canto do contorno da lavra. */
export class OutlinePointDto {
  @ApiProperty({ example: -11.2812 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ example: 15.0034 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  lon!: number;
}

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

  @ApiPropertyOptional({
    type: [OutlinePointDto],
    description: 'Contorno desenhado no mapa: 3 a 100 cantos. O ponto (lat, lon) tem de ficar dentro ou perto dele.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => OutlinePointDto)
  outline?: OutlinePointDto[];

  @ApiPropertyOptional({ enum: ClimateZoneCode })
  @IsOptional()
  @IsIn(Object.values(ClimateZoneCode))
  climateZone?: ClimateZoneCode;
}

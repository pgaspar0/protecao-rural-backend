import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ClimateZoneCode, FarmKycStatus, LandDocType, LandRelation } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** KYC da propriedade (simulado, RN-97): quem declara a terra e com que documento. A fotografia não é enviada. */
export class FarmOwnershipDto {
  @ApiProperty({ enum: LandRelation })
  @IsEnum(LandRelation)
  relation!: LandRelation;

  @ApiProperty({ enum: LandDocType })
  @IsEnum(LandDocType)
  docType!: LandDocType;

  @ApiProperty({ example: 'TC-2019-00431' })
  @IsString()
  @MinLength(4)
  @MaxLength(40)
  docNumber!: string;

  @ApiProperty({ description: 'Nome do titular que consta do documento.' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  holderName!: string;

  @ApiPropertyOptional({ description: 'BI do titular; obrigatório quando quem regista não é o dono.' })
  @ValidateIf((o: FarmOwnershipDto) => o.relation !== LandRelation.DONO)
  @IsString()
  @MinLength(6)
  @MaxLength(30)
  holderDocument?: string;

  @ApiProperty({ description: 'Declaração de que os dados são verdadeiros. Tem de ser true.' })
  @Equals(true, { message: 'Tem de confirmar que os dados da terra são verdadeiros.' })
  declaration!: boolean;

  @ApiProperty({ description: 'Fotografia do documento (simulada: não é enviada).' })
  @IsBoolean()
  photoAttached!: boolean;
}

/** Decisão do Operador ou Gestor sobre o KYC de uma lavra (RN-97). */
export class FarmKycDecisionDto {
  @ApiProperty({ enum: [FarmKycStatus.VERIFICADA, FarmKycStatus.RECUSADA] })
  @IsIn([FarmKycStatus.VERIFICADA, FarmKycStatus.RECUSADA])
  decision!: 'VERIFICADA' | 'RECUSADA';

  @ApiProperty({ minLength: 10 })
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  justification!: string;
}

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

  @ApiPropertyOptional({ type: FarmOwnershipDto, description: 'KYC simulado da propriedade (RN-97). Sem ele a lavra fica em análise.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => FarmOwnershipDto)
  ownership?: FarmOwnershipDto;

  @ApiPropertyOptional({ enum: ClimateZoneCode })
  @IsOptional()
  @IsIn(Object.values(ClimateZoneCode))
  climateZone?: ClimateZoneCode;
}

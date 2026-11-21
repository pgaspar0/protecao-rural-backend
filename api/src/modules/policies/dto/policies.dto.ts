import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentChannel } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export class AcceptQuoteDto {
  @ApiProperty({ example: 'v1.0' })
  @IsString()
  @IsNotEmpty()
  acceptedTermsVersion!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  acceptBasisRisk?: boolean;
}

export class PayPremiumDto {
  @ApiPropertyOptional({ enum: PaymentChannel, default: PaymentChannel.SIMULATED_PAY })
  @IsOptional()
  @IsEnum(PaymentChannel)
  channel?: PaymentChannel;
}

export class CreateComplaintDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  policyId!: string;

  @ApiProperty({ example: 'Perdi a colheita na minha lavra e não recebi.' })
  @IsString()
  @IsNotEmpty()
  description!: string;
}

export class CooperativeMemberDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  farmId!: string;

  @ApiProperty({ example: 50000 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  capitalKz!: number;
}

export class CooperativeEnrollDto {
  @ApiProperty({ example: 'COOP_OMBADJA_UNIDA' })
  @IsString()
  @IsNotEmpty()
  cooperativeName!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  productVersionId?: string;

  @ApiProperty({ type: [CooperativeMemberDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CooperativeMemberDto)
  members!: CooperativeMemberDto[];
}

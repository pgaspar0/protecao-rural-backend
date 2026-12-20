import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentChannel } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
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

  @ApiProperty({
    example: true,
    description:
      'Obrigatório e tem de ser true (RN-20): o cliente confirma que o pagamento segue a chuva da estação de referência, não a perda na lavra (risco de base).',
  })
  @IsBoolean()
  acceptBasisRisk!: boolean;
}

export class PayPremiumDto {
  @ApiPropertyOptional({ enum: PaymentChannel, default: PaymentChannel.SIMULATED_PAY })
  @IsOptional()
  @IsEnum(PaymentChannel)
  channel?: PaymentChannel;
}

/** Tema da reclamação: ajuda o Operador a juntar o contexto certo sem procurar à mão (RN-83). */
export const COMPLAINT_TOPICS = ['PAGAMENTO', 'CHUVA_MEDIDA', 'DADOS_DA_LAVRA', 'APOLICE', 'OUTRO'] as const;
export type ComplaintTopic = (typeof COMPLAINT_TOPICS)[number];

export class CreateComplaintDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  policyId!: string;

  @ApiPropertyOptional({ enum: COMPLAINT_TOPICS, default: 'OUTRO' })
  @IsOptional()
  @IsIn(COMPLAINT_TOPICS)
  topic?: ComplaintTopic;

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
  @IsInt()
  capitalKz!: number;
}

export class CooperativeEnrollDto {
  @ApiProperty({ example: 'COOP_CELA_UNIDA' })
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

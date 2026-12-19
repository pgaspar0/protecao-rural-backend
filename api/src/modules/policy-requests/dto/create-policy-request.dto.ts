import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const POLICY_REQUEST_VALUES = [50000, 75000, 1000000] as const;

export class CreatePolicyRequestDto {
  @ApiProperty({ example: '006123456LA041' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  ni!: string;

  @ApiProperty({ example: '923456789' })
  @IsString()
  @Matches(/^(?:\+244|244)?9\d{8}$/)
  phoneNumber!: string;

  @ApiProperty({ enum: POLICY_REQUEST_VALUES, example: 50000 })
  @IsIn([...POLICY_REQUEST_VALUES])
  insuranceValue!: (typeof POLICY_REQUEST_VALUES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  customerName?: string;

  @ApiProperty({ required: false, type: 'object', description: 'Dados devolvidos pelo AngoFind, sem campos vazios.' })
  @IsOptional()
  @IsObject()
  angofindData?: Record<string, unknown>;
}

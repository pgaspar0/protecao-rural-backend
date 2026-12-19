import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const POLICY_REQUEST_STATUSES = ['PENDENTE', 'EM_ATENDIMENTO', 'CONCLUIDO', 'REJEITADO'] as const;

export class UpdatePolicyRequestDto {
  @ApiProperty({ enum: POLICY_REQUEST_STATUSES })
  @IsIn([...POLICY_REQUEST_STATUSES])
  status!: (typeof POLICY_REQUEST_STATUSES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

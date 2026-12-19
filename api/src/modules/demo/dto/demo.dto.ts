import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

// Épocas de demonstração do CS-MILHO em Cela EEAC (data/replay): seca ligeira e ano normal.
export const REPLAY_SEASONS = ['2016/17', '1999/00'] as const;

export const FAILURE_TYPES = [
  'FONTE_INDISPONIVEL',
  'DIAS_EM_FALTA',
  'MISSING_DAYS',
  'VALOR_INVALIDO',
  'INVALID_VALUE',
  'CONFLITO_FONTES',
  'PAYMENT_FAIL',
  'CLEAR',
] as const;

export class SetClockDto {
  @ApiPropertyOptional({ example: '2026-10-15T10:00:00Z' })
  @IsOptional()
  @IsString()
  isoDate?: string;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsNumber()
  advanceDays?: number;

  @ApiPropertyOptional({ enum: ['REAL', 'SIMULATED'] })
  @IsOptional()
  @IsIn(['REAL', 'SIMULATED'])
  mode?: 'REAL' | 'SIMULATED';
}

export class RunReplayDto {
  @ApiProperty({ enum: REPLAY_SEASONS, example: '2016/17' })
  @IsString()
  @IsIn(REPLAY_SEASONS)
  season!: (typeof REPLAY_SEASONS)[number];

  @ApiPropertyOptional({ enum: ['decada', 'full'], default: 'full' })
  @IsOptional()
  @IsIn(['decada', 'full'])
  speed?: 'decada' | 'full';

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  step?: boolean;

  @ApiPropertyOptional({ example: '2017-01-D1' })
  @IsOptional()
  @IsString()
  dekadKey?: string;
}

export class InjectFailureDto {
  @ApiProperty({ enum: FAILURE_TYPES, example: 'FONTE_INDISPONIVEL' })
  @IsString()
  @IsIn(FAILURE_TYPES)
  type!: (typeof FAILURE_TYPES)[number];

  @ApiPropertyOptional({ example: 'FONTE_COMBINADA_NACIONAL' })
  @IsOptional()
  @IsString()
  sourceCode?: string;

  @ApiPropertyOptional({ example: 350 })
  @IsOptional()
  @IsNumber()
  value?: number;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @IsNumber()
  missingDays?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  clear?: boolean;
}

export class SmsOutboxQueryDto {
  @ApiPropertyOptional({ example: '+244900000003' })
  @IsOptional()
  @IsString()
  phone?: string;
}

export class SmsInboxQueryDto {
  @ApiProperty({ example: '+244900000003' })
  @IsString()
  @Matches(/^\+2449\d{8}$/, { message: 'Telefone no formato +2449XXXXXXXX.' })
  phone!: string;
}

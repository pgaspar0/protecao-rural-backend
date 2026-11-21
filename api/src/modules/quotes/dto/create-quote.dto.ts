import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsUUID,
} from 'class-validator';

export class CreateQuoteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  farmId!: string;

  @ApiProperty({ example: 100000 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  capitalKz!: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  productVersionId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  subsidyPct?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  ensoLoading?: boolean;
}

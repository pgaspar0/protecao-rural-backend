import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'Dona Ndapandula' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ example: '+244923456789' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiProperty({ example: '004512345CN041' })
  @IsString()
  @IsNotEmpty()
  documentId!: string;

  @ApiPropertyOptional({ example: 'ndapandula@rural.ao' })
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional({ example: 'Cooperativa FRESAN Ombadja' })
  @IsOptional()
  @IsString()
  cooperativeName?: string;
}

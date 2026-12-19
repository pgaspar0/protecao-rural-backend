import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'Dona Esperança' })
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

  @ApiPropertyOptional({ example: 'esperanca@rural.ao' })
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional({ example: 'Cooperativa Agrícola da Cela' })
  @IsOptional()
  @IsString()
  cooperativeName?: string;
}

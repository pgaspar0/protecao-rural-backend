import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export class UssdRequestDto {
  @ApiProperty({ example: 'ussd-session-001' })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'sessionId não pode conter apenas espaços.' })
  sessionId!: string;

  @ApiProperty({ example: '+244900000003' })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'phoneNumber não pode conter apenas espaços.' })
  phoneNumber!: string;

  @ApiPropertyOptional({ example: '1*2' })
  @IsOptional()
  @IsString()
  text?: string;
}

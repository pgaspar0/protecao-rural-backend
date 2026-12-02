import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class OtpRequestDto {
  @ApiProperty({ example: '+244923456789' })
  @IsString()
  @IsNotEmpty()
  phone!: string;
}

export class OtpVerifyDto {
  @ApiProperty({ example: '+244923456789' })
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @IsNotEmpty()
  code!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'utilizador@nossa.ao' })
  @IsString()
  @IsNotEmpty()
  email!: string;

  @ApiProperty({ example: '********', format: 'password' })
  @IsString()
  @IsNotEmpty()
  password!: string;
}

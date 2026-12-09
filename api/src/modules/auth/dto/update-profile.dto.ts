import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';

export class UpdateProfileDto {
  @ApiProperty({ example: 'Maria Shikongo' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value))
  @IsString()
  @Length(2, 80, { message: 'O nome deve ter entre 2 e 80 caracteres.' })
  // Parênteses: as contas de demonstração levam «(Demo)» no nome (dados fictícios sempre marcados).
  @Matches(/^[\p{L}][\p{L}\p{M} .'()-]*$/u, {
    message: 'O nome só pode ter letras, espaços, apóstrofos, hífenes e parênteses.',
  })
  name!: string;
}

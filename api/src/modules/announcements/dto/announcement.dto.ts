import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { ANNOUNCEMENT_IMAGE_KEYS } from '../announcement-images';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateAnnouncementDto {
  @ApiProperty({ example: 'Inscrições abertas na sua cooperativa' })
  @Transform(trim)
  @IsString()
  @Length(3, 80)
  title!: string;

  @ApiProperty({ example: 'Fale com o responsável da cooperativa para aderir antes do início da época.' })
  @Transform(trim)
  @IsString()
  @Length(3, 240)
  body!: string;

  @ApiPropertyOptional({ example: 'Novidade', default: 'Novidade' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 20)
  tag?: string;

  @ApiPropertyOptional({ enum: ANNOUNCEMENT_IMAGE_KEYS, nullable: true })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsIn(ANNOUNCEMENT_IMAGE_KEYS as unknown as string[])
  imageKey?: string | null;

  @ApiPropertyOptional({ example: 'Saber mais', nullable: true })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Transform(trim)
  @IsString()
  @Length(2, 24)
  linkLabel?: string | null;

  @ApiPropertyOptional({
    example: 'https://www.exemplo.ao/campanha',
    description: 'https:// ou um caminho da app/site a começar por /',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Transform(trim)
  @Matches(/^(https:\/\/[^\s]+|\/[A-Za-z0-9/_-]*)$/, {
    message: 'A ligação tem de começar por https:// ou por /.',
  })
  @Length(1, 300)
  linkUrl?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsDateString()
  startsAt?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsDateString()
  endsAt?: string | null;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  sortOrder?: number;
}

export class UpdateAnnouncementDto extends PartialType(CreateAnnouncementDto) {}

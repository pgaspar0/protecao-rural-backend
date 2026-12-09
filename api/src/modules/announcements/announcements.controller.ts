import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { AnnouncementsService } from './announcements.service';
import { CreateAnnouncementDto, UpdateAnnouncementDto } from './dto/announcement.dto';

@ApiTags('announcements')
@Controller()
export class AnnouncementsController {
  constructor(private readonly service: AnnouncementsService) {}

  @Get('announcements')
  @Public()
  @ApiOperation({ summary: 'Novidades activas para o carrossel do Início (público)' })
  findActive() {
    return this.service.findActive();
  }

  @Get('admin/announcements')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Todas as novidades (Gestor)' })
  findAll() {
    return this.service.findAll();
  }

  @Post('admin/announcements')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Criar novidade (auditado)' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateAnnouncementDto) {
    return this.service.create(user, dto);
  }

  @Patch('admin/announcements/:id')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Alterar novidade (auditado)' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Delete('admin/announcements/:id')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Apagar novidade (auditado)' })
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(user, id);
  }
}

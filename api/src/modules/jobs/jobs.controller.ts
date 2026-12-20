import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { JobsService } from './jobs.service';

@ApiTags('Jobs (tarefas automáticas)')
@ApiBearerAuth()
@Controller('admin/jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Get()
  @Roles('MANAGER', 'OPERATOR')
  @ApiOperation({
    summary:
      'Tarefas automáticas: agenda, última execução (OK, FALHOU, SEM_DADOS ou NUNCA), mensagem e próxima execução',
  })
  list() {
    return this.jobsService.listJobs();
  }

  @Post(':code/run')
  @Roles('MANAGER')
  @ApiOperation({ summary: 'Corre uma tarefa já (o resultado fica na auditoria, acção JOB_RUN)' })
  run(@Param('code') code: string, @CurrentUser() user: AuthenticatedUser) {
    return this.jobsService.runJob(code, { id: user.id, role: user.role });
  }
}

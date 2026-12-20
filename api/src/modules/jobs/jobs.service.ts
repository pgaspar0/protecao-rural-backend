import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CampaignMode, NotificationChannel, PaymentOrderStatus, PolicyStatus, QualityFlag } from '@prisma/client';
import { assertPlainLanguage } from '@shared/engine';
import { CronTime } from 'cron';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EvaluationService } from '../evaluation/evaluation.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OutlookService } from '../outlook/outlook.service';
import { PaymentsService } from '../payments/payments.service';

/** Resultado de uma corrida. SEM_DADOS = correu bem mas não havia dados para trabalhar. */
export type JobStatus = 'OK' | 'FALHOU' | 'SEM_DADOS';

export interface JobRunResult {
  status: JobStatus;
  message: string;
  details?: Record<string, unknown>;
}

interface JobDefinition {
  code: string;
  label: string;
  /** Expressão cron (fuso Africa/Luanda). */
  schedule: string;
  description: string;
  run: () => Promise<JobRunResult>;
}

const TIME_ZONE = 'Africa/Luanda';
const PRIMARY_SOURCES = ['FONTE_COMBINADA_NACIONAL', 'INAMET_STATION', 'CHIRPS_V3_PRELIM', 'CHIRPS_V3_FINAL'];
const CONFIRMATION_SOURCES = ['ERA5_LAND'];
/** Dados com mais de 10 dias de atraso contam como em falta (decisão no fim + 10 dias, RN-50). */
const STALE_AFTER_DAYS = 10;
const MAX_PAYMENT_ATTEMPTS = 3;

/**
 * Tarefas automáticas da plataforma: o cliente não faz nada. Cada corrida fica na auditoria
 * (acção JOB_RUN) e aparece em GET /admin/jobs com a última e a próxima execução.
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);
  private readonly jobs: JobDefinition[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly evaluation: EvaluationService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
    private readonly outlook: OutlookService,
  ) {
    this.jobs = [
      {
        code: 'ingest_primary',
        label: 'Chegada da chuva (fonte principal)',
        schedule: '0 1 * * *',
        description:
          'Verifica, para cada estação com apólices activas, até que dia há chuva medida da fonte principal (INAMET / fonte combinada).',
        run: () => this.checkArrival(PRIMARY_SOURCES, 'fonte principal'),
      },
      {
        code: 'ingest_confirmation',
        label: 'Chegada da chuva (fonte de confirmação)',
        schedule: '0 2 * * *',
        description: 'O mesmo para a fonte de confirmação (ERA5-Land), usada para detectar fontes em desacordo (RN-36).',
        run: () => this.checkArrival(CONFIRMATION_SOURCES, 'fonte de confirmação'),
      },
      {
        code: 'check_quality',
        label: 'Qualidade dos dados',
        schedule: '0 3 * * *',
        description:
          'Conta as leituras inválidas (negativas ou acima de 300 mm/dia, RN-32) dos últimos 30 dias. Sem dados suficientes não há pagamento (RN-33).',
        run: () => this.checkQuality(),
      },
      {
        code: 'evaluate_windows',
        label: 'Decisão de pagamento',
        schedule: '0 4 * * *',
        description:
          'Todos os dias avalia as apólices activas. Cada janela só é decidida no fim + 10 dias (RN-50); antes disso fica à espera. Cria os pagamentos e avisa o cliente.',
        run: () => this.evaluateWindows(),
      },
      {
        code: 'retry_payments',
        label: 'Novas tentativas de pagamento',
        schedule: '15 4 * * *',
        description: 'Volta a tentar os pagamentos falhados, até 3 tentativas (RN-71).',
        run: () => this.retryPayments(),
      },
      {
        code: 'rain_alerts',
        label: 'Aviso de chuva esperada',
        schedule: '0 9 28 * *',
        description:
          'Uma vez por mês avisa os clientes cuja chuva medida + esperada aponta para pagamento. Só informa (RN-85): a decisão é sempre a do fim do período.',
        run: () => this.sendRainAlerts(),
      },
      {
        code: 'rain_outlook_check',
        label: 'Modelo de chuva esperada',
        schedule: '0 6 1 * *',
        description:
          'Verifica se o modelo de previsão responde e a idade do retrato em uso (data/ml). O retrato é refrescado pelo pipeline (fetch_rain_outlook.py).',
        run: () => this.checkRainOutlook(),
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Agendamentos (o nome do método é o código da tarefa)
  // ---------------------------------------------------------------------------
  @Cron('0 1 * * *', { timeZone: TIME_ZONE })
  ingestPrimaryCron() {
    return this.runJob('ingest_primary');
  }

  @Cron('0 2 * * *', { timeZone: TIME_ZONE })
  ingestConfirmationCron() {
    return this.runJob('ingest_confirmation');
  }

  @Cron('0 3 * * *', { timeZone: TIME_ZONE })
  checkQualityCron() {
    return this.runJob('check_quality');
  }

  @Cron('0 4 * * *', { timeZone: TIME_ZONE })
  evaluateWindowsCron() {
    return this.runJob('evaluate_windows');
  }

  @Cron('15 4 * * *', { timeZone: TIME_ZONE })
  retryPaymentsCron() {
    return this.runJob('retry_payments');
  }

  @Cron('0 9 28 * *', { timeZone: TIME_ZONE })
  rainAlertsCron() {
    return this.runJob('rain_alerts');
  }

  @Cron('0 6 1 * *', { timeZone: TIME_ZONE })
  rainOutlookCheckCron() {
    return this.runJob('rain_outlook_check');
  }

  // ---------------------------------------------------------------------------
  // Execução e estado
  // ---------------------------------------------------------------------------
  async runJob(code: string, actor: { id?: string | null; role: string } = { role: 'SYSTEM' }): Promise<JobRunResult & { code: string }> {
    const job = this.findJob(code);
    let result: JobRunResult;
    try {
      result = await job.run();
    } catch (err) {
      result = { status: 'FALHOU', message: err instanceof Error ? err.message : String(err) };
    }
    try {
      await this.audit.record(null, {
        actorId: actor.id ?? null,
        actorRole: actor.role,
        action: 'JOB_RUN',
        entityType: 'Job',
        entityId: code,
        ruleCode: null,
        payloadJson: { status: result.status, message: result.message, details: result.details ?? null },
      });
    } catch (err) {
      this.logger.error(`Falha ao registar a tarefa ${code} na auditoria: ${String(err)}`);
    }
    if (result.status === 'FALHOU') {
      this.logger.warn(`Tarefa ${code} falhou: ${result.message}`);
    }
    return { code, ...result };
  }

  async listJobs() {
    const runs = await this.prisma.auditLog.findMany({
      where: { action: 'JOB_RUN', entityType: 'Job' },
      orderBy: { id: 'desc' },
      take: 500,
      select: { entityId: true, createdAt: true, payloadJson: true },
    });
    const last = new Map<string, (typeof runs)[number]>();
    for (const r of runs) {
      if (!last.has(r.entityId)) last.set(r.entityId, r);
    }
    return this.jobs.map((job) => {
      const run = last.get(job.code);
      const payload = (run?.payloadJson ?? {}) as { status?: JobStatus; message?: string };
      return {
        code: job.code,
        label: job.label,
        description: job.description,
        schedule: job.schedule,
        timeZone: TIME_ZONE,
        lastRunAt: run ? run.createdAt.toISOString() : null,
        lastStatus: run ? (payload.status ?? 'FALHOU') : 'NUNCA',
        lastMessage: run ? (payload.message ?? null) : null,
        nextRunAt: this.nextRunAt(job.schedule),
      };
    });
  }

  private findJob(code: string): JobDefinition {
    const job = this.jobs.find((j) => j.code === code);
    if (!job) {
      throw new RuleException('JOB_NOT_FOUND', `Tarefa desconhecida: ${code}.`, 'RN-52', HttpStatus.NOT_FOUND);
    }
    return job;
  }

  private nextRunAt(schedule: string): string | null {
    try {
      return new CronTime(schedule, TIME_ZONE).sendAt().toUTC().toISO();
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Tarefas
  // ---------------------------------------------------------------------------
  private async activePixels(): Promise<string[]> {
    const policies = await this.prisma.policy.findMany({
      where: { status: PolicyStatus.ACTIVA, campaignMode: CampaignMode.PRODUCTION },
      select: { farm: { select: { pixelId: true } } },
    });
    return Array.from(new Set(policies.map((p) => p.farm.pixelId))).sort();
  }

  private async checkArrival(sourceCodes: string[], label: string): Promise<JobRunResult> {
    const pixels = await this.activePixels();
    if (pixels.length === 0) {
      return { status: 'OK', message: 'Nenhuma apólice activa: nada a verificar.' };
    }
    const today = (await this.clock.now()).toISOString().slice(0, 10);
    const latest = await this.prisma.observation.groupBy({
      by: ['pixelId'],
      where: { pixelId: { in: pixels }, sourceCode: { in: sourceCodes }, qualityFlag: QualityFlag.VALID },
      _max: { observedDate: true },
    });
    const byPixel = new Map(latest.map((l) => [l.pixelId, l._max.observedDate]));
    const stations = pixels.map((pixelId) => {
      const last = byPixel.get(pixelId) ?? null;
      const lastDate = last ? last.toISOString().slice(0, 10) : null;
      const lagDays = lastDate ? Math.round((Date.parse(today) - Date.parse(lastDate)) / 86_400_000) : null;
      return { pixelId, lastObservedDate: lastDate, lagDays, upToDate: lagDays !== null && lagDays <= STALE_AFTER_DAYS };
    });
    const missing = stations.filter((s) => !s.upToDate);
    if (missing.length === 0) {
      return {
        status: 'OK',
        message: `Chuva da ${label} em dia nas ${stations.length} estações com apólices activas.`,
        details: { stations },
      };
    }
    return {
      status: 'SEM_DADOS',
      message: `${missing.length} de ${stations.length} estações sem chuva da ${label} nos últimos ${STALE_AFTER_DAYS} dias (${missing
        .map((s) => s.pixelId)
        .join(', ')}). Sem dados suficientes não há pagamento automático (RN-33).`,
      details: { stations },
    };
  }

  private async checkQuality(): Promise<JobRunResult> {
    const pixels = await this.activePixels();
    if (pixels.length === 0) {
      return { status: 'OK', message: 'Nenhuma apólice activa: nada a verificar.' };
    }
    const now = await this.clock.now();
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const counts = await this.prisma.observation.groupBy({
      by: ['qualityFlag'],
      where: { pixelId: { in: pixels }, observedDate: { gte: since, lte: now } },
      _count: { _all: true },
    });
    const valid = counts.find((c) => c.qualityFlag === QualityFlag.VALID)?._count._all ?? 0;
    const invalid = counts.find((c) => c.qualityFlag === QualityFlag.INVALID)?._count._all ?? 0;
    if (valid + invalid === 0) {
      return { status: 'SEM_DADOS', message: 'Sem leituras nos últimos 30 dias nas estações com apólices activas.' };
    }
    return {
      status: 'OK',
      message: `Últimos 30 dias: ${valid} leituras válidas e ${invalid} inválidas (RN-32), que não entram no cálculo.`,
      details: { valid, invalid, pixels },
    };
  }

  private async evaluateWindows(): Promise<JobRunResult> {
    const res = (await this.evaluation.runEvaluation({ campaignMode: CampaignMode.PRODUCTION }, { role: 'SYSTEM' })) as {
      claims?: unknown[];
      exceptions?: unknown[];
      duplicatesRejected?: number;
    };
    const claims = res.claims?.length ?? 0;
    const exceptions = res.exceptions?.length ?? 0;
    return {
      status: 'OK',
      message:
        claims + exceptions === 0
          ? 'Nenhuma janela chegou à data de decisão (fim + 10 dias, RN-50).'
          : `${claims} decisões de pagamento e ${exceptions} casos enviados ao Operador.`,
      details: { claims, exceptions, duplicatesRejected: res.duplicatesRejected ?? 0 },
    };
  }

  private async retryPayments(): Promise<JobRunResult> {
    const failed = await this.prisma.paymentOrder.findMany({
      where: { status: PaymentOrderStatus.FALHADO, attemptCount: { lt: MAX_PAYMENT_ATTEMPTS } },
      select: { id: true },
    });
    if (failed.length === 0) {
      return { status: 'OK', message: 'Nenhum pagamento falhado por tentar de novo.' };
    }
    let ok = 0;
    const errors: string[] = [];
    for (const order of failed) {
      try {
        await this.payments.retryPayment(order.id, { role: 'SYSTEM' });
        ok += 1;
      } catch (err) {
        errors.push(`${order.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return {
      status: errors.length === 0 ? 'OK' : 'FALHOU',
      message: `${ok} de ${failed.length} pagamentos falhados tentados de novo (máximo ${MAX_PAYMENT_ATTEMPTS} tentativas, RN-71).`,
      details: { retried: ok, errors },
    };
  }

  private async sendRainAlerts(): Promise<JobRunResult> {
    const portfolio = (await this.outlook.getPortfolioOutlook(CampaignMode.PRODUCTION)) as {
      atRisk?: Array<{ policyId: string; policyNumber: string; projectedPayoutPct: string }>;
    };
    const atRisk = portfolio.atRisk ?? [];
    if (atRisk.length === 0) {
      return { status: 'OK', message: 'Nenhuma lavra com pagamento esperado este mês: nenhum aviso enviado.' };
    }
    const monthKey = (await this.clock.now()).toISOString().slice(0, 7);
    let sent = 0;
    for (const item of atRisk) {
      const already = await this.prisma.notification.findMany({
        where: { policyId: item.policyId, messageType: 'PREVISAO_CHUVA' },
        select: { payloadJson: true },
      });
      if (already.some((n) => (n.payloadJson as { monthKey?: string } | null)?.monthKey === monthKey)) continue;
      const policy = await this.prisma.policy.findUnique({
        where: { id: item.policyId },
        select: { userId: true, user: { select: { phone: true } } },
      });
      if (!policy) continue;
      const summaryText =
        `Aviso da apólice ${item.policyNumber} (só informa): com a chuva medida e a chuva esperada até ao fim do período, ` +
        `pode vir a receber cerca de ${item.projectedPayoutPct}% do capital. A decisão final sai no fim do período, com a chuva medida.`;
      assertPlainLanguage(summaryText);
      await this.notifications.sendClientNotification({
        userId: policy.userId,
        policyId: item.policyId,
        channel: NotificationChannel.SMS,
        phoneNumber: policy.user.phone,
        messageType: 'PREVISAO_CHUVA',
        summaryText,
        payloadJson: { monthKey, projectedPayoutPct: item.projectedPayoutPct, decidesPayment: false, rule: 'RN-85' },
      });
      sent += 1;
    }
    return {
      status: 'OK',
      message: `${sent} avisos de chuva esperada enviados (${atRisk.length} lavras com pagamento esperado; só informa, RN-85).`,
      details: { sent, atRisk: atRisk.length, monthKey },
    };
  }

  private async checkRainOutlook(): Promise<JobRunResult> {
    let snapshotAt: string | null = null;
    try {
      snapshotAt = this.outlook.readSnapshot().snapshot.generatedAtUtc;
    } catch {
      snapshotAt = null;
    }
    const baseUrl = process.env.RAIN_OUTLOOK_API_URL || 'http://212.85.1.223:3007';
    let reachable = false;
    try {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(10_000) });
      reachable = res.ok;
    } catch {
      reachable = false;
    }
    const snapshotText = snapshotAt ? `retrato em uso de ${snapshotAt.slice(0, 10)}` : 'sem retrato em uso';
    if (!reachable) {
      return {
        status: 'FALHOU',
        message: `O modelo de chuva esperada não respondeu; fica o ${snapshotText}.`,
        details: { snapshotAt, reachable },
      };
    }
    return {
      status: snapshotAt ? 'OK' : 'SEM_DADOS',
      message: `Modelo de chuva esperada a responder; ${snapshotText}.`,
      details: { snapshotAt, reachable },
    };
  }
}

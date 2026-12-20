import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  Claim,
  ClaimStatus,
  ExceptionCase,
  ExceptionReason,
  ExceptionStatus,
  NotificationChannel,
  Prisma,
  QualityFlag,
  SettlementPhase,
  SeverityLabel,
} from '@prisma/client';
import {
  assertPlainLanguage,
  buildExplanation,
  createVerificationReceipt,
  DailyObsInput,
  evaluateWindow,
  ProductSchemaConfig,
} from '@shared/engine';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import { AuditService } from '../../common/audit/audit.service';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveWindowDateRange } from '../evaluation/evaluation.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ObservationsService } from '../observations/observations.service';
import { PaymentsService } from '../payments/payments.service';
import { OperatorDecisionDto, QueryExceptionsDto } from './dto/ops.dto';

export interface OpsActor {
  id: string;
  role: string;
}

function serializeExceptionRow(row: ExceptionCase & Record<string, unknown>) {
  return {
    ...row,
    deadlineAt: row.deadlineAt
      ? row.deadlineAt instanceof Date
        ? row.deadlineAt.toISOString()
        : String(row.deadlineAt)
      : null,
    decidedAt: row.decidedAt
      ? row.decidedAt instanceof Date
        ? row.decidedAt.toISOString()
        : String(row.decidedAt)
      : null,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
    updatedAt:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : String(row.updatedAt),
  };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInCalendarMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function parseStrictDeadlineIso(raw: string): string {
  const trimmed = raw.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
      trimmed,
    );
  if (!match) {
    throw new RuleException(
      'INVALID_DEADLINE_AT',
      'Data de prazo (deadlineAt) inválida.',
      'RN-81',
      HttpStatus.BAD_REQUEST,
    );
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);

  if (month < 1 || month > 12 || day < 1 || day > daysInCalendarMonth(year, month)) {
    throw new RuleException(
      'INVALID_DEADLINE_AT',
      'Data de prazo (deadlineAt) inválida.',
      'RN-81',
      HttpStatus.BAD_REQUEST,
    );
  }

  if (match[4] !== undefined) {
    const hour = Number.parseInt(match[4], 10);
    const min = Number.parseInt(match[5], 10);
    const sec = match[6] !== undefined ? Number.parseInt(match[6], 10) : 0;
    if (hour < 0 || hour > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) {
      throw new RuleException(
        'INVALID_DEADLINE_AT',
        'Data de prazo (deadlineAt) inválida.',
        'RN-81',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  const normalized =
    match[4] === undefined
      ? `${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z`
      : match[8] === undefined
        ? `${trimmed}Z`
        : trimmed;

  if (Number.isNaN(Date.parse(normalized))) {
    throw new RuleException(
      'INVALID_DEADLINE_AT',
      'Data de prazo (deadlineAt) inválida.',
      'RN-81',
      HttpStatus.BAD_REQUEST,
    );
  }

  return normalized;
}

@Injectable()
export class OpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly auditService: AuditService,
    private readonly observationsService: ObservationsService,
    private readonly paymentsService: PaymentsService,
    private readonly notificationsService: NotificationsService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  async findAll(query: QueryExceptionsDto = {}) {
    const where: Prisma.ExceptionCaseWhereInput = {};
    if (query.reason) {
      where.reason = query.reason;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.policyId) {
      where.policyId = query.policyId;
    }

    const rows = await this.prisma.exceptionCase.findMany({
      where,
      include: {
        policy: {
          select: {
            id: true,
            policyNumber: true,
            season: true,
            campaignMode: true,
            capitalKz: true,
            farm: {
              select: {
                id: true,
                name: true,
                province: true,
                municipality: true,
                pixelId: true,
              },
            },
          },
        },
        claim: {
          select: {
            id: true,
            status: true,
            indemnityKz: true,
            netPayableKz: true,
            decisionSourceCode: true,
            confirmationSourceCode: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((r) => serializeExceptionRow(r));
  }

  async findOne(id: string) {
    const row = await this.prisma.exceptionCase.findUnique({
      where: { id },
      include: {
        policy: {
          include: {
            farm: true,
            productVersion: {
              include: { product: true },
            },
            quote: { select: { pricingBreakdownJson: true } },
          },
        },
        claim: true,
        operator: {
          select: {
            id: true,
            name: true,
            role: true,
          },
        },
      },
    });

    if (!row) {
      throw new RuleException(
        'EXCEPTION_NOT_FOUND',
        'Caso de excepção não encontrado.',
        'RN-80',
        HttpStatus.NOT_FOUND,
      );
    }

    return serializeExceptionRow(row);
  }

  async decide(id: string, dto: OperatorDecisionDto, actor: OpsActor) {
    // RN-82: Operator NEVER overrides formulas, rainfall, or indemnity values
    if (
      dto.overrideIndemnityKz !== undefined ||
      dto.overrideRainfallMm !== undefined ||
      dto.overrideFormula !== undefined
    ) {
      throw new RuleException(
        'OPERATOR_OVERRIDE_FORBIDDEN',
        'O operador não pode alterar manualmente fórmulas, precipitação ou indemnizações (RN-82).',
        'RN-82',
        HttpStatus.FORBIDDEN,
      );
    }

    // RN-81: Mandatory non-whitespace justification
    if (!dto.justification || dto.justification.trim().length === 0) {
      throw new RuleException(
        'JUSTIFICATION_REQUIRED',
        'Justificação obrigatória para registar decisão sobre excepção (RN-81).',
        'RN-81',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    let parsedDeadlineIso: string | null = null;
    if (dto.deadlineAt !== undefined && dto.deadlineAt.trim().length > 0) {
      parsedDeadlineIso = parseStrictDeadlineIso(dto.deadlineAt);
    }

    const existing = await this.prisma.exceptionCase.findUnique({
      where: { id },
      include: {
        policy: {
          include: {
            user: { select: { id: true, phone: true } },
            farm: true,
            productVersion: {
              include: { product: true },
            },
            quote: { select: { pricingBreakdownJson: true } },
          },
        },
        claim: true,
      },
    });

    if (!existing) {
      throw new RuleException(
        'EXCEPTION_NOT_FOUND',
        'Caso de excepção não encontrado.',
        'RN-80',
        HttpStatus.NOT_FOUND,
      );
    }

    if (
      existing.status === ExceptionStatus.APROVADA ||
      existing.status === ExceptionStatus.RECUSADA
    ) {
      throw new RuleException(
        'EXCEPTION_ALREADY_DECIDED',
        'Caso de excepção já encerrado; não é possível alterar a decisão.',
        'RN-80',
        HttpStatus.CONFLICT,
      );
    }

    // RN-83: numa reclamação, o cliente recebe uma resposta escrita pelo Operador (não só o estado).
    const clientReply = dto.clientReply?.trim() || null;
    // RN-88: no risco de base o Operador também responde por escrito (o valor do contrato não muda, RN-82).
    const needsClientReply =
      existing.reason === ExceptionReason.RECLAMACAO || existing.reason === ExceptionReason.RISCO_DE_BASE;
    if (needsClientReply && dto.decision !== 'AGUARDAR' && !clientReply) {
      throw new RuleException(
        'CLIENT_REPLY_REQUIRED',
        'Resposta ao cliente obrigatória para encerrar uma reclamação ou um caso de risco de base (RN-83).',
        'RN-83',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (clientReply) {
      assertPlainLanguage(clientReply);
    }

    const now = await this.clockService.now();
    const justification = dto.justification.trim();
    const chosenSourceCode = dto.chosenSourceCode?.trim() || null;

    if (chosenSourceCode) {
      const sourceRow = await this.prisma.dataSource.findUnique({
        where: { code: chosenSourceCode },
        select: { code: true },
      });
      if (!sourceRow) {
        throw new RuleException(
          'INVALID_CHOSEN_SOURCE',
          'Fonte de dados seleccionada inválida ou inexistente.',
          'RN-80',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    const targetStatus =
      dto.decision === 'APROVAR'
        ? ExceptionStatus.APROVADA
        : dto.decision === 'RECUSAR'
          ? ExceptionStatus.RECUSADA
          : ExceptionStatus.AGUARDANDO_DADOS;

    // Preload chosen source observations outside tx if APROVAR switches source
    let recomputedClaimData: Prisma.ClaimUpdateInput | null = null;
    if (
      dto.decision === 'APROVAR' &&
      existing.claim &&
      existing.claim.status === ClaimStatus.EM_ANALISE
    ) {
      const config = this.climateData.resolveForContract(
        existing.policy.productVersion.configJson as unknown as ProductSchemaConfig,
        existing.policy,
      );
      const windowCfg =
        config.windows.find((w) => w.windowId === existing.claim!.windowId) ??
        config.windows[0];

      if (
        chosenSourceCode &&
        chosenSourceCode !== existing.claim.decisionSourceCode
      ) {
        const { fromDate, toDate, expectedDays } = resolveWindowDateRange(
          existing.policy.season,
          windowCfg,
        );
        const obsRows = await this.observationsService.getWindowObservations(
          existing.policy.farm.pixelId,
          chosenSourceCode,
          fromDate,
          toDate,
        );

        if (obsRows.length === 0) {
          throw new RuleException(
            'SOURCE_OBSERVATIONS_NOT_FOUND',
            'Sem observações disponíveis para a fonte escolhida nesta janela.',
            'RN-33',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        if (obsRows.length > 0) {
          const isReplayDekadalSeries =
            chosenSourceCode === 'REPLAY_SOURCE' && obsRows.length <= 12;
          const effectiveExpectedDays = isReplayDekadalSeries
            ? obsRows.length
            : expectedDays;
          const dailyObsInputs: DailyObsInput[] = obsRows.map((o) => ({
            valueMm: o.valueDecimal,
            observedDate: o.observedDate,
            qualityFlag: o.qualityFlag,
            valid: o.qualityFlag !== QualityFlag.INVALID,
            isDaily: !isReplayDekadalSeries,
          }));
          const effectiveModel =
            config.settlementModel ??
            existing.policy.productVersion.settlementModel;
          const effectiveDeductible =
            windowCfg.deductiblePct ?? config.deductiblePct;

          const evalRes = evaluateWindow(
            windowCfg,
            dailyObsInputs,
            String(existing.policy.capitalKz),
            String(existing.claim.alreadyPaidAdvanceKz),
            effectiveExpectedDays,
            {
              settlementModel: effectiveModel,
              deductiblePct: effectiveDeductible,
            },
          );

          const rawSha =
            obsRows[0]?.rawFileSha256 ??
            createHash('sha256')
              .update(`${existing.policy.id}:${chosenSourceCode}`)
              .digest('hex');
          const datasetVersion = obsRows[0]?.datasetVersion ?? 'v3.0-2026';

          const receipt = createVerificationReceipt({
            policyNumber: existing.policy.policyNumber,
            productCode: existing.policy.productVersion.product.code,
            productVersion: existing.policy.productVersion.version,
            capitalKz: String(existing.policy.capitalKz),
            windowConfig: windowCfg,
            settlementPhase: 'FINAL_SETTLEMENT',
            alreadyPaidKz: String(existing.claim.alreadyPaidAdvanceKz),
            observations: dailyObsInputs,
            expectedDays: effectiveExpectedDays,
            settlementModel: effectiveModel,
            deductiblePct: effectiveDeductible,
            sourceCode: chosenSourceCode,
            datasetVersion,
            rawFileSha256: rawSha,
            ruleCodesApplied: [...evalRes.ruleCodesApplied, 'RN-80', 'RN-96'],
          });

          const explanation = buildExplanation({
            mode: 'FINAL_SETTLEMENT',
            crop: config.inametParams.crop,
            regionName: config.inametParams.regionName,
            direction: windowCfg.direction,
            observedMm: evalRes.observedRainfallMm,
            triggerMm: windowCfg.triggerT,
            exitMm: windowCfg.exitE,
            excessTriggerMm: windowCfg.excessTriggerT,
            excessExitMm: windowCfg.excessExitE,
            indemnityKz: evalRes.indemnityKz,
            alreadyPaidKz: String(existing.claim.alreadyPaidAdvanceKz),
            netPayableKz: evalRes.netPayableKz,
            capitalKz: String(existing.policy.capitalKz),
            payoutPct: evalRes.payoutPct,
            severityLabel: evalRes.severityLabel,
            ruleCodes: [...evalRes.ruleCodesApplied, 'RN-80'],
            sourceCode: chosenSourceCode,
            datasetHash: rawSha,
          });

          recomputedClaimData = {
            status: ClaimStatus.APROVADO,
            ruleCode: 'RN-80',
            decisionSourceCode: chosenSourceCode,
            decisionRainfallMm: evalRes.observedRainfallMm,
            payoutPct: evalRes.payoutPct,
            indemnityKz: Number.parseInt(
              new Decimal(evalRes.indemnityKz)
                .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                .toFixed(0),
              10,
            ),
            netPayableKz: Number.parseInt(
              new Decimal(evalRes.netPayableKz)
                .toDecimalPlaces(0, Decimal.ROUND_DOWN)
                .toFixed(0),
              10,
            ),
            severityLabel: evalRes.severityLabel as SeverityLabel,
            explanationJson: explanation as unknown as Prisma.InputJsonValue,
            receiptJson: receipt as unknown as Prisma.InputJsonValue,
            receiptHash: receipt.receiptHash,
          };
        }
      }

      if (!recomputedClaimData) {
        recomputedClaimData = {
          status: ClaimStatus.APROVADO,
          ruleCode: 'RN-80',
        };
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedExc = await tx.exceptionCase.update({
        where: { id },
        data: {
          status: targetStatus,
          operatorId: actor.id,
          chosenSourceCode,
          justification,
          deadlineAt: parsedDeadlineIso,
          decidedAt: now,
        },
      });

      let settledClaim: Claim | null = null;
      if (existing.claimId && existing.claim) {
        if (
          dto.decision === 'APROVAR' &&
          existing.claim.status === ClaimStatus.EM_ANALISE &&
          recomputedClaimData
        ) {
          settledClaim = await tx.claim.update({
            where: { id: existing.claimId },
            data: recomputedClaimData,
          });
        } else if (
          dto.decision === 'RECUSAR' &&
          existing.claim.status === ClaimStatus.EM_ANALISE &&
          existing.reason !== ExceptionReason.SEGUNDA_OPINIAO
        ) {
          await tx.claim.update({
            where: { id: existing.claimId },
            data: { status: ClaimStatus.REJEITADO },
          });
        }
      }

      await this.auditService.record(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: `EXCEPTION_DECIDED_${dto.decision}`,
        entityType: 'ExceptionCase',
        entityId: updatedExc.id,
        ruleCode: 'RN-81',
        payloadJson: {
          policyId: existing.policyId,
          claimId: existing.claimId,
          reason: existing.reason,
          decision: dto.decision,
          newStatus: targetStatus,
          chosenSourceCode,
          justification,
          clientReply,
          deadlineAt: parsedDeadlineIso,
        },
      });

      return { updatedExc, settledClaim };
    });

    // Post-commit payment dispatch if APROVAR settled a positive claim
    if (
      result.settledClaim &&
      result.settledClaim.status === ClaimStatus.APROVADO &&
      result.settledClaim.netPayableKz > 0 &&
      result.settledClaim.settlementPhase !== SettlementPhase.MANUAL_CLAIM
    ) {
      await this.paymentsService.createAndDispatchForClaim(
        {
          id: result.settledClaim.id,
          policyId: existing.policyId,
          netPayableKz: result.settledClaim.netPayableKz,
          userId: existing.policy.userId,
          phoneNumber: existing.policy.user.phone,
          policyNumber: existing.policy.policyNumber,
        },
        actor,
      );
    }

    // RN-88: resposta ao cliente no caso de risco de base (sem mudar o valor do contrato).
    if (existing.reason === ExceptionReason.RISCO_DE_BASE && clientReply) {
      await this.notificationsService.sendClientNotification({
        userId: existing.policy.userId,
        policyId: existing.policyId,
        channel: NotificationChannel.IN_APP,
        phoneNumber: existing.policy.user.phone,
        messageType: 'BASIS_RISK_REVIEWED',
        summaryText: `Analisámos a época da sua apólice ${existing.policy.policyNumber}: ${clientReply}`,
        payloadJson: {
          exceptionCaseId: existing.id,
          decision: dto.decision,
          status: targetStatus,
          clientReply,
        },
      });
    }

    // Plain-language notification on complaint / exception resolution
    if (existing.reason === ExceptionReason.RECLAMACAO) {
      await this.notificationsService.sendClientNotification({
        userId: existing.policy.userId,
        policyId: existing.policyId,
        channel: NotificationChannel.IN_APP,
        phoneNumber: existing.policy.user.phone,
        messageType: 'COMPLAINT_RESOLVED',
        summaryText: clientReply
          ? `Resposta à sua reclamação sobre a apólice ${existing.policy.policyNumber}: ${clientReply}`
          : `Ainda estamos a analisar a sua reclamação sobre a apólice ${existing.policy.policyNumber}. Avisamos quando houver resposta.`,
        payloadJson: {
          exceptionCaseId: existing.id,
          decision: dto.decision,
          status: targetStatus,
          clientReply,
        },
      });
    }

    return serializeExceptionRow(result.updatedExc);
  }
}

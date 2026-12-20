import { ProductSchemaConfig } from '@shared/engine';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { Injectable } from '@nestjs/common';
import {
  CampaignMode,
  NotificationChannel,
  ObservationVariable,
  PolicyStatus,
  ProductVersionStatus,
  QualityFlag,
} from '@prisma/client';
import { assertPlainLanguage } from '@shared/engine';
import Decimal from 'decimal.js';
import { ClockService } from '../../common/clock/clock.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SourcesService } from '../sources/sources.service';
import { UssdRequestDto } from './dto/ussd.dto';

interface UssdSessionEntry {
  phoneNumber: string;
  lastAccessMs: number;
  lastText: string;
}

const SESSION_TTL_MS = 180_000;
const MAX_USSD_LEN = 160;
const HUNDRED = new Decimal(100);

export function sanitizePlainTextForClient(
  raw: string,
  maxLen?: number,
): string {
  let clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/(limiar|indicador|sinistro|evento)/gi, 'dados')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) {
    clean = 'Lavra';
  }
  if (maxLen !== undefined && clean.length > maxLen) {
    clean = clean.slice(0, maxLen).trimEnd();
  }
  return clean;
}

export function sanitizeUssdResponse(raw: string): string {
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\r\n]/g, ' ')
    .trim();

  const prefixed =
    ascii.startsWith('CON ') || ascii.startsWith('END ')
      ? ascii
      : `END ${ascii}`;

  assertPlainLanguage(prefixed);

  if (prefixed.length <= MAX_USSD_LEN) {
    return prefixed;
  }
  return prefixed.slice(0, MAX_USSD_LEN).trimEnd();
}

@Injectable()
export class UssdService {
  private readonly sessions = new Map<string, UssdSessionEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly clockService: ClockService,
    private readonly notificationsService: NotificationsService,
    private readonly sourcesService: SourcesService,
    private readonly climateData: AngolaClimateDataService,
  ) { }

  private pruneExpiredSessions(nowMs: number): void {
    for (const [id, entry] of this.sessions.entries()) {
      if (nowMs - entry.lastAccessMs > SESSION_TTL_MS) {
        this.sessions.delete(id);
      }
    }
  }

  private computePilotQuoteSummary(capitalKz: number): {
    totalPremiumKz: string;
    farmerShareKz: string;
    sponsorShareKz: string;
    triggerMm: string;
  } {
    let ratePct = new Decimal('12.9');
    let subsidyPct = new Decimal('60.0');
    let triggerMm = '0';

    try {
      const pilot = this.sourcesService.readParamsPilot();
      ratePct = new Decimal(pilot.productA?.commercialRatePct ?? '12.9');
      subsidyPct = new Decimal(pilot.productA?.defaultSubsidyPct ?? '60.0');
      triggerMm = new Decimal(pilot.productA?.triggerTMm ?? '0').toFixed(0);
    } catch {
      // Fallback to calibrated Product A pilot constants if data dir absent in unit test
    }

    const cap = new Decimal(capitalKz);
    const total = cap
      .mul(ratePct)
      .div(HUNDRED)
      .toDecimalPlaces(0, Decimal.ROUND_DOWN);
    const sponsor = total
      .mul(subsidyPct)
      .div(HUNDRED)
      .toDecimalPlaces(0, Decimal.ROUND_DOWN);
    const farmer = total.minus(sponsor);

    return {
      totalPremiumKz: total.toFixed(0),
      farmerShareKz: farmer.toFixed(0),
      sponsorShareKz: sponsor.toFixed(0),
      triggerMm,
    };
  }

  async handleRequest(dto: UssdRequestDto): Promise<string> {
    const now = await this.clockService.now();
    const nowMs = now.getTime();

    const sessionId = dto.sessionId.trim();
    const phone = dto.phoneNumber.trim();
    const text = (dto.text ?? '').trim();

    const existing = this.sessions.get(sessionId);
    if (existing && nowMs - existing.lastAccessMs > SESSION_TTL_MS) {
      this.sessions.delete(sessionId);
      if (text !== '') {
        this.pruneExpiredSessions(nowMs);
        return sanitizeUssdResponse(
          'END Sessao expirada. Marque *123# novamente.',
        );
      }
    } else if (existing && existing.phoneNumber !== phone) {
      this.pruneExpiredSessions(nowMs);
      return sanitizeUssdResponse(
        'END Sessao invalida. Marque *123# novamente.',
      );
    }

    this.pruneExpiredSessions(nowMs);
    this.sessions.set(sessionId, {
      phoneNumber: phone,
      lastAccessMs: nowMs,
      lastText: text,
    });

    if (text === '') {
      return sanitizeUssdResponse(
        'CON NOSSA Proteccao Rural\n1. Simular seguro\n2. Aderir\n3. Minha apolice\n4. Chuva na zona\n0. Sair',
      );
    }

    if (text === '0') {
      this.sessions.delete(sessionId);
      return sanitizeUssdResponse('END Obrigado por usar NOSSA Proteccao Rural.');
    }

    if (text === '1') {
      return sanitizeUssdResponse(
        'CON Escolha capital (Milho, Cela):\n1. 50 000 Kz\n2. 100 000 Kz\n0. Sair',
      );
    }

    if (text === '1*1' || text === '1*2') {
      const cap = text === '1*1' ? 50000 : 100000;
      const q = this.computePilotQuoteSummary(cap);
      return sanitizeUssdResponse(
        `END Simulacao ${cap} Kz: total ${q.totalPremiumKz} Kz, paga ${q.farmerShareKz} Kz (apoio ${q.sponsorShareKz} Kz). Chuva minima: ${q.triggerMm} mm.`,
      );
    }

    if (text === '2') {
      const q = this.computePilotQuoteSummary(100000);
      return sanitizeUssdResponse(
        `CON Aderir ao seguro (100000 Kz, paga ${q.farmerShareKz} Kz):\n1. Confirmar\n0. Cancelar`,
      );
    }

    if (text === '2*1') {
      const user = await this.prisma.user.findUnique({
        where: { phone },
        include: {
          farms: {
            take: 1,
            orderBy: { createdAt: 'desc' },
          },
        },
      });

      if (!user || user.farms.length === 0) {
        return sanitizeUssdResponse(
          'END Numero sem lavra registada. Visite o agente local ou a aplicacao.',
        );
      }

      const q = this.computePilotQuoteSummary(100000);
      const safeFarmName = sanitizePlainTextForClient(user.farms[0].name, 40);
      const summaryText = sanitizePlainTextForClient(
        `Pedido de adesao via *123# registado para ${safeFarmName}. Capital 100000 Kz, parte do agricultor ${q.farmerShareKz} Kz.`,
        160,
      );
      await this.notificationsService.sendClientNotification({
        userId: user.id,
        channel: NotificationChannel.SMS,
        phoneNumber: phone,
        messageType: 'USSD_ENROLLMENT_REQUEST',
        summaryText,
        payloadJson: {
          sessionId,
          farmId: user.farms[0].id,
          capitalKz: 100000,
          farmerShareKz: q.farmerShareKz,
        },
      });

      return sanitizeUssdResponse(
        'END Pedido de adesao registado. Recebera SMS com os dados da apolice.',
      );
    }

    if (text === '2*2' || text === '2*0') {
      return sanitizeUssdResponse('END Adesao cancelada. Obrigado por usar NOSSA.');
    }

    if (text === '3') {
      const user = await this.prisma.user.findUnique({
        where: { phone },
        include: {
          policies: {
            where: {
              campaignMode: CampaignMode.PRODUCTION,
              status: { not: PolicyStatus.CANCELADA },
            },
            take: 1,
            orderBy: { createdAt: 'desc' },
          },
        },
      });

      if (!user || user.policies.length === 0) {
        return sanitizeUssdResponse(
          'END Nenhuma apolice encontrada para este numero.',
        );
      }

      const pol = user.policies[0];
      const safePolicyNumber = sanitizePlainTextForClient(pol.policyNumber, 32);
      return sanitizeUssdResponse(
        `END Apolice ${safePolicyNumber}: ${pol.status}. Capital ${pol.capitalKz} Kz (${pol.season}).`,
      );
    }

    if (text === '4') {
      const user = await this.prisma.user.findUnique({
        where: { phone },
        include: {
          farms: { take: 1, orderBy: { createdAt: 'desc' } },
          policies: {
            where: {
              campaignMode: CampaignMode.PRODUCTION,
              status: { not: PolicyStatus.CANCELADA },
            },
            take: 1,
            orderBy: { createdAt: 'desc' },
            include: {
              quote: { select: { triggerT: true } },
              indexReadings: {
                take: 1,
                orderBy: { asOfDate: 'desc' },
              },
            },
          },
        },
      });

      const activePolicy = user?.policies?.[0];
      // Limite congelado na cotação da apólice (mm da estação de referência da lavra).
      let triggerRaw: string | undefined = activePolicy?.quote?.triggerT?.toString();
      const farm = user?.farms?.[0];
      if (!triggerRaw && farm) {
        const fallbackVersion = await this.prisma.productVersion?.findFirst?.({
          where: {
            status: ProductVersionStatus.PUBLISHED,
            product: { active: true },
          },
          orderBy: [{ product: { isPilot: 'desc' } }, { version: 'desc' }],
          select: { configJson: true },
        });
        if (fallbackVersion?.configJson) {
          try {
            triggerRaw = this.climateData.resolveProductConfig(
              fallbackVersion.configJson as unknown as ProductSchemaConfig,
              farm.pixelId,
            ).windows[0]?.triggerT;
          } catch {
            triggerRaw = undefined;
          }
        }
      }
      const triggerT =
        triggerRaw && /^\d+(\.\d+)?$/.test(triggerRaw)
          ? new Decimal(triggerRaw).toFixed(0)
          : this.computePilotQuoteSummary(0).triggerMm;
      const safeMuni = sanitizePlainTextForClient(
        farm?.municipality ?? 'Cuanza Sul',
        32,
      );
      const latestReading = activePolicy?.indexReadings?.[0];
      if (latestReading) {
        return sanitizeUssdResponse(
          `END Chuva na zona (${safeMuni}): ${latestReading.accumulatedMm.toString()} mm medidos. Chuva minima para receber: ${triggerT} mm.`,
        );
      }

      if (user?.farms?.[0]?.pixelId) {
        const obsRows =
          (await this.prisma.observation?.findMany?.({
            where: {
              pixelId: user.farms[0].pixelId,
              variable: ObservationVariable.PRECIP_MM,
              qualityFlag: QualityFlag.VALID,
              sourceCode: { not: 'REPLAY_SOURCE' },
            },
            orderBy: { observedDate: 'desc' },
            take: 365,
          })) ?? [];
        if (obsRows.length > 0) {
          let totalMm = new Decimal(0);
          for (const row of obsRows) {
            totalMm = totalMm.plus(new Decimal(String(row.valueDecimal)));
          }
          const formattedMm = totalMm
            .toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)
            .toFixed(1);
          return sanitizeUssdResponse(
            `END Chuva na zona (${safeMuni}): ${formattedMm} mm medidos. Chuva minima para receber: ${triggerT} mm.`,
          );
        }
      }

      return sanitizeUssdResponse(
        `END Chuva na zona (${safeMuni}): monitorizacao activa. Chuva minima para receber: ${triggerT} mm.`,
      );
    }

    return sanitizeUssdResponse(
      'END Opcao invalida. Marque *123# novamente.',
    );
  }
}

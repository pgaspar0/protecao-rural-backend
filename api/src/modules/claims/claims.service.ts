import { HttpStatus, Injectable } from '@nestjs/common';
import { Claim, IndexReading, Prisma } from '@prisma/client';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QueryClaimsDto } from './dto/claims.dto';

function toDecimalString(val: unknown): string | null {
  if (val === null || val === undefined) {
    return null;
  }
  if (typeof val === 'string') {
    return val;
  }
  return (val as { toString(): string }).toString();
}

@Injectable()
export class ClaimsService {
  constructor(private readonly prisma: PrismaService) {}

  private serializeClaim(claim: Claim & Record<string, unknown>) {
    return {
      ...claim,
      decisionRainfallMm: toDecimalString(claim.decisionRainfallMm),
      confirmationRainfallMm: toDecimalString(claim.confirmationRainfallMm),
      // RN-88: estação vizinha e quadrante do risco de base (só informa)
      neighbourStationId: claim.neighbourStationId ?? null,
      neighbourRainfallMm: toDecimalString(claim.neighbourRainfallMm),
      neighbourPayoutPct: toDecimalString(claim.neighbourPayoutPct),
      basisRiskQuadrant: claim.basisRiskQuadrant ?? null,
      payoutPct: toDecimalString(claim.payoutPct),
      evaluatedAt:
        claim.evaluatedAt instanceof Date
          ? claim.evaluatedAt.toISOString()
          : String(claim.evaluatedAt),
    };
  }

  private serializeIndexReading(reading: IndexReading) {
    return {
      ...reading,
      asOfDate:
        reading.asOfDate instanceof Date
          ? reading.asOfDate.toISOString().slice(0, 10)
          : String(reading.asOfDate).slice(0, 10),
      accumulatedMm: toDecimalString(reading.accumulatedMm),
      normalToDateMm: toDecimalString(reading.normalToDateMm),
      p95RemainingMm: toDecimalString(reading.p95RemainingMm),
      createdAt:
        reading.createdAt instanceof Date
          ? reading.createdAt.toISOString()
          : String(reading.createdAt),
    };
  }

  async findAll(query: QueryClaimsDto = {}) {
    const where: Prisma.ClaimWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }
    if (query.campaignMode) {
      where.campaignMode = query.campaignMode;
    }
    if (query.policyId) {
      where.policyId = query.policyId;
    }
    if (query.settlementPhase) {
      where.settlementPhase = query.settlementPhase;
    }
    if (query.season) {
      where.policy = { season: query.season.trim() };
    }

    const rows = await this.prisma.claim.findMany({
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
        paymentOrder: true,
        exceptionCases: true,
      },
      orderBy: { evaluatedAt: 'desc' },
    });

    return rows.map((row) => this.serializeClaim(row));
  }

  async findOne(id: string) {
    const claim = await this.prisma.claim.findUnique({
      where: { id },
      include: {
        policy: {
          include: {
            farm: true,
            productVersion: {
              include: {
                product: true,
              },
            },
          },
        },
        paymentOrder: true,
        exceptionCases: true,
      },
    });

    if (!claim) {
      throw new RuleException(
        'CLAIM_NOT_FOUND',
        'Registo de avaliação não encontrado.',
        'RN-51',
        HttpStatus.NOT_FOUND,
      );
    }

    const indexReadings = await this.prisma.indexReading.findMany({
      where: {
        policyId: claim.policyId,
        windowId: claim.windowId,
      },
      orderBy: [{ dekadIndex: 'asc' }, { asOfDate: 'asc' }, { sourceCode: 'asc' }],
    });

    return {
      ...this.serializeClaim(claim),
      indexReadings: indexReadings.map((r) => this.serializeIndexReading(r)),
    };
  }
}

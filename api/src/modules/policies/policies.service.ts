import { historicalPayoutPcts, seriesFilledBySatellite } from '../farms/historical-payouts';
import {
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CampaignMode,
  ExceptionReason,
  ExceptionStatus,
  NotificationChannel,
  PaymentChannel,
  PaymentOrderStatus,
  Policy,
  PolicyStatus,
  Prisma,
  ProductVersionStatus,
  QuoteStatus,
  SponsorReceivableStatus,
} from '@prisma/client';
import {
  assertPlainLanguage,
  buildExplanation,
  calculatePremium,
  evaluateWindow,
  isSatelliteSeries,
  ProductSchemaConfig,
  TwoLayerExplanation,
} from '@shared/engine';
import Decimal from 'decimal.js';
import { randomUUID } from 'crypto';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { ClockService } from '../../common/clock/clock.service';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import {
  ISSUANCE_EXTERNAL_PORT,
  IssuanceExternalPort,
  NOTIFICATION_EXTERNAL_PORT,
  NotificationExternalPort,
  PAYMENT_EXTERNAL_PORT,
  PaymentExternalPort,
} from '../integration/ports';
import {
  computeSubscriptionWindowTimestamps,
  subscriptionStatus,
  resolveCampaignSeason,
} from '../quotes/quotes.service';
import {
  AcceptQuoteDto,
  CooperativeEnrollDto,
  CreateComplaintDto,
  PayPremiumDto,
} from './dto/policies.dto';

interface PdfPrinterLike {
  createPdfKitDocument(docDefinition: Record<string, unknown>): {
    on(event: 'data', listener: (chunk: Buffer) => void): void;
    on(event: 'end', listener: () => void): void;
    on(event: 'error', listener: (err: Error) => void): void;
    end(): void;
  };
}

const PDF_STANDARD_FONTS: Record<string, Record<string, string>> = {
  Helvetica: {
    normal: 'Helvetica',
    bold: 'Helvetica-Bold',
    italics: 'Helvetica-Oblique',
    bolditalics: 'Helvetica-BoldOblique',
  },
};

function loadPdfPrinterConstructor(): new (
  fonts: Record<string, Record<string, string>>,
) => PdfPrinterLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('pdfmake') as { default?: unknown } | unknown;
  const ctor =
    typeof mod === 'object' && mod !== null && 'default' in mod && mod.default
      ? mod.default
      : mod;
  return ctor as new (
    fonts: Record<string, Record<string, string>>,
  ) => PdfPrinterLike;
}

@Injectable()
export class PoliciesService {
  private readonly inFlightPayments = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly clockService: ClockService,
    private readonly climateData: AngolaClimateDataService,
    @Inject(ISSUANCE_EXTERNAL_PORT)
    private readonly issuanceExternalPort: IssuanceExternalPort,
    @Inject(NOTIFICATION_EXTERNAL_PORT)
    private readonly notificationExternalPort: NotificationExternalPort,
    @Inject(PAYMENT_EXTERNAL_PORT)
    private readonly paymentExternalPort: PaymentExternalPort,
  ) { }

  private serializePolicy(
    policy: {
      id: string;
      policyNumber: string;
      userId: string;
      farmId: string;
      productVersionId: string;
      quoteId: string;
      campaignMode: CampaignMode;
      season: string;
      status: PolicyStatus;
      capitalKz: number;
      farmerShareKz: number;
      sponsorShareKz: number;
      sponsorReceivableStatus: SponsorReceivableStatus;
      acceptedAt: Date | null;
      acceptedTermsVersion: string | null;
      issuedAt: Date | null;
      externalIssuanceRef: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
    label: 'REAL' | 'SIMULADO' = 'REAL',
  ) {
    return {
      id: policy.id,
      policyNumber: policy.policyNumber,
      userId: policy.userId,
      farmId: policy.farmId,
      productVersionId: policy.productVersionId,
      quoteId: policy.quoteId,
      campaignMode: policy.campaignMode,
      season: policy.season,
      simulationLabel:
        policy.campaignMode === CampaignMode.REPLAY ? 'SIMULADO' : label,
      status: policy.status,
      capitalKz: policy.capitalKz,
      farmerShareKz: policy.farmerShareKz,
      sponsorShareKz: policy.sponsorShareKz,
      sponsorReceivableStatus: policy.sponsorReceivableStatus,
      acceptedAt: policy.acceptedAt?.toISOString() ?? null,
      acceptedTermsVersion: policy.acceptedTermsVersion,
      issuedAt: policy.issuedAt?.toISOString() ?? null,
      externalIssuanceRef: policy.externalIssuanceRef,
      createdAt: policy.createdAt.toISOString(),
      updatedAt: policy.updatedAt.toISOString(),
    };
  }

  private async generateNextPolicySequence(
    tx: Prisma.TransactionClient,
    year: number,
  ): Promise<{ prefix: string; nextSeq: number }> {
    if (typeof (tx as { $executeRaw?: unknown }).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(9052027)`;
    }

    const prefix = `NS-PAR-${year}-`;
    const latest = await tx.policy.findFirst({
      where: {
        policyNumber: {
          startsWith: prefix,
        },
      },
      orderBy: { policyNumber: 'desc' },
      select: { policyNumber: true },
    });

    let nextSeq = 1;
    if (latest?.policyNumber) {
      const suffix = latest.policyNumber.slice(prefix.length);
      const parsed = Number.parseInt(suffix, 10);
      if (Number.isFinite(parsed) && parsed >= 1) {
        nextSeq = parsed + 1;
      }
    }

    return { prefix, nextSeq };
  }

  private async generateNextPolicyNumber(
    tx: Prisma.TransactionClient,
    year: number,
  ): Promise<string> {
    const { prefix, nextSeq } = await this.generateNextPolicySequence(tx, year);
    return `${prefix}${String(nextSeq).padStart(6, '0')}`;
  }

  async acceptQuote(
    currentUser: AuthenticatedUser,
    quoteId: string,
    dto: AcceptQuoteDto,
  ) {
    const quote = await this.prisma.quote.findUnique({
      where: { id: quoteId },
      include: {
        productVersion: {
          include: { product: true },
        },
        policy: {
          select: { id: true },
        },
        farm: { select: { pixelId: true, kycStatus: true, kycReason: true } },
      },
    });

    if (!quote) {
      throw new NotFoundException({
        code: 'QUOTE_NOT_FOUND',
        message: 'Cotação não encontrada.',
        rule: 'RN-12',
      });
    }

    if (quote.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_QUOTE_ACCESS',
        message: 'Sem permissão para aceitar esta cotação.',
        rule: 'RN-AUTH',
      });
    }

    if (quote.status === QuoteStatus.ACCEPTED || quote.policy) {
      throw new RuleException(
        'QUOTE_ALREADY_ACCEPTED',
        'Esta cotação já foi aceite anteriormente.',
        'RN-20',
        HttpStatus.CONFLICT,
      );
    }

    // RN-20 / RN-89: o cliente confirma, de forma explícita, que o pagamento segue a chuva da estação de
    // referência e não a perda medida na sua lavra (risco de base). Sem esta confirmação não há apólice.
    if (dto.acceptBasisRisk !== true) {
      throw new RuleException(
        'BASIS_RISK_NOT_ACCEPTED',
        'Para continuar, confirme que leu: o pagamento depende da chuva na estação da sua zona, não do que acontece na sua lavra.',
        'RN-20',
      );
    }

    // RN-97: lavra com o KYC da propriedade recusado pelo Operador não tem apólice (EM_ANALISE ainda pode).
    if (quote.farm?.kycStatus === 'RECUSADA') {
      throw new RuleException(
        'LAVRA_RECUSADA',
        'Não foi possível confirmar que esta terra é sua. Fale com a NOSSA para resolver antes de aderir.',
        'RN-97',
      );
    }

    // Check order strictly required: RN-04 BEFORE RN-12 BEFORE RN-05
    const now = await this.clockService.now();
    const config = this.climateData.resolveForContract(
      quote.productVersion.configJson as unknown as ProductSchemaConfig,
      quote,
    );
    const subWindow = computeSubscriptionWindowTimestamps(
      now,
      config.subscriptionStartMonthDay,
      config.subscriptionEndMonthDay,
    );

    // 1. RN-04: Subscription window (anti-selection)
    if (
      now.getTime() < subWindow.startMs ||
      now.getTime() > subWindow.endMs
    ) {
      throw new RuleException(
        'SUBSCRIPTION_WINDOW_CLOSED',
        subscriptionStatus(
          now,
          config.subscriptionStartMonthDay,
          config.subscriptionEndMonthDay,
          config.inametParams?.crop ?? '',
        ).message,
        'RN-04',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // 2. RN-12: Quote 7-day expiry
    if (
      quote.status === QuoteStatus.EXPIRED ||
      now.getTime() > quote.expiresAt.getTime()
    ) {
      if (quote.status !== QuoteStatus.EXPIRED) {
        await this.prisma.quote.update({
          where: { id: quote.id },
          data: { status: QuoteStatus.EXPIRED },
        });
      }
      throw new RuleException(
        'QUOTE_EXPIRED',
        'A cotação expirou. Realize uma nova simulação.',
        'RN-12',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // 3. RN-05: Duplicate active policy check
    const existingActive = await this.prisma.policy.findFirst({
      where: {
        farmId: quote.farmId,
        productVersionId: quote.productVersionId,
        season: quote.season,
        campaignMode: quote.campaignMode,
        status: { not: PolicyStatus.CANCELADA },
      },
      select: { id: true },
    });

    if (existingActive) {
      throw new RuleException(
        'DUPLICATE_ACTIVE_POLICY',
        'Já existe uma apólice activa para esta lavra, produto e campanha.',
        'RN-05',
        HttpStatus.CONFLICT,
      );
    }

    try {
      const createdPolicy = await this.prisma.$transaction(async (tx) => {
        await tx.quote.update({
          where: { id: quote.id },
          data: { status: QuoteStatus.ACCEPTED },
        });

        const policyNumber = await this.generateNextPolicyNumber(
          tx,
          now.getUTCFullYear(),
        );

        const sponsorReceivableStatus =
          quote.sponsorShareKz > 0
            ? SponsorReceivableStatus.A_RECEBER
            : SponsorReceivableStatus.NAO_APLICAVEL;

        const policy = await tx.policy.create({
          data: {
            policyNumber,
            userId: currentUser.id,
            farmId: quote.farmId,
            productVersionId: quote.productVersionId,
            quoteId: quote.id,
            campaignMode: quote.campaignMode,
            season: quote.season,
            status: PolicyStatus.PENDENTE_PAGAMENTO,
            capitalKz: quote.capitalKz,
            farmerShareKz: quote.farmerShareKz,
            sponsorShareKz: quote.sponsorShareKz,
            sponsorReceivableStatus,
            acceptedAt: now,
            acceptedTermsVersion: dto.acceptedTermsVersion.trim(),
          },
        });

        await this.auditService.record(tx, {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'POLICY_ACCEPTED',
          entityType: 'Policy',
          entityId: policy.id,
          ruleCode: 'RN-20',
          payloadJson: {
            quoteId: quote.id,
            policyNumber: policy.policyNumber,
            productVersionId: quote.productVersionId,
            acceptedTermsVersion: policy.acceptedTermsVersion,
            acceptBasisRisk: true,
            campaignMode: policy.campaignMode,
            season: policy.season,
          },
        });

        return policy;
      });

      const clockMeta = await this.clockService.getClockMetadata();
      return this.serializePolicy(createdPolicy, clockMeta.label);
    } catch (error: unknown) {
      const errorCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (errorCode === 'P2002') {
        throw new RuleException(
          'DUPLICATE_ACTIVE_POLICY',
          'Já existe uma apólice activa para esta lavra, produto e campanha.',
          'RN-05',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  async payPremium(
    currentUser: AuthenticatedUser,
    policyId: string,
    dto: PayPremiumDto,
  ) {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        user: true,
        farm: true,
        productVersion: {
          include: { product: true },
        },
      },
    });

    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-21',
      });
    }

    if (policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para pagar o prémio desta apólice.',
        rule: 'RN-AUTH',
      });
    }

    if (policy.status !== PolicyStatus.PENDENTE_PAGAMENTO) {
      throw new RuleException(
        'POLICY_ALREADY_ISSUED_OR_CLOSED',
        'Esta apólice não se encontra pendente de pagamento.',
        'RN-21',
        HttpStatus.CONFLICT,
      );
    }

    if (this.inFlightPayments.has(policyId)) {
      throw new RuleException(
        'POLICY_ALREADY_PAID',
        'A apólice já está em processamento ou foi paga.',
        'RN-22',
        HttpStatus.CONFLICT,
      );
    }

    this.inFlightPayments.add(policyId);
    try {
      const clockMeta = await this.clockService.getClockMetadata();
      const now = await this.clockService.now();
      const channel = dto.channel ?? PaymentChannel.SIMULATED_PAY;

      const payRes = await this.paymentExternalPort.submitPaymentOrder({
        policyId: policy.id,
        amountKz: policy.farmerShareKz,
        channel,
        referenceCode: `PREM-${policy.policyNumber}`,
        phoneNumber: policy.user.phone,
      });

      if (payRes.status === PaymentOrderStatus.FALHADO) {
        throw new RuleException(
          'PREMIUM_PAYMENT_FAILED',
          payRes.errorMessage ?? 'Falha ao confirmar pagamento do prémio.',
          'RN-21',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      let issuance: Awaited<
        ReturnType<IssuanceExternalPort['registerPolicyIssuance']>
      >;
      try {
        issuance = await this.issuanceExternalPort.registerPolicyIssuance({
          policyId: policy.id,
          policyNumber: policy.policyNumber,
          productCode: policy.productVersion.product.code,
          productVersion: policy.productVersion.version,
          capitalKz: policy.capitalKz,
          season: policy.season,
        });
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : String(error);
        await this.auditService.record(this.prisma, {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'POLICY_ISSUANCE_FAILED',
          entityType: 'Policy',
          entityId: policy.id,
          ruleCode: 'RN-22',
          payloadJson: {
            policyNumber: policy.policyNumber,
            channel,
            externalPaymentRef: payRes.externalPaymentRef ?? null,
            farmerShareKz: policy.farmerShareKz,
            error: errMsg,
          },
        });
        throw error;
      }

      const updated = await this.prisma.$transaction(async (tx) => {
        const transition = await tx.policy.updateMany({
          where: {
            id: policy.id,
            status: PolicyStatus.PENDENTE_PAGAMENTO,
          },
          data: {
            status: PolicyStatus.ACTIVA,
            issuedAt: now,
            externalIssuanceRef: issuance.externalIssuanceRef,
          },
        });

        if (transition.count !== 1) {
          throw new RuleException(
            'POLICY_ALREADY_PAID',
            'A apólice já foi paga ou não está pendente de pagamento.',
            'RN-22',
            HttpStatus.CONFLICT,
          );
        }

        const nextPolicy = await tx.policy.findUniqueOrThrow({
          where: { id: policy.id },
        });

        await this.auditService.record(tx, {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'POLICY_ISSUED',
          entityType: 'Policy',
          entityId: nextPolicy.id,
          ruleCode: 'RN-22',
          payloadJson: {
            policyNumber: nextPolicy.policyNumber,
            channel,
            externalPaymentRef: payRes.externalPaymentRef ?? null,
            externalIssuanceRef: issuance.externalIssuanceRef,
            farmerShareKz: nextPolicy.farmerShareKz,
            sponsorShareKz: nextPolicy.sponsorShareKz,
            sponsorReceivableStatus: nextPolicy.sponsorReceivableStatus,
          },
        });

        return nextPolicy;
      });

      const summaryText = `Apólice ${updated.policyNumber} activa para a sua lavra em ${policy.farm.municipality}. Capital protegido de ${updated.capitalKz} Kz na época ${updated.season}.`;
      assertPlainLanguage(summaryText);

      await this.notificationExternalPort.dispatchNotification({
        userId: updated.userId,
        policyId: updated.id,
        channel: NotificationChannel.SMS,
        phoneNumber: policy.user.phone,
        messageType: 'POLICY_ISSUED',
        summaryText,
        payloadJson: {
          policyNumber: updated.policyNumber,
          capitalKz: updated.capitalKz,
          season: updated.season,
          externalIssuanceRef: updated.externalIssuanceRef,
        },
      });

      return this.serializePolicy(updated, clockMeta.label);
    } finally {
      this.inFlightPayments.delete(policyId);
    }
  }

  async findAllForUser(userId: string) {
    const policies = await this.prisma.policy.findMany({
      where: { userId },
      include: {
        farm: {
          select: {
            id: true,
            name: true,
            province: true,
            municipality: true,
            declaredCrop: true,
          },
        },
        productVersion: {
          select: {
            id: true,
            version: true,
            settlementModel: true,
            product: {
              select: { id: true, code: true, name: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const clockMeta = await this.clockService.getClockMetadata();
    return policies.map((p) => ({
      ...this.serializePolicy(p, clockMeta.label),
      farm: p.farm,
      product: p.productVersion.product,
      settlementModel: p.productVersion.settlementModel,
    }));
  }

  async findOne(policyId: string, currentUser: AuthenticatedUser) {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        farm: true,
        productVersion: {
          include: { product: true },
        },
      },
    });
    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-22',
      });
    }
    if (currentUser.role === 'CLIENT' && policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para aceder a esta apólice.',
        rule: 'RN-AUTH',
      });
    }

    const clockMeta = await this.clockService.getClockMetadata();
    return {
      ...this.serializePolicy(policy, clockMeta.label),
      farm: {
        id: policy.farm.id,
        name: policy.farm.name,
        province: policy.farm.province,
        municipality: policy.farm.municipality,
        climateZone: policy.farm.climateZone,
        pixelId: policy.farm.pixelId,
        declaredAreaHa: policy.farm.declaredAreaHa.toString(),
        declaredCrop: policy.farm.declaredCrop,
      },
      product: {
        id: policy.productVersion.product.id,
        code: policy.productVersion.product.code,
        name: policy.productVersion.product.name,
        version: policy.productVersion.version,
        settlementModel: policy.productVersion.settlementModel,
      },
    };
  }

  async generatePdf(
    policyId: string,
    currentUser: AuthenticatedUser,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        user: true,
        farm: true,
        productVersion: {
          include: { product: true },
        },
        quote: true,
      },
    });
    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-22',
      });
    }
    if (currentUser.role === 'CLIENT' && policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para descarregar o PDF desta apólice.',
        rule: 'RN-AUTH',
      });
    }

    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const primaryWin = config.windows[0];
    const explanation = policy.quote.explanationJson as unknown as TwoLayerExplanation;
    assertPlainLanguage(explanation.summary);

    const PdfPrinter = loadPdfPrinterConstructor();
    const printer = new PdfPrinter(PDF_STANDARD_FONTS);

    const docDefinition: Record<string, unknown> = {
      defaultStyle: {
        font: 'Helvetica',
        fontSize: 10,
      },
      content: [
        {
          text: 'NOSSA SEGUROS — PROTECCAO RURAL',
          fontSize: 16,
          bold: true,
          margin: [0, 0, 0, 4],
        },
        {
          text: `Certificado Digital de Apolice: ${policy.policyNumber}`,
          fontSize: 12,
          bold: true,
          margin: [0, 0, 0, 12],
        },
        {
          text: `Estado: ${policy.status} | Campanha: ${policy.season} (${policy.campaignMode})`,
          margin: [0, 0, 0, 8],
        },
        {
          text: `Segurado: ${policy.user.name} | Documento: ${policy.user.documentId ?? 'N/D'}`,
          margin: [0, 0, 0, 4],
        },
        {
          text: `Lavra: ${policy.farm.name} — ${policy.farm.municipality}, ${policy.farm.province} (${policy.farm.declaredAreaHa.toString()} ha, ${policy.farm.declaredCrop})`,
          margin: [0, 0, 0, 8],
        },
        {
          text: `Produto: ${policy.productVersion.product.name} (v${policy.productVersion.version})`,
          margin: [0, 0, 0, 4],
        },
        {
          text: `Capital Protegido: ${policy.capitalKz} Kz | Parte do Agricultor: ${policy.farmerShareKz} Kz | Apoio Institucional: ${policy.sponsorShareKz} Kz`,
          margin: [0, 0, 0, 4],
        },
        {
          text: `Janela de Proteccao: ${primaryWin.startMonthDay} a ${primaryWin.endMonthDay} | Chuva minima para receber: ${primaryWin.triggerT} mm | Pagamento maximo: ${primaryWin.exitE} mm`,
          margin: [0, 0, 0, 10],
        },
        {
          text: 'Resumo em Linguagem Simples:',
          bold: true,
          margin: [0, 4, 0, 2],
        },
        {
          text: explanation.summary,
          margin: [0, 0, 0, 10],
        },
        {
          text: `Referencia de Emissao: ${policy.externalIssuanceRef ?? 'PENDENTE'}`,
          fontSize: 9,
        },
      ],
    };

    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const pdfDoc = printer.createPdfKitDocument(docDefinition);
      const chunks: Buffer[] = [];
      pdfDoc.on('data', (chunk: Buffer) => chunks.push(chunk));
      pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));
      pdfDoc.on('error', (err: Error) => reject(err));
      pdfDoc.end();
    });

    return {
      filename: `${policy.policyNumber}.pdf`,
      buffer,
    };
  }

  async getIndex(policyId: string, currentUser: AuthenticatedUser) {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        farm: true,
        productVersion: true,
        indexReadings: {
          orderBy: [{ dekadIndex: 'asc' }, { asOfDate: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });
    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-23',
      });
    }
    if (currentUser.role === 'CLIENT' && policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para aceder aos dados desta apólice.',
        rule: 'RN-AUTH',
      });
    }

    // RN-23: Always read frozen ProductVersion config, never later product versions
    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const primaryWin = config.windows[0];
    const latestReading =
      policy.indexReadings.length > 0
        ? policy.indexReadings[policy.indexReadings.length - 1]
        : null;

    return {
      policyId: policy.id,
      policyNumber: policy.policyNumber,
      productVersionId: policy.productVersionId,
      version: policy.productVersion.version,
      season: policy.season,
      campaignMode: policy.campaignMode,
      pixelId: policy.farm.pixelId,
      direction: primaryWin.direction,
      triggerT: primaryWin.triggerT,
      exitE: primaryWin.exitE,
      accumulatedMm: latestReading ? latestReading.accumulatedMm.toString() : '0.0',
      normalToDateMm: latestReading ? latestReading.normalToDateMm.toString() : '0.0',
      sourceCode: latestReading ? latestReading.sourceCode : 'CHIRPS_V3_FINAL',
      lastUpdatedAt: latestReading ? latestReading.asOfDate.toISOString() : null,
      readings: policy.indexReadings.map((r) => ({
        windowId: r.windowId,
        asOfDate: r.asOfDate.toISOString(),
        dekadIndex: r.dekadIndex,
        accumulatedMm: r.accumulatedMm.toString(),
        normalToDateMm: r.normalToDateMm.toString(),
        p95RemainingMm: r.p95RemainingMm ? r.p95RemainingMm.toString() : null,
        validDays: r.validDays,
        totalDays: r.totalDays,
        sourceCode: r.sourceCode,
      })),
    };
  }

  async getExplanation(policyId: string, currentUser: AuthenticatedUser) {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        quote: true,
        productVersion: true,
        farm: true,
      },
    });
    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-89',
      });
    }
    if (currentUser.role === 'CLIENT' && policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para consultar explicação desta apólice.',
        rule: 'RN-AUTH',
      });
    }

    const stored = policy.quote.explanationJson as unknown as TwoLayerExplanation | null;
    if (stored && typeof stored.summary === 'string' && stored.calculation) {
      assertPlainLanguage(stored.summary);
      return stored;
    }

    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const primaryWin = config.windows[0];
    return buildExplanation({
      mode: 'MONITORING',
      crop: config.inametParams.crop,
      regionName: config.inametParams.regionName,
      direction: primaryWin.direction,
      triggerMm: primaryWin.triggerT,
      exitMm: primaryWin.exitE,
      indemnityKz: '0',
      capitalKz: String(policy.capitalKz),
      ruleCodes: ['RN-23', 'RN-89'],
      sourceCode: 'CHIRPS_V3_FINAL',
      datasetHash: 'POLICY_QUOTE_BASELINE',
    });
  }

  async getClaims(policyId: string, currentUser: AuthenticatedUser) {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        productVersion: true,
        farm: { select: { pixelId: true } },
        quote: { select: { pricingBreakdownJson: true } },
        claims: {
          include: { paymentOrder: true },
          orderBy: { evaluatedAt: 'desc' },
        },
      },
    });
    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-51',
      });
    }
    if (currentUser.role === 'CLIENT' && policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para consultar pagamentos desta apólice.',
        rule: 'RN-AUTH',
      });
    }

    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const primaryWin = config.windows[0];

    return policy.claims.map((c) => {
      const exp = c.explanationJson as unknown as TwoLayerExplanation | null;
      const resolvedExp =
        exp && typeof exp.summary === 'string' && exp.calculation
          ? exp
          : buildExplanation({
            mode:
              c.settlementPhase === 'ADVANCE' ? 'ADVANCE' : 'FINAL_SETTLEMENT',
            crop: config.inametParams.crop,
            regionName: config.inametParams.regionName,
            direction: primaryWin.direction,
            observedMm: c.decisionRainfallMm.toString(),
            triggerMm: primaryWin.triggerT,
            exitMm: primaryWin.exitE,
            indemnityKz: String(c.indemnityKz),
            alreadyPaidKz: String(c.alreadyPaidAdvanceKz),
            netPayableKz: String(c.netPayableKz),
            capitalKz: String(policy.capitalKz),
            payoutPct: c.payoutPct.toString(),
            severityLabel: c.severityLabel,
            ruleCodes: [c.ruleCode],
            sourceCode: c.decisionSourceCode,
            datasetHash: c.receiptHash,
          });

      assertPlainLanguage(resolvedExp.summary);

      return {
        id: c.id,
        policyId: c.policyId,
        windowId: c.windowId,
        settlementPhase: c.settlementPhase,
        dekadKey: c.dekadKey,
        campaignMode: c.campaignMode,
        status: c.status,
        ruleCode: c.ruleCode,
        decisionSourceCode: c.decisionSourceCode,
        decisionRainfallMm: c.decisionRainfallMm.toString(),
        confirmationSourceCode: c.confirmationSourceCode,
        confirmationRainfallMm: c.confirmationRainfallMm
          ? c.confirmationRainfallMm.toString()
          : null,
        neighbourStationId: c.neighbourStationId ?? null,
        neighbourRainfallMm: c.neighbourRainfallMm ? c.neighbourRainfallMm.toString() : null,
        neighbourPayoutPct: c.neighbourPayoutPct ? c.neighbourPayoutPct.toString() : null,
        basisRiskQuadrant: c.basisRiskQuadrant ?? null,
        payoutPct: c.payoutPct.toString(),
        indemnityKz: c.indemnityKz,
        alreadyPaidAdvanceKz: c.alreadyPaidAdvanceKz,
        netPayableKz: c.netPayableKz,
        severityLabel: c.severityLabel,
        summary: resolvedExp.summary,
        calculation: resolvedExp.calculation,
        explanationJson: resolvedExp,
        receiptJson: c.receiptJson,
        receiptHash: c.receiptHash,
        evaluatedAt: c.evaluatedAt.toISOString(),
        paymentOrder: c.paymentOrder
          ? {
            id: c.paymentOrder.id,
            status: c.paymentOrder.status,
            amountKz: c.paymentOrder.amountKz,
            channel: c.paymentOrder.channel,
            referenceCode: c.paymentOrder.referenceCode,
            externalPaymentRef: c.paymentOrder.externalPaymentRef,
          }
          : null,
      };
    });
  }

  async createComplaint(
    currentUser: AuthenticatedUser,
    dto: CreateComplaintDto,
  ) {
    const description = dto.description.trim();
    if (description.length === 0) {
      throw new RuleException(
        'EMPTY_COMPLAINT_DESCRIPTION',
        'A descrição da reclamação não pode estar vazia.',
        'RN-83',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const policy = await this.prisma.policy.findUnique({
      where: { id: dto.policyId },
      include: {
        user: true,
        farm: { select: { name: true, province: true, municipality: true, pixelId: true } },
        claims: {
          orderBy: { evaluatedAt: 'desc' },
          take: 3,
          select: {
            id: true,
            windowId: true,
            settlementPhase: true,
            status: true,
            decisionSourceCode: true,
            decisionRainfallMm: true,
            confirmationSourceCode: true,
            confirmationRainfallMm: true,
            indemnityKz: true,
            netPayableKz: true,
            evaluatedAt: true,
          },
        },
        paymentOrders: {
          orderBy: { createdAt: 'desc' },
          take: 3,
          select: { id: true, amountKz: true, status: true, attemptCount: true, lastError: true, createdAt: true },
        },
      },
    });
    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-83',
      });
    }
    if (policy.userId !== currentUser.id) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_POLICY_ACCESS',
        message: 'Sem permissão para abrir reclamação nesta apólice.',
        rule: 'RN-AUTH',
      });
    }

    const now = await this.clockService.now();

    const exceptionCase = await this.prisma.$transaction(async (tx) => {
      const created = await tx.exceptionCase.create({
        data: {
          policyId: policy.id,
          reason: ExceptionReason.RECLAMACAO,
          status: ExceptionStatus.ABERTA,
          evidenceJson: {
            description,
            topic: dto.topic ?? 'OUTRO',
            submittedAt: now.toISOString(),
            campaignMode: policy.campaignMode,
            policyNumber: policy.policyNumber,
            // Contexto juntado no momento da reclamação: o Operador responde sem ir procurar à mão.
            context: {
              policyStatus: policy.status,
              season: policy.season,
              capitalKz: policy.capitalKz,
              farm: policy.farm,
              recentClaims: policy.claims.map((c) => ({
                ...c,
                decisionRainfallMm: c.decisionRainfallMm.toFixed(1),
                confirmationRainfallMm: c.confirmationRainfallMm?.toFixed(1) ?? null,
                evaluatedAt: c.evaluatedAt.toISOString(),
              })),
              recentPayments: policy.paymentOrders.map((p) => ({
                ...p,
                createdAt: p.createdAt.toISOString(),
              })),
            },
          } as Prisma.InputJsonValue,
        },
      });

      await this.auditService.record(tx, {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'COMPLAINT_OPENED',
        entityType: 'ExceptionCase',
        entityId: created.id,
        ruleCode: 'RN-83',
        payloadJson: {
          policyId: policy.id,
          policyNumber: policy.policyNumber,
          reason: ExceptionReason.RECLAMACAO,
          topic: dto.topic ?? 'OUTRO',
        },
      });

      return created;
    });

    const summaryText = `Recebemos a sua reclamação sobre a apólice ${policy.policyNumber}. A nossa equipa vai analisar o pedido.`;
    assertPlainLanguage(summaryText);

    await this.notificationExternalPort.dispatchNotification({
      userId: policy.userId,
      policyId: policy.id,
      channel: NotificationChannel.IN_APP,
      phoneNumber: policy.user.phone,
      messageType: 'COMPLAINT_OPENED',
      summaryText,
      payloadJson: {
        exceptionCaseId: exceptionCase.id,
        policyNumber: policy.policyNumber,
      },
    });

    return {
      id: exceptionCase.id,
      policyId: exceptionCase.policyId,
      reason: exceptionCase.reason,
      status: exceptionCase.status,
      evidenceJson: exceptionCase.evidenceJson,
      createdAt: exceptionCase.createdAt.toISOString(),
    };
  }

  async cooperativeEnroll(
    currentUser: AuthenticatedUser,
    dto: CooperativeEnrollDto,
  ) {
    assertPlainLanguage(dto.cooperativeName);

    const seenFarmIds = new Set<string>();
    for (const member of dto.members) {
      if (seenFarmIds.has(member.farmId)) {
        throw new RuleException(
          'DUPLICATE_FARM_IN_BATCH',
          'Quinta repetida na inscrição em lote da cooperativa.',
          'RN-05',
          HttpStatus.CONFLICT,
        );
      }
      seenFarmIds.add(member.farmId);
    }

    const clockMeta = await this.clockService.getClockMetadata();
    const now = await this.clockService.now();
    const campaignMode = clockMeta.replayActive
      ? CampaignMode.REPLAY
      : CampaignMode.PRODUCTION;
    const season = resolveCampaignSeason(
      now,
      clockMeta.replayActive,
      clockMeta.replaySeason,
    );

    const preparedMembers: Array<{
      farm: Prisma.FarmGetPayload<{ include: { owner: true } }>;
      productVersion: Prisma.ProductVersionGetPayload<{
        include: { product: true };
      }>;
      config: ProductSchemaConfig;
      primaryWin: ProductSchemaConfig['windows'][number];
      pricing: ReturnType<typeof calculatePremium>;
      explanation: TwoLayerExplanation;
      expiresAt: Date;
      policyId: string;
    }> = [];

    for (const member of dto.members) {
      const farm = await this.prisma.farm.findUnique({
        where: { id: member.farmId },
        include: { owner: true },
      });
      if (!farm) {
        throw new NotFoundException({
          code: 'FARM_NOT_FOUND',
          message: `Lavra ${member.farmId} não encontrada.`,
          rule: 'RN-25',
        });
      }
      assertPlainLanguage(farm.name);

      let productVersion = null;
      if (dto.productVersionId) {
        productVersion = await this.prisma.productVersion.findUnique({
          where: { id: dto.productVersionId },
          include: { product: true },
        });
        if (!productVersion) {
          throw new NotFoundException({
            code: 'PRODUCT_VERSION_NOT_FOUND',
            message: 'Versão de produto não encontrada.',
            rule: 'RN-08',
          });
        }
        if (
          productVersion.status !== ProductVersionStatus.PUBLISHED ||
          !productVersion.product.active
        ) {
          throw new RuleException(
            'PRODUCT_NOT_PUBLISHED',
            'Apenas versões publicadas de produtos activos podem ser usadas.',
            'RN-08',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
      } else {
        const candidates = await this.prisma.productVersion.findMany({
          where: {
            status: ProductVersionStatus.PUBLISHED,
            product: { active: true },
          },
          include: { product: true },
          orderBy: [{ product: { isPilot: 'desc' } }, { version: 'desc' }],
        });
        productVersion =
          candidates.find(
            (pv) =>
              this.climateData.doesProductCoverLocation(
                pv.configJson as unknown as ProductSchemaConfig,
                farm.province,
                farm.municipality,
                farm.climateZone,
                farm.pixelId,
              ) &&
              this.climateData.doesCropMatch(
                farm.declaredCrop,
                (pv.configJson as unknown as ProductSchemaConfig).inametParams
                  ?.crop ?? '',
              ),
          ) ?? null;
      }

      if (!productVersion) {
        throw new RuleException(
          'REGION_NOT_COVERED',
          `Nenhum produto elegível para a lavra ${farm.id}.`,
          'RN-02',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const rawConfig = productVersion.configJson as unknown as ProductSchemaConfig;

      // RN-02: Region compatibility (enforced even when dto.productVersionId is provided)
      if (
        !this.climateData.doesProductCoverLocation(
          rawConfig,
          farm.province,
          farm.municipality,
          farm.climateZone,
          farm.pixelId,
        )
      ) {
        throw new RuleException(
          'REGION_NOT_COVERED',
          'A região da lavra não é coberta pelo produto seleccionado.',
          'RN-02',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      // Anexo A.5: limites em mm da estação de referência da lavra.
      const config = this.climateData.resolveProductConfig(rawConfig, farm.pixelId);

      // RN-03: Crop compatibility (enforced even when dto.productVersionId is provided)
      if (
        !this.climateData.doesCropMatch(
          farm.declaredCrop,
          config.inametParams?.crop ?? '',
        )
      ) {
        throw new RuleException(
          'CROP_MISMATCH',
          `A cultura da lavra ("${farm.declaredCrop}") não corresponde à cultura coberta pelo produto ("${config.inametParams?.crop}").`,
          'RN-03',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const subWin = computeSubscriptionWindowTimestamps(
        now,
        config.subscriptionStartMonthDay,
        config.subscriptionEndMonthDay,
      );
      if (
        now.getTime() < subWin.startMs ||
        now.getTime() > subWin.endMs
      ) {
        throw new RuleException(
          'SUBSCRIPTION_WINDOW_CLOSED',
          subscriptionStatus(
            now,
            config.subscriptionStartMonthDay,
            config.subscriptionEndMonthDay,
            config.inametParams?.crop ?? '',
          ).message,
          'RN-04',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      // RN-05: Duplicate active policy check
      const existingActive = await this.prisma.policy.findFirst({
        where: {
          farmId: farm.id,
          productVersionId: productVersion.id,
          season,
          campaignMode,
          status: { not: PolicyStatus.CANCELADA },
        },
        select: { id: true },
      });
      if (existingActive) {
        throw new RuleException(
          'DUPLICATE_ACTIVE_POLICY',
          'Já existe uma apólice activa para esta lavra, produto e campanha.',
          'RN-05',
          HttpStatus.CONFLICT,
        );
      }

      const series = this.climateData.getSeasonSeriesForQuote(
        farm.pixelId,
        farm.province,
        productVersion.product.code,
        config,
      );
      const historicalPayouts = historicalPayoutPcts(config, series);

      const pricing = calculatePremium(
        config,
        historicalPayouts,
        new Decimal(String(member.capitalKz)).toString(),
        undefined,
        { seriesFilledBySatellite: seriesFilledBySatellite(series) },
      );
      // R18: acima da taxa comercial máxima não se emite.
      if (!pricing.sellable) {
        throw new RuleException(
          'TAXA_ACIMA_DO_MAXIMO',
          pricing.breakdown?.blockedReason ??
            'Taxa comercial acima do máximo permitido: o produto não se vende nestas condições.',
          'R18',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      const primaryWin = config.windows[0];
      const explanation = buildExplanation({
        mode: 'QUOTE',
        crop: config.inametParams.crop,
        regionName: config.inametParams.regionName,
        direction: primaryWin.direction,
        triggerMm: primaryWin.triggerT,
        exitMm: primaryWin.exitE,
        excessTriggerMm: primaryWin.excessTriggerT,
        excessExitMm: primaryWin.excessExitE,
        indemnityKz: '0',
        capitalKz: pricing.capitalKz,
        historicalTriggerCount: pricing.historicalTriggerCount,
        historicalTotalYears: pricing.historicalTotalYears,
        totalPremiumKz: pricing.totalPremiumKz,
        farmerShareKz: pricing.farmerShareKz,
        sponsorShareKz: pricing.sponsorShareKz,
        ruleCodes: ['RN-25', 'RN-60', 'RN-62'],
        sourceCode: series.sourceCode,
        datasetHash: series.datasetHash,
      });

      const sevenDaysLater = await this.clockService.nowPlusMs(7 * 86_400_000);
      const expiresAt =
        now.getTime() <= subWin.endMs && sevenDaysLater.getTime() > subWin.endMs
          ? await this.clockService.nowPlusMs(subWin.endMs - now.getTime())
          : sevenDaysLater;

      preparedMembers.push({
        farm,
        productVersion,
        config,
        primaryWin,
        pricing,
        explanation,
        expiresAt,
        policyId: randomUUID(),
      });
    }

    let createdBatch: Array<{
      policy: Policy;
      prepared: (typeof preparedMembers)[number];
    }>;

    try {
      createdBatch = await this.prisma.$transaction(async (tx) => {
        const { prefix, nextSeq } = await this.generateNextPolicySequence(
          tx,
          now.getUTCFullYear(),
        );
        const batchRecords: Array<{
          policy: Policy;
          prepared: (typeof preparedMembers)[number];
        }> = [];

        for (let idx = 0; idx < preparedMembers.length; idx += 1) {
          const item = preparedMembers[idx];
          const quote = await tx.quote.create({
            data: {
              userId: item.farm.ownerId,
              farmId: item.farm.id,
              productVersionId: item.productVersion.id,
              campaignMode,
              season,
              capitalKz: Number(item.pricing.capitalKz),
              pureRatePct: item.pricing.pureRatePct,
              commercialRatePct: item.pricing.commercialRatePct,
              finalRatePct: item.pricing.finalRatePct,
              totalPremiumKz: Number(item.pricing.totalPremiumKz),
              sponsorShareKz: Number(item.pricing.sponsorShareKz),
              farmerShareKz: Number(item.pricing.farmerShareKz),
              subsidyPct: item.pricing.subsidyPct,
              triggerT: item.primaryWin.triggerT,
              exitE: item.primaryWin.exitE,
              historicalTriggerCount: item.pricing.historicalTriggerCount,
              historicalTotalYears: item.pricing.historicalTotalYears,
              severityTableJson: item.pricing.severityTable.map((row) => ({
                ...row,
                payoutKz: row.indemnityKz,
              })) as unknown as Prisma.InputJsonValue,
              explanationJson:
                item.explanation as unknown as Prisma.InputJsonValue,
              ...(item.pricing.breakdown
                ? {
                    pricingBreakdownJson:
                      item.pricing.breakdown as unknown as Prisma.InputJsonValue,
                  }
                : {}),
              expiresAt: item.expiresAt,
              status: QuoteStatus.ACCEPTED,
            },
          });

          const policyNumber = `${prefix}${String(nextSeq + idx).padStart(6, '0')}`;

          const createdPolicy = await tx.policy.create({
            data: {
              id: item.policyId,
              policyNumber,
              userId: item.farm.ownerId,
              farmId: item.farm.id,
              productVersionId: item.productVersion.id,
              quoteId: quote.id,
              campaignMode,
              season,
              status: PolicyStatus.ACTIVA,
              capitalKz: Number(item.pricing.capitalKz),
              farmerShareKz: Number(item.pricing.farmerShareKz),
              sponsorShareKz: Number(item.pricing.sponsorShareKz),
              sponsorReceivableStatus:
                Number(item.pricing.sponsorShareKz) > 0
                  ? SponsorReceivableStatus.A_RECEBER
                  : SponsorReceivableStatus.NAO_APLICAVEL,
              acceptedAt: now,
              acceptedTermsVersion: `v${item.productVersion.version}.0`,
              issuedAt: now,
              externalIssuanceRef: null,
            },
          });

          await this.auditService.record(tx, {
            actorId: currentUser.id,
            actorRole: currentUser.role,
            action: 'COOPERATIVE_POLICY_ISSUED',
            entityType: 'Policy',
            entityId: createdPolicy.id,
            ruleCode: 'RN-25',
            payloadJson: {
              cooperativeName: dto.cooperativeName,
              memberUserId: item.farm.ownerId,
              policyNumber: createdPolicy.policyNumber,
              season,
            },
          });

          batchRecords.push({ policy: createdPolicy, prepared: item });
        }

        return batchRecords;
      });
    } catch (error: unknown) {
      const errorCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (errorCode === 'P2002') {
        throw new RuleException(
          'DUPLICATE_ACTIVE_POLICY',
          'Já existe uma apólice activa para esta lavra, produto e campanha.',
          'RN-05',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }

    const results = [];
    for (const { policy, prepared } of createdBatch) {
      let finalizedPolicy = policy;
      let externalIssuanceRef: string | null = policy.externalIssuanceRef ?? null;

      try {
        const issuance = await this.issuanceExternalPort.registerPolicyIssuance({
          policyId: policy.id,
          policyNumber: policy.policyNumber,
          productCode: prepared.productVersion.product.code,
          productVersion: prepared.productVersion.version,
          capitalKz: Number(prepared.pricing.capitalKz),
          season,
        });

        finalizedPolicy = await this.prisma.policy.update({
          where: { id: policy.id },
          data: { externalIssuanceRef: issuance.externalIssuanceRef },
        });
        externalIssuanceRef = issuance.externalIssuanceRef;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await this.auditService.record(this.prisma, {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'POLICY_ISSUANCE_FAILED',
          entityType: 'Policy',
          entityId: policy.id,
          ruleCode: 'RN-25',
          payloadJson: {
            policyNumber: policy.policyNumber,
            cooperativeName: dto.cooperativeName,
            error: errMsg,
          },
        });
        results.push(this.serializePolicy(policy, clockMeta.label));
        continue;
      }

      const summaryText = `Apólice individual ${finalizedPolicy.policyNumber} emitida via cooperativa ${dto.cooperativeName}. Capital protegido de ${finalizedPolicy.capitalKz} Kz para ${prepared.farm.name}.`;
      assertPlainLanguage(summaryText);

      try {
        await this.notificationExternalPort.dispatchNotification({
          userId: prepared.farm.ownerId,
          policyId: finalizedPolicy.id,
          channel: NotificationChannel.SMS,
          phoneNumber: prepared.farm.owner.phone,
          messageType: 'POLICY_ISSUED',
          summaryText,
          payloadJson: {
            cooperativeName: dto.cooperativeName,
            policyNumber: finalizedPolicy.policyNumber,
            externalIssuanceRef,
          },
        });
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await this.auditService.record(this.prisma, {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'NOTIFICATION_DISPATCH_FAILED',
          entityType: 'Policy',
          entityId: finalizedPolicy.id,
          ruleCode: 'RN-73',
          payloadJson: {
            policyNumber: finalizedPolicy.policyNumber,
            userId: prepared.farm.ownerId,
            error: errMsg,
          },
        });
      }

      results.push(this.serializePolicy(finalizedPolicy, clockMeta.label));
    }

    return results;
  }

  async assertCancellationAllowed(policyId: string): Promise<void> {
    const policy = await this.prisma.policy.findUnique({
      where: { id: policyId },
      include: {
        productVersion: true,
        farm: { select: { pixelId: true } },
        quote: { select: { pricingBreakdownJson: true } },
      },
    });
    if (!policy) {
      throw new NotFoundException({
        code: 'POLICY_NOT_FOUND',
        message: 'Apólice não encontrada.',
        rule: 'RN-24',
      });
    }
    const now = await this.clockService.now();
    const config = this.climateData.resolveForContract(
      policy.productVersion.configJson as unknown as ProductSchemaConfig,
      policy,
    );
    const startMd = config.windows[0]?.startMonthDay ?? '12-01';
    const [startM, startD] = startMd.split('-').map(Number);
    const seasonStartYear = Number.parseInt(policy.season.split('/')[0], 10);
    const coverageStartMs = Date.UTC(
      Number.isFinite(seasonStartYear) ? seasonStartYear : now.getUTCFullYear(),
      startM - 1,
      startD,
      0,
      0,
      0,
      0,
    );
    if (now.getTime() >= coverageStartMs) {
      throw new RuleException(
        'CANCELLATION_WINDOW_CLOSED',
        'Não é possível cancelar a apólice após o início do período de cobertura (RN-24).',
        'RN-24',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }
}

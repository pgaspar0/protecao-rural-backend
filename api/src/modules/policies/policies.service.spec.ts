import { ConfigService } from '@nestjs/config';
import {
  CampaignMode,
  PaymentChannel,
  PaymentOrderStatus,
  PolicyStatus,
  QuoteStatus,
  SponsorReceivableStatus,
  UserRole,
} from '@prisma/client';
import { AngolaClimateDataService } from '../farms/angola-climate-data.service';
import { PoliciesService } from './policies.service';

describe('PoliciesService', () => {
  const clientUser = {
    id: 'client-1',
    role: UserRole.CLIENT,
    name: 'Dona Esperança',
  };

  const productAConfig = {
    productCode: 'CS-MILHO',
    version: 1,
    inametParams: {
      regionName: 'Cuanza Sul (Cela, Amboim, Mussende)',
      climateZoneCode: 'R5',
      crop: 'Milho',
    },
    settlementModel: 'PARAMETRIC_AUTOMATIC',
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '50000',
    maxCapitalKz: '100000',
    loadingPct: '30',
    minRatePct: '5',
    maxRatePct: '20',
    defaultSubsidyPct: '60',
    windows: [
      {
        windowId: 'JANELA_UNICA',
        label: 'Dez-Mar',
        startMonthDay: '12-01',
        endMonthDay: '03-31',
        weightPct: '100',
        direction: 'SECA',
        triggerT: '310.0',
        exitE: '185.0',
        curveMode: 'LINEAR',
        breakpoints: [
          { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      },
    ],
  };

  function makeDeps(nowIso = '2026-10-15T10:00:00.000Z') {
    const nowDate = new Date(nowIso);
    const climateData = new AngolaClimateDataService({
      get: jest.fn().mockReturnValue('/non-existent'),
    } as unknown as ConfigService);

    const prisma: any = {
      farm: {
        findUnique: jest.fn(),
      },
      productVersion: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      quote: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      policy: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      exceptionCase: {
        create: jest.fn(),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };

    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };
    const clockService: any = {
      now: jest.fn().mockResolvedValue(nowDate),
      nowPlusMs: jest.fn(async (ms: number) => new Date(nowDate.getTime() + ms)),
      isSimulated: jest.fn().mockResolvedValue(true),
      getClockMetadata: jest.fn().mockResolvedValue({
        now: nowIso,
        mode: 'SIMULATED',
        label: 'SIMULADO',
        isSimulated: true,
        replaySeason: null,
        replayActive: false,
      }),
    };
    const issuanceExternalPort: any = {
      registerPolicyIssuance: jest.fn().mockResolvedValue({
        externalIssuanceRef: 'NOSSA-SIM-ISS-NS-PAR-2026-000001-1234',
        issuedAtIso: nowIso,
        provider: 'LOCAL_SIMULATED',
      }),
    };
    const notificationExternalPort: any = {
      dispatchNotification: jest.fn().mockResolvedValue({
        notificationId: 'notif-1',
        status: 'SIMULATED',
        dispatchedAtIso: nowIso,
      }),
    };
    const paymentExternalPort: any = {
      submitPaymentOrder: jest.fn().mockResolvedValue({
        status: PaymentOrderStatus.CONFIRMADO,
        externalPaymentRef: 'NOSSA-SIM-PAY-123',
        processedAtIso: nowIso,
      }),
    };

    const service = new PoliciesService(
      prisma,
      auditService,
      clockService,
      climateData,
      issuanceExternalPort,
      notificationExternalPort,
      paymentExternalPort,
    );

    return {
      service,
      prisma,
      auditService,
      clockService,
      issuanceExternalPort,
      notificationExternalPort,
      paymentExternalPort,
    };
  }

  it('checks RN-04 (subscription window) BEFORE RN-12 (expiry) on quote acceptance', async () => {
    // Quote created 2026-10-30, expiresAt 2026-10-31; clock moves to 2026-11-01 (both expired & outside window)
    const { service, prisma } = makeDeps('2026-11-01T00:00:00.000Z');
    prisma.quote.findUnique.mockResolvedValue({
      id: 'quote-1',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      status: QuoteStatus.ACTIVE,
      expiresAt: new Date('2026-10-31T23:59:59.999Z'),
      policy: null,
      productVersion: { configJson: productAConfig, product: { code: 'CS-MILHO' } },
    });

    await expect(
      service.acceptQuote(clientUser, 'quote-1', { acceptedTermsVersion: 'v1.0', acceptBasisRisk: true }),
    ).rejects.toMatchObject({ rule: 'RN-04' });
  });

  it('rejects expired quote inside subscription window with RN-12 and duplicate policy with RN-05', async () => {
    const { service, prisma } = makeDeps('2026-10-09T10:00:00.000Z');
    prisma.quote.findUnique.mockResolvedValueOnce({
      id: 'quote-exp',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: QuoteStatus.ACTIVE,
      expiresAt: new Date('2026-10-08T10:00:00.000Z'),
      policy: null,
      productVersion: { configJson: productAConfig, product: { code: 'CS-MILHO' } },
    });

    await expect(
      service.acceptQuote(clientUser, 'quote-exp', { acceptedTermsVersion: 'v1.0', acceptBasisRisk: true }),
    ).rejects.toMatchObject({ rule: 'RN-12' });

    prisma.quote.findUnique.mockResolvedValueOnce({
      id: 'quote-dup',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: QuoteStatus.ACTIVE,
      expiresAt: new Date('2026-10-16T10:00:00.000Z'),
      policy: null,
      productVersion: { configJson: productAConfig, product: { code: 'CS-MILHO' } },
    });
    prisma.policy.findFirst.mockResolvedValueOnce({ id: 'existing-policy' });

    await expect(
      service.acceptQuote(clientUser, 'quote-dup', { acceptedTermsVersion: 'v1.0', acceptBasisRisk: true }),
    ).rejects.toMatchObject({ rule: 'RN-05' });
  });

  it('accepts quote into PENDENTE_PAGAMENTO and issues ACTIVA NS-PAR-2026-000001 on premium payment', async () => {
    const { service, prisma, notificationExternalPort } = makeDeps('2026-10-15T10:00:00.000Z');
    const nowDate = new Date('2026-10-15T10:00:00.000Z');

    prisma.quote.findUnique.mockResolvedValue({
      id: 'quote-1',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      status: QuoteStatus.ACTIVE,
      expiresAt: new Date('2026-10-22T10:00:00.000Z'),
      policy: null,
      productVersion: { configJson: productAConfig, product: { code: 'CS-MILHO' } },
    });
    prisma.policy.findFirst
      .mockResolvedValueOnce(null) // RN-05 check
      .mockResolvedValueOnce(null); // sequence query
    prisma.policy.create.mockImplementation(async ({ data }: any) => ({
      id: 'policy-1',
      ...data,
      issuedAt: null,
      externalIssuanceRef: null,
      createdAt: nowDate,
      updatedAt: nowDate,
    }));

    await expect(
      service.acceptQuote(clientUser, 'quote-1', { acceptedTermsVersion: 'v1.0', acceptBasisRisk: false }),
    ).rejects.toMatchObject({ code: 'BASIS_RISK_NOT_ACCEPTED', rule: 'RN-20' });

    const pending = await service.acceptQuote(clientUser, 'quote-1', {
      acceptedTermsVersion: 'v1.0',
      acceptBasisRisk: true,
    });
    expect(pending.status).toBe(PolicyStatus.PENDENTE_PAGAMENTO);
    expect(pending.policyNumber).toBe('NS-PAR-2026-000001');
    expect(pending.sponsorReceivableStatus).toBe(SponsorReceivableStatus.A_RECEBER);

    prisma.policy.findUnique.mockResolvedValue({
      id: 'policy-1',
      policyNumber: 'NS-PAR-2026-000001',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      quoteId: 'quote-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: PolicyStatus.PENDENTE_PAGAMENTO,
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
      acceptedAt: nowDate,
      acceptedTermsVersion: 'v1.0',
      user: { id: 'client-1', phone: '+244923000111' },
      farm: { id: 'farm-1', municipality: 'Cela' },
      productVersion: { version: 1, product: { code: 'CS-MILHO' } },
    });
    prisma.policy.updateMany.mockResolvedValue({ count: 1 });
    prisma.policy.findUniqueOrThrow.mockResolvedValue({
      id: 'policy-1',
      policyNumber: 'NS-PAR-2026-000001',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      quoteId: 'quote-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: PolicyStatus.ACTIVA,
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
      acceptedAt: nowDate,
      acceptedTermsVersion: 'v1.0',
      issuedAt: nowDate,
      externalIssuanceRef: 'NOSSA-SIM-ISS-NS-PAR-2026-000001-1234',
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    const active = await service.payPremium(clientUser, 'policy-1', {
      channel: PaymentChannel.SIMULATED_PAY,
    });
    expect(active.status).toBe(PolicyStatus.ACTIVA);
    expect(active.simulationLabel).toBe('SIMULADO');
    expect(active.externalIssuanceRef).toContain('NOSSA-SIM-ISS-NS-PAR-2026-000001');
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledTimes(1);
  });

  it('prevents concurrent double-payment in payPremium via in-flight guard and atomic updateMany (RN-22)', async () => {
    const {
      service,
      prisma,
      auditService,
      paymentExternalPort,
      issuanceExternalPort,
      notificationExternalPort,
    } = makeDeps('2026-10-15T10:00:00.000Z');
    const nowDate = new Date('2026-10-15T10:00:00.000Z');
    let currentStatus: PolicyStatus = PolicyStatus.PENDENTE_PAGAMENTO;

    prisma.policy.findUnique.mockImplementation(async () => ({
      id: 'policy-race',
      policyNumber: 'NS-PAR-2026-000099',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      quoteId: 'quote-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: currentStatus,
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
      acceptedAt: nowDate,
      acceptedTermsVersion: 'v1.0',
      user: { id: 'client-1', phone: '+244923000111' },
      farm: { id: 'farm-1', municipality: 'Cela' },
      productVersion: { version: 1, product: { code: 'CS-MILHO' } },
    }));

    prisma.policy.updateMany.mockImplementation(async ({ where, data }: any) => {
      if (currentStatus === where.status) {
        currentStatus = data.status;
        return { count: 1 };
      }
      return { count: 0 };
    });

    prisma.policy.findUniqueOrThrow.mockImplementation(async () => ({
      id: 'policy-race',
      policyNumber: 'NS-PAR-2026-000099',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      quoteId: 'quote-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: PolicyStatus.ACTIVA,
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
      acceptedAt: nowDate,
      acceptedTermsVersion: 'v1.0',
      issuedAt: nowDate,
      externalIssuanceRef: 'NOSSA-SIM-ISS-NS-PAR-2026-000001-1234',
      createdAt: nowDate,
      updatedAt: nowDate,
    }));

    const [first, second] = await Promise.allSettled([
      service.payPremium(clientUser, 'policy-race', { channel: PaymentChannel.SIMULATED_PAY }),
      service.payPremium(clientUser, 'policy-race', { channel: PaymentChannel.SIMULATED_PAY }),
    ]);

    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    if (second.status === 'rejected') {
      expect(second.reason).toMatchObject({
        code: 'POLICY_ALREADY_PAID',
        rule: 'RN-22',
        status: 409,
      });
    }
    expect(paymentExternalPort.submitPaymentOrder).toHaveBeenCalledTimes(1);
    expect(issuanceExternalPort.registerPolicyIssuance).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledTimes(1);
  });

  it('records POLICY_ISSUANCE_FAILED audit and releases in-flight lock when issuanceExternalPort throws', async () => {
    const {
      service,
      prisma,
      auditService,
      issuanceExternalPort,
    } = makeDeps('2026-10-15T10:00:00.000Z');
    const nowDate = new Date('2026-10-15T10:00:00.000Z');

    prisma.policy.findUnique.mockResolvedValue({
      id: 'policy-iss-fail',
      policyNumber: 'NS-PAR-2026-000100',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      quoteId: 'quote-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: PolicyStatus.PENDENTE_PAGAMENTO,
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
      acceptedAt: nowDate,
      acceptedTermsVersion: 'v1.0',
      user: { id: 'client-1', phone: '+244923000111' },
      farm: { id: 'farm-1', municipality: 'Cela' },
      productVersion: { version: 1, product: { code: 'CS-MILHO' } },
    });
    issuanceExternalPort.registerPolicyIssuance.mockRejectedValueOnce(
      new Error('Issuance gateway timeout'),
    );

    await expect(
      service.payPremium(clientUser, 'policy-iss-fail', {
        channel: PaymentChannel.SIMULATED_PAY,
      }),
    ).rejects.toThrow('Issuance gateway timeout');

    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        action: 'POLICY_ISSUANCE_FAILED',
        entityType: 'Policy',
        entityId: 'policy-iss-fail',
        ruleCode: 'RN-22',
      }),
    );

    // Lock was released in finally; subsequent retry proceeds instead of throwing 409
    prisma.policy.updateMany.mockResolvedValue({ count: 1 });
    prisma.policy.findUniqueOrThrow.mockResolvedValue({
      id: 'policy-iss-fail',
      policyNumber: 'NS-PAR-2026-000100',
      userId: 'client-1',
      farmId: 'farm-1',
      productVersionId: 'pv-1',
      quoteId: 'quote-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: PolicyStatus.ACTIVA,
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
      acceptedAt: nowDate,
      acceptedTermsVersion: 'v1.0',
      issuedAt: nowDate,
      externalIssuanceRef: 'NOSSA-SIM-ISS-NS-PAR-2026-000100-1234',
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    const retried = await service.payPremium(clientUser, 'policy-iss-fail', {
      channel: PaymentChannel.SIMULATED_PAY,
    });
    expect(retried.status).toBe(PolicyStatus.ACTIVA);
  });

  it('enforces RN-83 on empty complaint description and creates RECLAMACAO case', async () => {
    const { service, prisma } = makeDeps('2026-10-15T10:00:00.000Z');
    await expect(
      service.createComplaint(clientUser, { policyId: 'policy-1', description: '   ' }),
    ).rejects.toMatchObject({ rule: 'RN-83' });

    prisma.policy.findUnique.mockResolvedValue({
      id: 'policy-1',
      policyNumber: 'NS-PAR-2026-000001',
      userId: 'client-1',
      campaignMode: CampaignMode.PRODUCTION,
      status: 'ACTIVA',
      season: '2026/27',
      capitalKz: 100000,
      user: { id: 'client-1', phone: '+244923000111' },
      farm: { name: 'Lavra 1', province: 'Cuanza Sul', municipality: 'Gabela', pixelId: 'AO-CS-GABELA' },
      claims: [
        {
          id: 'claim-1',
          windowId: 'W1',
          settlementPhase: 'FINAL_SETTLEMENT',
          status: 'APROVADO',
          decisionSourceCode: 'CHIRPS_V3_FINAL',
          decisionRainfallMm: { toFixed: () => '365.5' },
          confirmationSourceCode: 'ERA5_LAND',
          confirmationRainfallMm: null,
          indemnityKz: 250000,
          netPayableKz: 250000,
          evaluatedAt: new Date('2027-04-10T10:00:00.000Z'),
        },
      ],
      paymentOrders: [],
    });
    prisma.exceptionCase.create.mockResolvedValue({
      id: 'exc-1',
      policyId: 'policy-1',
      reason: 'RECLAMACAO',
      status: 'ABERTA',
      evidenceJson: { description: 'Perdi a colheita' },
      createdAt: new Date('2026-10-15T10:00:00.000Z'),
    });

    const created = await service.createComplaint(clientUser, {
      policyId: 'policy-1',
      description: 'Perdi a colheita',
      topic: 'PAGAMENTO',
    });
    expect(created.reason).toBe('RECLAMACAO');
    // O contexto vai junto com a reclamação: o Operador não precisa de ir procurar.
    const evidence = prisma.exceptionCase.create.mock.calls[0][0].data.evidenceJson;
    expect(evidence.topic).toBe('PAGAMENTO');
    expect(evidence.context.farm.municipality).toBe('Gabela');
    expect(evidence.context.recentClaims[0]).toEqual(
      expect.objectContaining({ decisionRainfallMm: '365.5', netPayableKz: 250000 }),
    );
  });

  it('reads frozen productVersion for /index (RN-23) and blocks cancellation after Dec 1 (RN-24)', async () => {
    const { service, prisma } = makeDeps('2026-12-02T10:00:00.000Z');
    prisma.policy.findUnique.mockResolvedValue({
      id: 'policy-1',
      policyNumber: 'NS-PAR-2026-000001',
      userId: 'client-1',
      productVersionId: 'pv-frozen-v1',
      season: '2026/27',
      campaignMode: CampaignMode.PRODUCTION,
      farm: { pixelId: 'AO-CSU-CELA-EEAC' },
      productVersion: { version: 1, configJson: productAConfig },
      indexReadings: [],
    });

    const indexRes = await service.getIndex('policy-1', clientUser);
    expect(indexRes.triggerT).toBe('310.0');
    expect(indexRes.productVersionId).toBe('pv-frozen-v1');

    await expect(service.assertCancellationAllowed('policy-1')).rejects.toMatchObject({
      rule: 'RN-24',
    });
  });

  it('generates binary PDF starting with %PDF-1. via pdfmake', async () => {
    const { service, prisma } = makeDeps('2026-10-15T10:00:00.000Z');
    prisma.policy.findUnique.mockResolvedValue({
      id: 'policy-1',
      policyNumber: 'NS-PAR-2026-000001',
      userId: 'client-1',
      status: PolicyStatus.ACTIVA,
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      capitalKz: 100000,
      farmerShareKz: 5160,
      sponsorShareKz: 7740,
      externalIssuanceRef: 'NOSSA-SIM-ISS-001',
      user: { name: 'Dona Esperança', documentId: '004512345CN041' },
      farm: {
        name: 'Lavra Cela',
        municipality: 'Cela',
        province: 'Cuanza Sul',
        declaredAreaHa: '1.50',
        declaredCrop: 'milho',
      },
      productVersion: {
        version: 1,
        configJson: productAConfig,
        product: { name: 'Seguro Paramétrico de Seca — Milho Cuanza Sul' },
      },
      quote: {
        explanationJson: {
          summary: 'Protecção para a sua lavra de Milho contra a seca: se na época chover menos de 310 mm, recebe dinheiro.',
          calculation: { rules: ['RN-10'] },
        },
      },
    });

    const pdf = await service.generatePdf('policy-1', clientUser);
    expect(pdf.filename).toBe('NS-PAR-2026-000001.pdf');
    expect(Buffer.isBuffer(pdf.buffer)).toBe(true);
    expect(pdf.buffer.subarray(0, 7).toString('ascii').startsWith('%PDF-1.')).toBe(true);
  });

  it('hardens cooperativeEnroll for RN-02, RN-03, RN-05 (pre-check & P2002), and passes policy.id to issuance', async () => {
    const managerUser = { id: 'mgr-1', role: UserRole.MANAGER, name: 'Gestor' };
    const { service, prisma, issuanceExternalPort, notificationExternalPort } = makeDeps(
      '2026-10-15T10:00:00.000Z',
    );
    const nowDate = new Date('2026-10-15T10:00:00.000Z');

    prisma.productVersion.findUnique.mockResolvedValue({
      id: 'pv-prod-a',
      version: 1,
      status: 'PUBLISHED',
      configJson: productAConfig,
      product: { id: 'prod-a', code: 'CS-MILHO', active: true },
    });

    // 1. RN-02 mismatch even when productVersionId is explicitly provided
    prisma.farm.findUnique.mockResolvedValueOnce({
      id: 'farm-bgu',
      ownerId: 'client-1',
      name: 'Lavra Benguela',
      province: 'Benguela',
      municipality: 'Baía Farta',
      climateZone: 'R7',
      pixelId: 'AO-BGU-01',
      declaredCrop: 'milho',
      owner: { id: 'client-1', phone: '+244923000111' },
    });
    await expect(
      service.cooperativeEnroll(managerUser, {
        cooperativeName: 'COOP',
        productVersionId: 'pv-prod-a',
        members: [{ farmId: 'farm-bgu', capitalKz: 50000 }],
      }),
    ).rejects.toMatchObject({ rule: 'RN-02' });

    // 2. RN-03 crop mismatch even when productVersionId is explicitly provided
    prisma.farm.findUnique.mockResolvedValueOnce({
      id: 'farm-cafe',
      ownerId: 'client-1',
      name: 'Lavra Café',
      province: 'Cuanza Sul',
      municipality: 'Cela',
      climateZone: 'R5',
      pixelId: 'AO-CSU-CELA-EEAC',
      declaredCrop: 'cafe',
      owner: { id: 'client-1', phone: '+244923000111' },
    });
    await expect(
      service.cooperativeEnroll(managerUser, {
        cooperativeName: 'COOP',
        productVersionId: 'pv-prod-a',
        members: [{ farmId: 'farm-cafe', capitalKz: 50000 }],
      }),
    ).rejects.toMatchObject({ rule: 'RN-03' });

    // 3. RN-05 pre-check duplicate active policy
    prisma.farm.findUnique.mockResolvedValue({
      id: 'farm-ok',
      ownerId: 'client-1',
      name: 'Lavra Cela',
      province: 'Cuanza Sul',
      municipality: 'Cela',
      climateZone: 'R5',
      pixelId: 'AO-CSU-CELA-EEAC',
      declaredCrop: 'milho',
      owner: { id: 'client-1', phone: '+244923000111' },
    });
    prisma.policy.findFirst.mockResolvedValueOnce({ id: 'existing-pol' });
    await expect(
      service.cooperativeEnroll(managerUser, {
        cooperativeName: 'COOP',
        productVersionId: 'pv-prod-a',
        members: [{ farmId: 'farm-ok', capitalKz: 50000 }],
      }),
    ).rejects.toMatchObject({ rule: 'RN-05', status: 409 });

    // 4. Prisma P2002 race maps to 409 RN-05
    prisma.policy.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prisma.quote.create.mockResolvedValueOnce({ id: 'quote-coop-race' });
    prisma.policy.create.mockRejectedValueOnce({ code: 'P2002' });
    await expect(
      service.cooperativeEnroll(managerUser, {
        cooperativeName: 'COOP',
        productVersionId: 'pv-prod-a',
        members: [{ farmId: 'farm-ok', capitalKz: 50000 }],
      }),
    ).rejects.toMatchObject({ rule: 'RN-05', status: 409 });

    // 5. Happy path passes exact pre-generated policy.id (NOT quote.id) to issuanceExternalPort
    prisma.policy.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    prisma.quote.create.mockResolvedValueOnce({ id: 'quote-coop-1' });
    let capturedPolicyId: string | undefined;
    prisma.policy.create.mockImplementationOnce(async ({ data }: any) => {
      capturedPolicyId = data.id;
      return {
        ...data,
        createdAt: nowDate,
        updatedAt: nowDate,
      };
    });
    prisma.policy.update.mockImplementationOnce(async ({ where, data }: any) => ({
      id: where.id,
      policyNumber: 'NS-PAR-2026-000001',
      userId: 'client-1',
      farmId: 'farm-ok',
      productVersionId: 'pv-prod-a',
      quoteId: 'quote-coop-1',
      campaignMode: CampaignMode.PRODUCTION,
      season: '2026/27',
      status: PolicyStatus.ACTIVA,
      capitalKz: 50000,
      farmerShareKz: 2580,
      sponsorShareKz: 3870,
      sponsorReceivableStatus: SponsorReceivableStatus.A_RECEBER,
      acceptedAt: nowDate,
      acceptedTermsVersion: 'v1.0',
      issuedAt: nowDate,
      externalIssuanceRef: data.externalIssuanceRef,
      createdAt: nowDate,
      updatedAt: nowDate,
    }));

    const enrolled = await service.cooperativeEnroll(managerUser, {
      cooperativeName: 'COOP_CELA',
      productVersionId: 'pv-prod-a',
      members: [{ farmId: 'farm-ok', capitalKz: 50000 }],
    });

    expect(enrolled).toHaveLength(1);
    expect(capturedPolicyId).toBeDefined();
    expect(capturedPolicyId).not.toBe('quote-coop-1');
    expect(issuanceExternalPort.registerPolicyIssuance).toHaveBeenCalledWith(
      expect.objectContaining({ policyId: capturedPolicyId }),
    );
    expect(enrolled[0].simulationLabel).toBe('SIMULADO');
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledTimes(1);
  });

  it('rejects cooperativeEnroll atomically with 0 DB/port side effects on [validFarm, invalidFarm] and duplicate farm in batch', async () => {
    const managerUser = { id: 'mgr-1', role: UserRole.MANAGER, name: 'Gestor' };
    const {
      service,
      prisma,
      auditService,
      issuanceExternalPort,
      notificationExternalPort,
    } = makeDeps('2026-10-15T10:00:00.000Z');

    prisma.productVersion.findUnique.mockResolvedValue({
      id: 'pv-prod-a',
      version: 1,
      status: 'PUBLISHED',
      configJson: productAConfig,
      product: { id: 'prod-a', code: 'CS-MILHO', active: true },
    });

    const validFarm = {
      id: 'farm-ok-1',
      ownerId: 'client-1',
      name: 'Lavra Cela 1',
      province: 'Cuanza Sul',
      municipality: 'Cela',
      climateZone: 'R5',
      pixelId: 'AO-CSU-CELA-EEAC',
      declaredCrop: 'milho',
      owner: { id: 'client-1', phone: '+244923000111' },
    };
    const invalidFarm = {
      id: 'farm-bad-region',
      ownerId: 'client-2',
      name: 'Lavra Benguela',
      province: 'Benguela',
      municipality: 'Baía Farta',
      climateZone: 'R7',
      pixelId: 'AO-BGU-01',
      declaredCrop: 'milho',
      owner: { id: 'client-2', phone: '+244923000222' },
    };

    // 1. [validFarm, invalidFarm] rejects before any quote/policy/audit/issuance/SMS
    prisma.farm.findUnique
      .mockResolvedValueOnce(validFarm)
      .mockResolvedValueOnce(invalidFarm);
    prisma.policy.findFirst.mockResolvedValue(null);

    await expect(
      service.cooperativeEnroll(managerUser, {
        cooperativeName: 'COOP_ATOMIC',
        productVersionId: 'pv-prod-a',
        members: [
          { farmId: 'farm-ok-1', capitalKz: 50000 },
          { farmId: 'farm-bad-region', capitalKz: 50000 },
        ],
      }),
    ).rejects.toMatchObject({ rule: 'RN-02' });

    expect(prisma.quote.create).toHaveBeenCalledTimes(0);
    expect(prisma.policy.create).toHaveBeenCalledTimes(0);
    expect(auditService.record).toHaveBeenCalledTimes(0);
    expect(issuanceExternalPort.registerPolicyIssuance).toHaveBeenCalledTimes(0);
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledTimes(0);

    // 2. [validFarm, validFarm] (duplicate farmId in batch) rejects with RN-05 409 before any DB write
    await expect(
      service.cooperativeEnroll(managerUser, {
        cooperativeName: 'COOP_DUP',
        productVersionId: 'pv-prod-a',
        members: [
          { farmId: 'farm-ok-1', capitalKz: 50000 },
          { farmId: 'farm-ok-1', capitalKz: 60000 },
        ],
      }),
    ).rejects.toMatchObject({
      code: 'DUPLICATE_FARM_IN_BATCH',
      rule: 'RN-05',
      status: 409,
    });

    expect(prisma.quote.create).toHaveBeenCalledTimes(0);
    expect(prisma.policy.create).toHaveBeenCalledTimes(0);
    expect(auditService.record).toHaveBeenCalledTimes(0);
    expect(issuanceExternalPort.registerPolicyIssuance).toHaveBeenCalledTimes(0);
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledTimes(0);
  });

  it('pre-validates RN-89 before transaction and records POLICY_ISSUANCE_FAILED on external port error in cooperativeEnroll', async () => {
    const managerUser = { id: 'mgr-1', role: UserRole.MANAGER, name: 'Gestor' };
    const {
      service,
      prisma,
      auditService,
      issuanceExternalPort,
      notificationExternalPort,
    } = makeDeps('2026-10-15T10:00:00.000Z');
    const nowDate = new Date('2026-10-15T10:00:00.000Z');

    // 1. cooperativeName containing RN-89 forbidden word rejects BEFORE any DB write
    await expect(
      service.cooperativeEnroll(managerUser, {
        cooperativeName: 'Coop Limiar',
        productVersionId: 'pv-prod-a',
        members: [{ farmId: 'farm-ok', capitalKz: 50000 }],
      }),
    ).rejects.toMatchObject({ rule: 'RN-89' });
    expect(prisma.quote.create).not.toHaveBeenCalled();
    expect(prisma.policy.create).not.toHaveBeenCalled();

    // 2. issuanceExternalPort failure records POLICY_ISSUANCE_FAILED audit cleanly
    prisma.productVersion.findUnique.mockResolvedValue({
      id: 'pv-prod-a',
      version: 1,
      status: 'PUBLISHED',
      configJson: productAConfig,
      product: { id: 'prod-a', code: 'CS-MILHO', active: true },
    });
    prisma.farm.findUnique.mockResolvedValue({
      id: 'farm-ok',
      ownerId: 'client-1',
      name: 'Lavra Cela',
      province: 'Cuanza Sul',
      municipality: 'Cela',
      climateZone: 'R5',
      pixelId: 'AO-CSU-CELA-EEAC',
      declaredCrop: 'milho',
      owner: { id: 'client-1', phone: '+244923000111' },
    });
    prisma.policy.findFirst.mockResolvedValue(null);
    prisma.quote.create.mockResolvedValueOnce({ id: 'quote-coop-fail' });
    prisma.policy.create.mockImplementationOnce(async ({ data }: any) => ({
      ...data,
      createdAt: nowDate,
      updatedAt: nowDate,
    }));
    issuanceExternalPort.registerPolicyIssuance.mockRejectedValueOnce(
      new Error('External issuance timeout'),
    );

    const res = await service.cooperativeEnroll(managerUser, {
      cooperativeName: 'COOP_CELA',
      productVersionId: 'pv-prod-a',
      members: [{ farmId: 'farm-ok', capitalKz: 50000 }],
    });

    expect(res).toHaveLength(1);
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        action: 'POLICY_ISSUANCE_FAILED',
        entityType: 'Policy',
        ruleCode: 'RN-25',
      }),
    );
    expect(notificationExternalPort.dispatchNotification).not.toHaveBeenCalled();
  });
});

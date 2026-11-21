import { CampaignMode, ClaimStatus, SettlementPhase, SeverityLabel } from '@prisma/client';
import { ROLES_KEY } from '../../common/auth/roles.decorator';
import { ClaimsController } from './claims.controller';
import { ClaimsService } from './claims.service';

describe('ClaimsService & ClaimsController', () => {
  const nowDate = new Date('2027-04-01T10:00:00.000Z');

  function makeDeps() {
    const sampleClaim = {
      id: 'claim-1',
      policyId: 'pol-1',
      windowId: 'JANELA_UNICA',
      settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
      dekadKey: 'FULL',
      campaignMode: CampaignMode.REPLAY,
      status: ClaimStatus.APROVADO,
      ruleCode: 'RN-50',
      decisionSourceCode: 'FONTE_COMBINADA_NACIONAL',
      decisionRainfallMm: '195.3',
      confirmationSourceCode: 'ERA5_LAND',
      confirmationRainfallMm: '201.0',
      payoutPct: '91.76',
      indemnityKz: 91760,
      alreadyPaidAdvanceKz: 48000,
      netPayableKz: 43760,
      severityLabel: SeverityLabel.SEVERA,
      explanationJson: { summary: 'Seca severa confirmada.', calculation: {} },
      receiptJson: { receiptVersion: '1.0', indemnityKz: 91760 },
      receiptHash: 'c'.repeat(64),
      evaluatedAt: nowDate,
      policy: {
        id: 'pol-1',
        policyNumber: 'NS-PAR-2026-000001',
        season: '2018/19',
      },
      paymentOrder: null,
      exceptionCases: [],
    };

    const prisma: any = {
      claim: {
        findMany: jest.fn().mockResolvedValue([sampleClaim]),
        findUnique: jest.fn().mockResolvedValue(sampleClaim),
      },
      indexReading: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ir-1',
            policyId: 'pol-1',
            windowId: 'JANELA_UNICA',
            asOfDate: new Date('2019-03-31T00:00:00.000Z'),
            dekadIndex: 12,
            accumulatedMm: '195.3',
            normalToDateMm: '420.0',
            p95RemainingMm: '0.0',
            validDays: 121,
            totalDays: 121,
            sourceCode: 'FONTE_COMBINADA_NACIONAL',
            campaignMode: CampaignMode.REPLAY,
            createdAt: nowDate,
          },
        ]),
      },
    };

    const service = new ClaimsService(prisma);
    return { service, prisma };
  }

  it('filters claims by status, campaignMode, and season', async () => {
    const { service, prisma } = makeDeps();
    const list = await service.findAll({
      status: ClaimStatus.APROVADO,
      campaignMode: CampaignMode.REPLAY,
      season: '2018/19',
    });

    expect(prisma.claim.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: ClaimStatus.APROVADO,
          campaignMode: CampaignMode.REPLAY,
          policy: { season: '2018/19' },
        },
      }),
    );
    expect(list).toHaveLength(1);
    expect(list[0].decisionRainfallMm).toBe('195.3');
    expect(list[0].evaluatedAt).toBe(nowDate.toISOString());
  });

  it('returns full claim detail with indexReadings and throws 404 when missing', async () => {
    const { service, prisma } = makeDeps();
    const detail = await service.findOne('claim-1');
    expect(detail.receiptHash).toBe('c'.repeat(64));
    expect(detail.confirmationRainfallMm).toBe('201.0');
    expect(detail.indexReadings).toHaveLength(1);
    expect(detail.indexReadings[0].accumulatedMm).toBe('195.3');
    expect(prisma.indexReading.findMany).toHaveBeenCalledWith({
      where: { policyId: 'pol-1', windowId: 'JANELA_UNICA' },
      orderBy: [{ dekadIndex: 'asc' }, { asOfDate: 'asc' }, { sourceCode: 'asc' }],
    });

    prisma.claim.findUnique.mockResolvedValueOnce(null);
    await expect(service.findOne('missing')).rejects.toMatchObject({
      code: 'CLAIM_NOT_FOUND',
      status: 404,
      rule: 'RN-51',
    });
  });

  it('allows both MANAGER and OPERATOR roles on ClaimsController', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, ClaimsController);
    expect(roles).toEqual(['MANAGER', 'OPERATOR']);
  });
});

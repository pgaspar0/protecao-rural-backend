import { HttpStatus } from '@nestjs/common';
import {
  ClaimStatus,
  ExceptionReason,
  ExceptionStatus,
  QualityFlag,
  SettlementModel,
  SettlementPhase,
} from '@prisma/client';
import { RuleException } from '../../common/filters/rule-exception';
import { OpsService } from './ops.service';

describe('OpsService', () => {
  let service: OpsService;
  let prisma: any;
  let clockService: any;
  let auditService: any;
  let observationsService: any;
  let paymentsService: any;
  let notificationsService: any;

  const baseCase = {
    id: 'exc-1',
    policyId: 'pol-1',
    claimId: 'claim-1',
    reason: ExceptionReason.CONFLITO_FONTES,
    status: ExceptionStatus.ABERTA,
    evidenceJson: { decisionRainfallMm: '330.0', confirmationRainfallMm: '280.0' },
    operatorId: null,
    chosenSourceCode: null,
    justification: null,
    deadlineAt: null,
    decidedAt: null,
    createdAt: new Date('2027-04-01T10:00:00Z'),
    updatedAt: new Date('2027-04-01T10:00:00Z'),
    policy: {
      id: 'pol-1',
      policyNumber: 'NS-PAR-2026-000001',
      userId: 'user-1',
      season: '2026/27',
      capitalKz: 100000,
      user: { id: 'user-1', phone: '+244900000003' },
      farm: { pixelId: 'AO-CSU-CELA-EEAC' },
      productVersion: {
        version: 1,
        settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
        product: { code: 'CS-MILHO' },
        configJson: {
          inametParams: { regionName: 'Cuanza Sul', crop: 'Milho' },
          settlementModel: 'PARAMETRIC_AUTOMATIC',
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
        },
      },
    },
    claim: {
      id: 'claim-1',
      windowId: 'JANELA_UNICA',
      status: ClaimStatus.EM_ANALISE,
      decisionSourceCode: 'FONTE_COMBINADA_NACIONAL',
      alreadyPaidAdvanceKz: 0,
      netPayableKz: 0,
      settlementPhase: SettlementPhase.FINAL_SETTLEMENT,
    },
  };

  beforeEach(() => {
    prisma = {
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
      dataSource: {
        findUnique: jest.fn(async ({ where }: any) =>
          ['FONTE_COMBINADA_NACIONAL', 'CHIRPS_V3_FINAL', 'ERA5_LAND', 'REPLAY_SOURCE'].includes(where.code)
            ? { code: where.code }
            : null,
        ),
      },
      exceptionCase: {
        findMany: jest.fn().mockResolvedValue([baseCase]),
        findUnique: jest.fn().mockResolvedValue(baseCase),
        update: jest.fn(async ({ data }: any) => ({
          ...baseCase,
          ...data,
        })),
      },
      claim: {
        update: jest.fn(async ({ data }: any) => ({
          ...baseCase.claim,
          ...data,
        })),
      },
    };

    clockService = {
      now: jest.fn().mockResolvedValue(new Date('2027-04-02T10:00:00Z')),
    };

    auditService = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };

    observationsService = {
      getWindowObservations: jest.fn().mockResolvedValue(
        Array.from({ length: 121 }, (_, i) => ({
          valueDecimal: (280 / 121).toFixed(4),
          observedDate: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
          qualityFlag: QualityFlag.VALID,
          rawFileSha256: 'b'.repeat(64),
          datasetVersion: 'v1',
        })),
      ),
    };

    paymentsService = {
      createAndDispatchForClaim: jest.fn().mockResolvedValue({ id: 'pay-1', status: 'CONFIRMADO' }),
    };

    notificationsService = {
      sendClientNotification: jest.fn().mockResolvedValue({ notificationId: 'n-1' }),
    };

    service = new OpsService(
      prisma,
      clockService,
      auditService,
      observationsService,
      paymentsService,
      notificationsService,
      { resolveForContract: jest.fn((cfg: unknown) => cfg) } as any,
    );
  });

  it('RN-82: rejects any override field before checking anything else', async () => {
    await expect(
      service.decide(
        'exc-1',
        {
          decision: 'APROVAR',
          justification: 'Tentativa manual',
          overrideIndemnityKz: 99999,
        },
        { id: 'op-1', role: 'OPERATOR' },
      ),
    ).rejects.toMatchObject({
      rule: 'RN-82',
      status: HttpStatus.FORBIDDEN,
    });
  });

  it('RN-81: rejects empty or whitespace-only justification', async () => {
    await expect(
      service.decide(
        'exc-1',
        { decision: 'APROVAR', justification: '   ' },
        { id: 'op-1', role: 'OPERATOR' },
      ),
    ).rejects.toMatchObject({
      rule: 'RN-81',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
    });
  });

  it('APROVAR settles EM_ANALISE claim from chosenSourceCode evidence and dispatches payment post-commit', async () => {
    const res = await service.decide(
      'exc-1',
      {
        decision: 'APROVAR',
        chosenSourceCode: 'ERA5_LAND',
        justification: 'Confirmação física ERA5-Land consistente com NDVI.',
      },
      { id: 'op-1', role: 'OPERATOR' },
    );

    expect(res.status).toBe(ExceptionStatus.APROVADA);
    expect(prisma.claim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ClaimStatus.APROVADO,
          decisionSourceCode: 'ERA5_LAND',
          netPayableKz: 24000,
        }),
      }),
    );
    expect(paymentsService.createAndDispatchForClaim).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ ruleCode: 'RN-81' }),
    );
  });

  it('RECUSAR transitions case to RECUSADA and rejects EM_ANALISE claim', async () => {
    const res = await service.decide(
      'exc-1',
      {
        decision: 'RECUSAR',
        justification: 'Estação local confirma chuva suficiente.',
      },
      { id: 'op-1', role: 'OPERATOR' },
    );
    expect(res.status).toBe(ExceptionStatus.RECUSADA);
    expect(prisma.claim.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: ClaimStatus.REJEITADO } }),
    );
  });

  describe('RN-83: reclamações', () => {
    const complaintCase = {
      ...baseCase,
      claimId: null,
      reason: ExceptionReason.RECLAMACAO,
      evidenceJson: { description: 'Não recebi o pagamento.', topic: 'PAGAMENTO' },
    };
    const op = { id: 'op-1', role: 'OPERATOR' as const };

    beforeEach(() => {
      prisma.exceptionCase.findUnique.mockResolvedValue(complaintCase);
    });

    it('recusa encerrar sem resposta ao cliente', async () => {
      await expect(
        service.decide('exc-1', { decision: 'RECUSAR', justification: 'Pagamento já confirmado.' }, op),
      ).rejects.toMatchObject({ code: 'CLIENT_REPLY_REQUIRED', rule: 'RN-83' });
    });

    it('recusa resposta com termos técnicos proibidos (RN-89)', async () => {
      await expect(
        service.decide(
          'exc-1',
          {
            decision: 'RECUSAR',
            justification: 'Pagamento já confirmado.',
            clientReply: 'O seu sinistro foi pago.',
          },
          op,
        ),
      ).rejects.toMatchObject({ code: 'PLAIN_LANGUAGE_VIOLATION', rule: 'RN-89' });
    });

    it('envia ao cliente a resposta escrita e grava-a na auditoria', async () => {
      const reply = 'O pagamento de 25 000 Kz foi enviado a 12 de Abril. Confirme na sua conta Unitel Money.';
      await service.decide(
        'exc-1',
        { decision: 'RECUSAR', justification: 'Ordem de pagamento CONFIRMADO.', clientReply: reply },
        op,
      );
      expect(notificationsService.sendClientNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          messageType: 'COMPLAINT_RESOLVED',
          summaryText: `Resposta à sua reclamação sobre a apólice NS-PAR-2026-000001: ${reply}`,
        }),
      );
      expect(auditService.record).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ payloadJson: expect.objectContaining({ clientReply: reply }) }),
      );
    });

    it('AGUARDAR não precisa de resposta e avisa que ainda está em análise', async () => {
      await service.decide(
        'exc-1',
        { decision: 'AGUARDAR', justification: 'Pedido de extracto ao banco.' },
        op,
      );
      expect(notificationsService.sendClientNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          summaryText: expect.stringContaining('Ainda estamos a analisar'),
        }),
      );
    });
  });

  it('AGUARDAR transitions case to AGUARDANDO_DADOS with deadlineAt (including date-only normalization)', async () => {
    const res = await service.decide(
      'exc-1',
      {
        decision: 'AGUARDAR',
        justification: 'Aguardar boletim final CHIRPS.',
        deadlineAt: '2027-04-20T10:00:00Z',
      },
      { id: 'op-1', role: 'OPERATOR' },
    );
    expect(res.status).toBe(ExceptionStatus.AGUARDANDO_DADOS);
    expect(res.deadlineAt).toBe('2027-04-20T10:00:00Z');

    const dateOnlyRes = await service.decide(
      'exc-1',
      {
        decision: 'AGUARDAR',
        justification: 'Aguardar data limite.',
        deadlineAt: '2027-04-20',
      },
      { id: 'op-1', role: 'OPERATOR' },
    );
    expect(dateOnlyRes.deadlineAt).toBe('2027-04-20T00:00:00.000Z');
  });

  it('throws 404 RuleException when exception ID is unknown', async () => {
    prisma.exceptionCase.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing-id')).rejects.toThrow(RuleException);
  });

  it('RN-81: rejects invalid calendar/format deadlineAt values with 400 INVALID_DEADLINE_AT', async () => {
    for (const badDate of [
      '2026-02-31',
      '2026-02-29',
      '2026-04-31',
      '01/02/2027',
      '2026-02-31T10:00:00Z',
    ]) {
      await expect(
        service.decide(
          'exc-1',
          {
            decision: 'AGUARDAR',
            justification: 'Aguardar dados.',
            deadlineAt: badDate,
          },
          { id: 'op-1', role: 'OPERATOR' },
        ),
      ).rejects.toMatchObject({
        code: 'INVALID_DEADLINE_AT',
        rule: 'RN-81',
        status: HttpStatus.BAD_REQUEST,
      });
    }
  });

  it('RN-80: rejects re-deciding already-closed APROVADA or RECUSADA exception cases with 409', async () => {
    for (const closedStatus of [ExceptionStatus.APROVADA, ExceptionStatus.RECUSADA]) {
      prisma.exceptionCase.findUnique.mockResolvedValueOnce({
        ...baseCase,
        status: closedStatus,
      });
      await expect(
        service.decide(
          'exc-1',
          {
            decision: 'RECUSAR',
            justification: 'Tentativa de reabrir caso encerrado.',
          },
          { id: 'op-1', role: 'OPERATOR' },
        ),
      ).rejects.toMatchObject({
        code: 'EXCEPTION_ALREADY_DECIDED',
        rule: 'RN-80',
        status: HttpStatus.CONFLICT,
      });
    }
  });

  it('RN-80 / RN-33: rejects unknown chosenSourceCode and empty obsRows without updating claim', async () => {
    await expect(
      service.decide(
        'exc-1',
        {
          decision: 'APROVAR',
          chosenSourceCode: 'UNKNOWN_SRC',
          justification: 'Fonte desconhecida.',
        },
        { id: 'op-1', role: 'OPERATOR' },
      ),
    ).rejects.toMatchObject({
      code: 'INVALID_CHOSEN_SOURCE',
      rule: 'RN-80',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
    });
    expect(prisma.claim.update).not.toHaveBeenCalled();

    observationsService.getWindowObservations.mockResolvedValueOnce([]);
    await expect(
      service.decide(
        'exc-1',
        {
          decision: 'APROVAR',
          chosenSourceCode: 'ERA5_LAND',
          justification: 'Sem observações na fonte escolhida.',
        },
        { id: 'op-1', role: 'OPERATOR' },
      ),
    ).rejects.toMatchObject({
      code: 'SOURCE_OBSERVATIONS_NOT_FOUND',
      rule: 'RN-33',
      status: HttpStatus.UNPROCESSABLE_ENTITY,
    });
    expect(prisma.claim.update).not.toHaveBeenCalled();
  });

  it('RN-82 & RN-57: rejects overrideFormula/overrideRainfallMm alone and truncates recomputed Kz with ROUND_DOWN', async () => {
    await expect(
      service.decide(
        'exc-1',
        {
          decision: 'APROVAR',
          justification: 'Alterar fórmula.',
          overrideFormula: 'C * 2',
        },
        { id: 'op-1', role: 'OPERATOR' },
      ),
    ).rejects.toMatchObject({
      code: 'OPERATOR_OVERRIDE_FORBIDDEN',
      rule: 'RN-82',
      status: HttpStatus.FORBIDDEN,
    });

    await expect(
      service.decide(
        'exc-1',
        {
          decision: 'APROVAR',
          justification: 'Alterar chuva.',
          overrideRainfallMm: 100,
        },
        { id: 'op-1', role: 'OPERATOR' },
      ),
    ).rejects.toMatchObject({
      code: 'OPERATOR_OVERRIDE_FORBIDDEN',
      rule: 'RN-82',
      status: HttpStatus.FORBIDDEN,
    });

    // 77777 * (310 - 261.4) / 125 = 77777 * 0.3888 = 30239.6976 -> ROUND_DOWN => 30239
    prisma.exceptionCase.findUnique.mockResolvedValueOnce({
      ...baseCase,
      policy: {
        ...baseCase.policy,
        capitalKz: 77777,
      },
    });
    observationsService.getWindowObservations.mockResolvedValueOnce(
      Array.from({ length: 121 }, (_, i) => ({
        valueDecimal: (261.4 / 121).toFixed(6),
        observedDate: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
        qualityFlag: QualityFlag.VALID,
        rawFileSha256: 'b'.repeat(64),
        datasetVersion: 'v1',
      })),
    );

    await service.decide(
      'exc-1',
      {
        decision: 'APROVAR',
        chosenSourceCode: 'ERA5_LAND',
        justification: 'Aprovação com arredondamento ROUND_DOWN.',
      },
      { id: 'op-1', role: 'OPERATOR' },
    );

    expect(prisma.claim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          indemnityKz: 30239,
          netPayableKz: 30239,
        }),
      }),
    );
  });
});

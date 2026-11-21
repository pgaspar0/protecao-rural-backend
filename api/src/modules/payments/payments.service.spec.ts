import { ClaimStatus, PaymentChannel, PaymentOrderStatus } from '@prisma/client';
import { PaymentsService } from './payments.service';

describe('PaymentsService', () => {
  const actor = { id: 'mgr-1', role: 'MANAGER' };
  const nowDate = new Date('2026-12-20T10:00:00.000Z');

  function makeDeps() {
    const prisma: any = {
      paymentOrder: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      policy: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'pol-1',
          policyNumber: 'NS-PAR-2026-000001',
          userId: 'client-1',
          user: { id: 'client-1', phone: '+244923000111' },
        }),
      },
      claim: {
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };

    const clockService: any = {
      now: jest.fn().mockResolvedValue(nowDate),
    };
    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };
    const notificationsService: any = {
      sendClientNotification: jest.fn().mockResolvedValue({ notificationId: 'n-1' }),
      notifyManagers: jest.fn().mockResolvedValue([]),
    };
    const paymentExternalPort: any = {
      submitPaymentOrder: jest.fn().mockResolvedValue({
        status: PaymentOrderStatus.CONFIRMADO,
        externalPaymentRef: 'NOSSA-SIM-PAY-P-CLAIM1-123',
        processedAtIso: nowDate.toISOString(),
      }),
    };

    const service = new PaymentsService(
      prisma,
      clockService,
      auditService,
      notificationsService,
      paymentExternalPort,
    );

    return {
      service,
      prisma,
      auditService,
      notificationsService,
      paymentExternalPort,
    };
  }

  it('enforces RN-70 idempotency when PaymentOrder already exists for claimId', async () => {
    const { service, prisma, paymentExternalPort } = makeDeps();
    prisma.paymentOrder.findUnique.mockResolvedValueOnce({
      id: 'po-existing',
      claimId: 'claim-1',
      policyId: 'pol-1',
      amountKz: 38880,
      status: PaymentOrderStatus.CONFIRMADO,
      attemptCount: 1,
      referenceCode: 'P-CLAIM1',
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    const result = await service.createAndDispatchForClaim(
      { id: 'claim-1', policyId: 'pol-1', netPayableKz: 38880 },
      actor,
    );
    expect(result?.id).toBe('po-existing');
    expect(paymentExternalPort.submitPaymentOrder).not.toHaveBeenCalled();
  });

  it('creates P-xxxxxx PaymentOrder, marks Claim PAGO, and sends plain-language SMS on CONFIRMADO', async () => {
    const { service, prisma, notificationsService, auditService } = makeDeps();
    prisma.paymentOrder.findUnique.mockResolvedValueOnce(null);
    prisma.paymentOrder.create.mockResolvedValueOnce({
      id: 'po-1',
      claimId: 'abcdef12-3456-7890-abcd-ef1234567890',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.PENDENTE,
      attemptCount: 1,
      referenceCode: 'P-ABCDEF',
      createdAt: nowDate,
      updatedAt: nowDate,
    });
    prisma.paymentOrder.update.mockResolvedValueOnce({
      id: 'po-1',
      claimId: 'abcdef12-3456-7890-abcd-ef1234567890',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.CONFIRMADO,
      attemptCount: 1,
      referenceCode: 'P-ABCDEF',
      externalPaymentRef: 'NOSSA-SIM-PAY-P-ABCDEF-123',
      lastError: null,
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    const res = await service.createAndDispatchForClaim(
      {
        id: 'abcdef12-3456-7890-abcd-ef1234567890',
        policyId: 'pol-1',
        netPayableKz: 38880,
      },
      actor,
    );

    expect(res?.status).toBe(PaymentOrderStatus.CONFIRMADO);
    expect(res?.referenceCode).toBe('P-ABCDEF');
    expect(prisma.claim.update).toHaveBeenCalledWith({
      where: { id: 'abcdef12-3456-7890-abcd-ef1234567890' },
      data: { status: ClaimStatus.PAGO },
    });
    expect(notificationsService.sendClientNotification).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ action: 'PAYMENT_CONFIRMED', ruleCode: 'RN-70' }),
    );
  });

  it('allows retries up to attemptCount = 3 even while FALHADO and blocks 4th attempt with RN-71', async () => {
    const { service, prisma, paymentExternalPort, notificationsService, auditService } =
      makeDeps();

    paymentExternalPort.submitPaymentOrder.mockResolvedValue({
      status: PaymentOrderStatus.FALHADO,
      errorMessage: 'PAYMENT_FAIL',
      processedAtIso: nowDate.toISOString(),
    });

    // Retry from attempt 1 -> 2
    prisma.paymentOrder.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.paymentOrder.findUnique.mockResolvedValueOnce({
      id: 'po-fail',
      claimId: 'claim-1',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.ENVIADO,
      attemptCount: 2,
      referenceCode: 'P-CLAIM1',
      externalPaymentRef: null,
      policy: { id: 'pol-1', policyNumber: 'NS-PAR-2026-000001', userId: 'client-1', user: { id: 'client-1', phone: '+244923000111' } },
    });
    prisma.paymentOrder.update.mockResolvedValueOnce({
      id: 'po-fail',
      claimId: 'claim-1',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.FALHADO,
      attemptCount: 2,
      referenceCode: 'P-CLAIM1',
      lastError: 'PAYMENT_FAIL',
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    const attempt2 = await service.retryPayment('po-fail', actor);
    expect(attempt2.attemptCount).toBe(2);
    expect(attempt2.status).toBe(PaymentOrderStatus.FALHADO);

    // Retry from attempt 2 -> 3
    prisma.paymentOrder.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.paymentOrder.findUnique.mockResolvedValueOnce({
      id: 'po-fail',
      claimId: 'claim-1',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.ENVIADO,
      attemptCount: 3,
      referenceCode: 'P-CLAIM1',
      externalPaymentRef: null,
      policy: { id: 'pol-1', policyNumber: 'NS-PAR-2026-000001', userId: 'client-1', user: { id: 'client-1', phone: '+244923000111' } },
    });
    prisma.paymentOrder.update.mockResolvedValueOnce({
      id: 'po-fail',
      claimId: 'claim-1',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.FALHADO,
      attemptCount: 3,
      referenceCode: 'P-CLAIM1',
      lastError: 'PAYMENT_FAIL',
      createdAt: nowDate,
      updatedAt: nowDate,
    });

    const attempt3 = await service.retryPayment('po-fail', actor);
    expect(attempt3.attemptCount).toBe(3);

    // 4th attempt (attemptCount === 3) -> reject with RN-71 + notify managers
    prisma.paymentOrder.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.paymentOrder.findUnique.mockResolvedValueOnce({
      id: 'po-fail',
      claimId: 'claim-1',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.FALHADO,
      attemptCount: 3,
      referenceCode: 'P-CLAIM1',
      policy: { id: 'pol-1', policyNumber: 'NS-PAR-2026-000001', userId: 'client-1', user: { id: 'client-1', phone: '+244923000111' } },
    });

    await expect(service.retryPayment('po-fail', actor)).rejects.toMatchObject({
      code: 'PAYMENT_MAX_RETRIES_EXCEEDED',
      rule: 'RN-71',
      status: 422,
    });
    expect(notificationsService.notifyManagers).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ action: 'PAYMENT_RETRY_EXHAUSTED', ruleCode: 'RN-71' }),
    );
  });

  it('returns 404 on unknown order, 409 on CONFIRMADO, and 409 on ENVIADO in-progress order', async () => {
    const { service, prisma } = makeDeps();
    prisma.paymentOrder.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.paymentOrder.findUnique.mockResolvedValueOnce(null);
    await expect(service.retryPayment('missing-id', actor)).rejects.toMatchObject({
      status: 404,
    });

    prisma.paymentOrder.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.paymentOrder.findUnique.mockResolvedValueOnce({
      id: 'po-done',
      status: PaymentOrderStatus.CONFIRMADO,
      attemptCount: 1,
    });
    await expect(service.retryPayment('po-done', actor)).rejects.toMatchObject({
      status: 409,
      rule: 'RN-70',
    });

    prisma.paymentOrder.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.paymentOrder.findUnique.mockResolvedValueOnce({
      id: 'po-sending',
      status: PaymentOrderStatus.ENVIADO,
      attemptCount: 2,
    });
    await expect(service.retryPayment('po-sending', actor)).rejects.toMatchObject({
      code: 'PAYMENT_RETRY_IN_PROGRESS',
      status: 409,
      rule: 'RN-70',
    });
  });

  it('prevents concurrent retryPayment race (RN-71) via atomic slot claim', async () => {
    const store: any = {
      id: 'po-race',
      claimId: 'claim-race',
      policyId: 'pol-1',
      amountKz: 38880,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.FALHADO,
      attemptCount: 2,
      referenceCode: 'P-RACE0001',
      externalPaymentRef: null,
      lastError: 'PAYMENT_FAIL',
      createdAt: nowDate,
      updatedAt: nowDate,
      policy: {
        id: 'pol-1',
        policyNumber: 'NS-PAR-2026-000001',
        userId: 'client-1',
        user: { id: 'client-1', phone: '+244923000111' },
      },
    };

    const prisma: any = {
      paymentOrder: {
        updateMany: jest.fn(async ({ where, data }: any) => {
          const matchesId = where.id === store.id;
          const notIn = where.status?.notIn ?? [];
          const statusOk = !notIn.includes(store.status);
          const lt = where.attemptCount?.lt ?? Number.MAX_SAFE_INTEGER;
          const attemptOk = store.attemptCount < lt;
          if (matchesId && statusOk && attemptOk) {
            store.attemptCount += data.attemptCount.increment;
            store.status = data.status;
            store.updatedAt = data.updatedAt;
            return { count: 1 };
          }
          return { count: 0 };
        }),
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === store.id ? { ...store } : null,
        ),
        update: jest.fn(async ({ where, data }: any) => {
          if (where.id !== store.id) {
            throw new Error('NOT_FOUND');
          }
          Object.assign(store, data);
          return { ...store };
        }),
      },
      claim: {
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };

    const clockService: any = { now: jest.fn().mockResolvedValue(nowDate) };
    const auditService: any = { record: jest.fn().mockResolvedValue({ id: '1' }) };
    const notificationsService: any = {
      sendClientNotification: jest.fn().mockResolvedValue({ notificationId: 'n-1' }),
      notifyManagers: jest.fn().mockResolvedValue([]),
    };
    const paymentExternalPort: any = {
      submitPaymentOrder: jest.fn(async () => {
        await new Promise((r) => setTimeout(r, 25));
        return {
          status: PaymentOrderStatus.CONFIRMADO,
          externalPaymentRef: 'NOSSA-SIM-PAY-RACE-OK',
          processedAtIso: nowDate.toISOString(),
        };
      }),
    };

    const service = new PaymentsService(
      prisma,
      clockService,
      auditService,
      notificationsService,
      paymentExternalPort,
    );

    const [res1, res2] = await Promise.allSettled([
      service.retryPayment('po-race', actor),
      service.retryPayment('po-race', actor),
    ]);

    expect(paymentExternalPort.submitPaymentOrder).toHaveBeenCalledTimes(1);
    expect(store.attemptCount).toBe(3);
    expect(store.status).toBe(PaymentOrderStatus.CONFIRMADO);

    const fulfilled = [res1, res2].filter((r) => r.status === 'fulfilled');
    const rejected = [res1, res2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'PAYMENT_RETRY_IN_PROGRESS',
      status: 409,
      rule: 'RN-70',
    });
  });

  it('treats READ COMMITTED transition to FALHADO with attemptCount < 3 as IN_PROGRESS instead of false RN-71 exhaustion (PROBE_1C)', async () => {
    const { service, prisma, auditService, notificationsService } = makeDeps();
    prisma.paymentOrder.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.paymentOrder.findUnique.mockResolvedValueOnce({
      id: 'po-probe1c',
      claimId: 'claim-1c',
      policyId: 'pol-1',
      status: PaymentOrderStatus.FALHADO,
      attemptCount: 2,
      referenceCode: 'P-0000001C',
      claim: { id: 'claim-1c' },
      policy: {
        id: 'pol-1',
        policyNumber: 'NS-PAR-2026-000001',
        userId: 'client-1',
        user: { id: 'client-1', phone: '+244923000111' },
      },
    });

    await expect(service.retryPayment('po-probe1c', actor)).rejects.toMatchObject({
      code: 'PAYMENT_RETRY_IN_PROGRESS',
      status: 409,
      rule: 'RN-70',
    });

    expect(auditService.record).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'PAYMENT_RETRY_EXHAUSTED' }),
    );
    expect(auditService.record).not.toHaveBeenCalled();
    expect(notificationsService.notifyManagers).not.toHaveBeenCalled();
  });

  it('uses collision-free referenceCode suffix for sequential UUIDs and avoids P2002 recovery queries inside caller tx', async () => {
    const { service, prisma, notificationsService } = makeDeps();
    const tx: any = {
      paymentOrder: {
        findUnique: jest.fn().mockResolvedValueOnce(null),
        create: jest.fn().mockRejectedValueOnce(
          Object.assign(new Error('Unique constraint'), { code: 'P2002' }),
        ),
        update: jest.fn(),
      },
      policy: prisma.policy,
      claim: prisma.claim,
    };

    await expect(
      service.createAndDispatchForClaim(
        {
          id: '00000000-0000-0000-0000-000000000001',
          policyId: 'pol-1',
          netPayableKz: 10000,
        },
        actor,
        tx,
      ),
    ).rejects.toThrow('Unique constraint');
    expect(tx.paymentOrder.findUnique).toHaveBeenCalledTimes(1);
    expect(tx.paymentOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ referenceCode: 'P-00000001' }),
      }),
    );

    // Non-tx rollback does not dispatch notifications
    prisma.paymentOrder.findUnique.mockResolvedValueOnce(null);
    prisma.paymentOrder.create.mockResolvedValueOnce({
      id: 'po-rb',
      claimId: '00000000-0000-0000-0000-000000000002',
      policyId: 'pol-1',
      amountKz: 10000,
      channel: PaymentChannel.SIMULATED_PAY,
      status: PaymentOrderStatus.PENDENTE,
      attemptCount: 1,
      referenceCode: 'P-00000002',
      createdAt: nowDate,
      updatedAt: nowDate,
    });
    prisma.claim.update.mockRejectedValueOnce(new Error('TX_ROLLBACK'));

    await expect(
      service.createAndDispatchForClaim(
        {
          id: '00000000-0000-0000-0000-000000000002',
          policyId: 'pol-1',
          netPayableKz: 10000,
        },
        actor,
      ),
    ).rejects.toThrow('TX_ROLLBACK');
    expect(notificationsService.sendClientNotification).not.toHaveBeenCalled();
  });
});

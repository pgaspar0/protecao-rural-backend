import { NotificationChannel, NotificationStatus } from '@prisma/client';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  function makeDeps() {
    const prisma: any = {
      notification: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'notif-1',
            userId: 'client-1',
            policyId: 'pol-1',
            channel: NotificationChannel.SMS,
            phoneNumber: '+244923000111',
            messageType: 'PAYOUT_CONFIRMED',
            summaryText: 'Pagamento confirmado: 38 880 Kz.',
            payloadJson: { amountKz: 38880 },
            status: NotificationStatus.SIMULATED,
            createdAt: new Date('2026-12-10T10:00:00.000Z'),
          },
        ]),
        create: jest.fn(),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'mgr-1', phone: '+244911000001' },
        ]),
      },
    };

    const notificationExternalPort: any = {
      dispatchNotification: jest.fn().mockResolvedValue({
        notificationId: 'notif-port-1',
        status: NotificationStatus.SIMULATED,
        dispatchedAtIso: '2026-12-10T10:00:00.000Z',
      }),
    };

    const service = new NotificationsService(prisma, notificationExternalPort);
    return { service, prisma, notificationExternalPort };
  }

  it('returns notifications strictly scoped to authenticated userId', async () => {
    const { service, prisma } = makeDeps();
    const list = await service.findForUser('client-1');
    expect(prisma.notification.findMany).toHaveBeenCalledWith({
      where: { userId: 'client-1' },
      orderBy: { createdAt: 'desc' },
    });
    expect(list).toHaveLength(1);
    expect(list[0].createdAt).toBe('2026-12-10T10:00:00.000Z');
  });

  it('rejects RN-89 forbidden terms (limiar, indicador, sinistro, evento) before port dispatch', async () => {
    const { service, notificationExternalPort } = makeDeps();

    for (const forbidden of ['limiar', 'Indicador', 'SINISTRO', 'evénto']) {
      await expect(
        service.sendClientNotification({
          userId: 'client-1',
          channel: NotificationChannel.SMS,
          messageType: 'TEST',
          summaryText: `Aviso sobre ${forbidden} detectado.`,
        }),
      ).rejects.toMatchObject({ rule: 'RN-89' });
    }
    expect(notificationExternalPort.dispatchNotification).not.toHaveBeenCalled();
  });

  it('delegates creation exclusively to NOTIFICATION_EXTERNAL_PORT without double prisma.notification.create', async () => {
    const { service, prisma, notificationExternalPort } = makeDeps();

    const res = await service.sendClientNotification({
      userId: 'client-1',
      policyId: 'pol-1',
      channel: NotificationChannel.SMS,
      phoneNumber: '+244923000111',
      messageType: 'PAYOUT_CONFIRMED',
      summaryText: 'Pagamento da apólice NS-PAR-2026-000001 confirmado: 38880 Kz.',
    });

    expect(res.notificationId).toBe('notif-port-1');
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledTimes(1);
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('notifies active managers in plain language via IN_APP channel', async () => {
    const { service, notificationExternalPort } = makeDeps();
    const res = await service.notifyManagers(
      'PAYMENT_RETRY_EXHAUSTED',
      'Pagamento P-123456 atingiu o limite máximo de 3 tentativas.',
    );
    expect(res).toHaveLength(1);
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'mgr-1',
        channel: NotificationChannel.IN_APP,
        messageType: 'PAYMENT_RETRY_EXHAUSTED',
      }),
    );
  });
});

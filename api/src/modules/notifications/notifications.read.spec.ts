import { NotificationsService } from './notifications.service';

describe('NotificationsService.markRead', () => {
  function make() {
    const prisma: any = {
      notification: {
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    return { service: new NotificationsService(prisma, {} as any), prisma };
  }

  it('marca só os avisos do próprio utilizador, pelos ids', async () => {
    const { service, prisma } = make();
    const res = await service.markRead('client-1', ['a', 'b']);
    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: { userId: 'client-1', readAt: null, id: { in: ['a', 'b'] } },
      data: { readAt: expect.any(Date) },
    });
    expect(prisma.notification.count).toHaveBeenCalledWith({ where: { userId: 'client-1', readAt: null } });
    expect(res).toEqual({ updated: 2, unread: 1 });
  });

  it('sem ids marca todos os do utilizador', async () => {
    const { service, prisma } = make();
    await service.markRead('client-1');
    expect(prisma.notification.updateMany.mock.calls[0][0].where).toEqual({ userId: 'client-1', readAt: null });
  });
});

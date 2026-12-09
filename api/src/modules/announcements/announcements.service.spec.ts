import { AnnouncementsService } from './announcements.service';

const row = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Inscrições abertas',
  body: 'Fale com a sua cooperativa.',
  tag: 'Novidade',
  imageKey: 'campo',
  linkLabel: null,
  linkUrl: null,
  isActive: true,
  startsAt: null,
  endsAt: null,
  sortOrder: 0,
  createdById: 'mgr-1',
  createdAt: new Date('2026-12-09T08:00:00Z'),
  updatedAt: new Date('2026-12-09T08:00:00Z'),
};

describe('AnnouncementsService', () => {
  function make() {
    const prisma: any = {
      announcement: {
        findMany: jest.fn().mockResolvedValue([row]),
        findUnique: jest.fn().mockResolvedValue(row),
        create: jest.fn().mockResolvedValue(row),
        update: jest.fn().mockResolvedValue(row),
        delete: jest.fn().mockResolvedValue(row),
      },
    };
    prisma.$transaction = jest.fn((fn: (tx: unknown) => unknown) => fn(prisma));
    const audit: any = { record: jest.fn().mockResolvedValue({}) };
    return { service: new AnnouncementsService(prisma, audit), prisma, audit };
  }
  const manager = { id: 'mgr-1', role: 'MANAGER' } as any;

  it('público: só activas e dentro das datas, sem campos internos', async () => {
    const { service, prisma } = make();
    const list = await service.findActive(new Date('2026-12-09T09:00:00Z'));
    const where = prisma.announcement.findMany.mock.calls[0][0].where;
    expect(where.isActive).toBe(true);
    expect(where.AND).toHaveLength(2);
    expect(list[0]).toEqual({
      id: row.id,
      title: row.title,
      body: row.body,
      tag: 'Novidade',
      imageKey: 'campo',
      linkLabel: null,
      linkUrl: null,
    });
  });

  it('criar fica na auditoria', async () => {
    const { service, audit } = make();
    await service.create(manager, { title: 'Inscrições abertas', body: 'Fale com a sua cooperativa.' });
    expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'ANNOUNCEMENT_CREATED' }));
  });

  it('recusa palavras proibidas no cliente (RN-89)', async () => {
    const { service } = make();
    await expect(service.create(manager, { title: 'Novo sinistro pago', body: 'Texto' })).rejects.toMatchObject({ rule: 'RN-89' });
  });

  it('recusa fim antes do início e ligação sem texto', async () => {
    const { service } = make();
    await expect(
      service.create(manager, { title: 'Campanha', body: 'Texto', startsAt: '2026-12-10T00:00:00Z', endsAt: '2026-12-09T00:00:00Z' }),
    ).rejects.toMatchObject({ code: 'ANNOUNCEMENT_DATES' });
    await expect(service.create(manager, { title: 'Campanha', body: 'Texto', linkUrl: 'https://exemplo.ao' })).rejects.toMatchObject({
      code: 'ANNOUNCEMENT_LINK',
    });
  });
});

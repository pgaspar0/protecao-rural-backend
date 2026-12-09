import { HttpStatus, Injectable } from '@nestjs/common';
import { Announcement, Prisma } from '@prisma/client';
import { assertPlainLanguage } from '@nossa/shared-engine';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateAnnouncementDto, UpdateAnnouncementDto } from './dto/announcement.dto';

const MAX_ACTIVE = 6;

@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  /** Novidades visíveis agora (carrossel do Início), as primeiras pela ordem escolhida. */
  async findActive(now = new Date()) {
    const rows = await this.prisma.announcement.findMany({
      where: {
        isActive: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      take: MAX_ACTIVE,
    });
    return rows.map((r) => this.serializePublic(r));
  }

  async findAll() {
    const rows = await this.prisma.announcement.findMany({
      orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
    return rows.map((r) => this.serialize(r));
  }

  async create(user: AuthenticatedUser, dto: CreateAnnouncementDto) {
    this.check(dto);
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.announcement.create({
        data: { ...this.data(dto), createdById: user.id } as Prisma.AnnouncementCreateInput,
      });
      await this.audit(tx, user, 'ANNOUNCEMENT_CREATED', row);
      return row;
    });
    return this.serialize(created);
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateAnnouncementDto) {
    const existing = await this.get(id);
    this.check({ ...this.serialize(existing), ...dto });
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.announcement.update({ where: { id }, data: this.data(dto) });
      await this.audit(tx, user, 'ANNOUNCEMENT_UPDATED', row);
      return row;
    });
    return this.serialize(updated);
  }

  async remove(user: AuthenticatedUser, id: string) {
    const existing = await this.get(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.announcement.delete({ where: { id } });
      await this.audit(tx, user, 'ANNOUNCEMENT_DELETED', existing);
    });
    return { deleted: true };
  }

  private async get(id: string): Promise<Announcement> {
    const row = await this.prisma.announcement.findUnique({ where: { id } });
    if (!row) {
      throw new RuleException('ANNOUNCEMENT_NOT_FOUND', 'Novidade não encontrada.', 'RN-89', HttpStatus.NOT_FOUND);
    }
    return row;
  }

  /** Linguagem simples no cliente (RN-89) e datas coerentes. */
  private check(dto: Partial<CreateAnnouncementDto>) {
    for (const text of [dto.title, dto.body, dto.tag, dto.linkLabel]) {
      if (typeof text === 'string' && text.length > 0) assertPlainLanguage(text);
    }
    if (dto.startsAt && dto.endsAt && Date.parse(dto.endsAt) <= Date.parse(dto.startsAt)) {
      throw new RuleException(
        'ANNOUNCEMENT_DATES',
        'O fim tem de ser depois do início.',
        'RN-89',
        HttpStatus.BAD_REQUEST,
      );
    }
    if ((dto.linkUrl && !dto.linkLabel) || (!dto.linkUrl && dto.linkLabel)) {
      throw new RuleException(
        'ANNOUNCEMENT_LINK',
        'A ligação precisa de texto e de endereço, ou de nenhum dos dois.',
        'RN-89',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private data(dto: UpdateAnnouncementDto): Prisma.AnnouncementUpdateInput {
    const d: Prisma.AnnouncementUpdateInput = {};
    if (dto.title !== undefined) d.title = dto.title;
    if (dto.body !== undefined) d.body = dto.body;
    if (dto.tag !== undefined) d.tag = dto.tag;
    if (dto.imageKey !== undefined) d.imageKey = dto.imageKey;
    if (dto.linkLabel !== undefined) d.linkLabel = dto.linkLabel;
    if (dto.linkUrl !== undefined) d.linkUrl = dto.linkUrl;
    if (dto.isActive !== undefined) d.isActive = dto.isActive;
    if (dto.startsAt !== undefined) d.startsAt = dto.startsAt ? new Date(dto.startsAt) : null;
    if (dto.endsAt !== undefined) d.endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    if (dto.sortOrder !== undefined) d.sortOrder = dto.sortOrder;
    return d;
  }

  private audit(tx: Prisma.TransactionClient, user: AuthenticatedUser, action: string, row: Announcement) {
    return this.auditService.record(tx, {
      actorId: user.id,
      actorRole: user.role,
      action,
      entityType: 'Announcement',
      entityId: row.id,
      ruleCode: 'RN-89',
      payloadJson: { title: row.title, isActive: row.isActive },
    });
  }

  private serializePublic(r: Announcement) {
    return {
      id: r.id,
      title: r.title,
      body: r.body,
      tag: r.tag,
      imageKey: r.imageKey,
      linkLabel: r.linkLabel,
      linkUrl: r.linkUrl,
    };
  }

  private serialize(r: Announcement) {
    return {
      ...this.serializePublic(r),
      isActive: r.isActive,
      startsAt: r.startsAt ? r.startsAt.toISOString() : null,
      endsAt: r.endsAt ? r.endsAt.toISOString() : null,
      sortOrder: r.sortOrder,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
}

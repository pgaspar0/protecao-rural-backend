import { Inject, Injectable } from '@nestjs/common';
import { NotificationChannel, UserRole } from '@prisma/client';
import { assertPlainLanguage } from '@nossa/shared-engine';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  NOTIFICATION_EXTERNAL_PORT,
  NotificationDispatchInput,
  NotificationDispatchResult,
  NotificationExternalPort,
} from '../integration/ports';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATION_EXTERNAL_PORT)
    private readonly notificationExternalPort: NotificationExternalPort,
  ) {}

  async findForUser(userId: string) {
    const rows = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      policyId: row.policyId,
      channel: row.channel,
      phoneNumber: row.phoneNumber,
      messageType: row.messageType,
      summaryText: row.summaryText,
      payloadJson: row.payloadJson,
      status: row.status,
      createdAt:
        row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : String(row.createdAt),
      readAt: row.readAt ? row.readAt.toISOString() : null,
    }));
  }

  /**
   * Marca avisos do próprio utilizador como lidos (C8). Sem `ids`, marca todos. Ids de outros
   * utilizadores são ignorados: o filtro por `userId` garante que ninguém mexe nos avisos alheios.
   */
  async markRead(
    userId: string,
    ids?: string[],
  ): Promise<{ updated: number; unread: number }> {
    const where = {
      userId,
      readAt: null,
      ...(ids && ids.length > 0 ? { id: { in: ids } } : {}),
    };
    const { count } = await this.prisma.notification.updateMany({
      where,
      data: { readAt: new Date() },
    });
    const unread = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { updated: count, unread };
  }

  async dispatch(
    input: NotificationDispatchInput,
  ): Promise<NotificationDispatchResult> {
    assertPlainLanguage(input.summaryText);
    return this.notificationExternalPort.dispatchNotification(input);
  }

  async sendClientNotification(
    input: NotificationDispatchInput,
  ): Promise<NotificationDispatchResult> {
    return this.dispatch(input);
  }

  async notifyManagers(
    messageType: string,
    summaryText: string,
    payloadJson?: Record<string, unknown>,
    policyId?: string | null,
  ): Promise<NotificationDispatchResult[]> {
    assertPlainLanguage(summaryText);
    const managers = await this.prisma.user.findMany({
      where: { role: UserRole.MANAGER, isActive: true },
      select: { id: true, phone: true },
    });

    const results: NotificationDispatchResult[] = [];
    for (const mgr of managers) {
      const res = await this.notificationExternalPort.dispatchNotification({
        userId: mgr.id,
        policyId: policyId ?? null,
        channel: NotificationChannel.IN_APP,
        phoneNumber: mgr.phone ?? null,
        messageType,
        summaryText,
        payloadJson,
      });
      results.push(res);
    }
    return results;
  }
}

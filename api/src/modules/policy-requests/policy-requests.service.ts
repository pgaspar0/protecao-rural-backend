import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationChannel, PolicyRequestStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ResendService } from '../../common/resend/resend.service';
import { NOTIFICATION_EXTERNAL_PORT, NotificationExternalPort } from '../integration/ports';
import { CreatePolicyRequestDto } from './dto/create-policy-request.dto';
import { UpdatePolicyRequestDto } from './dto/update-policy-request.dto';

const DEV_EMAIL = process.env.POLICY_REQUEST_DEV_EMAIL ?? 'walteralexandresantana@gmail.com';

@Injectable()
export class PolicyRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resend: ResendService,
    @Inject(NOTIFICATION_EXTERNAL_PORT)
    private readonly notificationPort: NotificationExternalPort,
  ) {}

  async create(dto: CreatePolicyRequestDto) {
    const phoneNumber = dto.phoneNumber.replace(/^\+?244/, '');
    const request = await this.prisma.policyRequest.create({
      data: {
        ni: dto.ni.trim().toUpperCase(),
        phoneNumber,
        insuranceValue: dto.insuranceValue,
        customerName: dto.customerName?.trim() || null,
        angofindData: dto.angofindData ? JSON.parse(JSON.stringify(dto.angofindData)) : undefined,
        source: 'USSD',
      },
    });

    const admins = await this.prisma.user.findMany({
      where: { role: { in: [UserRole.MANAGER, UserRole.OPERATOR] }, isActive: true },
      select: { id: true, email: true },
    });
    const summaryText = `Novo pedido de apólice: ${request.customerName ?? 'cliente'} solicitou ${request.insuranceValue.toLocaleString('pt-AO')} Kz. Consulte Pedidos de apólice no painel.`;
    await Promise.allSettled(admins.map((admin) => this.notificationPort.dispatchNotification({
      userId: admin.id,
      channel: NotificationChannel.IN_APP,
      messageType: 'POLICY_REQUEST_CREATED',
      summaryText,
      payloadJson: { requestId: request.id, ni: request.ni, phoneNumber: request.phoneNumber, insuranceValue: request.insuranceValue },
    })));

    const recipients = [...new Set([
      ...admins.map((admin) => admin.email).filter((email): email is string => Boolean(email)),
      ...(DEV_EMAIL && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(DEV_EMAIL) ? [DEV_EMAIL] : []),
    ])];

    const subject = 'Novo pedido de apólice — NOSSA Protecção Rural';
    const html = [
      '<h2>Novo pedido de apólice</h2>',
      `<p><strong>Referência:</strong> ${request.id}</p>`,
      `<p><strong>Cliente:</strong> ${request.customerName ?? 'Não indicado'}</p>`,
      `<p><strong>NI:</strong> ${request.ni}</p>`,
      `<p><strong>Telefone:</strong> +244 ${request.phoneNumber}</p>`,
      `<p><strong>Capital seguro:</strong> ${request.insuranceValue.toLocaleString('pt-AO')} Kz</p>`,
      '<p>Consulte o painel de gestão para acompanhar e atender este pedido.</p>',
    ].join('');

    await Promise.allSettled(recipients.map((email) => this.resend.sendEmail(email, html, subject)));
    return { success: true, request };
  }

  list(status?: string) {
    return this.prisma.policyRequest.findMany({
      where: status && Object.values(PolicyRequestStatus).includes(status as PolicyRequestStatus)
        ? { status: status as PolicyRequestStatus }
        : undefined,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, ni: true, phoneNumber: true, insuranceValue: true,
        customerName: true, source: true, status: true, notes: true,
        createdAt: true, updatedAt: true,
      },
    });
  }

  findOne(id: string) {
    return this.prisma.policyRequest.findUnique({ where: { id } });
  }

  async update(id: string, dto: UpdatePolicyRequestDto) {
    const existing = await this.prisma.policyRequest.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Pedido de apólice não encontrado.');
    return this.prisma.policyRequest.update({
      where: { id },
      data: { status: dto.status as PolicyRequestStatus, notes: dto.notes?.trim() || null },
    });
  }
}

import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationChannel, PolicyRequestStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ResendService } from '../../common/resend/resend.service';
import { NOTIFICATION_EXTERNAL_PORT, NotificationExternalPort } from '../integration/ports';
import { CreatePolicyRequestDto } from './dto/create-policy-request.dto';
import { UpdatePolicyRequestDto } from './dto/update-policy-request.dto';

// Cópia opcional dos pedidos para uma caixa da equipa; sem a variável, só os gestores e operadores recebem.
const DEV_EMAIL = process.env.POLICY_REQUEST_DEV_EMAIL?.trim() ?? '';

/** Strings maiores (fotos, base64, assinaturas) não se guardam: só servem os dados de identificação. */
export const ANGOFIND_MAX_STRING = 2_000;
/** Tamanho máximo do angofindData guardado, depois de limpo. */
export const ANGOFIND_MAX_JSON = 20_000;
const NUL = /\u0000/g;

/**
 * O Postgres não aceita o carácter \u0000 em texto nem em jsonb (22P05), e o AngoFind pode trazer fotos em base64.
 * Tira o \u0000 de chaves e valores, descarta strings longas e corta a profundidade; o resto fica igual.
 */
export function sanitizeAngofindData(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const clean = value.replace(NUL, '');
    return clean.length > ANGOFIND_MAX_STRING ? undefined : clean;
  }
  if (depth >= 6) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((v) => sanitizeAngofindData(v, depth + 1)).filter((v) => v !== undefined);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      const clean = sanitizeAngofindData(v, depth + 1);
      if (clean !== undefined) out[k.replace(NUL, '').slice(0, 100)] = clean;
    }
    return out;
  }
  return undefined;
}

function angofindForStorage(data: Record<string, unknown> | undefined): object | undefined {
  if (!data) return undefined;
  const clean = sanitizeAngofindData(data);
  if (!clean || typeof clean !== 'object') return undefined;
  return JSON.stringify(clean).length > ANGOFIND_MAX_JSON ? { truncated: true } : clean;
}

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
        ni: dto.ni.replace(NUL, '').trim().toUpperCase(),
        phoneNumber,
        insuranceValue: dto.insuranceValue,
        customerName: dto.customerName?.replace(NUL, '').trim() || null,
        angofindData: angofindForStorage(dto.angofindData),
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

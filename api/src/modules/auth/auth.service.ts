import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NotificationChannel, User, UserRole } from '@prisma/client';
import { assertPlainLanguage } from '@shared/engine';
import * as argon2 from 'argon2';
import { AuditService } from '../../common/audit/audit.service';
import { AuthenticatedUser, JwtPayload } from '../../common/auth/auth.types';
import { RuleException } from '../../common/filters/rule-exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AUTH_EXTERNAL_PORT,
  AuthExternalPort,
  NOTIFICATION_EXTERNAL_PORT,
  NotificationExternalPort,
} from '../integration/ports';
import { LoginDto, OtpRequestDto, OtpVerifyDto } from './dto/auth.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { RegisterDto } from './dto/register.dto';
import { TelcoSmsService } from '@/common/telco-sms/telco-sms.service';
import { ResendService } from '@/common/resend/resend.service';

export interface SanitizedUser {
  id: string;
  role: UserRole;
  name: string;
  phone: string | null;
  email: string | null;
  documentId: string | null;
  cooperativeName: string | null;
  isActive: boolean;
  createdAt: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telcoSmsService: TelcoSmsService,
    private readonly resendService: ResendService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    @Inject(AUTH_EXTERNAL_PORT)
    private readonly authExternalPort: AuthExternalPort,
    @Inject(NOTIFICATION_EXTERNAL_PORT)
    private readonly notificationExternalPort: NotificationExternalPort,
  ) { }

  private sanitizeUser(user: User): SanitizedUser {
    return {
      id: user.id,
      role: user.role,
      name: user.name,
      phone: user.phone,
      email: user.email,
      documentId: user.documentId,
      cooperativeName: user.cooperativeName,
      isActive: user.isActive,
      createdAt: user.createdAt.toISOString(),
    };
  }

  private async signToken(user: User): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      role: user.role,
      name: user.name,
      email: user.email ?? undefined,
      phone: user.phone ?? undefined,
    };
    return this.jwtService.signAsync(payload);
  }

  async register(dto: RegisterDto): Promise<{ user: SanitizedUser }> {
    const idCheck = await this.authExternalPort.validateIdentity(
      dto.documentId,
      dto.name,
    );
    if (!idCheck.valid) {
      throw new RuleException(
        'INVALID_DOCUMENT_ID',
        'Documento de identificação inválido para registo.',
        'RN-01',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const existingPhone = await this.prisma.user.findUnique({
      where: { phone: dto.phone.trim() },
      select: { id: true },
    });
    if (existingPhone) {
      throw new RuleException(
        'PHONE_ALREADY_REGISTERED',
        'Já existe uma conta registada com este número de telefone.',
        'RN-01',
        HttpStatus.CONFLICT,
      );
    }

    if (dto.email && dto.email.trim().length > 0) {
      const existingEmail = await this.prisma.user.findUnique({
        where: { email: dto.email.trim().toLowerCase() },
        select: { id: true },
      });
      if (existingEmail) {
        throw new RuleException(
          'EMAIL_ALREADY_REGISTERED',
          'Já existe uma conta registada com este email.',
          'RN-01',
          HttpStatus.CONFLICT,
        );
      }
    }

    const passwordHash =
      dto.password && dto.password.length > 0
        ? await argon2.hash(dto.password)
        : null;

    let created: User;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            role: UserRole.CLIENT,
            name: dto.name.trim(),
            phone: dto.phone.trim(),
            email: dto.email ? dto.email.trim().toLowerCase() : null,
            documentId: idCheck.documentId,
            passwordHash,
            cooperativeName: dto.cooperativeName?.trim() || null,
            isActive: true,
          },
        });

        await this.auditService.record(tx, {
          actorId: user.id,
          actorRole: user.role,
          action: 'AUTH_REGISTER',
          entityType: 'User',
          entityId: user.id,
          ruleCode: 'RN-01',
          payloadJson: {
            phone: user.phone,
            documentId: user.documentId,
            cooperativeName: user.cooperativeName,
            identitySource: idCheck.source,
          },
        });

        return user;
      });
    } catch (error: unknown) {
      const errorCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (errorCode === 'P2002') {
        const target =
          typeof error === 'object' && error !== null && 'meta' in error
            ? String((error as { meta?: { target?: unknown } }).meta?.target ?? '')
            : '';
        if (target.toLowerCase().includes('email')) {
          throw new RuleException(
            'EMAIL_ALREADY_REGISTERED',
            'Já existe uma conta registada com este email.',
            'RN-01',
            HttpStatus.CONFLICT,
          );
        }
        throw new RuleException(
          'PHONE_ALREADY_REGISTERED',
          'Já existe uma conta registada com este número de telefone.',
          'RN-01',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }

    // Envio em segundo plano: uma falha do email nunca pode derrubar o processo nem o registo.
    void this.resendService
      .sendEmail(created.email, `Conta criada com sucesso. Bem-vindo a Nossa Protecção Rural, ${created.name}!`)
      .catch((error: unknown) => this.logger.warn(`Falha ao enviar email de boas-vindas: ${String(error)}`));

    return { user: this.sanitizeUser(created) };
  }

  async requestOtp(dto: OtpRequestDto): Promise<{ sent: boolean; expiresAt: string }> {
    const phone = dto.phone.trim();
    const user = await this.prisma.user.findUnique({
      where: { phone },
    });
    if (!user) {
      throw new RuleException(
        'USER_NOT_FOUND',
        'Conta não encontrada para o número de telefone indicado.',
        'RN-01',
        HttpStatus.NOT_FOUND,
      );
    }
    if (!user.isActive) {
      throw new RuleException(
        'USER_INACTIVE',
        'Conta desactivada. Contacte o apoio ao cliente.',
        'RN-01',
        HttpStatus.FORBIDDEN,
      );
    }

    const otpResult = await this.authExternalPort.requestOtp(phone);
    const summaryText = `O seu código de acesso à NOSSA Protecção Rural é ${otpResult.otpCode}. Válido por 10 minutos.`;
    assertPlainLanguage(summaryText);
    // Envio em segundo plano: uma falha do SMS real nunca pode derrubar o processo.
    void this.telcoSmsService
      .sendSms(phone, summaryText)
      .catch((error: unknown) => this.logger.warn(`Falha ao enviar SMS: ${String(error)}`));

    await this.notificationExternalPort.dispatchNotification({
      userId: user.id,
      channel: NotificationChannel.SMS,
      phoneNumber: phone,
      messageType: 'OTP',
      summaryText,
      payloadJson: {
        otp: otpResult.otpCode,
        code: otpResult.otpCode,
        reference: otpResult.reference,
        expiresAt: otpResult.expiresAt,
      },
    });

    await this.auditService.record(null, {
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_OTP_REQUEST',
      entityType: 'User',
      entityId: user.id,
      ruleCode: 'RN-01',
      payloadJson: {
        phone,
        reference: otpResult.reference,
        expiresAt: otpResult.expiresAt,
      },
    });

    return {
      sent: true,
      expiresAt: otpResult.expiresAt,
    };
  }

  async verifyOtp(
    dto: OtpVerifyDto,
  ): Promise<{ accessToken: string; user: SanitizedUser }> {
    const phone = dto.phone.trim();
    const user = await this.prisma.user.findUnique({
      where: { phone },
    });
    if (!user || !user.isActive) {
      throw new RuleException(
        'INVALID_OTP_OR_USER',
        'Conta inválida ou inactiva.',
        'RN-01',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const check = await this.authExternalPort.verifyOtp(phone, dto.code);
    if (!check.valid) {
      await this.auditService.record(null, {
        actorId: user.id,
        actorRole: user.role,
        action: 'AUTH_OTP_VERIFY_FAILED',
        entityType: 'User',
        entityId: user.id,
        ruleCode: 'RN-01',
        payloadJson: { phone, reason: check.reason ?? 'OTP_MISMATCH' },
      });
      throw new RuleException(
        'INVALID_OTP',
        'Código de verificação inválido ou expirado.',
        'RN-01',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const accessToken = await this.signToken(user);

    await this.auditService.record(null, {
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_OTP_VERIFY',
      entityType: 'User',
      entityId: user.id,
      ruleCode: 'RN-01',
      payloadJson: { phone },
    });

    return {
      accessToken,
      user: this.sanitizeUser(user),
    };
  }

  async login(
    dto: LoginDto,
  ): Promise<{ accessToken: string; user: SanitizedUser }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user || !user.passwordHash || !user.isActive) {
      throw new RuleException(
        'INVALID_CREDENTIALS',
        'Credenciais inválidas.',
        'RN-01',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) {
      await this.auditService.record(null, {
        actorId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        ruleCode: 'RN-01',
        payloadJson: { email },
      });
      throw new RuleException(
        'INVALID_CREDENTIALS',
        'Credenciais inválidas.',
        'RN-01',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const accessToken = await this.signToken(user);

    await this.auditService.record(null, {
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      ruleCode: 'RN-01',
      payloadJson: { email, role: user.role },
    });

    return {
      accessToken,
      user: this.sanitizeUser(user),
    };
  }

  /** Corrigir o nome (perfil). Fica na cadeia de auditoria com o nome antigo e o novo. */
  async updateProfile(
    current: AuthenticatedUser,
    dto: UpdateProfileDto,
  ): Promise<SanitizedUser> {
    const before = await this.getProfile(current.id);
    if (before.name === dto.name) return before;
    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: current.id },
        data: { name: dto.name },
      });
      await this.auditService.record(tx, {
        actorId: current.id,
        actorRole: current.role,
        action: 'PROFILE_NAME_UPDATED',
        entityType: 'User',
        entityId: current.id,
        ruleCode: 'RN-01',
        payloadJson: { previousName: before.name, name: dto.name },
      });
      return user;
    });
    return this.sanitizeUser(updated);
  }

  async getProfile(userId: string): Promise<SanitizedUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new RuleException(
        'USER_NOT_FOUND',
        'Utilizador não encontrado.',
        'RN-01',
        HttpStatus.NOT_FOUND,
      );
    }
    if (!user.isActive) {
      throw new RuleException(
        'USER_INACTIVE',
        'Conta desactivada. Contacte o apoio ao cliente.',
        'RN-01',
        HttpStatus.FORBIDDEN,
      );
    }
    return this.sanitizeUser(user);
  }
}

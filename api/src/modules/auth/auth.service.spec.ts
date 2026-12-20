import { HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NotificationChannel, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { RuleException } from '../../common/filters/rule-exception';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const fixedCreatedAt = new Date('2026-10-15T10:00:00.000Z');

  function makeDeps() {
    const prisma: any = {
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };
    const jwtService: Partial<JwtService> = {
      signAsync: jest.fn().mockResolvedValue('jwt.token.signed'),
    };
    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };
    const authExternalPort: any = {
      validateIdentity: jest
        .fn()
        .mockResolvedValue({ valid: true, documentId: '004512345CN041', source: 'LOCAL_SIMULATED' }),
      requestOtp: jest.fn().mockResolvedValue({
        phone: '+244923000111',
        otpCode: '654321',
        expiresAt: '2026-10-15T10:10:00.000Z',
        reference: 'SIM-OTP-1',
      }),
      verifyOtp: jest.fn().mockResolvedValue({ valid: true }),
    };
    const notificationExternalPort: any = {
      dispatchNotification: jest.fn().mockResolvedValue({
        notificationId: 'notif-1',
        status: 'SIMULATED',
        dispatchedAtIso: '2026-10-15T10:00:00.000Z',
      }),
    };

    const telcoSmsService: any = {
      sendSms: jest.fn().mockResolvedValue(undefined),
    };

    const resendService: any = {
      sendEmail: jest.fn().mockResolvedValue(undefined),
    };

    const service = new AuthService(
      prisma,
      telcoSmsService,
      resendService,
      jwtService as JwtService,
      auditService,
      authExternalPort,
      notificationExternalPort,
    );

    return {
      service,
      prisma,
      jwtService,
      auditService,
      authExternalPort,
      notificationExternalPort,
    };
  }

  it('registers CLIENT without accessToken, validates identity, and records audit (RN-01, RN-52)', async () => {
    const { service, prisma, auditService } = makeDeps();
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({
      id: 'user-1',
      role: UserRole.CLIENT,
      name: 'Dona Esperança',
      phone: '+244923000111',
      email: null,
      documentId: '004512345CN041',
      passwordHash: null,
      cooperativeName: 'Cela',
      isActive: true,
      createdAt: fixedCreatedAt,
      updatedAt: fixedCreatedAt,
    });

    const result = await service.register({
      name: 'Dona Esperança',
      phone: '+244923000111',
      documentId: '004512345CN041',
      cooperativeName: 'Cela',
    });

    expect((result as any).accessToken).toBeUndefined();
    expect(result.user.role).toBe(UserRole.CLIENT);
    expect((result.user as any).passwordHash).toBeUndefined();
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        action: 'AUTH_REGISTER',
        ruleCode: 'RN-01',
      }),
    );
  });

  it('rejects duplicate phone registration with 409 RN-01', async () => {
    const { service, prisma } = makeDeps();
    prisma.user.findUnique.mockResolvedValue({ id: 'existing-user' });

    await expect(
      service.register({
        name: 'Dup',
        phone: '+244923000111',
        documentId: '004512345CN041',
      }),
    ).rejects.toMatchObject({
      rule: 'RN-01',
    });
  });

  it('dispatches plain-language OTP SMS via NOTIFICATION_EXTERNAL_PORT', async () => {
    const { service, prisma, notificationExternalPort } = makeDeps();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: UserRole.CLIENT,
      name: 'Dona Esperança',
      phone: '+244923000111',
      isActive: true,
    });

    const res = await service.requestOtp({ phone: '+244923000111' });
    expect(res.sent).toBe(true);
    expect(notificationExternalPort.dispatchNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: NotificationChannel.SMS,
        messageType: 'OTP',
        payloadJson: expect.objectContaining({ otp: '654321', code: '654321' }),
      }),
    );
  });

  it('rejects OTP request for unknown phone with 404 RN-01', async () => {
    const { service, prisma } = makeDeps();
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.requestOtp({ phone: '+244900000999' }),
    ).rejects.toBeInstanceOf(RuleException);
  });

  it('verifies valid OTP and issues JWT token', async () => {
    const { service, prisma, jwtService } = makeDeps();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      role: UserRole.CLIENT,
      name: 'Dona Esperança',
      phone: '+244923000111',
      email: null,
      documentId: '004512345CN041',
      cooperativeName: null,
      isActive: true,
      createdAt: fixedCreatedAt,
    });

    const res = await service.verifyOtp({ phone: '+244923000111', code: '654321' });
    expect(res.accessToken).toBe('jwt.token.signed');
    expect(jwtService.signAsync).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-1', role: UserRole.CLIENT }),
    );
  });

  it('authenticates MANAGER with argon2 password hash and rejects wrong password', async () => {
    const { service, prisma } = makeDeps();
    const hash = await argon2.hash('senha-ficticia-teste-unitario');
    prisma.user.findUnique.mockResolvedValue({
      id: 'mgr-1',
      role: UserRole.MANAGER,
      name: 'Gestor',
      phone: '+244900000001',
      email: 'gestor@nossa.ao',
      documentId: '001',
      passwordHash: hash,
      cooperativeName: null,
      isActive: true,
      createdAt: fixedCreatedAt,
    });

    const ok = await service.login({
      email: 'gestor@nossa.ao',
      password: 'senha-ficticia-teste-unitario',
    });
    expect(ok.accessToken).toBe('jwt.token.signed');
    expect((ok.user as any).passwordHash).toBeUndefined();

    await expect(
      service.login({
        email: 'gestor@nossa.ao',
        password: 'WrongPassword!',
      }),
    ).rejects.toMatchObject({
      rule: 'RN-01',
      status: HttpStatus.UNAUTHORIZED,
    });
  });
});

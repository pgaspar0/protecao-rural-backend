import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard (RN-AUTH)', () => {
  let jwtService: JwtService;
  let reflector: Reflector;
  let prisma: { user: { findUnique: jest.Mock } };
  let guard: JwtAuthGuard;

  beforeEach(() => {
    jwtService = new JwtService({ secret: 'test-jwt-secret-key-123456' });
    reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as Reflector;
    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          role: UserRole.CLIENT,
          name: 'Dona Ndapandula',
          email: null,
          phone: '+244900000003',
          isActive: true,
        }),
      },
    };
    guard = new JwtAuthGuard(reflector, jwtService, prisma as any);
  });

  function makeContext(authHeader?: string): {
    context: ExecutionContext;
    request: { headers: Record<string, string>; user?: unknown };
  } {
    const request: { headers: Record<string, string>; user?: unknown } = {
      headers: authHeader ? { authorization: authHeader } : {},
    };
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  it('rejects tampered JWT signature with 401 INVALID_AUTH_TOKEN', async () => {
    const valid = await jwtService.signAsync({ sub: 'user-1', role: 'CLIENT' });
    const tampered = `${valid.slice(0, -4)}xxxx`;
    const { context } = makeContext(`Bearer ${tampered}`);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects expired JWT with 401 INVALID_AUTH_TOKEN', async () => {
    const expired = await jwtService.signAsync(
      { sub: 'user-1', role: 'CLIENT' },
      { expiresIn: -10 },
    );
    const { context } = makeContext(`Bearer ${expired}`);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects JWT missing sub or with whitespace/non-string sub', async () => {
    const missingSub = await jwtService.signAsync({ role: 'CLIENT' });
    await expect(
      guard.canActivate(makeContext(`Bearer ${missingSub}`).context),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const blankSub = await jwtService.signAsync({ sub: '   ', role: 'CLIENT' });
    await expect(
      guard.canActivate(makeContext(`Bearer ${blankSub}`).context),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const numericSub = await jwtService.signAsync({ sub: 123, role: 'CLIENT' });
    await expect(
      guard.canActivate(makeContext(`Bearer ${numericSub}`).context),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects JWT with unknown role SUPERADMIN', async () => {
    const badRole = await jwtService.signAsync({
      sub: 'user-1',
      role: 'SUPERADMIN',
    });
    await expect(
      guard.canActivate(makeContext(`Bearer ${badRole}`).context),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects deleted, inactive, or role-mismatched user in DB', async () => {
    const token = await jwtService.signAsync({
      sub: 'user-1',
      role: UserRole.CLIENT,
    });

    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(
      guard.canActivate(makeContext(`Bearer ${token}`).context),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      role: UserRole.CLIENT,
      name: 'Inactive',
      email: null,
      phone: '+244900000003',
      isActive: false,
    });
    await expect(
      guard.canActivate(makeContext(`Bearer ${token}`).context),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      role: UserRole.MANAGER,
      name: 'Promoted',
      email: 'm@nossa.ao',
      phone: null,
      isActive: true,
    });
    await expect(
      guard.canActivate(makeContext(`Bearer ${token}`).context),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts valid active user JWT and populates request.user from DB', async () => {
    const token = await jwtService.signAsync({
      sub: 'user-1',
      role: UserRole.CLIENT,
    });
    const { context, request } = makeContext(`Bearer ${token}`);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({
      id: 'user-1',
      role: UserRole.CLIENT,
      name: 'Dona Ndapandula',
      email: undefined,
      phone: '+244900000003',
    });
  });
});

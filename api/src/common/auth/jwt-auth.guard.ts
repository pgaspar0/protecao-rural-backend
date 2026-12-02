import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser, JwtPayload } from './auth.types';
import { IS_PUBLIC_KEY } from './public.decorator';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException({
        code: 'MISSING_AUTH_TOKEN',
        message: 'Autenticação necessária para aceder a este recurso.',
        rule: 'RN-AUTH',
      });
    }

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token);
      if (
        !payload ||
        typeof payload.sub !== 'string' ||
        payload.sub.trim().length === 0 ||
        !Object.values(UserRole).includes(payload.role as UserRole)
      ) {
        throw new UnauthorizedException({
          code: 'INVALID_AUTH_TOKEN',
          message: 'Token de autenticação inválido.',
          rule: 'RN-AUTH',
        });
      }

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          role: true,
          name: true,
          email: true,
          phone: true,
          isActive: true,
        },
      });
      if (!user || !user.isActive || user.role !== payload.role) {
        throw new UnauthorizedException({
          code: 'INVALID_AUTH_TOKEN',
          message: 'Token de autenticação inválido, revogado ou utilizador inactivo.',
          rule: 'RN-AUTH',
        });
      }

      request.user = {
        id: user.id,
        role: user.role,
        name: user.name,
        email: user.email ?? undefined,
        phone: user.phone ?? undefined,
      };
      return true;
    } catch {
      throw new UnauthorizedException({
        code: 'INVALID_AUTH_TOKEN',
        message: 'Token de autenticação inválido ou expirado.',
        rule: 'RN-AUTH',
      });
    }
  }

  private extractBearerToken(request: Request): string | undefined {
    const header = request.headers.authorization;
    if (!header || typeof header !== 'string') {
      return undefined;
    }
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return undefined;
    }
    return token.trim();
  }
}

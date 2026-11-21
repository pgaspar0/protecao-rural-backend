import { UserRole } from '@prisma/client';

export type AppUserRole = `${UserRole}`;

export interface AuthenticatedUser {
  id: string;
  role: AppUserRole;
  name: string;
  email?: string;
  phone?: string;
}

export interface JwtPayload {
  sub: string;
  role: AppUserRole;
  name: string;
  email?: string;
  phone?: string;
}

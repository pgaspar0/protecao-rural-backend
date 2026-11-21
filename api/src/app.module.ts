import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';
import { RolesGuard } from './common/auth/roles.guard';
import { ClockModule } from './common/clock/clock.module';
import { RuleExceptionFilter } from './common/filters/rule-exception.filter';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { FarmsModule } from './modules/farms/farms.module';
import { IntegrationModule } from './modules/integration/integration.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { ProductsModule } from './modules/products/products.module';
import { QuotesModule } from './modules/quotes/quotes.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        ttl: Number(process.env.THROTTLE_TTL_MS || 60000),
        limit: Number(process.env.THROTTLE_LIMIT || 120),
      },
    ]),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const nodeEnv = config.get<string>('NODE_ENV') ?? 'development';
        const configuredSecret = config.get<string>('JWT_SECRET');
        if (nodeEnv === 'production' && (!configuredSecret || configuredSecret.length < 16)) {
          throw new Error('JWT_SECRET must be configured in production mode.');
        }
        return {
          secret: configuredSecret || 'dev-only-jwt-secret-change-before-prod',
          signOptions: {
            expiresIn: config.get<string>('JWT_EXPIRES_IN') || '1d',
          },
        };
      },
    }),
    PrismaModule,
    ClockModule,
    AuditModule,
    IntegrationModule,
    AuthModule,
    FarmsModule,
    ProductsModule,
    QuotesModule,
    PoliciesModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: RuleExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}

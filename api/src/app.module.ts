import { Module } from '@nestjs/common';
import { randomBytes } from 'crypto';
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
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { DemoModule } from './modules/demo/demo.module';
import { EvaluationModule } from './modules/evaluation/evaluation.module';
import { FarmsModule } from './modules/farms/farms.module';
import { IntegrationModule } from './modules/integration/integration.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ObservationsModule } from './modules/observations/observations.module';
import { OpsModule } from './modules/ops/ops.module';
import { OutlookModule } from './modules/outlook/outlook.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { PortfolioModule } from './modules/portfolio/portfolio.module';
import { ProductsModule } from './modules/products/products.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { SourcesModule } from './modules/sources/sources.module';
import { UssdModule } from './modules/ussd/ussd.module';
import { TelcoSmsModule } from './common/telco-sms/telco-sms.module';
import { ResendModule } from './common/resend/resend.module';
import { PolicyRequestsModule } from './modules/policy-requests/policy-requests.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          ttl: Number(
            config.get<string>('THROTTLE_TTL_MS') ??
              process.env.THROTTLE_TTL_MS ??
              60000,
          ),
          limit: Number(
            config.get<string>('THROTTLE_LIMIT') ??
              process.env.THROTTLE_LIMIT ??
              120,
          ),
        },
      ],
    }),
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
          // Sem JWT_SECRET fora de produção: segredo aleatório por arranque (nenhum segredo no código).
          secret: configuredSecret || randomBytes(48).toString('base64url'),
          signOptions: {
            expiresIn: config.get<string>('JWT_EXPIRES_IN') || '1d',
          },
        };
      },
    }),
    PrismaModule,
    ClockModule,
    AuditModule,
    AnnouncementsModule,
    IntegrationModule,
    AuthModule,
    FarmsModule,
    ProductsModule,
    QuotesModule,
    PoliciesModule,
    SourcesModule,
    ObservationsModule,
    NotificationsModule,
    PaymentsModule,
    ClaimsModule,
    EvaluationModule,
    OpsModule,
    UssdModule,
    PortfolioModule,
    OutlookModule,
    JobsModule,
    DemoModule,
    TelcoSmsModule,
    ResendModule,
    PolicyRequestsModule,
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

import { INestApplication, Type, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { applyJsonBodyLimit } from '../../src/common/http/body-limit';
import * as path from 'path';
import request from 'supertest';

export type SupertestTarget = Parameters<typeof request>[0];
export type SupertestAgent = ReturnType<typeof request>;

interface AppModuleExports {
  AppModule?: Type<unknown>;
  default?: Type<unknown>;
}

interface NestTestingModuleBuilder {
  compile(): Promise<NestTestingModule>;
}

interface NestTestingModule {
  createNestApplication(): INestApplication;
}

interface NestTestingStatic {
  createTestingModule(metadata: { imports: Type<unknown>[] }): NestTestingModuleBuilder;
}

interface NestTestingExports {
  Test: NestTestingStatic;
}

export interface ClockUpdatePayload {
  isoDate?: string;
  advanceDays?: number;
  mode?: 'REAL' | 'SIMULATED';
}

export interface ClockStateResponse {
  now: string;
  mode: 'REAL' | 'SIMULATED';
  label: string;
  isSimulated?: boolean;
}

export interface ReplayPayload {
  /** Épocas de replay do CS-MILHO em Cela EEAC (data/replay/). */
  season: '2016/17' | '1999/00' | '2013/14';
  speed?: 'decada' | 'full';
  step?: boolean;
  dekadKey?: string;
}

export interface FailureInjectionPayload {
  type:
    | 'FONTE_INDISPONIVEL'
    | 'DIAS_EM_FALTA'
    | 'MISSING_DAYS'
    | 'VALOR_INVALIDO'
    | 'INVALID_VALUE'
    | 'CONFLITO_FONTES'
    | 'PAYMENT_FAIL'
    | 'CLEAR';
  sourceCode?: string;
  value?: number;
  missingDays?: number;
  clear?: boolean;
}

export interface EvaluationRunPayload {
  season?: string;
  campaignMode?: 'PRODUCTION' | 'REPLAY';
  windowId?: string;
  policyId?: string;
  settlementPhase?: 'ADVANCE' | 'FINAL_SETTLEMENT';
  dekadKey?: string;
}

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  return trimmed.replace(/\/api\/v1$/i, '');
}

export class E2EHarness {
  private app: INestApplication | null = null;
  private liveBaseUrl: string | null = null;

  async init(): Promise<void> {
    const rawBaseUrl = process.env.BASE_URL?.trim();
    if (rawBaseUrl) {
      this.liveBaseUrl = normalizeBaseUrl(rawBaseUrl);
      return;
    }

    process.env.DEMO_MODE = process.env.DEMO_MODE || 'true';
    process.env.THROTTLE_LIMIT = process.env.THROTTLE_LIMIT || '10000';
    if (!process.env.DATABASE_URL) {
      throw new Error('Defina DATABASE_URL no .env para os testes E2E (ver .env.example).');
    }

    const nestTestingPath = '@nestjs/testing';
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Test } = require(nestTestingPath) as NestTestingExports;

    const appModulePath: string = path.resolve(__dirname, '../../src/app.module');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const loadedModule = require(appModulePath) as AppModuleExports;
    const AppModuleClass = loadedModule.AppModule ?? loadedModule.default;

    if (!AppModuleClass) {
      throw new Error(`Unable to resolve AppModule from ${appModulePath}`);
    }

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModuleClass],
    }).compile();

    const nestApp = moduleFixture.createNestApplication() as NestExpressApplication;
    applyJsonBodyLimit(nestApp);
    nestApp.setGlobalPrefix('api/v1');
    nestApp.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );

    await nestApp.init();
    this.app = nestApp;
  }

  target(): SupertestTarget {
    if (this.liveBaseUrl) {
      return this.liveBaseUrl;
    }
    if (!this.app) {
      throw new Error('E2EHarness not initialized. Call await harness.init() first.');
    }
    return this.app.getHttpServer() as SupertestTarget;
  }

  agent(): SupertestAgent {
    return request(this.target());
  }

  isLiveMode(): boolean {
    return this.liveBaseUrl !== null;
  }

  async close(): Promise<void> {
    if (this.app) {
      await this.app.close();
      this.app = null;
    }
  }

  async getClock(managerToken: string): Promise<ClockStateResponse> {
    const res = await this.agent()
      .get('/api/v1/demo/clock')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    return res.body as ClockStateResponse;
  }

  async setClock(managerToken: string, payload: ClockUpdatePayload): Promise<ClockStateResponse> {
    const res = await this.agent()
      .post('/api/v1/demo/clock')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to set clock (${res.status}): ${JSON.stringify(res.body)}`);
    }
    return res.body as ClockStateResponse;
  }

  async resetDemo(managerToken: string): Promise<Record<string, unknown>> {
    const res = await this.agent()
      .post('/api/v1/demo/reset')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({});
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to reset demo (${res.status}): ${JSON.stringify(res.body)}`);
    }
    return res.body as Record<string, unknown>;
  }

  async injectFailure(
    managerToken: string,
    payload: FailureInjectionPayload,
  ): Promise<Record<string, unknown>> {
    const res = await this.agent()
      .post('/api/v1/demo/failures')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to inject failure (${res.status}): ${JSON.stringify(res.body)}`);
    }
    return res.body as Record<string, unknown>;
  }

  async runReplay(
    managerToken: string,
    payload: ReplayPayload,
  ): Promise<Record<string, unknown>> {
    const res = await this.agent()
      .post('/api/v1/demo/replay')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to run replay (${res.status}): ${JSON.stringify(res.body)}`);
    }
    return res.body as Record<string, unknown>;
  }

  async getReplayStatus(managerToken: string): Promise<Record<string, unknown>> {
    const res = await this.agent()
      .get('/api/v1/demo/replay/status')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    return res.body as Record<string, unknown>;
  }

  async runEvaluation(
    managerToken: string,
    payload: EvaluationRunPayload = {},
  ): Promise<Record<string, unknown>> {
    const res = await this.agent()
      .post('/api/v1/admin/evaluations/run')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(payload);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Failed to run evaluation (${res.status}): ${JSON.stringify(res.body)}`);
    }
    return res.body as Record<string, unknown>;
  }

  async verifyAudit(managerToken: string): Promise<{ valid: boolean; totalEntries: number; brokenAtId?: string }> {
    const res = await this.agent()
      .get('/api/v1/admin/audit/verify')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    return res.body as { valid: boolean; totalEntries: number; brokenAtId?: string };
  }
}

export async function createE2EHarness(): Promise<E2EHarness> {
  const harness = new E2EHarness();
  await harness.init();
  return harness;
}

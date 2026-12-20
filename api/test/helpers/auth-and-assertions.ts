import { randomBytes } from 'crypto';
import { Response } from 'supertest';
import { E2EHarness } from './harness';

export type UserRole = 'CLIENT' | 'MANAGER' | 'OPERATOR';

export interface AuthUser {
  id: string;
  role: UserRole;
  name: string;
  phone?: string;
  email?: string;
  documentId?: string;
  cooperativeName?: string;
}

export interface AuthSession {
  accessToken: string;
  user: AuthUser;
  phone: string;
  documentId: string;
}

export interface RuleErrorBody {
  code: string;
  message: string;
  rule: string;
}

export interface TwoLayerExplanation {
  summary: string;
  calculation: {
    rules?: string[];
    ruleCodes?: string[];
    sources?: unknown;
    observedRainfallMm?: string;
    thresholds?: unknown;
    hashes?: unknown;
    datasetHash?: string;
    [key: string]: unknown;
  };
}

export interface FarmPayload {
  name: string;
  province: string;
  municipality: string;
  lat: number;
  lon: number;
  declaredAreaHa: number;
  declaredCrop: string;
  climateZone?: 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';
}

export interface FarmResponse {
  id: string;
  ownerId: string;
  name: string;
  province: string;
  municipality: string;
  climateZone: string;
  lat: number;
  lon: number;
  pixelId: string;
  nearestInametStationId?: string;
  declaredAreaHa: string | number;
  declaredCrop: string;
  ggpenEstimatedAreaHa?: string | number;
  ggpenCropType?: string;
  ggpenLandUseClass?: string;
  ggpenNdviBaseline?: string | number;
  ggpenNdviTier?: string;
  slopePct?: string | number;
  elevationM?: string | number;
  drainageClass?: string;
  warnings?: string[];
}

export interface QuoteResponse {
  id: string;
  farmId: string;
  productVersionId: string;
  campaignMode: 'PRODUCTION' | 'REPLAY';
  season: string;
  capitalKz: string | number;
  pureRatePct: string | number;
  commercialRatePct: string | number;
  finalRatePct: string | number;
  totalPremiumKz: string | number;
  sponsorShareKz: string | number;
  farmerShareKz: string | number;
  subsidyPct: string | number;
  triggerT: string | number;
  exitE: string | number;
  historicalTriggerCount: number;
  historicalTotalYears: number;
  severityTable?: Array<{
    severity: string;
    label?: string;
    rainfallMm: string | number;
    payoutPct: string | number;
    payoutKz: string | number;
  }>;
  severityTableJson?: Array<{
    severity: string;
    label?: string;
    rainfallMm: string | number;
    payoutPct: string | number;
    payoutKz: string | number;
  }>;
  summary?: string;
  calculation?: TwoLayerExplanation['calculation'];
  explanation?: TwoLayerExplanation;
  explanationJson?: TwoLayerExplanation;
  expiresAt: string;
  status: string;
}

export interface PolicyResponse {
  id: string;
  policyNumber: string;
  status: string;
  quoteId: string;
  farmId: string;
  productVersionId: string;
  campaignMode: 'PRODUCTION' | 'REPLAY';
  season: string;
  capitalKz: string | number;
  farmerShareKz: string | number;
  sponsorShareKz: string | number;
  sponsorReceivableStatus?: string;
  acceptedTermsVersion?: string;
  externalIssuanceRef?: string;
}

export interface ObservationIngestItem {
  pixelId: string;
  stationId?: string;
  observedDate: string;
  variable: 'PRECIP_MM' | 'NDVI' | 'SOIL_MOISTURE' | 'TMAX_C' | 'SPI_3';
  valueDecimal: string | number;
  unit?: string;
  rawFileRef?: string;
  rawFileSha256?: string;
}

export const FORBIDDEN_CLIENT_TERMS: readonly string[] = [
  'limiar',
  'indicador',
  'sinistro',
  'evento',
];

export const FORBIDDEN_CLIENT_REGEX = /\b(limiar|indicador|sinistro|evento)/i;
export const FORBIDDEN_SUBSTRING_REGEX = /(limiar|indicador|sinistro|evento)/i;

export const COORDS = {
  // Cuanza Sul: lavras a menos de 20 km de uma estação INAMET de referência (RN-02).
  CELA_EEAC: { province: 'Cuanza Sul', municipality: 'Cela', lat: -11.29, lon: 15.0, climateZone: 'R3' as const },
  CELA_BAMBUCA: { province: 'Cuanza Sul', municipality: 'Cela', lat: -11.12, lon: 15.02, climateZone: 'R3' as const },
  GABELA: { province: 'Cuanza Sul', municipality: 'Amboim', lat: -10.87, lon: 14.37, climateZone: 'R3' as const },
  MUSSENDE: { province: 'Cuanza Sul', municipality: 'Mussende', lat: -10.53, lon: 16.02, climateZone: 'R3' as const },
  // Cuanza Sul sem estação a menos de 20 km: fora da cobertura (RN-02).
  SUMBE: { province: 'Cuanza Sul', municipality: 'Sumbe', lat: -11.2, lon: 13.84, climateZone: 'R3' as const },
  HUILA_MATALA: { province: 'Huíla', municipality: 'Matala', lat: -14.74, lon: 15.03, climateZone: 'R6' as const },
  BENGUELA: { province: 'Benguela', municipality: 'Benguela', lat: -12.5763, lon: 13.4055, climateZone: 'R3' as const },
  LUANDA: { province: 'Luanda', municipality: 'Belas', lat: -8.8383, lon: 13.2344, climateZone: 'R1' as const },
  CABINDA: { province: 'Cabinda', municipality: 'Cabinda', lat: -5.55, lon: 12.2, climateZone: 'R1' as const },
  MALANJE: { province: 'Malanje', municipality: 'Malanje', lat: -9.5402, lon: 16.341, climateZone: 'R2' as const },
  HUAMBO: { province: 'Huambo', municipality: 'Huambo', lat: -12.7761, lon: 15.7392, climateZone: 'R3' as const },
  BIE: { province: 'Bié', municipality: 'Cuíto', lat: -12.3833, lon: 16.95, climateZone: 'R4' as const },
  NAMIBE: { province: 'Namibe', municipality: 'Moçâmedes', lat: -15.1961, lon: 12.1522, climateZone: 'R5' as const },
  CUANDO_CUBANGO: { province: 'Cuando Cubango', municipality: 'Menongue', lat: -14.6583, lon: 17.691, climateZone: 'R7' as const },
} as const;

/**
 * Piloto CS-MILHO na estação INAMET Cela EEAC (Anexo A): janela 1/11–31/3, normal 737,0 mm,
 * escalões estritos em % da normal (I < 75% → 25%, I < 60% → 50%, I < 45% → 100%), prémio do
 * Anexo A.3 (7,14%). Valores lidos da API e da cache data/cache/cuanza_sul_inamet_1991_2025.json.
 */
export const CS_MILHO_REFERENCE = {
  code: 'CS-MILHO',
  pixelId: 'AO-CSU-CELA-EEAC',
  windowId: 'MILHO_NOV_MAR',
  crop: 'Milho',
  windowStart: '11-01',
  windowDays: 151,
  capitalKz: 100000,
  normalMm: '737.0',
  limit75Mm: '552.75',
  limit60Mm: '442.20',
  limit45Mm: '331.65',
  totalPremiumKz: 7143,
  farmerShareKz: 2858,
  sponsorShareKz: 4285,
  totalPremium50kKz: 3571,
  farmerShare50kKz: 1429,
  sponsorShare50kKz: 2142,
  pureRatePct: '2.94',
  commercialRatePct: '7.14',
  historicalTriggers: 4,
  historicalYears: 34,
  replaySeasonDrought: '2016/17',
  rainfall2016_17: '445.1',
  payout2016_17: 25000,
  replaySeasonNormal: '1999/00',
  rainfall1999_00: '743.4',
  payout1999_00: 0,
} as const;

/** Data de avaliação da época 2026/27: fim da janela (31/3) + 10 dias (Anexo A: seca só no fim). */
export const CS_MILHO_EVALUATION_ISO = '2027-04-11T10:00:00Z';
export const CS_MILHO_WINDOW_START_2026 = '2026-11-01';

const FILE_PREFIX_NUM = randomBytes(3).readUIntBE(0, 3);
const FILE_TAG = FILE_PREFIX_NUM.toString(36).toUpperCase().padStart(5, '0');
let uniqueCounter = 1000;

export function nextSeq(): number {
  uniqueCounter += 1;
  return uniqueCounter;
}

export function uniquePhone(): string {
  const n = nextSeq();
  const mobilePrefix = 91 + (FILE_PREFIX_NUM % 5);
  const filePart = String(Math.floor(FILE_PREFIX_NUM / 5) % 1000).padStart(3, '0');
  const seqPart = String(n).padStart(4, '0');
  return `+244${mobilePrefix}${filePart}${seqPart}`;
}

export function uniqueDocumentId(): string {
  const n = nextSeq();
  return `0045${FILE_TAG}${String(n).padStart(4, '0')}CN041`;
}

export function uniqueEmail(prefix = 'user'): string {
  const n = nextSeq();
  return `${prefix}.${FILE_TAG.toLowerCase()}.${n}@test.nossa.ao`;
}

export function uniqueCode(prefix = 'PROD_CFG'): string {
  const n = nextSeq();
  return `${prefix}_${FILE_TAG}_${n}`;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  const table = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return table[month - 1];
}

export function generateDailyDates(startIsoDate: string, count: number): string[] {
  const [yStr, mStr, dStr] = startIsoDate.split('-');
  let year = Number(yStr);
  let month = Number(mStr);
  let day = Number(dStr);
  const dates: string[] = [];

  for (let i = 0; i < count; i += 1) {
    dates.push(
      `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    );
    day += 1;
    if (day > daysInMonth(year, month)) {
      day = 1;
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
  }
  return dates;
}

export function assertRuleError(
  res: Response,
  expectedStatuses: number | number[],
  expectedRule: string,
): RuleErrorBody {
  const allowed = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
  expect(allowed).toContain(res.status);
  const body = res.body as Partial<RuleErrorBody>;
  expect(typeof body.code).toBe('string');
  expect((body.code ?? '').length).toBeGreaterThan(0);
  expect(typeof body.message).toBe('string');
  expect((body.message ?? '').length).toBeGreaterThan(0);
  expect(body.rule).toBe(expectedRule);
  return body as RuleErrorBody;
}

export function assertStringCleanOfForbiddenWords(text: string, contextLabel = 'summary'): void {
  const normalized = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  for (const word of FORBIDDEN_CLIENT_TERMS) {
    const matched = normalized.includes(word);
    if (matched) {
      throw new Error(
        `RN-89 plain-language violation in ${contextLabel}: found forbidden word "${word}" in "${text}"`,
      );
    }
  }
}

const PLAIN_LANGUAGE_FIELDS = [
  'summary',
  'summaryText',
  'message',
  'text',
  'body',
  'title',
  'description',
  'label',
  'termsText',
] as const;

export function assertPlainLanguageClean(payload: unknown, contextLabel = 'client-response'): void {
  if (typeof payload === 'string') {
    assertStringCleanOfForbiddenWords(payload, contextLabel);
    return;
  }
  if (Array.isArray(payload)) {
    payload.forEach((item, idx) => assertPlainLanguageClean(item, `${contextLabel}[${idx}]`));
    return;
  }
  if (payload !== null && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const field of PLAIN_LANGUAGE_FIELDS) {
      const value = record[field];
      if (typeof value === 'string') {
        assertStringCleanOfForbiddenWords(value, `${contextLabel}.${field}`);
      }
    }
    if (record.explanation && typeof record.explanation === 'object') {
      assertPlainLanguageClean(record.explanation, `${contextLabel}.explanation`);
    }
    if (record.explanationJson && typeof record.explanationJson === 'object') {
      assertPlainLanguageClean(record.explanationJson, `${contextLabel}.explanationJson`);
    }
  }
}

export function assertHasNonEmptySummary(payload: unknown, contextLabel = 'client-response'): void {
  if (Array.isArray(payload)) {
    expect(payload.length).toBeGreaterThan(0);
    payload.forEach((item, idx) => assertHasNonEmptySummary(item, `${contextLabel}[${idx}]`));
    return;
  }
  expect(payload).toBeDefined();
  expect(payload).not.toBeNull();
  const record = payload as Record<string, unknown>;
  const nestedExp = (record.explanation ?? record.explanationJson) as Record<string, unknown> | undefined;
  const summaryCandidate =
    (typeof record.summary === 'string' && record.summary) ||
    (typeof record.summaryText === 'string' && record.summaryText) ||
    (nestedExp && typeof nestedExp.summary === 'string' && nestedExp.summary) ||
    '';
  expect(summaryCandidate.trim().length).toBeGreaterThan(0);
  assertPlainLanguageClean(payload, contextLabel);
}

export function assertUssdFormat(bodyText: string): void {
  expect(typeof bodyText).toBe('string');
  expect(bodyText.startsWith('CON ') || bodyText.startsWith('END ')).toBe(true);
  expect(bodyText.length).toBeLessThanOrEqual(160);
  expect(bodyText).toMatch(/^[\x20-\x7E\r\n]+$/);
  assertStringCleanOfForbiddenWords(bodyText, 'USSD response');
}

export function extractOtpCodeFromMessage(text: string): string | null {
  const match = text.match(/\b(\d{4,6})\b/);
  return match ? match[1] : null;
}

export async function registerClient(
  harness: E2EHarness,
  overrides: {
    name?: string;
    phone?: string;
    documentId?: string;
    cooperativeName?: string;
  } = {},
  managerToken?: string,
): Promise<AuthSession> {
  const phone = overrides.phone ?? uniquePhone();
  const documentId = overrides.documentId ?? uniqueDocumentId();
  const name = overrides.name ?? `Agricultora Teste ${nextSeq()}`;

  const regRes = await harness
    .agent()
    .post('/api/v1/auth/register')
    .send({
      name,
      phone,
      documentId,
      ...(overrides.cooperativeName ? { cooperativeName: overrides.cooperativeName } : {}),
    });

  if (regRes.status < 200 || regRes.status >= 300) {
    throw new Error(`Client registration failed (${regRes.status}): ${JSON.stringify(regRes.body)}`);
  }

  const regBody = regRes.body as {
    accessToken?: string;
    user?: AuthUser;
    id?: string;
    role?: UserRole;
    name?: string;
  };

  if (regBody.accessToken) {
    const user: AuthUser = regBody.user ?? {
      id: regBody.id ?? '',
      role: regBody.role ?? 'CLIENT',
      name: regBody.name ?? name,
      phone,
      documentId,
    };
    return { accessToken: regBody.accessToken, user, phone, documentId };
  }

  const otpReqRes = await harness.agent().post('/api/v1/auth/otp/request').send({ phone });
  if (otpReqRes.status < 200 || otpReqRes.status >= 300) {
    throw new Error(`OTP request failed (${otpReqRes.status}): ${JSON.stringify(otpReqRes.body)}`);
  }

  let otpCode = (otpReqRes.body as { debugOtp?: string; code?: string }).debugOtp
    ?? (otpReqRes.body as { code?: string }).code
    ?? '';

  if (!otpCode) {
    let outboxReq = harness
      .agent()
      .get('/api/v1/demo/sms-outbox')
      .query({ phone });
    if (managerToken) {
      outboxReq = outboxReq.set('Authorization', `Bearer ${managerToken}`);
    }
    let outboxRes = await outboxReq;

    if (outboxRes.status === 401 || outboxRes.status === 403) {
      const mgr = await loginRole(harness, 'MANAGER');
      outboxRes = await harness
        .agent()
        .get('/api/v1/demo/sms-outbox')
        .set('Authorization', `Bearer ${mgr.accessToken}`)
        .query({ phone });
    }

    if (outboxRes.status === 200) {
      const messages = Array.isArray(outboxRes.body)
        ? (outboxRes.body as Array<{ summaryText?: string; message?: string; payloadJson?: Record<string, unknown> }>)
        : [];
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const msg = messages[i];
        const payloadCode =
          msg.payloadJson && typeof msg.payloadJson.otp === 'string'
            ? msg.payloadJson.otp
            : msg.payloadJson && typeof msg.payloadJson.code === 'string'
              ? msg.payloadJson.code
              : null;
        const found = payloadCode ?? extractOtpCodeFromMessage(msg.summaryText ?? msg.message ?? '');
        if (found) {
          otpCode = found;
          break;
        }
      }
    }
  }

  if (!otpCode) {
    throw new Error(`Unable to extract OTP code from /demo/sms-outbox for ${phone}`);
  }

  const verifyRes = await harness
    .agent()
    .post('/api/v1/auth/otp/verify')
    .send({ phone, code: otpCode });

  if (verifyRes.status < 200 || verifyRes.status >= 300) {
    throw new Error(`OTP verify failed (${verifyRes.status}): ${JSON.stringify(verifyRes.body)}`);
  }

  const verifyBody = verifyRes.body as { accessToken: string; user: AuthUser };
  return {
    accessToken: verifyBody.accessToken,
    user: verifyBody.user,
    phone,
    documentId,
  };
}

export async function loginRole(
  harness: E2EHarness,
  role: 'MANAGER' | 'OPERATOR',
): Promise<{ accessToken: string; user: AuthUser }> {
  const email =
    role === 'MANAGER'
      ? process.env.E2E_MANAGER_EMAIL ?? 'gestor@nossa.ao'
      : process.env.E2E_OPERATOR_EMAIL ?? 'operador@nossa.ao';

  // Sem valor por omissão no código (eliminatória 8): as palavras-passe vêm do .env (ver .env.example).
  const password = role === 'MANAGER' ? process.env.E2E_MANAGER_PASSWORD : process.env.E2E_OPERATOR_PASSWORD;
  if (!password) {
    throw new Error(`Defina ${role === 'MANAGER' ? 'E2E_MANAGER_PASSWORD' : 'E2E_OPERATOR_PASSWORD'} no .env para os testes E2E.`);
  }

  const res = await harness
    .agent()
    .post('/api/v1/auth/login')
    .send({ email, password });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Login failed for ${role} (${email}, status ${res.status}): ${JSON.stringify(res.body)}`);
  }

  return res.body as { accessToken: string; user: AuthUser };
}

export async function createFarm(
  harness: E2EHarness,
  clientToken: string,
  overrides: Partial<FarmPayload> = {},
): Promise<FarmResponse> {
  const payload: FarmPayload = {
    name: `Lavra Cela ${nextSeq()}`,
    province: COORDS.CELA_EEAC.province,
    municipality: COORDS.CELA_EEAC.municipality,
    lat: COORDS.CELA_EEAC.lat,
    lon: COORDS.CELA_EEAC.lon,
    declaredAreaHa: 1.5,
    declaredCrop: CS_MILHO_REFERENCE.crop,
    climateZone: COORDS.CELA_EEAC.climateZone,
    ...overrides,
  };

  const res = await harness
    .agent()
    .post('/api/v1/farms')
    .set('Authorization', `Bearer ${clientToken}`)
    .send(payload);

  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`createFarm failed (${res.status}): ${JSON.stringify(res.body)}`);
  }

  return res.body as FarmResponse;
}

export async function createQuote(
  harness: E2EHarness,
  clientToken: string,
  payload: {
    farmId: string;
    capitalKz?: number;
    productVersionId?: string;
    productId?: string;
    subsidyPct?: number;
    ensoLoading?: boolean;
  },
): Promise<QuoteResponse> {
  const res = await harness
    .agent()
    .post('/api/v1/quotes')
    .set('Authorization', `Bearer ${clientToken}`)
    .send({
      capitalKz: CS_MILHO_REFERENCE.capitalKz,
      ...payload,
    });

  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`createQuote failed (${res.status}): ${JSON.stringify(res.body)}`);
  }

  return res.body as QuoteResponse;
}

export async function acceptQuote(
  harness: E2EHarness,
  clientToken: string,
  quoteId: string,
  acceptedTermsVersion = 'v1.0',
): Promise<PolicyResponse> {
  const res = await harness
    .agent()
    .post(`/api/v1/quotes/${quoteId}/accept`)
    .set('Authorization', `Bearer ${clientToken}`)
    .send({ acceptedTermsVersion, acceptBasisRisk: true });

  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`acceptQuote failed (${res.status}): ${JSON.stringify(res.body)}`);
  }

  return res.body as PolicyResponse;
}

export async function payPolicyPremium(
  harness: E2EHarness,
  clientToken: string,
  policyId: string,
  channel: 'UNITEL_MONEY' | 'BANK_TRANSFER' | 'SIMULATED_PAY' = 'SIMULATED_PAY',
): Promise<PolicyResponse> {
  const res = await harness
    .agent()
    .post(`/api/v1/policies/${policyId}/premium-payment`)
    .set('Authorization', `Bearer ${clientToken}`)
    .send({ channel });

  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`payPolicyPremium failed (${res.status}): ${JSON.stringify(res.body)}`);
  }

  return res.body as PolicyResponse;
}

export async function acceptAndPayPolicy(
  harness: E2EHarness,
  clientToken: string,
  quoteId: string,
): Promise<PolicyResponse> {
  const pending = await acceptQuote(harness, clientToken, quoteId);
  return payPolicyPremium(harness, clientToken, pending.id);
}

export async function ingestDailyObservations(
  harness: E2EHarness,
  managerToken: string,
  params: {
    sourceCode: string;
    datasetVersion?: string;
    pixelId: string;
    startDate: string;
    dailyValuesMm: number[];
    rawFileSha256?: string;
    isSimulated?: boolean;
  },
): Promise<{ ingestedCount: number; validCount: number; invalidCount: number }> {
  const dates = generateDailyDates(params.startDate, params.dailyValuesMm.length);
  const sha = params.rawFileSha256 ?? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const datasetVersion =
    params.datasetVersion ??
    `e2e-v1-${process.hrtime.bigint().toString().padStart(20, '0')}-${nextSeq()}`;

  const observations: ObservationIngestItem[] = dates.map((observedDate, idx) => ({
    pixelId: params.pixelId,
    observedDate,
    variable: 'PRECIP_MM',
    valueDecimal: params.dailyValuesMm[idx].toFixed(2),
    unit: 'mm',
    rawFileRef: `e2e_${params.sourceCode.toLowerCase()}.json`,
    rawFileSha256: sha,
  }));

  const res = await harness
    .agent()
    .post('/api/v1/admin/observations/ingest')
    .set('Authorization', `Bearer ${managerToken}`)
    .send({
      sourceCode: params.sourceCode,
      datasetVersion,
      pixelId: params.pixelId,
      isSimulated: params.isSimulated ?? true,
      observations,
    });

  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`ingestDailyObservations failed (${res.status}): ${JSON.stringify(res.body)}`);
  }

  return res.body as { ingestedCount: number; validCount: number; invalidCount: number };
}

export function buildUniformDailySeries(totalMm: number, days = 121): number[] {
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error(`Invalid days count for buildUniformDailySeries: ${days}`);
  }
  const totalCents = Math.round(totalMm * 100);
  const baseCents = Math.floor(totalCents / days);
  const remCents = totalCents - baseCents * days;
  const series = new Array<number>(days);
  for (let i = 0; i < days; i += 1) {
    const dayCents = baseCents + (i < remCents ? 1 : 0);
    const val = dayCents / 100;
    if (val < 0 || val > 300) {
      throw new Error(`Daily value ${val} exceeds RN-32 [0, 300] bounds for total=${totalMm}, days=${days}`);
    }
    series[i] = val;
  }
  return series;
}

export function buildProductConfigPayload(overrides: {
  code?: string;
  name?: string;
  regionName?: string;
  climateZoneCode?: 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7';
  crop?: string;
  direction?: 'SECA' | 'EXCESSO' | 'AMBOS';
  curveMode?: 'LINEAR' | 'ESCALOES';
  settlementModel?: 'PARAMETRIC_AUTOMATIC' | 'HYBRID_REMOTE_SENSING' | 'TRADITIONAL_INDEMNITY';
  triggerT?: string;
  exitE?: string;
  excessTriggerT?: string;
  excessExitE?: string;
  deductiblePct?: string;
  earlyPayoutEnabled?: boolean;
  minElapsedDekads?: number;
  windowId?: string;
  windowLabel?: string;
  startMonthDay?: string;
  endMonthDay?: string;
  breakpoints?: Array<{
    rainfallMm: string;
    payoutPct: string;
    severity: 'SEM_EVENTO' | 'LEVE' | 'MODERADA' | 'SEVERA' | 'MAXIMA';
    directionSide?: 'SECA' | 'EXCESSO';
  }>;
} = {}): Record<string, unknown> {
  const code = overrides.code ?? uniqueCode('PROD_CFG');
  const direction = overrides.direction ?? 'EXCESSO';
  const curveMode = overrides.curveMode ?? 'ESCALOES';
  const triggerT = overrides.triggerT ?? '600.0';
  const exitE = overrides.exitE ?? '800.0';

  const breakpoints = overrides.breakpoints ?? [
    { rainfallMm: '600.0', payoutPct: '25', severity: 'LEVE' },
    { rainfallMm: '700.0', payoutPct: '50', severity: 'MODERADA' },
    { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA' },
  ];

  const configJson = {
    productCode: code,
    version: 1,
    inametParams: {
      regionName: overrides.regionName ?? 'Huíla — Matala',
      climateZoneCode: overrides.climateZoneCode ?? 'R6',
      crop: overrides.crop ?? 'milho',
      agriculturalCalendar: 'Out–Mai',
      cycleDurationDays: 120,
      phenologicalPhases: ['Germinação', 'Crescimento', 'Floração', 'Maturação'],
      climateRisk: direction === 'EXCESSO' ? 'Excesso hídrico severo' : 'Défice hídrico severo',
      relevantIndex: 'Precipitação Acumulada',
      mostSensitivePhase: 'Floração e enchimento de grão',
    },
    settlementModel: overrides.settlementModel ?? 'PARAMETRIC_AUTOMATIC',
    ...(overrides.deductiblePct ? { deductiblePct: overrides.deductiblePct } : {}),
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '50000',
    maxCapitalKz: '150000',
    loadingPct: '30',
    minRatePct: '5',
    maxRatePct: '20',
    defaultSubsidyPct: '60',
    windows: [
      {
        windowId: overrides.windowId ?? 'JANELA_UNICA',
        label: overrides.windowLabel ?? 'Campanha Principal (Dez–Mar)',
        startMonthDay: overrides.startMonthDay ?? '12-01',
        endMonthDay: overrides.endMonthDay ?? '03-31',
        weightPct: '100',
        direction,
        triggerT,
        exitE,
        ...(overrides.excessTriggerT ? { excessTriggerT: overrides.excessTriggerT } : {}),
        ...(overrides.excessExitE ? { excessExitE: overrides.excessExitE } : {}),
        curveMode,
        breakpoints,
      },
    ],
    earlyPayout: {
      enabled: overrides.earlyPayoutEnabled ?? false,
      percentileKey: 'P95_RESTANTE',
      minElapsedDekads: overrides.minElapsedDekads ?? 3,
    },
  };

  return {
    code,
    name: overrides.name ?? `Produto Configurável ${code}`,
    isPilot: false,
    active: true,
    initialVersion: {
      settlementModel: overrides.settlementModel ?? 'PARAMETRIC_AUTOMATIC',
      configJson,
      termsText: `Condições Gerais do produto ${code} (versão 1). Cobertura paramétrica por chuva acumulada.`,
    },
  };
}

export async function createAndPublishProduct(
  harness: E2EHarness,
  managerToken: string,
  overrides: Parameters<typeof buildProductConfigPayload>[0] = {},
): Promise<{ productId: string; code: string; versionId: string; versionNumber: number }> {
  const payload = buildProductConfigPayload(overrides);
  const createRes = await harness
    .agent()
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${managerToken}`)
    .send(payload);

  if (createRes.status !== 201 && createRes.status !== 200) {
    throw new Error(`createProduct failed (${createRes.status}): ${JSON.stringify(createRes.body)}`);
  }

  const productBody = createRes.body as {
    id: string;
    code: string;
    versions?: Array<{ id: string; version: number; status: string }>;
  };

  let versionNumber = productBody.versions?.[0]?.version ?? 1;
  let versionId = productBody.versions?.[0]?.id ?? '';

  if (!versionId) {
    const initVer = payload.initialVersion as Record<string, unknown>;
    const verRes = await harness
      .agent()
      .post(`/api/v1/admin/products/${productBody.id}/versions`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(initVer);

    if (verRes.status !== 201 && verRes.status !== 200) {
      throw new Error(`createVersion failed (${verRes.status}): ${JSON.stringify(verRes.body)}`);
    }
    const verBody = verRes.body as { id: string; version: number };
    versionId = verBody.id;
    versionNumber = verBody.version;
  }

  const pubRes = await harness
    .agent()
    .post(`/api/v1/admin/products/${productBody.id}/versions/${versionNumber}/publish`)
    .set('Authorization', `Bearer ${managerToken}`)
    .send({});

  if (pubRes.status !== 201 && pubRes.status !== 200) {
    throw new Error(`publishVersion failed (${pubRes.status}): ${JSON.stringify(pubRes.body)}`);
  }

  return {
    productId: productBody.id,
    code: productBody.code,
    versionId,
    versionNumber,
  };
}

/** RN-95: adiantamentos + liquidação final somam o valor da época, sem pagar duas vezes. */
export function assertAdvanceAndFinal(claims: Array<Record<string, unknown>>, expectedTotalKz: number): void {
  const advClaims = claims.filter((c) => c.settlementPhase === 'ADVANCE');
  const fin = claims.find((c) => c.settlementPhase === 'FINAL_SETTLEMENT');
  expect(advClaims.length).toBeGreaterThanOrEqual(1);
  expect(fin).toBeDefined();

  const advSum = advClaims.reduce(
    (sum, c) => sum + Number(c.netPayableKz ?? c.indemnityKz ?? 0),
    0,
  );
  expect(advSum).toBeGreaterThan(0);
  expect(advSum).toBe(Number(fin!.alreadyPaidAdvanceKz));
  expect(advSum + Number(fin!.netPayableKz)).toBe(expectedTotalKz);
  expect(Number(fin!.indemnityKz)).toBe(expectedTotalKz);
}

export async function getPilotProductId(harness: E2EHarness, managerToken: string): Promise<string> {
  const res = await harness
    .agent()
    .get('/api/v1/admin/products')
    .set('Authorization', `Bearer ${managerToken}`)
    .expect(200);
  const products = res.body as Array<{ id: string; code: string; isPilot?: boolean }>;
  const pilot = products.find((p) => p.code === CS_MILHO_REFERENCE.code);
  expect(pilot).toBeDefined();
  return pilot!.id;
}

export async function computePoliciesNeededForPortfolioCap(
  harness: E2EHarness,
  managerToken: string,
  minNewPolicies = 2,
): Promise<number> {
  const res = await harness
    .agent()
    .get('/api/v1/admin/policies')
    .query({ status: 'ACTIVA', campaignMode: 'PRODUCTION' })
    .set('Authorization', `Bearer ${managerToken}`)
    .expect(200);
  const list = Array.isArray(res.body) ? (res.body as Array<{ status?: string; campaignMode?: string }>) : [];
  const existingActiveProdCount = list.filter(
    (p) => (p.status ?? 'ACTIVA') === 'ACTIVA' && (p.campaignMode ?? 'PRODUCTION') === 'PRODUCTION',
  ).length;
  return Math.max(minNewPolicies, Math.floor((existingActiveProdCount * 3) / 7) + 1);
}

export async function setupSecondOpinionStressScenario(
  harness: E2EHarness,
  managerToken: string,
): Promise<{
  client: AuthSession;
  farm: FarmResponse;
  policy: PolicyResponse;
  evalRes: Record<string, unknown>;
}> {
  await harness.resetDemo(managerToken);
  await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
  const client = await registerClient(harness, {}, managerToken);
  const farm = await createFarm(harness, client.accessToken, COORDS.CELA_EEAC);
  const quote = await createQuote(harness, client.accessToken, {
    farmId: farm.id,
    capitalKz: CS_MILHO_REFERENCE.capitalKz,
  });
  const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

  // R = 600.0 mm (81,4% da normal de 737,0 mm, acima dos 75%) -> 0 Kz, mas com 30 dias secos no fim
  // (CDD = 30 >= 15, P30 = 0 < 42,0): a Segunda Opinião deve abrir caso sem mexer no valor.
  const rainNoPayoutWithDrySpell = [
    ...buildUniformDailySeries(600.0, CS_MILHO_REFERENCE.windowDays - 30),
    ...new Array<number>(30).fill(0),
  ];
  await ingestDailyObservations(harness, managerToken, {
    sourceCode: 'FONTE_COMBINADA_NACIONAL',
    pixelId: farm.pixelId,
    startDate: CS_MILHO_WINDOW_START_2026,
    dailyValuesMm: rainNoPayoutWithDrySpell,
  });
  await ingestDailyObservations(harness, managerToken, {
    sourceCode: 'ERA5_LAND',
    pixelId: farm.pixelId,
    startDate: CS_MILHO_WINDOW_START_2026,
    dailyValuesMm: rainNoPayoutWithDrySpell,
  });

  const sha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  await harness
    .agent()
    .post('/api/v1/admin/observations/ingest')
    .set('Authorization', `Bearer ${managerToken}`)
    .send({
      sourceCode: 'GGPEN_TECH_AGRO',
      datasetVersion: `so-ndvi-${nextSeq()}`,
      pixelId: farm.pixelId,
      isSimulated: true,
      observations: [
        { pixelId: farm.pixelId, observedDate: '2027-02-15', variable: 'NDVI', valueDecimal: '0.25', unit: 'index', rawFileSha256: sha },
        { pixelId: farm.pixelId, observedDate: '2027-03-15', variable: 'NDVI', valueDecimal: '0.24', unit: 'index', rawFileSha256: sha },
      ],
    })
    .expect((r) => expect([200, 201]).toContain(r.status));

  await harness
    .agent()
    .post('/api/v1/admin/observations/ingest')
    .set('Authorization', `Bearer ${managerToken}`)
    .send({
      sourceCode: 'CHIRPS_V3_FINAL',
      datasetVersion: `so-spi-${nextSeq()}`,
      pixelId: farm.pixelId,
      isSimulated: true,
      observations: [
        { pixelId: farm.pixelId, observedDate: '2027-02-15', variable: 'SPI_3', valueDecimal: '-1.50', unit: 'z-score', rawFileSha256: sha },
        { pixelId: farm.pixelId, observedDate: '2027-03-15', variable: 'SPI_3', valueDecimal: '-1.60', unit: 'z-score', rawFileSha256: sha },
      ],
    })
    .expect((r) => expect([200, 201]).toContain(r.status));

  await harness
    .agent()
    .post('/api/v1/admin/observations/ingest')
    .set('Authorization', `Bearer ${managerToken}`)
    .send({
      sourceCode: 'ERA5_LAND',
      datasetVersion: `so-soil-${nextSeq()}`,
      pixelId: farm.pixelId,
      isSimulated: true,
      observations: [
        { pixelId: farm.pixelId, observedDate: '2027-02-15', variable: 'SOIL_MOISTURE', valueDecimal: '-1.40', unit: 'z-score', rawFileSha256: sha },
        { pixelId: farm.pixelId, observedDate: '2027-03-15', variable: 'SOIL_MOISTURE', valueDecimal: '-1.45', unit: 'z-score', rawFileSha256: sha },
      ],
    })
    .expect((r) => expect([200, 201]).toContain(r.status));

  await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
  const evalRes = await harness.runEvaluation(managerToken, { policyId: policy.id });
  return { client, farm, policy, evalRes };
}

/**
 * Produto do Estúdio (G3) com pagamento antecipado garantido (RN-95) sobre o Cuanza Sul: seca LINEAR
 * na janela do milho (1/11–31/3), T = 550,0 mm e E = 330,0 mm. O piloto CS-MILHO não adianta (Anexo A:
 * a seca só se decide no fim), por isso o adiantamento é demonstrado com um produto configurado.
 */
export const ADVANCE_PRODUCT = {
  triggerT: '550.0',
  exitE: '330.0',
  windowId: 'MILHO_NOV_MAR',
  seasonRainfallMm: 300.0,
  /** R = 300,0 mm < E = 330,0 mm → 100% do capital no fim da época. */
  seasonTotalKz: 100000,
  /** 28/2: chuva medida ≈ 238,6 mm + P95 restante de Cela EEAC (281,3 mm) < T → adiantamento. */
  advanceDekadKey: '2027-02-D3',
  advanceClockIso: '2027-03-01T10:00:00Z',
} as const;

export async function createAdvanceProduct(
  harness: E2EHarness,
  managerToken: string,
): Promise<{ productId: string; code: string; versionId: string; versionNumber: number }> {
  return createAndPublishProduct(harness, managerToken, {
    name: 'Seca com adiantamento (Cuanza Sul)',
    regionName: 'Cuanza Sul',
    climateZoneCode: 'R3',
    crop: CS_MILHO_REFERENCE.crop,
    direction: 'SECA',
    curveMode: 'LINEAR',
    triggerT: ADVANCE_PRODUCT.triggerT,
    exitE: ADVANCE_PRODUCT.exitE,
    windowId: ADVANCE_PRODUCT.windowId,
    windowLabel: 'Milho (1 Nov – 31 Mar)',
    startMonthDay: '11-01',
    endMonthDay: '03-31',
    earlyPayoutEnabled: true,
    minElapsedDekads: 3,
    breakpoints: [
      { rainfallMm: ADVANCE_PRODUCT.triggerT, payoutPct: '0', severity: 'SEM_EVENTO' },
      { rainfallMm: ADVANCE_PRODUCT.exitE, payoutPct: '100', severity: 'MAXIMA' },
    ],
  });
}

/**
 * Cenário completo de adiantamento (RN-95) numa lavra de Cela: apólice do produto com adiantamento,
 * época seca de 300,0 mm (fonte de decisão e confirmação iguais), avaliação ADVANCE a 28/2 e FINAL
 * a 11/4. Devolve as respostas das duas avaliações.
 */
export async function runAdvanceScenario(
  harness: E2EHarness,
  managerToken: string,
  options: { runFinal?: boolean } = {},
): Promise<{
  client: AuthSession;
  farm: FarmResponse;
  policy: PolicyResponse;
  productVersionId: string;
  advanceEval: Record<string, unknown>;
  finalEval: Record<string, unknown> | null;
}> {
  await harness.setClock(managerToken, { isoDate: '2026-10-15T10:00:00Z', mode: 'SIMULATED' });
  const product = await createAdvanceProduct(harness, managerToken);
  const client = await registerClient(harness, {}, managerToken);
  const farm = await createFarm(harness, client.accessToken, COORDS.CELA_EEAC);
  const quote = await createQuote(harness, client.accessToken, {
    farmId: farm.id,
    productVersionId: product.versionId,
    capitalKz: CS_MILHO_REFERENCE.capitalKz,
  });
  const policy = await acceptAndPayPolicy(harness, client.accessToken, quote.id);

  const season = buildUniformDailySeries(ADVANCE_PRODUCT.seasonRainfallMm, CS_MILHO_REFERENCE.windowDays);
  for (const sourceCode of ['FONTE_COMBINADA_NACIONAL', 'ERA5_LAND']) {
    await ingestDailyObservations(harness, managerToken, {
      sourceCode,
      pixelId: farm.pixelId,
      startDate: CS_MILHO_WINDOW_START_2026,
      dailyValuesMm: season,
    });
  }

  await harness.setClock(managerToken, { isoDate: ADVANCE_PRODUCT.advanceClockIso, mode: 'SIMULATED' });
  const advanceEval = await harness.runEvaluation(managerToken, {
    policyId: policy.id,
    settlementPhase: 'ADVANCE',
    dekadKey: ADVANCE_PRODUCT.advanceDekadKey,
  });

  let finalEval: Record<string, unknown> | null = null;
  if (options.runFinal !== false) {
    await harness.setClock(managerToken, { isoDate: CS_MILHO_EVALUATION_ISO, mode: 'SIMULATED' });
    finalEval = await harness.runEvaluation(managerToken, { policyId: policy.id });
  }
  return { client, farm, policy, productVersionId: product.versionId, advanceEval, finalEval };
}

/** Todos os pedidos de pagamento de uma apólice (admin), para somar ADVANCE + FINAL. */
export async function getPolicyClaims(
  harness: E2EHarness,
  token: string,
  policyId: string,
): Promise<Array<Record<string, unknown>>> {
  const res = await harness
    .agent()
    .get(`/api/v1/policies/${policyId}/claims`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  return res.body as Array<Record<string, unknown>>;
}

/** Série diária uniforme da janela do CS-MILHO (1/11–31/3, 151 dias) que soma exactamente `totalMm`. */
export function milhoSeasonSeries(totalMm: number): number[] {
  return buildUniformDailySeries(totalMm, CS_MILHO_REFERENCE.windowDays);
}

/**
 * Ingere a mesma época na fonte de decisão (FONTE_COMBINADA_NACIONAL) e na confirmação (ERA5_LAND),
 * para a avaliação não abrir CONFLITO_FONTES (RN-36).
 */
export async function ingestMilhoSeason(
  harness: E2EHarness,
  managerToken: string,
  pixelId: string,
  totalMm: number,
  confirmationTotalMm: number = totalMm,
): Promise<void> {
  await ingestDailyObservations(harness, managerToken, {
    sourceCode: 'FONTE_COMBINADA_NACIONAL',
    pixelId,
    startDate: CS_MILHO_WINDOW_START_2026,
    dailyValuesMm: milhoSeasonSeries(totalMm),
  });
  await ingestDailyObservations(harness, managerToken, {
    sourceCode: 'ERA5_LAND',
    pixelId,
    startDate: CS_MILHO_WINDOW_START_2026,
    dailyValuesMm: milhoSeasonSeries(confirmationTotalMm),
  });
}

// ---------------------------------------------------------------------------------------------
// Icolo e Bengo (excesso de chuva e cheias): estações INAMET de Quiminha e Zango.
// Normal 1/3–30/4 (35 épocas válidas, 1991–2025): Quiminha 289.7 mm · Zango 257.3 mm.
// Anexo A.5, excesso: I > 140% → 25%, I > 160% → 50%, I > 180% → 100% (limites estritos).
// ---------------------------------------------------------------------------------------------
export const IB_COORDS = {
  QUIMINHA: { province: 'Icolo e Bengo', municipality: 'Catete', lat: -9.06, lon: 13.76, climateZone: 'R1' as const },
  ZANGO: { province: 'Icolo e Bengo', municipality: 'Zango', lat: -9.08, lon: 13.43, climateZone: 'R1' as const },
  /** Icolo e Bengo a mais de 20 km das duas estações (leste de Catete). */
  FAR_EAST: { province: 'Icolo e Bengo', municipality: 'Cabiri', lat: -9.15, lon: 14.1, climateZone: 'R1' as const },
};

export const IB_REFERENCE = {
  codes: ['IB-MANDIOCA', 'IB-BANANA', 'IB-CITRINOS'] as const,
  windowId: 'CHEIAS_MAR_ABR',
  windowStart2027: '2027-03-01',
  windowDays: 61,
  evaluationIso: '2027-05-11T10:00:00Z',
  subscriptionClockIso: '2026-12-15T10:00:00Z',
  quiminha: { pixelId: 'AO-ICB-QUIMINHA', normalMm: '289.7', limit140Mm: '405.58', limit160Mm: '463.52', limit180Mm: '521.46' },
  zango: { pixelId: 'AO-ICB-ZANGO', normalMm: '257.3', limit140Mm: '360.22', limit180Mm: '463.14' },
};

export async function getProductIdByCode(harness: E2EHarness, managerToken: string, code: string): Promise<string> {
  const res = await harness
    .agent()
    .get('/api/v1/admin/products')
    .set('Authorization', `Bearer ${managerToken}`)
    .expect(200);
  const product = (res.body as Array<{ id: string; code: string }>).find((p) => p.code === code);
  expect(product).toBeDefined();
  return product!.id;
}

/** Ingere a mesma época das cheias (1/3–30/4/2027, 61 dias) na decisão e na confirmação. */
export async function ingestFloodSeason(
  harness: E2EHarness,
  managerToken: string,
  pixelId: string,
  totalMm: number,
): Promise<void> {
  for (const sourceCode of ['FONTE_COMBINADA_NACIONAL', 'ERA5_LAND']) {
    await ingestDailyObservations(harness, managerToken, {
      sourceCode,
      pixelId,
      startDate: IB_REFERENCE.windowStart2027,
      dailyValuesMm: buildUniformDailySeries(totalMm, IB_REFERENCE.windowDays),
    });
  }
}

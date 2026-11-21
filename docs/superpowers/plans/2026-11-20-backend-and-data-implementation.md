# Backend, Pure Engine & Python Data Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the complete, offline-capable parametric agricultural insurance backend (`api/`), shared pure actuarial engine (`shared/engine/`), and decoupled Python data engine (`data/`) covering all 18 Angolan provinces, the 10 mandatory hackathon demos, Early Guaranteed Payout (`RN-95`), Independent Verification Receipt (`RN-96`), Second Opinion (`RN-85`), and multi-model insurance generalization (`settlementModel`).

**Architecture:** Modular NestJS 10 monolith with Prisma/PostGIS for persistence, consuming pure deterministic calculation functions from `shared/engine/` (`decimal.js` only, zero I/O) and reading normalized SHA-256-verified JSON/CSV artifacts generated offline by `data/pipeline/`. External NOSSA Seguros integration runs behind 4 NestJS DI ports (`AuthExternalPort`, `IssuanceExternalPort`, `NotificationExternalPort`, `PaymentExternalPort`) backed by `LocalSimulated*` adapters until official sandbox specs arrive (`22-26/11`).

**Tech Stack:** Node.js 20 LTS, TypeScript 5, NestJS 10, Prisma 5, PostgreSQL 16 + PostGIS 3.4, `decimal.js`, `@nestjs/swagger`, `@nestjs/jwt`, `argon2`, `pdfmake`, Jest + Supertest, Python 3.11+ (`pandas`, `numpy`), Docker Compose.

**Spec:** `docs/11-arquitetura-tecnica-backend-e-dados.md`, `docs/02-regras-de-negocio-e-calculos.pdf`, `docs/TAREFAS-e-rotas.md`

## Global Constraints

- **Arithmetic (`RN-57`)**: Monetary amounts in integer Kwanzas using `decimal.js` with `Decimal.ROUND_DOWN` only on final payout total; rainfall `R` rounded to 1 decimal place with `Decimal.ROUND_HALF_EVEN` only after summing all daily valid readings. Never use JS `number` float for money or payouts.
- **Injectable Clock (`RN-90`)**: Never call `new Date()` or `Date.now()` in business services; always use `ClockService.now()`.
- **Rule Error Format**: All business rule rejections throw `{ code, message, rule: "RN-xx" }`.
- **Two-Layer Plain Language (`RN-89`)**: Every client-facing `summary` string must strictly omit `"limiar"`, `"indicador"`, `"sinistro"`, and `"evento"`.
- **Append-Only Audit Chain (`RN-52`)**: `AuditLog` entries compute `entryHash = sha256(canonicalPayload + prevHash)` and never execute `UPDATE` or `DELETE`.
- **Idempotency (`RN-51`, `RN-70`)**: Database unique constraints on `(policyId, windowId, settlementPhase, dekadKey)` for `Claim` and `(claimId)` for `PaymentOrder`.
- **Second Opinion (`RN-85`)**: Reads versioned rules from `data/ml/second_opinion.json` and opens an `ExceptionCase` (`SEGUNDA_OPINIAO`), never altering payout amounts automatically.
- **Simplicity (`AGENTS.md`)**: No CQRS, no Event Sourcing, no runtime Python HTTP server, no generic base repository wrappers.

## Review Focus

- **Floating-point leakage in curve interpolation or early payout**: Dividing `(T - R) / (T - E)` or computing `P95` remaining advance with native JS numbers could lose or add 1 Kz; pin with exact `2012/13` (`38 880 Kz`), `2018/19` (`91 760 Kz`), and `309.9 mm` (`80 Kz`) tests in Task 1.
- **Advance + Final Settlement overpayment (`RN-95`)**: If an `ADVANCE` claim pays `30 000 Kz` mid-season and final settlement does not subtract it, total payout exceeds `C`; pin with sequential `ADVANCE` → `FINAL_SETTLEMENT` test in Task 1 & Task 5.
- **Cross-contamination between `REPLAY` and `PRODUCTION` (`RN-92`)**: Running historical demo replays must never alter production quote counts or trigger real policy locks; pin with isolation assertion in Task 5 & Task 6.
- **Forbidden jargon leaking into client `summary` or USSD responses (`RN-89`)**: A regex test must fail the build if `"limiar"`, `"indicador"`, `"sinistro"`, or `"evento"` appears in any `summary` or `/ussd` text in Task 1 & Task 6.
- **SHA-256 verification bypass or broken audit chain**: Tampering with a receipt or an `AuditLog` row must return `valid: false` in `verifyReceipt` and `GET /admin/audit/verify` in Task 1, Task 3, and Task 6.

---

### Task 1: Pure Deterministic Actuarial Engine (`shared/engine/`)

**Files:**
- Create: `shared/package.json`
- Create: `shared/tsconfig.json`
- Create: `shared/engine/types.ts`
- Create: `shared/engine/curve.ts`
- Create: `shared/engine/pricing.ts`
- Create: `shared/engine/explanation.ts`
- Create: `shared/engine/receipt.ts`
- Create: `shared/engine/index.ts`
- Test: `shared/engine/__tests__/engine.spec.ts`

**Interfaces:**
- Produces:
  - `evaluateWindow(windowCfg: ProductWindowConfig, observations: DailyObsInput[], capitalKz: string, alreadyPaidKz?: string): WindowEvaluationResult`
  - `evaluateEarlyAdvance(windowCfg: ProductWindowConfig, accumulatedMm: string, p95RemainingMm: string, capitalKz: string, alreadyPaidKz: string, dekadKey: string): AdvanceEvaluationResult`
  - `calculatePremium(config: ProductSchemaConfig, historicalPayoutPcts: string[], capitalKz: string, subsidyPct?: string): QuotePricingResult`
  - `buildExplanation(input: ExplanationInput): TwoLayerExplanation`
  - `createVerificationReceipt(input: ReceiptPayloadInput): VerificationReceipt`
  - `verifyVerificationReceipt(receipt: VerificationReceipt): ReceiptVerificationResult`

- [ ] **Step 1: Initialize `shared/package.json` and `shared/tsconfig.json`**

Configure TypeScript 5, `decimal.js`, and `jest`/`ts-jest` with zero NestJS or filesystem imports.

- [ ] **Step 2: Write failing unit tests in `shared/engine/__tests__/engine.spec.ts`**

```typescript
import {
  evaluateWindow,
  evaluateEarlyAdvance,
  calculatePremium,
  buildExplanation,
  createVerificationReceipt,
  verifyVerificationReceipt,
} from '../index';

describe('Pure Actuarial Engine (RN-56, RN-57, RN-86, RN-89, RN-95, RN-96)', () => {
  const prodAWindow = {
    windowId: 'JANELA_UNICA',
    label: 'Campanha Principal Dez-Mar',
    startMonthDay: '12-01',
    endMonthDay: '03-31',
    weightPct: '100',
    direction: 'SECA' as const,
    triggerT: '310.0',
    exitE: '185.0',
    curveMode: 'LINEAR' as const,
    breakpoints: [
      { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' as const },
      { rainfallMm: '279.0', payoutPct: '24.8', severity: 'LEVE' as const },
      { rainfallMm: '248.0', payoutPct: '49.6', severity: 'MODERADA' as const },
      { rainfallMm: '216.0', payoutPct: '75.2', severity: 'SEVERA' as const },
      { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' as const },
    ],
  };

  it('computes exact Product A reference cases (2010/11, 2012/13, 2018/19, exit, ROUND_DOWN)', () => {
    expect(evaluateWindow(prodAWindow, [{ valueMm: '724.0', valid: true }], '100000').indemnityKz).toBe('0');
    expect(evaluateWindow(prodAWindow, [{ valueMm: '261.4', valid: true }], '100000').indemnityKz).toBe('38880');
    expect(evaluateWindow(prodAWindow, [{ valueMm: '195.3', valid: true }], '100000').indemnityKz).toBe('91760');
    expect(evaluateWindow(prodAWindow, [{ valueMm: '185.0', valid: true }], '100000').indemnityKz).toBe('100000');
    expect(evaluateWindow(prodAWindow, [{ valueMm: '309.9', valid: true }], '100000').indemnityKz).toBe('80');
  });

  it('computes ESCALOES and EXCESSO direction accurately', () => {
    const excessWindow = {
      ...prodAWindow,
      direction: 'EXCESSO' as const,
      triggerT: '600.0',
      exitE: '800.0',
      curveMode: 'ESCALOES' as const,
      breakpoints: [
        { rainfallMm: '600.0', payoutPct: '25', severity: 'LEVE' as const },
        { rainfallMm: '700.0', payoutPct: '50', severity: 'MODERADA' as const },
        { rainfallMm: '800.0', payoutPct: '100', severity: 'MAXIMA' as const },
      ],
    };
    expect(evaluateWindow(excessWindow, [{ valueMm: '720.0', valid: true }], '100000').indemnityKz).toBe('50000');
  });

  it('computes Early Guaranteed Payout (RN-95) and deducts advance from Final Settlement', () => {
    const adv = evaluateEarlyAdvance(prodAWindow, '120.0', '130.0', '100000', '0', '2019-02-D2');
    // Max possible = 250.0 mm < 310 => guaranteed payout = (310 - 250)/125 = 48% => 48000 Kz
    expect(adv.triggered).toBe(true);
    expect(adv.advancePayableKz).toBe('48000');

    const finalRes = evaluateWindow(prodAWindow, [{ valueMm: '195.3', valid: true }], '100000', '48000');
    expect(finalRes.indemnityKz).toBe('91760');
    expect(finalRes.netPayableKz).toBe('43760');
  });

  it('generates and verifies cryptographic receipt (RN-96) and detects tampering', () => {
    const receipt = createVerificationReceipt({
      policyNumber: 'NS-PAR-2026-000001',
      productCode: 'PROD_A_CUNENE',
      productVersion: 1,
      capitalKz: '100000',
      windowConfig: prodAWindow,
      settlementPhase: 'FINAL_SETTLEMENT',
      alreadyPaidKz: '0',
      observations: [{ valueMm: '195.3', valid: true }],
      sourceCode: 'FONTE_COMBINADA_NACIONAL',
      datasetVersion: 'v3.0-2026',
      rawFileSha256: 'abc123',
      ruleCodesApplied: ['RN-50', 'RN-56', 'RN-57'],
    });
    expect(verifyVerificationReceipt(receipt)).toEqual({
      hashValid: true,
      mathValid: true,
      recomputedIndemnityKz: '91760',
      discrepancyKz: '0',
    });
    const tampered = { ...receipt, indemnityKz: '99999' };
    expect(verifyVerificationReceipt(tampered).hashValid).toBe(false);
  });

  it('enforces plain-language blocklist on client summary (RN-89)', () => {
    const exp = buildExplanation({
      crop: 'massango',
      direction: 'SECA',
      observedMm: '195.3',
      triggerMm: '310.0',
      exitMm: '185.0',
      indemnityKz: '91760',
      capitalKz: '100000',
      ruleCodes: ['RN-56', 'RN-57'],
      sourceCode: 'FONTE_COMBINADA_NACIONAL',
      datasetHash: 'abc123',
    });
    for (const forbidden of ['limiar', 'indicador', 'sinistro', 'evento']) {
      expect(exp.summary.toLowerCase()).not.toContain(forbidden);
    }
    expect(exp.calculation.rules).toContain('RN-56');
  });
});
```

- [ ] **Step 3: Run test to verify failure**

Run: `cd shared && npm test`  
Expected: FAIL ("Cannot find module '../index'")

- [ ] **Step 4: Implement `types.ts`, `curve.ts`, `pricing.ts`, `explanation.ts`, `receipt.ts`, and `index.ts`**

Implement strictly with `decimal.js` (`Decimal.ROUND_HALF_EVEN` to 1 decimal on final `R`, `Decimal.ROUND_DOWN` to 0 decimals on final Kz), support `LINEAR` and `ESCALOES`, `SECA`, `EXCESSO`, `AMBOS`, `ADVANCE`/`FINAL_SETTLEMENT`, canonical SHA-256 receipt verification, and plain-language explanation generator.

- [ ] **Step 5: Run tests to verify pass and commit**

Run: `cd shared && npm test`  
Expected: PASS (all 5 test suites passing, zero floats).

---

### Task 2: Decoupled Python Data Engine (`data/`) — 18 Provinces, Replay & Second Opinion

**Files:**
- Create: `data/pipeline/requirements.txt`
- Create: `data/pipeline/angola_zones.py`
- Create: `data/pipeline/connectors/base.py`
- Create: `data/pipeline/connectors/chirps_connector.py`
- Create: `data/pipeline/connectors/inamet_connector.py`
- Create: `data/pipeline/connectors/era5_connector.py`
- Create: `data/pipeline/connectors/ggpen_tech_agro_connector.py`
- Create: `data/pipeline/build_all.py`
- Create: `data/pipeline/tests/test_pipeline.py`
- Generated Outputs:
  - `data/cache/manifest.json`
  - `data/cache/angola_18provinces_chirps_era5.json`
  - `data/cache/cunene_highres_1981_2025.json`
  - `data/cache/huila_benguela_highres_1981_2025.json`
  - `data/cache/ggpen_tech_agro_provinces.json`
  - `data/replay/2010_11.csv`
  - `data/replay/2018_19.csv`
  - `data/replay/2023_24.csv`
  - `data/ml/second_opinion.json`
  - `data/ml/params_pilot.json`

**Interfaces:**
- Produces canonical JSON/CSV artifacts matching `ObservationCanonicalSchema` (`sourceCode`, `datasetVersion`, `pixelId`, `observedDate`, `variable`, `valueDecimal`, `unit`, `qualityFlag`, `rawFileSha256`) and `data/cache/manifest.json`.
- Produces `data/ml/second_opinion.json` with `k >= 3 of 6` explainable stress indicators including GGPEN Tech-Agro NDVI (`<= 0.33`), `SPI-3`, `CDD`, `P30`, `SOIL_MOISTURE`, `SLOPE_RUNOFF`.

- [ ] **Step 1: Write failing pytest tests in `data/pipeline/tests/test_pipeline.py`**

Assert:
1. All 18 Angolan provinces are mapped to INAMET's 7 climate zones (`R1`..`R7`) with start/end onset dates from Slide 5.
2. `data/cache/manifest.json` exists and every SHA-256 matches the actual generated artifact file.
3. Cunene (Ondjiva) replay files yield exact totals: `2010/11 = 724.0 mm`, `2018/19 = 195.3 mm`, `2012/13 = 261.4 mm`, and each dekad row includes `p95_remaining_mm` for Early Guaranteed Payout (`RN-95`).
4. `data/ml/second_opinion.json` defines the 4 official Tech-Agro NDVI tiers (`0.66-1.00`, `0.33-0.66`, `0.00-0.33`, `-1.00-0.00`) and `k >= 3` threshold.

- [ ] **Step 2: Run pytest to verify failure**

Run: `pytest data/pipeline/tests/test_pipeline.py -v`  
Expected: FAIL.

- [ ] **Step 3: Implement connectors, `angola_zones.py`, and `build_all.py`**

Generate deterministic, climatologically calibrated offline caches (`1981/82–2024/25`, 44 seasons) anchored to documented Ondjiva/Cunene values (`2010/11 = 724.0 mm`, `2012/13 = 261.4 mm`, `2018/19 = 195.3 mm`, 8 triggers in 44 seasons, 12.9% tariff) plus representative points across all 18 provinces and Tech-Agro province cultivated areas from GGPEN Slide 16. Include pluggable connector base class so real INAMET/CHIRPS/ERA5 GeoTIFF/NetCDF files drop straight in.

- [ ] **Step 4: Execute `python3 data/pipeline/build_all.py` and verify pytest passes**

Run: `python3 data/pipeline/build_all.py && pytest data/pipeline/tests/test_pipeline.py -v`  
Expected: PASS.

---

### Task 3: Backend Infrastructure, Prisma Schema, `ClockService`, `AuditService` & External Ports (`api/`)

**Files:**
- Create: `docker-compose.yml`
- Create: `.env.example`
- Create: `api/package.json`
- Create: `api/tsconfig.json`
- Create: `api/prisma/schema.prisma`
- Create: `api/prisma/seed.ts`
- Create: `api/src/common/clock/clock.service.ts`
- Create: `api/src/common/audit/audit.service.ts`
- Create: `api/src/common/auth/jwt-roles.guard.ts`
- Create: `api/src/common/filters/rule-exception.ts`
- Create: `api/src/modules/integration/ports.ts`
- Create: `api/src/modules/integration/local-simulated.adapters.ts`
- Test: `api/src/common/audit/audit.service.spec.ts`

**Interfaces:**
- Produces `ClockService.now(): Promise<Date>` and `ClockService.isSimulated(): Promise<boolean>`.
- Produces `AuditService.record(tx, entry)` and `AuditService.verifyChain(): Promise<{ valid: boolean; totalEntries: number; brokenAtId?: string }>`.
- Produces `RuleException(code, message, rule, status)` formatting `{ code, message, rule }`.
- Produces 4 DI tokens (`AUTH_EXTERNAL_PORT`, `ISSUANCE_EXTERNAL_PORT`, `NOTIFICATION_EXTERNAL_PORT`, `PAYMENT_EXTERNAL_PORT`) wired to `LocalSimulated*Adapter`.

- [ ] **Step 1: Write `docker-compose.yml`, `.env.example`, and `api/prisma/schema.prisma`**

Include PostgreSQL 16 + PostGIS (`postgis/postgis:16-3.4`), NestJS API service mounting `../data` and `../shared`, and all 15 Prisma models from `docs/11-arquitetura-tecnica-backend-e-dados.md` with unique idempotency indexes on `Claim` and `PaymentOrder`.

- [ ] **Step 2: Write failing unit tests for `AuditService` hash chain and `ClockService`**

Test that inserting 3 sequential audit rows computes valid SHA-256 chaining and tampering with row 2 causes `verifyChain()` to return `{ valid: false, brokenAtId: '2' }`.

- [ ] **Step 3: Implement `ClockService`, `AuditService`, `RuleException`, RBAC guards, and the 4 External Integration Ports**

- [ ] **Step 4: Run `npx prisma validate` and unit tests**

Run: `cd api && npx prisma validate && npm test`  
Expected: PASS.

---

### Task 4: Core Customer & Product Modules (`auth`, `farms`, `products`, `quotes`, `policies`)

**Files:**
- Create: `api/src/modules/auth/*` (JWT, argon2, `@nestjs/throttler`, OTP outbox)
- Create: `api/src/modules/farms/*` (PostGIS coordinate validation `RN-02`, GGPEN Tech-Agro area/crop cross-check `RN-06` + `/admin/land-use` & `/admin/farm-profile`)
- Create: `api/src/modules/products/*` (8 INAMET params, `ProductVersion` immutability `RN-23`, Produto A & Produto B seed/creation `/admin/products*`, `/catalog/products`)
- Create: `api/src/modules/quotes/*` (`POST /quotes` pricing via `shared/engine`, 44-year historical count, severity table, 2-layer explanation `RN-89`, 7-day expiry `RN-12`)
- Create: `api/src/modules/policies/*` (`POST /quotes/:id/accept`, `POST /policies/:id/premium-payment`, `NS-PAR-2026-xxxxxx`, `pdfmake` PDF generation `GET /policies/:id/pdf`, `GET /policies/:id/explanation`, `GET /policies/:id/index`)

- [ ] **Step 1: Write unit + service tests covering `RN-01`..`RN-25`**

Test anti-selection (`RN-04` rejecting subscription on Dec 5 while allowing Oct 15 via `ClockService`), duplicate policy block (`RN-05`), ProductVersion freeze (`RN-23`), GGPEN area divergence warning (`RN-06`), and PDF output starting with `%PDF-1.`.

- [ ] **Step 2: Implement controllers, DTOs with `@nestjs/swagger` decorators, and services**

- [ ] **Step 3: Run unit tests**

Run: `cd api && npm test`  
Expected: PASS.

---

### Task 5: Data Ingestion, Evaluation Engine, Early Payout, Operator, Payments, USSD, Portfolio & Demo (`/demo/*`)

**Files:**
- Create: `api/src/modules/sources/*` (`SourceAdapter`, `GenericCacheAdapter`, `/admin/sources*`)
- Create: `api/src/modules/observations/*` (`RN-30`..`RN-37` ingestion, validation `<0` / `>300`, `/admin/observations*`)
- Create: `api/src/modules/evaluation/*` (scheduled & `/admin/evaluations/run`, `FONTE_COMBINADA_NACIONAL`, `CONFLITO_FONTES` `RN-36`, `ADVANCE` Early Payout `RN-95`, `FINAL_SETTLEMENT`, `SEGUNDA_OPINIAO` reading `data/ml/second_opinion.json` `RN-85`, `POST /public/verify-receipt` `RN-96`)
- Create: `api/src/modules/claims/*` (`/admin/claims*`, `/policies/:id/claims`, `/complaints`)
- Create: `api/src/modules/ops/*` (`/ops/exceptions*`, mandatory justification `RN-81`, evidence-only choice `RN-82`)
- Create: `api/src/modules/payments/*` (`RN-70`, `RN-71` max 3 retries, `/admin/payments*`)
- Create: `api/src/modules/notifications/*` (`/notifications`, `/demo/sms-outbox`, plain-language messages)
- Create: `api/src/modules/ussd/*` (`POST /ussd` Africa's Talking format `CON`/`END` <= 160 chars ASCII)
- Create: `api/src/modules/portfolio/*` (`/admin/dashboard`, `/admin/portfolio/stress`, `/admin/quadrants`, `/admin/indicators`, `/admin/second-opinion/flags`)
- Create: `api/src/modules/demo/*` (guarded by `DEMO_MODE=true`: `/demo/clock`, `/demo/replay`, `/demo/failures`, `/demo/reset`)

- [ ] **Step 1: Write tests for idempotency (`RN-51`), source conflict (`RN-36`), early advance (`RN-95`), second opinion (`RN-85`), 3-retry payment limit (`RN-71`), and USSD 160-char constraint**

- [ ] **Step 2: Implement all modules and register them in `AppModule` with `@nestjs/swagger`**

- [ ] **Step 3: Run unit tests and TypeScript build**

Run: `cd api && npm run build && npm test`  
Expected: PASS.

---

### Task 6: E2E Verification Suite (`T01–T24` & `D01–D05` — All 10 Mandatory Demos) & OpenAPI Export

**Files:**
- Create: `api/test/ten-demos.e2e-spec.ts`
- Create: `api/src/export-openapi.ts`
- Generated Output: `shared/openapi.json`

- [ ] **Step 1: Write comprehensive E2E test suite covering Demos 1–10 and tests `T10`–`T24` / `D01`–`D05`**

Verify every single demo step end-to-end against PostgreSQL/PostGIS (`docker compose up -d db`), checking plain-language blocklist on all client responses, RBAC denials, replay isolation (`campaignMode = REPLAY`), Early Guaranteed Payout (`2018/19`), Independent Receipt Verification (`POST /public/verify-receipt`), duplicate claim rejection (`RN-51`), operator justification enforcement (`RN-81`), and `GET /admin/audit/verify` returning `{ valid: true }`.

- [ ] **Step 2: Run full E2E suite & export `shared/openapi.json`**

Run: `cd api && npm run test:e2e && npm run openapi:export`  
Expected: All tests PASS with 0 skipped assertions, and `shared/openapi.json` generated cleanly.

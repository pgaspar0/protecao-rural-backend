---
name: ten-demos-and-audit-verifier
description: >-
  Use this skill to test and verify the 10 mandatory hackathon demonstrations,
  the 8 disqualifying conditions, two-layer plain-language responses, RBAC,
  audit hash-chain integrity, and replay isolation before declaring backend
  work complete.
---

# 10 Mandatory Demos & Audit Verifier

Use this runbook after implementing or changing any API route, evaluation flow, or demo endpoint. Never claim completion without running and observing the full verification pass.

## Mandatory 10 Demos E2E Verification Matrix

Verify every step returns HTTP `2xx` (or expected `4xx` with `{ code, message, rule }`) and writes to `AuditLog`:

1. **Demo 1 — Register & Farm Location (`C1`, `C2`)**: `POST /api/v1/auth/register` + `POST /api/v1/farms` validates region coverage (`RN-02`) and returns GGPEN Tech-Agro land-use validation (`RN-06`).
2. **Demo 2 — Quote Simulation (`C3`)**: `POST /api/v1/quotes` returns total premium, farmer share, sponsor share, `T`/`E`, named severity table (`LEVE`, `MODERADA`, `SEVERA`, `MAXIMA`), historical `"em X dos últimos N anos"` (`8 em 44`), and two-layer explanation (`summary` + `calculation`).
3. **Demo 3 — Accept & Pay Premium (`C4`)**: `POST /api/v1/quotes/:id/accept` + `POST /api/v1/policies/:id/premium-payment` respects simulated clock window (`RN-04`) and emits policy `NS-PAR-2026-xxxxxx`.
4. **Demo 4 — Consult Digital Policy & PDF (`C5`)**: `GET /api/v1/policies/:id` + `GET /api/v1/policies/:id/pdf` returns valid PDF bytes (`%PDF-1.x`).
5. **Demo 5 — Ingest / Simulate Climate Data (`G7`, `G9`)**: `POST /api/v1/admin/observations/ingest` and `POST /api/v1/demo/replay` ingest observations with source, dataset version, and SHA-256 hash.
6. **Demo 6 — No-Activation vs Activation + Product B (`G9`, `G5`, `G3`)**:
   - Replay `2010/11` (`724.0 mm`) → `0 Kz`.
   - Replay `2018/19` (`195.3 mm`) → triggers Early Guaranteed Payout mid-season (if enabled) and final `91 760 Kz`.
   - Create Product B via `POST /api/v1/admin/products` + publish version (`EXCESSO` in Huíla/Benguela) and simulate without code changes.
7. **Demo 7 — Automatic Indemnity & Receipt (`G5`)**: `POST /api/v1/admin/evaluations/run` produces `Claim` + `VerificationReceipt`, verified via `POST /api/v1/public/verify-receipt`.
8. **Demo 8 — Payout Simulation & Notification (`G6`, `C7`, `USSD`)**: `PaymentOrder` moves `PENDENTE -> ENVIADO -> CONFIRMADO` (max 3 retries `RN-71`), SMS appears in `GET /api/v1/demo/sms-outbox`, and `POST /api/v1/ussd` responds with `CON`/`END` (<= 160 chars, ASCII/no accents).
9. **Demo 9 — Dashboard & Stress Portfolio (`G2`, `G5`, `G10`)**: `GET /api/v1/admin/dashboard` + `GET /api/v1/admin/portfolio/stress` show worst-year loss ratio with and without subsidy.
10. **Demo 10 — Data Failure, Duplicate Event, Conflict & Second Opinion (`G9`, `O1`, `O2`, `G8`)**:
    - `POST /api/v1/demo/failures` triggers `DADOS_INSUFICIENTES` / `CONFLITO_FONTES`.
    - Running `POST /api/v1/admin/evaluations/run` a second time returns existing claim and logs `"duplicado rejeitado"` (`RN-51`).
    - Operator resolves case via `POST /api/v1/ops/exceptions/:id/decision` with mandatory justification (`RN-81`).
    - `GET /api/v1/admin/audit/verify` confirms `{ valid: true }` across the entire hash chain.

## Plain-Language & Security Gate (`RN-89`, Eliminatórias)

- Inspect all `summary` strings returned to `CLIENT` endpoints (`quotes`, `policies`, `notifications`, `ussd`): **reject** any occurrence of `"limiar"`, `"indicador"`, `"sinistro"`, or `"evento"`.
- Verify RBAC rejects `CLIENT` tokens on `/admin/*`, `/ops/*`, and `/demo/*` with `403`.
- Verify `.env` and secret values are absent from git-tracked files and Swagger examples.

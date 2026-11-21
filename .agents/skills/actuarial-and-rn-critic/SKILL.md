---
name: actuarial-and-rn-critic
description: >-
  Use this skill when implementing, modifying, or reviewing actuarial formulas,
  parametric payout curves, early guaranteed payouts, verification receipts,
  or any business rule RN-01 through RN-96 in shared/engine/ or api/.
---

# Actuarial & Business Rules (`RN-xx`) Critic

Use this runbook to audit every calculation, state transition, and rule enforcement against `docs/02-regras-de-negocio-e-calculos.pdf` and `docs/11-arquitetura-tecnica-backend-e-dados.md`.

## Inspection Checklist

1. **Zero Floating-Point Arithmetic (`RN-57`)**:
   - Search `shared/engine/` and `api/src/` for native JS math (`+`, `-`, `*`, `/`, `Math.floor`, `Math.round`, `Number(...)`) applied to Kwanzas, rainfall `R`, or premium rates.
   - Verify `decimal.js` is used everywhere:
     - `R` rounded to `1` decimal place with `Decimal.ROUND_HALF_EVEN` **only** at the final aggregation step, never on daily intermediate sums.
     - Indemnity in Kwanzas truncated to integer with `Decimal.ROUND_DOWN` **only** on the final total (`25000.9 -> 25000`).

2. **Curve Evaluation & Direction (`RN-56`, `RN-86`, `RN-14`)**:
   - Verify `SECA` activates when `R <= T` and caps at `100%` when `R <= E` (with `E < T`).
   - Verify `EXCESSO` activates when `R >= T` and caps at `100%` when `R >= E` (with `E > T`).
   - Verify dual-limit products (`AMBOS`) evaluate breakpoints on both sides of normal rainfall cleanly.
   - Verify both `LINEAR` (interpolation between consecutive breakpoints) and `ESCALOES` (step function paying the `%` of the last crossed breakpoint) work identically for `SECA` and `EXCESSO`.
   - Verify named severity levels (`LEVE`, `MODERADA`, `SEVERA`, `MAXIMA`) derive directly from the product's breakpoints.

3. **Mandatory Reference Cases (Product A: `C=100000`, `T=310`, `E=185`, `LINEAR`)**:
   - `2010/11` (`R = 724.0 mm`) → `0 Kz` (`0%`)
   - `2012/13` (`R = 261.4 mm`) → `38 880 Kz` (`38.88%`)
   - `2018/19` (`R = 195.3 mm`) → `91 760 Kz` (`91.76%`)
   - `R = 185.0 mm` → `100 000 Kz` (`100%`)
   - `R = 310.0 mm` → `0 Kz` (`0%`)
   - `R = 309.9 mm` → `80 Kz` (`ROUND_DOWN`)

4. **Early Guaranteed Payout (`RN-95`)**:
   - Verify formula: `R_max_possible(d) = R_acum(d) + R_p95_restante(d)`.
   - For `SECA`, advance payout is allowed **only** when `earlyPayoutEnabled = true` and `R_max_possible(d) < T` (with `R_p95_restante` or `R_max_historico_restante` loaded from versioned dataset).
   - Verify `FINAL_SETTLEMENT` at window end (`31/03`) always subtracts already-approved `ADVANCE` amounts so total payout never exceeds `curve(R_final) * C`.

5. **Independent Verification Receipt (`RN-96`)**:
   - Verify every claim generates a canonical JSON receipt containing frozen policy parameters, observed `R` per source, raw file SHA-256 hashes, `ruleCode`, and computed `indemnityKz`.
   - Verify recomputing `evaluateWindow(receipt.config, receipt.observations)` in `POST /api/v1/public/verify-receipt` yields the exact bit-for-bit `indemnityKz` and `receiptHash`.

6. **Business Rule Traceability (`RN-01` to `RN-96`)**:
   - Verify every error throws `{ code, message, rule: "RN-xx" }`.
   - Verify subscription window (`RN-04`) checks `ClockService.now()` (never `new Date()`) and blocks subscriptions after window close unless `DEMO_MODE=true` is explicitly advancing the simulated clock.
   - Verify `RN-51` idempotency constraint on `(policyId, windowId, settlementPhase)` rejects duplicate evaluations while returning the existing claim.

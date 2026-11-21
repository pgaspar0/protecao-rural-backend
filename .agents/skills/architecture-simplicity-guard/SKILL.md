---
name: architecture-simplicity-guard
description: >-
  Use this skill when designing or reviewing backend modules, schemas, or
  adapters to prevent over-engineering and ensure every architectural pattern
  is justified by concrete hackathon requirements.
---

# Architecture Simplicity Guard

Use this runbook during architecture design and code review to keep the codebase lean, maintainable, and fast to evolve over the 53-hour hackathon.

## Justification Test (Apply Before Adding Any Abstraction)

Every architectural element must justify itself against a concrete requirement in `docs/11-arquitetura-tecnica-backend-e-dados.md`:

| Pattern | Allowed Only When... | Forbidden Over-Engineering |
|---|---|---|
| **Pure Functions (`shared/engine/`)** | Deterministic math (`R`, curve, early payout, premium, receipt, 2-layer text) needing fast unit tests & browser/API reuse | Wrapping simple arithmetic in OOP `StrategyFactoryAbstractBuilder` classes |
| **Interface (`Port`)** | Actual swappable boundary exists: `SourceAdapter` (climate sources) and the 4 `ExternalPort`s (NOSSA simulated services arriving `22-26/11`) | Creating `IUserRepository`, `IQuoteService`, `IFarmMapper` 1-to-1 interfaces with a single implementation |
| **NestJS Module** | Maps to a clear domain capability (`auth`, `farms`, `products`, `quotes`, `policies`, `sources`, `observations`, `evaluation`, `claims`, `payments`, `notifications`, `ops`, `audit`, `portfolio`, `ussd`, `demo`) | CQRS Command/Query buses, Event Sourcing stores, MediatR pipelines, or microservice RPCs |
| **Python ETL (`data/`)** | Parsing heavy spatial formats (NetCDF, GeoTIFF, Shapefiles), running backtests, or generating versioned ML rules (`data/ml/`) | Running a separate Python HTTP server inside Docker just to serve static cached JSON/CSV series |
| **Prisma** | Direct service queries and explicit `$transaction` for `Policy`, `Claim`, `PaymentOrder`, `AuditLog` | Generic `BaseRepository<T>` wrappers that hide Prisma types and transactions |

## Boundary Checks

1. `shared/engine/` must have **zero** dependencies on NestJS, Prisma, filesystem, or environment variables (`decimal.js` + Node/Web standard `crypto` only).
2. `api/` services must never shell out to Python during a live user HTTP request (`quotes`, `policies`, `evaluation`); Python writes versioned artifacts to `data/cache/`, `data/replay/`, and `data/ml/`, and `api/` reads them deterministically.
3. No speculative remote HTTP calls or invented external schemas for NOSSA services; keep local simulated adapters clean behind the 4 ports until official specs arrive (`22-26/11`).

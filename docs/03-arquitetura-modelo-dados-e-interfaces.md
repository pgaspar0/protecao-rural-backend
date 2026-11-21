# 03 — Documento de Arquitectura, Modelo de Dados e Interfaces

**Entregável Oficial:** *"Documento de arquitectura, modelo de dados e interfaces"*  
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 1.0 (20/11/2026)

---

## 1. Visão Geral da Arquitectura

A solução adopta uma arquitectura de **Monólito Modular em NestJS + Motor Determinístico Puro Partilhado + Pipeline de Dados Desacoplado em Python**, desenhada para máxima confiabilidade, execução offline e auditabilidade matemática.

```mermaid
flowchart TB
    ClientPWA["PWA Cliente / Simulador USSD (Next.js)"] -->|HTTPS / OpenAPI JSON| API["API NestJS 10 (/api/v1)"]
    GestorWeb["Portal Gestor & Operador NOSSA (Next.js)"] -->|HTTPS / JWT RBAC| API
    Verifier["Página Pública /verificar (Browser)"] -->|Executa| Engine["shared/engine/ (Motor Puro + decimal.js)"]
    API -->|Importa| Engine
    API -->|Prisma ORM + $queryRaw PostGIS| PG[("PostgreSQL 16 + PostGIS")]
    API -->|Lê via SourceAdapter| Cache["data/cache/ (JSON/CSV + SHA-256) & data/ml/"]
    PythonETL["Python Data Engine (Offline)"] -->|Normaliza Rasters & Checksum| Cache
    API -->|4 Portas de Integração| Ports["LocalSimulated*Adapters (Trocáveis para Sandbox NOSSA)"]
```

---

## 2. Sequência do Ciclo Completo (Cotação → Pagamento → Auditoria)

```mermaid
sequenceDiagram
    actor A as Agricultor (C1-C7 / USSD)
    participant API as Backend NestJS
    participant E as Motor Puro (shared/engine)
    participant DB as Postgres + AuditLog
    actor O as Operador NOSSA (O1-O2)

    A->>API: POST /quotes (farmId, capitalKz)
    API->>E: priceAndSimulate(productConfig, historicalSeries)
    E-->>API: Prémio (taxa pura + 30% + subsídio), tabela severidade, summary/calculation
    API->>DB: Grava Quote + AuditLog (SHA-256)
    A->>API: POST /quotes/:id/accept + /policies/:id/premium-payment
    API->>DB: Emite Policy NS-PAR-2026-xxxxxx (congelando ProductVersion RN-23)
    Note over API,E: Durante a campanha (ou Replay década a década)
    API->>E: evaluateAdvance(acumulado, P95_restante) [RN-95]
    alt R_acum + R_p95_restante < T
        E-->>API: Adiantamento Garantido > 0
        API->>DB: Cria Claim(ADVANCE) + PaymentOrder (PENDENTE->CONFIRMADO)
    end
    Note over API,E: Fim da janela (31/03) com >=90% dias válidos [RN-33]
    API->>E: evaluateFinalWindow(decisao, confirmacao, alreadyPaid)
    alt Conflito > δ [RN-36] ou Segunda Opinião [RN-85]
        API->>DB: Cria ExceptionCase (O1/O2)
        O->>API: POST /ops/exceptions/:id/decision (justificação RN-81)
    end
    API->>DB: Cria Claim(FINAL_SETTLEMENT) + VerificationReceipt [RN-96]
    API-->>A: SMS/Notificação em Linguagem Simples + Código de Verificação
```

---

## 3. Máquinas de Estado

### 3.1 Apólice (`Policy`)
```mermaid
stateDiagram-v2
    [*] --> PENDENTE_PAGAMENTO : POST /quotes/:id/accept (RN-20)
    PENDENTE_PAGAMENTO --> ACTIVA : POST /policies/:id/premium-payment (RN-21)
    PENDENTE_PAGAMENTO --> CANCELADA : Expirada antes do pagamento
    ACTIVA --> ENCERRADA : Fim da campanha + liquidação concluída
```

### 3.2 Sinistro (`Claim`) e Ordem de Pagamento (`PaymentOrder`)
```mermaid
stateDiagram-v2
    [*] --> APROVADO : Sem conflito e dados válidos (RN-53)
    [*] --> EM_ANALISE : DADOS_INSUFICIENTES / CONFLITO_FONTES / LIMITE_CARTEIRA / SEGUNDA_OPINIAO
    EM_ANALISE --> APROVADO : Operador aprova com evidência e justificação (RN-81)
    EM_ANALISE --> REJEITADO : Operador recusa com justificação
    APROVADO --> PAGO : PaymentOrder CONFIRMADO
```

```mermaid
stateDiagram-v2
    [*] --> PENDENTE : Claim aprovado (idempotência claim_id, RN-70)
    PENDENTE --> ENVIADO : Envio ao canal (Unitel Money / Simulado)
    ENVIADO --> CONFIRMADO : Confirmação recebida
    ENVIADO --> FALHADO : Erro / timeout (até 3 tentativas, RN-71)
    FALHADO --> PENDENTE : Retry manual/automático (tentativa <= 3)
```

---

## 4. Resumo do Modelo de Dados e Interfaces

O modelo completo encontra-se especificado em [docs/11-arquitetura-tecnica-backend-e-dados.md](file:///home/gamekiller2111/Documentos/projects/nossa/docs/11-arquitetura-tecnica-backend-e-dados.md#L76-L115), destacando:
- **Entidades de Domínio:** `User`, `Farm` (com campos `GGPEN Tech-Agro` e relevo), `Product`, `ProductVersion` (com os 8 parâmetros INAMET + `settlementModel`), `Quote`, `Policy`, `DataSource`, `Observation`, `IndexReading`, `Claim`, `ExceptionCase`, `PaymentOrder`, `Notification`, `AuditLog` e `SystemClockState`.
- **Contratos de API (`/api/v1`, Swagger em `/docs`):** Cobertura integral das secções `2.1` a `2.8` de [TAREFAS-e-rotas.md](file:///home/gamekiller2111/Documentos/projects/nossa/docs/TAREFAS-e-rotas.md#L78-L190) acrescida de `POST /api/v1/public/verify-receipt` (`RN-96`).
- **Segurança e Conformidade:** Autenticação JWT (`Bearer`), hashing `argon2`, RBAC por `@Roles('CLIENT' | 'MANAGER' | 'OPERATOR')`, `@nestjs/throttler` contra força bruta, segredos exclusivamente via variáveis de ambiente, e cadeia de hash SHA-256 verificável em `GET /api/v1/admin/audit/verify`.

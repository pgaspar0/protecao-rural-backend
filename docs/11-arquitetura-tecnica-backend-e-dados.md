# 11 — Arquitectura Técnica de Backend, Motor Determinístico e Engenharia de Dados

**Hackathon NOSSA Seguros · Protecção Rural · Seguro Paramétrico Agrícola**  
Versão 1.0 · 20 de Novembro de 2026 · Alinhado com Docs `01 v0.2`, `02 v0.2`, `09 v0.3`, `10 v0.2`, Slides INAMET e Workshop GGPEN (`Tech-Agro`)

---

## 1. Filosofia Arquitectural e Justificação (Zero Over-Engineering)

Cada decisão arquitectural abaixo existe exclusivamente para responder a um requisito explícito do regulamento, aos critérios de avaliação (40% Funcionamento/Valor, 30% Dados/Risco/Preço, 20% Auditoria/Integração, 10% UX/Evolução) ou às 8 condições eliminatórias. Tudo o que adicionaria complexidade sem retorno mensurável foi explicitamente excluído.

| Decisão / Padrão | Porquê existe (Justificação Concreta) | O que NÃO vamos usar (e porquê) |
|---|---|---|
| **Monólito Modular em NestJS 10 (`api/`)** | 16 módulos de domínio bem separados (`auth`, `farms`, `products`, `quotes`, `policies`, `sources`, `observations`, `evaluation`, `claims`, `payments`, `notifications`, `ops`, `audit`, `portfolio`, `ussd`, `demo`) com OpenAPI nativo (`@nestjs/swagger`) e `@Roles()` guard. Fácil de manter e correr num único `docker compose up`. | **Microserviços em runtime / Brokers (Kafka/RabbitMQ) / CQRS**: 2 devs em 53 h não devem gerir latência de rede, consistência eventual nem deploy distribuído. |
| **Motor Actuarial em Funções Puras (`shared/engine/`)** | Toda a matemática (`R`, curva, prémio, adiantamento garantido, explicação em 2 camadas e recibo SHA-256) vive sem I/O nem BD. Permite testes unitários em milissegundos e execução directa tanto no NestJS como no **Verificador Independente (`RN-96`)** no browser. | **Classes abstractas / `RuleEngineBuilderFactory`**: uma função pura `evaluateWindow(config, observations)` é 10x mais legível e auditável por actuários da NOSSA. |
| **Pipeline de Dados Desacoplado em Python (`data/`)** | Formatos geoespaciais (GeoTIFF/COG do CHIRPS, NetCDF do ERA5-Land, Shapefiles/NDVI do GGPEN Tech-Agro, SRTM Relevo) processam-se nativamente em Python (`pandas`, `xarray`, `rasterio`). Exporta JSON/CSV canónicos para `data/cache/` com `sha256` do ficheiro bruto. | **Servidor Python extra no Docker para servir ficheiros estáticos / parsing NetCDF em Node.js**: elimina falhas de runtime, corre offline no evento (`DE-04`) e reduz pontos de falha. |
| **Prisma ORM + PostGIS directo nos Serviços** | Transacções ACID (`$transaction`) para emissão, idempotência por chave única (`RN-51`, `RN-70`) e auditoria encadeada (`RN-52`). | **Generic `BaseRepository<T>` / DataMapper manual**: adiciona boilerplate sem ganho sobre o Prisma Client tipado. |
| **4 Portas de Integração Externa + 1 `SourceAdapter`** | Requisito explícito de substituir fonte externa sem reconstruir a solução (`DE-01`) e ligar aos 4 serviços simulados da NOSSA em `22–26/11` (Autenticação, Emissão, Notificações, Pagamentos). | **Chamadas HTTP especulativas inventadas**: implementamos apenas `LocalSimulated*Adapter` atrás das interfaces limpas; quando o Swagger oficial da NOSSA chegar, troca-se por injecção de dependência sem tocar nos serviços. |

```mermaid
flowchart LR
    subgraph Offline["Python Data Engine (data/pipeline/)"]
        P1["CHIRPS v3 / INAMET / ERA5-Land"] --> P2["Normalizador & Checksum SHA-256"]
        P3["GGPEN Tech-Agro / Landsat / SRTM"] --> P2
        P2 --> Cache["data/cache/ (18 Províncias + Manifest)"]
        P2 --> Replay["data/replay/ (2010/11, 2018/19, 2023/24)"]
        P2 --> ML["data/ml/ (Regras Segunda Opinião)"]
    end

    subgraph Runtime["Monólito Modular NestJS (api/)"]
        Adapters["SourceAdapter + 4 Portas NOSSA"] --> Services["Serviços de Domínio + Prisma"]
        Engine["shared/engine/ (Funções Puras + decimal.js)"] <--> Services
        Clock["ClockService (RN-90)"] --> Services
        Services --> Audit["AuditLog Append-Only (SHA-256 Chain)"]
        Services --> DB[("PostgreSQL 16 + PostGIS")]
    end

    Cache --> Adapters
    Replay --> Adapters
    ML --> Services
```

---

## 2. Motor Determinístico Puro (`shared/engine/`)

Localização: `shared/engine/` (TypeScript estrito, dependência única: `decimal.js` + `crypto` padrão para SHA-256 canónico). Zero dependência de NestJS, Prisma, disco ou `process.env`.

### 2.1 Esquema Configurável de Produto (`ProductSchemaConfig` — `RN-08`, `RN-86`, `BE-17`)

Modela literalmente os **8 parâmetros do INAMET** + direcção do risco + janelas + curva por pontos de quebra + modelo de liquidação para suportar tanto janela única (Produto A) como múltiplas fases, duplo limite (Seca + Excesso na mesma apólice), Pagamento Antecipado Garantido e generalização para outros seguros (`settlementModel`).

```typescript
export type RiskDirection = 'SECA' | 'EXCESSO' | 'AMBOS';
export type CurveMode = 'LINEAR' | 'ESCALOES';
export type SeverityLabel = 'SEM_EVENTO' | 'LEVE' | 'MODERADA' | 'SEVERA' | 'MAXIMA';
export type SettlementModel =
  | 'PARAMETRIC_AUTOMATIC'
  | 'HYBRID_REMOTE_SENSING'
  | 'TRADITIONAL_INDEMNITY';

export interface CurveBreakpoint {
  rainfallMm: string; // Decimal string, ex: "310.0"
  payoutPct: string;  // Decimal string 0..100, ex: "0", "25", "100"
  severity: SeverityLabel;
  directionSide?: 'SECA' | 'EXCESSO'; // Obrigatório quando direction === 'AMBOS'
}

export interface ProductWindowConfig {
  windowId: string;        // Ex: "JANELA_UNICA" ou "FLORACAO"
  label: string;           // Ex: "Campanha Principal (Dez–Mar)"
  startMonthDay: string;   // "12-01"
  endMonthDay: string;     // "03-31"
  weightPct: string;       // "100" na janela única; ex: "20"/"30"/"50" se multifase
  direction: RiskDirection;
  triggerT: string;        // Limite de activação T (ou seca T_dry)
  exitE: string;           // Limite de saída E (ou seca E_dry)
  excessTriggerT?: string; // Opcional quando direction === 'AMBOS'
  excessExitE?: string;    // Opcional quando direction === 'AMBOS'
  curveMode: CurveMode;
  breakpoints: CurveBreakpoint[];
}

export interface EarlyPayoutConfig {
  enabled: boolean;
  percentileKey: 'P95_RESTANTE' | 'MAX_HISTORICO_RESTANTE';
  minElapsedDekads: number; // Ex: só avalia adiantamento após 3 décadas (1 mês)
}

export interface ProductSchemaConfig {
  productCode: string;
  version: number;
  // 8 Parâmetros Oficiais do INAMET (Slide 4)
  inametParams: {
    regionName: string;          // 1. Região (ex: "Cunene — Ombadja e Cuanhama")
    climateZoneCode: 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7'; // 7 zonas INAMET
    crop: string;                // 2. Cultura (ex: "Massango")
    agriculturalCalendar: string;// 3. Calendário Agrícola (ex: "Out–Mai")
    cycleDurationDays: number;   // 4. Duração do ciclo (ex: 120)
    phenologicalPhases: string[];// 5. Fases fenológicas
    climateRisk: string;         // 6. Risco climático (ex: "Défice hídrico severo")
    relevantIndex: string;       // 7. Índice relevante (ex: "Precipitação Acumulada")
    mostSensitivePhase: string;  // 8. Fase de maior sensibilidade (ex: "Floração e enchimento de grão")
  };
  settlementModel: SettlementModel;
  deductiblePct?: string;        // Franquia opcional para TRADITIONAL_INDEMNITY
  subscriptionStartMonthDay: string; // "09-15"
  subscriptionEndMonthDay: string;   // "10-31"
  minCapitalKz: string;
  maxCapitalKz: string;
  loadingPct: string;            // Carregamento comercial, ex: "30"
  minRatePct: string;            // Piso provisório, ex: "5"
  maxRatePct: string;            // Tecto provisório, ex: "20"
  defaultSubsidyPct: string;     // Ex: "60"
  windows: ProductWindowConfig[];
  earlyPayout: EarlyPayoutConfig;
}
```

### 2.2 Fórmulas Exactas com `decimal.js` (`RN-56`, `RN-57`, `RN-95`, `RN-96`)

1. **Agregação da Precipitação (`R`)**:
   - Soma exacta de todas as observações diárias válidas (`0 <= val <= 300`, `RN-32`) na janela:
     $$\text{R\_raw} = \sum_{d \in \text{janela}} \text{chuva}_d$$
   - Apenas após o somatório completo aplica-se arredondamento a 1 casa decimal com `Decimal.ROUND_HALF_EVEN`: `R = R_raw.toDecimalPlaces(1, Decimal.ROUND_HALF_EVEN)`.
   - Verificação de cobertura mínima (`RN-33`): `validDays / totalWindowDays >= 0.90`. Se falhar, aborta avaliação automática e abre excepção `DADOS_INSUFICIENTES`.

2. **Avaliação da Curva (`curve(R)`)**:
   - **Modo `LINEAR` (Seca, $E < T$)**:
     - Se $R \ge T \implies 0\%$.
     - Se $R \le E \implies 100\%$.
     - Para pontos consecutivos $(R_i, P_i)$ e $(R_{i+1}, P_{i+1})$ com $R_{i+1} \le R \le R_i$:
       $$P(R) = P_i + (P_{i+1} - P_i) \times \frac{R_i - R}{R_i - R_{i+1}}$$
   - **Modo `LINEAR` (Excesso, $E > T$)**:
     - Se $R \le T \implies 0\%$.
     - Se $R \ge E \implies 100\%$.
     - Interpola entre $(R_i, P_i)$ e $(R_{i+1}, P_{i+1})$ com $R_i \le R \le R_{i+1}$.
   - **Modo `ESCALOES` (Degraus — Tabela da NOSSA)**:
     - Ordena os pontos de quebra na direcção do risco e retorna o `payoutPct` (e `severity`) do último ponto ultrapassado por `R`.
   - **Indemnização Bruta em Kz (`RN-57`)**:
     $$\text{Indemnização} = \left\lfloor C \times \frac{P(R)}{100} \right\rfloor_{\text{ROUND\_DOWN}}$$
   - **Se `settlementModel === 'TRADITIONAL_INDEMNITY'`**:
     $$\text{Indemnização} = \left\lfloor \max\left(0, \text{PerdaAvaliada} - C \times \frac{\text{deductiblePct}}{100}\right) \right\rfloor_{\text{ROUND\_DOWN}}$$

3. **Inovação 1 — Pagamento Antecipado Garantido (`RN-95`)**:
   - A cada fecho de década $k$ dentro da janela (desde que $k \ge \text{minElapsedDekads}$), dado o acumulado observado $R_{\text{acum}}(k)$ e o quantil histórico restante $R_{\text{restante}}^{\text{P95}}(k)$ (pré-calculado pelo Python Data Engine a partir dos 44 anos do CHIRPS/INAMET para o píxel):
     $$R_{\text{max\_possivel}}(k) = R_{\text{acum}}(k) + R_{\text{restante}}^{\text{P95}}(k)$$
   - Para `SECA`, se $R_{\text{max\_possivel}}(k) < T$:
     $$P_{\text{garantida}}(k) = \text{curve}(R_{\text{max\_possivel}}(k))$$
     $$\text{Adiantamento}(k) = \left\lfloor C \times \frac{P_{\text{garantida}}(k)}{100} \right\rfloor_{\text{ROUND\_DOWN}} - \text{JaPagoAcumulado}$$
   - Se $\text{Adiantamento}(k) > 0$, gera um `Claim` com `settlementPhase = 'ADVANCE'` (respeitando unicidade por `(policyId, windowId, dekadKey)`).
   - No fecho da janela (`31/03`), o `Claim` com `settlementPhase = 'FINAL_SETTLEMENT'` calcula:
     $$\text{LiquidacaoFinal} = \max\left(0, \text{IndemnizacaoTotal}(R_{\text{final}}) - \sum \text{AdiantamentosPagos}\right)$$

4. **Inovação 2 — Recibo Criptográfico e Verificador Independente (`RN-96`)**:
   - Todo `Claim` emite um `VerificationReceipt` JSON determinístico contendo:
     - `receiptVersion`, `policyNumber`, `productCode`, `productVersion`, `capitalKz`, `windowConfig`, `settlementPhase`, `alreadyPaidKz`, `observationsSummary` (`sourceCode`, `datasetVersion`, `rawFileSha256`, `validDays`, `totalDays`, `observedRainfallMm`), `ruleCodesApplied` (`RN-xx`), `indemnityPct`, `indemnityKz`, `receiptHash`.
   - O `receiptHash` é o SHA-256 da serialização canónica (chaves ordenadas) de todos os campos acima.
   - `verifyReceipt(receipt)` recalcula `evaluateWindow(...)` no backend (`POST /api/v1/public/verify-receipt`) ou directamente no browser e devolve `{ hashValid, mathValid, recomputedIndemnityKz, discrepancyKz }`.

5. **Explicação em Duas Camadas (`RN-89`)**:
   - `buildExplanation(context)` gera sempre:
     - `summary`: texto natural em português simples validado contra uma *blocklist* estrita que proíbe `"limiar"`, `"indicador"`, `"sinistro"` e `"evento"`.
     - `calculation`: objecto estruturado com fórmula passo-a-passo, códigos `RN-xx`, fontes e hashes.

---

## 3. Modelo de Dados Relacional e Geoespacial (Prisma + PostgreSQL 16 + PostGIS)

O esquema abaixo consolida as entidades operacionais, a configuração flexível, a rastreabilidade de fontes, o modo `REPLAY`, os metadados do **GGPEN Tech-Agro** e a auditoria encadeada.

```mermaid
erDiagram
    User ||--o{ Farm : owns
    User ||--o{ Policy : holds
    Product ||--o{ ProductVersion : has
    ProductVersion ||--o{ Quote : prices
    ProductVersion ||--o{ Policy : governs
    Farm ||--o{ Quote : covers
    Farm ||--o{ Policy : insured_in
    Quote ||--o| Policy : converts_to
    Policy ||--o{ Claim : triggers
    Policy ||--o{ IndexReading : tracks
    Claim ||--o| PaymentOrder : settles_via
    Claim ||--o{ ExceptionCase : flags
    Policy ||--o{ ExceptionCase : raises
    DataSource ||--o{ Observation : supplies
    User ||--o{ AuditLog : acts_in
```

### Entidades e Constraints Críticas

| Tabela | Campos Chave & Finalidade | Restrições / Índices Críticos |
|---|---|---|
| `User` | `id`, `role` (`CLIENT` \| `MANAGER` \| `OPERATOR`), `name`, `phone`, `email`, `documentId`, `passwordHash` (argon2), `cooperativeName` | Unique `(phone)`, Unique `(email)` |
| `Farm` | `id`, `ownerId`, `name`, `province`, `municipality`, `climateZone` (`R1`..`R7`), `lat`, `lon`, `pixelId`, `nearestInametStationId`, `declaredAreaHa`, `declaredCrop`, **campos GGPEN Tech-Agro:** `ggpenEstimatedAreaHa`, `ggpenCropType`, `ggpenLandUseClass`, `ggpenNdviBaseline`, `ggpenNdviTier`, `slopePct`, `elevationM`, `drainageClass` | Índice espacial PostGIS em `(lon, lat)` + índice `(province, municipality)` |
| `Product` | `id`, `code` (`PROD_A_CUNENE`, `PROD_B_EXCESSO`), `name`, `isPilot`, `active` | Unique `(code)` |
| `ProductVersion` | `id`, `productId`, `version`, `status` (`DRAFT` \| `PUBLISHED` \| `ARCHIVED`), `settlementModel`, `configJson` (`ProductSchemaConfig` completo com os 8 parâmetros INAMET), `termsText`, `publishedAt` | Unique `(productId, version)`. Imutável após `PUBLISHED` (`RN-23`) |
| `Quote` | `id`, `userId`, `farmId`, `productVersionId`, `campaignMode` (`PRODUCTION` \| `REPLAY`), `season`, `capitalKz` (int), `pureRatePct`, `commercialRatePct`, `finalRatePct`, `totalPremiumKz`, `sponsorShareKz`, `farmerShareKz`, `subsidyPct`, `historicalTriggerCount`, `historicalTotalYears`, `severityTableJson`, `explanationJson`, `expiresAt`, `status` (`ACTIVE` \| `ACCEPTED` \| `EXPIRED`) | Índice `(userId, expiresAt)` |
| `Policy` | `id`, `policyNumber` (`NS-PAR-2026-000001`), `userId`, `farmId`, `productVersionId`, `quoteId`, `campaignMode`, `season`, `status` (`PENDENTE_PAGAMENTO` \| `ACTIVA` \| `ENCERRADA` \| `CANCELADA`), `capitalKz`, `farmerShareKz`, `sponsorShareKz`, `sponsorReceivableStatus`, `acceptedAt`, `acceptedTermsVersion`, `issuedAt`, `externalIssuanceRef` | Unique `(policyNumber)`. Unique parcial `(farmId, productVersionId, season, campaignMode)` onde `status != 'CANCELADA'` (`RN-05`) |
| `DataSource` | `id`, `code` (`INAMET_STATION`, `CHIRPS_V3_FINAL`, `CHIRPS_V3_PRELIM`, `ERA5_LAND`, `FONTE_COMBINADA_NACIONAL`, `GGPEN_TECH_AGRO`, `REPLAY_SOURCE`), `name`, `priority`, `role` (`ANCHOR` \| `DECISION` \| `CONFIRMATION` \| `EVIDENCE`), `waitDaysParam`, `licenseNote`, `isActive` | Unique `(code)` |
| `Observation` | `id`, `sourceCode`, `datasetVersion`, `pixelId`, `stationId`, `observedDate`, `variable` (`PRECIP_MM` \| `NDVI` \| `SOIL_MOISTURE` \| `TMAX_C` \| `SPI_3`), `valueDecimal`, `unit`, `qualityFlag` (`VALID` \| `INVALID` \| `SIMULATED`), `rawFileRef`, `rawFileSha256`, `ingestedAt` | Unique `(sourceCode, datasetVersion, pixelId, observedDate, variable)` (`RN-31`, `RN-32`) |
| `IndexReading` | `id`, `policyId`, `windowId`, `asOfDate`, `dekadIndex`, `accumulatedMm`, `normalToDateMm`, `p95RemainingMm`, `validDays`, `totalDays`, `sourceCode`, `campaignMode` | Unique `(policyId, windowId, asOfDate, sourceCode)` |
| `Claim` | `id`, `policyId`, `windowId`, `settlementPhase` (`ADVANCE` \| `FINAL_SETTLEMENT` \| `MANUAL_CLAIM`), `dekadKey` (`"FULL"` ou `"2019-02-D2"`), `campaignMode`, `status` (`APROVADO` \| `EM_ANALISE` \| `REJEITADO` \| `PAGO`), `ruleCode` (`RN-xx`), `decisionSourceCode`, `decisionRainfallMm`, `confirmationSourceCode`, `confirmationRainfallMm`, `payoutPct`, `indemnityKz`, `alreadyPaidAdvanceKz`, `netPayableKz`, `severityLabel`, `explanationJson`, `receiptJson`, `receiptHash`, `evaluatedAt` | **Unique `(policyId, windowId, settlementPhase, dekadKey)` (`RN-51` — garante idempotência rígida a nível de BD)** |
| `ExceptionCase` | `id`, `policyId`, `claimId`, `reason` (`DADOS_INSUFICIENTES` \| `FONTE_INDISPONIVEL` \| `CONFLITO_FONTES` \| `LIMITE_CARTEIRA` \| `RECLAMACAO` \| `SEGUNDA_OPINIAO`), `status` (`ABERTA` \| `AGUARDANDO_DADOS` \| `APROVADA` \| `RECUSADA`), `evidenceJson` (valores de todas as fontes + indicadores `NDVI`/`SPI`/`CDD`/`P10`/`P30`/relevo + incerteza + flags `k de n`), `operatorId`, `chosenSourceCode`, `justification`, `deadlineAt`, `decidedAt` | Índice `(status, reason)` |
| `PaymentOrder` | `id`, `claimId`, `policyId`, `amountKz`, `channel` (`UNITEL_MONEY` \| `BANK_TRANSFER` \| `SIMULATED_PAY`), `status` (`PENDENTE` \| `ENVIADO` \| `CONFIRMADO` \| `FALHADO`), `attemptCount` (max 3 `RN-71`), `referenceCode`, `externalPaymentRef`, `lastError`, `updatedAt` | **Unique `(claimId)` (`RN-70`)** |
| `Notification` | `id`, `userId`, `policyId`, `channel` (`SMS` \| `IN_APP` \| `USSD`), `phoneNumber`, `messageType`, `summaryText` (linguagem simples), `payloadJson`, `status` (`SENT` \| `SIMULATED`), `createdAt` | Índice `(phoneNumber, createdAt)` para `/demo/sms-outbox` |
| `AuditLog` | `id` (BigInt autoincrement sequencial), `actorId`, `actorRole`, `action`, `entityType`, `entityId`, `ruleCode`, `payloadJson`, `prevHash`, `entryHash`, `createdAt` | **Sem `UPDATE` nem `DELETE` na aplicação**. Cadeia SHA-256 verificada sequencialmente por `id` |
| `SystemClockState` | `id` (`1` singleton), `mode` (`REAL` \| `SIMULATED`), `simulatedNowIso`, `replaySeason`, `replayActive`, `injectedFailuresJson`, `updatedAt` | Usada exclusivamente pelo `ClockService` (`RN-90`) |

---

## 4. Engenharia de Dados Desacoplada, Cobertura Nacional e Tech-Agro

### 4.1 Contrato Universal de Observação (`data/cache/`)

Qualquer conector Python em `data/pipeline/connectors/` (actual ou futuro) produz ficheiros normalizados sob um formato único lido pelo `GenericCacheAdapter` do NestJS, e regista o artefacto em `data/cache/manifest.json`:

```json
{
  "manifestVersion": "1.0",
  "generatedAtUtc": "2026-11-20T05:00:00Z",
  "artifacts": [
    {
      "sourceCode": "CHIRPS_V3_FINAL",
      "datasetVersion": "v3.0-2026",
      "file": "chirps_v3_angola_18provinces_dekad.json",
      "rawFileName": "chirps-v3.0.1981-2025.angola.cog",
      "rawFileSha256": "e3b0c44298fc1c149afbf4c8996fb924...",
      "license": "CC BY 4.0 / Domínio Público UCSB CHC",
      "recordCount": 28512
    }
  ]
}
```

**Como adicionar uma nova fonte em 5 minutos (ex.: CSV do Observa+ ou actualização do INAMET no dia do evento):**
1. Escreve-se um script simples em `data/pipeline/connectors/<nova_fonte>.py` (ou usa-se `POST /api/v1/admin/observations/ingest` enviando o JSON canónico).
2. O artefacto entra em `data/cache/` com `rawFileSha256` e é registado na tabela `DataSource` com o seu `role` (`ANCHOR`, `DECISION`, `CONFIRMATION`, `EVIDENCE`).
3. Nenhuma linha do motor (`shared/engine/`) nem dos controllers é alterada.

### 4.2 Cobertura das 18 Províncias e 7 Zonas Climáticas do INAMET

Baseado no Slide 5 de [INAMET-Hackathon.pptx.pdf](file:///home/gamekiller2111/Documentos/projects/nossa/docs/INAMET-Hackathon.pptx.pdf) (*de Sousa Afonso et al., 2025*) e no Slide 16 do GGPEN Tech-Agro:

- **Zonas Climáticas INAMET (`R1` a `R7`)**:
  - `R1 Northwest` (8/Sep – 31/May): Cabinda, Zaire, Uíge, Bengo, Luanda, Cuanza Norte.
  - `R2 Northeast` (1/Aug – 3/Jun): Malanje, Lunda Norte, Lunda Sul.
  - `R3 Central West` (9/Sep – 18/May): Cuanza Sul, Benguela, Huambo.
  - `R4 Central East` (29/Aug – 16/May): Bié, Moxico.
  - `R5 Southwest` (7/Oct – 9/May): Namibe, Cunene (Ombadja — zona árida/semiárida mais tardia).
  - `R6 South Central` (16/Sep – 13/May): Huíla, Cunene (Cuanhama).
  - `R7 Southeast` (20/Sep – 12/May): Cuando Cubango.
- O Python Data Engine gera séries climatológicas e curvas de quantis `P95_RESTANTE` para **píxeis representativos das 18 províncias** (permitindo testar e publicar o Produto B ao vivo em qualquer província no Estúdio `G3`), e séries **diárias/decadais de alta resolução (1981/82–2024/25)** para:
  - **Cunene (Ombadja & Cuanhama)** — Produto A (Seca · Massango).
  - **Huíla (Matala/Quipungo — 630 857 ha mapeados no Tech-Agro)** — Produto B candidato (Milho · Seca/Excesso).
  - **Benguela (140 076 ha mapeados no Tech-Agro)** — Produto B candidato (Feijão/Milho · Excesso de Chuva).

### 4.3 Integração GGPEN Tech-Agro & Regras da Segunda Opinião (`data/ml/second_opinion.json`)

Baseado directamente na captura oficial `TECH-AGRO FINALISSIMO V1` (Slide 15 do GGPEN):
- **Escala oficial de NDVI da lavra**:
  - `0.66 – 1.00`: `MUITO_SAUDAVEL`
  - `0.33 – 0.66`: `MODERADAMENTE_SAUDAVEL`
  - `0.00 – 0.33`: `ALGUM_TIPO_DE_DEFICIENCIA` *(gatilho de alerta vegetativo!)*
  - `-1.00 – 0.00`: `SEM_ACTIVIDADE_NAO_VEGETAL` *(bloqueia elegibilidade `RN-02`/`RN-06` ou abre excepção)*
- **Regra Explicável (`k de n` indicadores em stress — `RN-85`)**:
  - Condição para abrir `SEGUNDA_OPINIAO` quando a chuva total não activou (`R > T`, risco potencial de Falso Negativo / Risco de Base) ou quando activou com vegetação saudável (risco de Falso Positivo):
    1. `GGPEN_NDVI <= 0.33` (`ALGUM_TIPO_DE_DEFICIENCIA`)
    2. `SPI_3 <= -1.0` (seca moderada/severa segundo WMO-No. 1090)
    3. `CDD >= 15` dias consecutivos secos durante a fase sensível (`ETCCDI #23`)
    4. `P30 < P30_historica_P20` (défice agudo de 30 dias na floração)
    5. `ERA5_SOIL_MOISTURE_ANOMALY <= -1.0` z-score
    6. `RELIEF_RUNOFF_RISK` (`slopePct >= 4.0%`, escoamento superficial elevado em encosta)
  - Se `stressCount >= 3` (de 6) quando `payoutKz == 0`, abre excepção `SEGUNDA_OPINIAO` com a lista dos indicadores disparados, valores e incerteza para decisão do Operador (`O2`). **Nunca altera o valor automaticamente.**

---

## 5. Portas de Integração com os Serviços da NOSSA Seguros (Sem Achismos)

O NestJS define 4 tokens/interfaces no módulo `integration`:
1. `AUTH_EXTERNAL_PORT` (`requestOtp`, `verifyOtp`, `validateIdentity`)
2. `ISSUANCE_EXTERNAL_PORT` (`registerPolicyIssuance`)
3. `NOTIFICATION_EXTERNAL_PORT` (`dispatchNotification`)
4. `PAYMENT_EXTERNAL_PORT` (`submitPaymentOrder`, `checkPaymentStatus`)

Actualmente apenas a implementação `LocalSimulated*Adapter` existe (gravando na BD e em `/demo/sms-outbox`, gerando referências `NS-PAR-2026-xxxxxx` e `P-xxxxxx`). Na semana de `22–26/11`, ao receber os endpoints de sandbox da NOSSA, basta registar `NossaSandbox*Adapter` nos *providers* do NestJS mantendo o mesmo contrato interno.

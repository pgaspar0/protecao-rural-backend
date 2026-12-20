# NOSSA Seguros · Protecção Rural (Seguro Paramétrico Agrícola)

Plataforma modular e configurável de seguro paramétrico agrícola desenvolvida para a **3.ª Edição do Hackathon NOSSA Seguros | ITEL** (*Protecção Rural: Seguro Paramétrico Agrícola*, com apoio técnico do **INAMET**, **GGPEN** e **Angola Telecom**).

---

## 1. Visão Geral do Projecto

**Ligações:**
- Frontend (portal web Next.js + app mobile Expo, licença MIT): repositório `protecao-rural` (https://github.com/joissonm1/protecao-rural).
- Demo: https://protecao-rural-lilac.vercel.app
- API: https://api.13.140.175.150.sslip.io/api/v1, com documentação OpenAPI em https://api.13.140.175.150.sslip.io/docs
- Backend (este repositório, licença MIT): https://github.com/pgaspar0/protecao-rural-backend

### Visão geral do sistema

| Parte | Onde | O que faz |
|---|---|---|
| Portal web (cliente, Gestor, Operador) e app mobile | Repositório do frontend (Vercel / Expo) | Ecrãs. Não calcula preços nem pagamentos. |
| **API (este repositório)** | VPS com Coolify | Regras do contrato, cotação, apólice, decisão de pagamento, auditoria, tarefas automáticas |
| Motor de cálculo (`shared/engine`) | Dentro da API | Funções puras e auditáveis: prémio, limites, pagamento |
| Pipeline de dados (`data/`) | Offline | Transforma as séries INAMET, CHIRPS e ERA5 em caches agregadas com SHA-256 |
| API de previsão de chuva | Serviço da equipa | Chuva esperada até ao fim da época; só informa (RN-85) |

Custos e operação do backend: [`docs/13-custos-e-operacao-backend.md`](docs/13-custos-e-operacao-backend.md). O quadro
de custos do sistema completo está no README do frontend.


### Produtos piloto: seca no Cuanza Sul (`CS-MILHO`, `CS-BATATA`, `CS-FEIJAO-1`, `CS-FEIJAO-2`)
- **Região:** Província do Cuanza Sul (Zona INAMET `R3`): estações INAMET de **Cela EEAC**, **Cela Bambuca**, **Gabela** e **Mussende** (virtual). A lavra usa a estação mais próxima, até **20 km** (Anexo A.1/A.4); fora do raio não há cobertura.
- **Culturas e janelas (provisórias, a confirmar com FAO GIEWS / INAMET):** milho `01/11–31/03` (piloto) · batata-doce `01/11–fim de Fev` · feijão 1.ª época `01/10–31/12` · feijão 2.ª época `01/02–30/04`.
- **Índice (Anexo A.5):** `I = chuva acumulada ÷ normal da estação × 100`. Seca: `I < 75%` → 25% do capital · `I < 60%` → 50% · `I < 45%` → 100% (limites estritos). A normal e os limites em mm são de cada estação (`data/cache/cuanza_sul_inamet_1991_2025.json`); o produto guarda só as percentagens.
- **Prémio (Anexo A.2/A.3):** burning cost com PE (média de r) e σ populacional; `PR = C·(PE + λσ)`, λ `0,30` (estação com ≥ 30 épocas) ou `0,40` (estação virtual); `PC = PR ÷ (1 − 25%)`; acima de `12%` não se vende. Impostos e prémio mínimo a `0` até a NOSSA confirmar.
- **Decisão:** seca só no fim do período + 10 dias; adiantamento desligado por defeito.
- **Caso de referência (`C = 100 000 Kz`, CS-MILHO em Cela EEAC):** 34 épocas válidas, normal `737,0 mm`, limites `552,75 / 442,20 / 331,65 mm`; 4 secas ligeiras (2000/01, 2011/12, 2016/17, 2020/21) → PE `2,94%`, σ `8,05%`, prémio `7 143 Kz` (`7,14%`), dos quais `4 285 Kz` de subsídio (60%) e `2 858 Kz` do agricultor. Réplica 2016/17: `445,1 mm` (`I = 60,39%`) → `25 000 Kz`.
- **Calibração completa por estação e cultura:** `docs/calibracao-cuanza-sul.md` (gerada por `data/pipeline/build_cuanza_sul.py`).

### Cheias no Icolo e Bengo (`IB-MANDIOCA`, `IB-BANANA`, `IB-CITRINOS`)
- **Região:** Província do Icolo e Bengo (Zona INAMET `R1`): estações INAMET de **Quiminha** (Catete) e **Zango**, lavra a menos de **20 km** (Anexo A.1/A.4).
- **Período fixo 01/03–30/04:** culturas perenes, por isso cobre-se o pico das cheias (os dois meses mais chuvosos; a «pequena estiagem» de Jan–Fev fica de fora).
- **Índice (Anexo A.5, excesso):** `I > 140%` → 25% · `I > 160%` → 50% · `I > 180%` → 100% (limites estritos). Normal e limites em mm por estação (`data/cache/icolo_bengo_inamet_1991_2025.json`, gerada por `data/pipeline/build_icolo_bengo.py`).
- **Caso de referência (Quiminha, `C = 100 000 Kz`):** 35 épocas, normal `289,7 mm`, limites `405,58 / 463,52 / 521,46 mm`, 3 cheias → PE `2,86%`, σ `9,95%`, taxa `7,79%` (vende). Zango: normal `257,3 mm`, taxa `10,18%`. Decisão a 10/5 (fim + 10 dias).

### Chuva esperada até ao fim da época (API de previsão da equipa, `RN-85`)
- **Origem:** *Cuanza-Sul Precipitation API* (FastAPI + RandomForest treinado com 2010–2025), feita por Water Santana para a equipa. Rotas: `/health`, `/provinces`, `/stations`, `/predict` (estação, mês, altitude → chuva esperada do mês em mm).
- **Só informa, nunca decide (`RN-85`):** a projecção é *chuva medida + chuva esperada nos dias que faltam*. Nunca entra no cálculo de prémios, pagamentos ou pedidos de pagamento (`decidesPayment: false`).
- **Sem chamadas em tempo real:** a API do backend lê um retrato versionado, `data/ml/rain_outlook_cuanza_sul.json`. Assim a demonstração funciona offline e a fronteira `api/` ↔ `data/` mantém-se.
- **Gerar o retrato** (a partir da raiz; URL por omissão em `RAIN_OUTLOOK_API_URL` ou `http://212.85.1.223:3007`):
  ```
  python -I data/pipeline/fetch_rain_outlook.py [URL_BASE]
  ```
- **Formato do retrato:**
  - Campos de topo: `schemaVersion`, `kind: RAIN_OUTLOOK`, `generatedAtUtc`, `decidesPayment: false`, `rule: RN-85`, `source` (nome, autor, modelo, período de treino, limitação), `comparedWith` (cache INAMET e o seu SHA-256).
  - `stations[<pixelId>]`: `apiStation`, `altitudeM`, `monthlyExpectedMm` (`"1"`–`"12"`, em texto decimal), `peakMonth`, `responseSha256ByMonth` (o SHA-256 de cada resposta da API) e `agreementWithInametNormal` por janela. Exemplo: em Cela EEAC, o modelo dá 684,8 mm em Nov–Mar, 92,92% da normal INAMET de 737,0 mm; a diferença é corrigida por um factor de viés por janela.
  - `excludedStations`: estações com sazonalidade invertida (pico em Maio–Setembro), hoje o Calulo.
- **Rotas do backend:** `GET /policies/:id/rain-outlook` (cliente), `GET /admin/portfolio/rain-outlook` e `GET /admin/sources/rain-outlook` (gestor).
- **Limitação:** o modelo não usa dados do ano em curso. Dá a chuva típica de cada mês, não uma previsão sazonal. Ainda não cobre o Icolo e Bengo.

### Plataforma Genérica Configurável
Região, cultura, calendário agrícola, direcção do risco (`SECA`, `EXCESSO`, `AMBOS`), janelas, modo de curva (`LINEAR` ou `ESCALOES`) e modelo de liquidação (`PARAMETRIC_AUTOMATIC`, `HYBRID_REMOTE_SENSING`, `TRADITIONAL_INDEMNITY`) são **configuração versionada de produto** (`ProductVersion`), sem código rígido. Inclui o **Produto B (`PROD_B_EXCESSO`)** configurável via Product Studio (ex.: Milho · Excesso de Chuva · Huíla/Benguela).

### Critérios de Avaliação do Hackathon (100%)
| Critério | Peso |
|---|---:|
| Adequação ao problema e valor para o cliente | 20% |
| Funcionamento completo do processo | 20% |
| Qualidade do indicador, dados e controlo do risco de base | 15% |
| Produto, preço e sustentabilidade financeira | 15% |
| Segurança, conformidade e auditoria | 10% |
| Capacidade de integração com a NOSSA | 10% |
| Facilidade de utilização | 5% |
| Plano de evolução para produção | 5% |

### 8 Condições Eliminatórias (Conformidade Estrita)
1. Protótipo apenas visual ou sem processo ponta a ponta — **cumprido** (fluxo completo persistido em PostgreSQL/PostGIS).
2. Ausência de fonte externa e verificável de dados — **cumprido** (hierarquia `INAMET_STATION`, `FONTE_COMBINADA_NACIONAL`, `CHIRPS_V3_FINAL`, `CHIRPS_V3_PRELIM`, `ERA5_LAND`, `GGPEN_TECH_AGRO` com manifest SHA-256).
3. Utilização não autorizada de dados pessoais reais — **cumprido** (apenas produtores e parcelas fictícias de demonstração).
4. Cálculo não explicável do prémio ou da indemnização — **cumprido** (`RN-89` duas camadas + `RN-96` recibo criptográfico verificável).
5. Ausência de registos para auditoria — **cumprido** (`AuditLog` append-only em cadeia SHA-256 verificável via `/api/v1/admin/audit/verify`).
6. Dependência de componentes sem licença clara — **cumprido** (inventário OSS e de dados documentado na Secção 4).
7. Ausência de código-fonte e documentação técnica — **cumprido** (`shared/`, `data/`, `api/`, `docs/`, `shared/openapi.json`, `README.md`).
8. Falhas críticas de segurança ou exposição de credenciais — **cumprido** (JWT + RBAC, `argon2`, sem segredos no repositório nem séries brutas do INAMET expostas).

---

## 2. Arquitectura em 3 Camadas e Invariantes Técnicas

```
nossa/
├── shared/          # @shared/engine/index — Motor actuarial puro (TypeScript 5 + decimal.js + crypto)
├── data/            # Python Data Engine offline (data/pipeline/) + cache SHA-256 + replays + ML JSON
├── api/             # @nossa/rural-api — Monólito modular NestJS 10 + Prisma 5 + PostgreSQL 16 / PostGIS 3.4
└── docs/            # Especificações funcionais, regras de negócio (RN-01..RN-96) e planos
```

### Camadas
1. **`shared/engine/` (`@shared/engine/index`):**
   - Funções puras determinísticas sem I/O (`evaluateWindow`, `evaluateEarlyAdvance`, `calculatePremium`, `buildExplanation`, `createVerificationReceipt`, `verifyVerificationReceipt`).
   - Dependência única de runtime: `decimal.js` + módulo nativo `crypto` do Node.js (zero NestJS, Prisma, `fs` ou `process.env`).
2. **`data/` (`data/pipeline/`):**
   - Pipeline Python 3.11+ offline com conectores acopláveis (`chirps_connector.py`, `inamet_connector.py`, `era5_connector.py`, `ggpen_tech_agro_connector.py`) que gera:
     - `data/cache/*.json` e `data/cache/manifest.json` (verificação SHA-256) cobrindo todas as **18 províncias / 7 zonas climáticas do INAMET (`R1`–`R7`)** e séries de 44 anos para Huíla/Benguela e as séries INAMET 1991–2025 das estações do Cuanza Sul e do Icolo e Bengo.
     - `data/replay/{2010_11,2012_13,2018_19,2023_24}.csv` (séries decadiais com `p95_remaining_mm`, NDVI, SPI-3 e CDD).
     - `data/ml/second_opinion.json` e `data/ml/params_pilot.json` (escala oficial GGPEN Tech-Agro NDVI `<= 0.33` e regra explicável `k >= 3 de 6` indicadores em stress).
   - Zero servidores HTTP Python ou chamadas `subprocess` a partir de `api/`.
3. **`api/` (`@nossa/rural-api`):**
   - Monólito modular NestJS 10 (sem CQRS, Event Sourcing, Kafka/RabbitMQ ou repositórios genéricos) com Prisma 5 directo sobre PostgreSQL 16 / PostGIS 3.4.
   - Prefixo global `/api/v1`, Swagger UI em `/docs` e especificação exportada em `shared/openapi.json`.
   - 16 módulos de domínio (`auth`, `farms`, `products`, `quotes`, `policies`, `sources`, `observations`, `evaluation`, `claims`, `payments`, `notifications`, `ops`, `audit`, `portfolio`, `ussd`, `demo`) + `common` (`ClockService`, `AuditService`, `JwtAuthGuard`, `RolesGuard`, `RuleExceptionFilter`) + `integration`.

### Invariantes Técnicas Inegociáveis
- **`RN-57` (Aritmética Decimal):** `decimal.js` (TS) e `decimal.Decimal` (Python) obrigatórios para valores monetários e cálculos de chuva. `R` arredondado a 1 casa decimal (`ROUND_HALF_EVEN`) apenas no total final; indemnização em Kwanzas inteiros com `ROUND_DOWN` apenas no total final.
- **`RN-90` (Relógio Injectável):** Zero chamadas directas a `new Date()` / `Date.now()` na lógica de negócio; toda a leitura temporal passa por `ClockService.now()` (`REAL` ou `SIMULATED`).
- **`RN-91`–`RN-93` (Isolamento de Replay):** Registos `campaignMode = REPLAY` nunca se misturam com `PRODUCTION` nem entram no cálculo histórico de tarifa; respostas simuladas incluem etiqueta `SIMULADO`.
- **`RN-52` (Auditoria SHA-256):** Tabela `AuditLog` estritamente *append-only* (`INSERT` apenas) com `entryHash = sha256(canonicalPayload + prevHash)` verificável via `GET /api/v1/admin/audit/verify`.
- **`RN-89` (Linguagem Simples em Duas Camadas):** Toda decisão devolve `summary` (texto simples para o agricultor) + `calculation` (detalhe auditável). Palavras estritamente proibidas em `summary` e `/ussd`: `"limiar"`, `"indicador"`, `"sinistro"`, `"evento"`.
- **`RN-85`, `RN-81`, `RN-82` (IA / Segunda Opinião e Operador):** A *Segunda Opinião* lê regras explicáveis (`k >= 3 de 6`) e abre excepção `SEGUNDA_OPINIAO` na fila operacional; nunca altera pagamentos automaticamente. O Operador (`O1`/`O2`) escolhe apenas entre evidências existentes com justificação obrigatória (`RN-81`) e é bloqueado ao tentar alterar fórmulas/valores (`RN-82`).
- **`RN-95` (Pagamento Antecipado Garantido):** Dispara `ADVANCE` durante a campanha quando `R_max_possible = R_acum + R_p95_restante < T`, com dedução obrigatória na liquidação `FINAL_SETTLEMENT`.
- **`RN-96` (Recibo Criptográfico Independente):** Cada decisão gera recibo com hash SHA-256 verificável publicamente via `POST /api/v1/public/verify-receipt` sem autenticação.
- **`RN-51`, `RN-70`, `RN-71` (Idempotência & Retentativas):** Chave única em `Claim (policyId, windowId, settlementPhase, dekadKey)`, chave única em `PaymentOrder (claimId)` e máximo de 3 tentativas em pagamentos falhados.

### Portas de Integração Externa NOSSA (`IntegrationModule`) + `SourceAdapter`
Implementadas em `api/src/modules/integration/ports.ts` com `LocalSimulated*Adapter` prontas para ligação ao sandbox oficial NOSSA (`22–26/11`) via `INTEGRATION_MODE` e `NOSSA_*_SANDBOX_URL`:
1. **`AUTH_EXTERNAL_PORT`** — Envio/verificação OTP e validação de identidade.
2. **`ISSUANCE_EXTERNAL_PORT`** — Registo de emissão de apólice (`NS-PAR-2026-xxxxxx`).
3. **`NOTIFICATION_EXTERNAL_PORT`** — Despacho SMS/Notificação (persistência em `Notification` + `/demo/sms-outbox`).
4. **`PAYMENT_EXTERNAL_PORT`** — Ordem de pagamento de indemnização (suporta falha sintética `PAYMENT_FAIL`).
5. **`SourceAdapter` (`GenericCacheAdapter`)** — Leitura de caches verificadas por SHA-256 em `data/cache/` e `data/replay/`.

---

## 3. Configuração, Variáveis de Ambiente e Ordem de Compilação

### Ordem de Compilação Obrigatória
`api/package.json` depende de `@shared/engine/index` (`file:../shared`), que exporta `shared/dist/index.js`. Portanto:
1. **Compilar `shared/` primeiro** (`cd shared && npm ci && npm run build`).
2. **Gerar caches em `data/`** (`python3 data/pipeline/build_all.py`), se necessário regenerar.
3. **Subir PostgreSQL/PostGIS** (`docker compose up -d db`).
4. **Executar Prisma, compilação e testes em `api/`**.

### Variáveis de Ambiente (Zero Segredos no Repositório)
Copiar `.env.example` para `.env` na raiz e/ou em `api/.env` (ambos ignorados pelo `.gitignore`):

```bash
cp .env.example .env
cp .env.example api/.env
```

Notas de segurança:
- **Nunca** incluir credenciais reais, chaves privadas (`*.pem`, `*.key`) ou séries brutas do INAMET em código, OpenAPI ou commits.
- Em `NODE_ENV=production`, `AppModule` exige `JWT_SECRET` configurado com pelo menos 16 caracteres (caso contrário falha no arranque).
- Os endpoints `/api/v1/demo/*` são protegidos por `DemoModeGuard` e exigem `DEMO_MODE=true`.
- O seed (`api/prisma/seed.ts`) lê `SEED_MANAGER_*` / `E2E_MANAGER_*`, `SEED_OPERATOR_*` / `E2E_OPERATOR_*` e `SEED_CLIENT_PASSWORD` do ambiente para contas de demonstração locais.

### Docker Compose
- **Apenas Base de Dados (PostgreSQL 16 + PostGIS 3.4, porta por omissão `5433` no host para evitar conflito com instâncias locais na `5432`):**
  ```bash
  docker compose up -d db
  ```
- **Stack Completa (`db` + `api`):**
  ```bash
  docker compose up --build -d
  ```
  O contentor `nossa-rural-api` executa `npx prisma migrate deploy && node dist/main` na porta `3000`, montando `./data` em modo somente leitura (`/app/data:ro`) e `./shared` (`/app/shared`).

---

## 4. Declaração de Componentes Pré-Existentes, Licenças OSS e Fontes de Dados

**Licença do código:** MIT (ficheiro [`LICENSE`](LICENSE)). Os dados de terceiros (em particular as séries INAMET, de uso exclusivo do Hackathon) mantêm as suas licenças e não estão cobertos pela MIT.

*(Conformidade com o Regulamento do Hackathon §4.2, §4.3, §4.7, §5.1 e Condição Eliminatória #6)*

### 4.1 Código Desenvolvido no Hackathon e Componentes Pré-Existentes
- Todo o código aplicacional em `shared/`, `data/` e `api/` foi construído de raiz para a 3.ª Edição do Hackathon NOSSA Seguros | ITEL sobre frameworks e bibliotecas open-source padrão da indústria listadas abaixo.
- Recomenda-se manter o histórico Git completo e a marcação `pre-hackathon` (`git tag -l`) caso existam utilitários prévios declarados à organização conforme a tarefa `REV-02` e o Regulamento §4.2–§4.3. *(Nota: os ficheiros de documentação em `docs/` fornecidos pela organização, bem como os dados climáticos oficiais de apoio, pertencem às respectivas entidades emissoras.)*

### 4.2 Inventário de Dependências Open-Source (OSS)

#### `shared/` (`@shared/engine/index`)
| Componente | Versão | Uso | Licença |
|---|---|---|---|
| `decimal.js` | `^10.4.3` | Aritmética decimal exacta (`RN-57`) | MIT |
| `typescript` (dev) | `^5.4.5` | Compilador TypeScript 5 | Apache-2.0 |
| `jest`, `ts-jest`, `@types/jest`, `@types/node` (dev) | `^29.x` / `^20.11.0` | Suite de testes unitários | MIT |

#### `api/` (`@nossa/rural-api`) — Runtime & Dev
| Componente | Versão | Uso | Licença |
|---|---|---|---|
| `@nestjs/{common,core,config,jwt,passport,platform-express,schedule,swagger,throttler}` | `^10.x` / `^3.x` / `^4.x` / `^7.x` / `^6.x` | Framework HTTP/DI modular, JWT, Cron, OpenAPI, Rate-limit | MIT |
| `@prisma/client`, `prisma` (dev) | `^5.22.0` | ORM e migrações SQL | Apache-2.0 |
| `argon2` | `^0.41.1` | Hashing seguro de palavras-passe | MIT |
| `class-validator`, `class-transformer` | `^0.14.1` / `^0.5.1` | Validação e transformação de DTOs | MIT |
| `decimal.js` | `^10.4.3` | Aritmética decimal exacta (`RN-57`) | MIT |
| `geotiff` | `^2.1.3` | Leitura opcional de GeoTIFF / COG | MIT |
| `passport`, `passport-jwt` | `^0.7.0` / `^4.0.1` | Estratégia JWT Bearer | MIT |
| `pdfmake` | `^0.2.12` | Geração de apólices PDF (`%PDF-1.`) | MIT |
| `swagger-ui-express` | `^5.0.1` | Interface Swagger (`/docs`) | MIT |
| `reflect-metadata`, `rxjs` | `^0.2.2` / `^7.8.1` | Metadados de reflexão e streams NestJS | Apache-2.0 |
| `@nestjs/{cli,schematics,testing}`, `jest`, `ts-jest`, `ts-node`, `supertest`, `@types/*` (dev) | — | Build, CLI e testes unitários/E2E | MIT |
| `typescript` (dev) | `^5.4.5` | Compilador TypeScript | Apache-2.0 |

#### `data/` (Python Data Engine) & Infraestrutura Docker
| Componente | Versão | Uso | Licença | Notas |
|---|---|---|---|---|
| Python 3.11+ stdlib (`decimal`, `json`, `csv`, `hashlib`, `datetime`, `calendar`, `pathlib`) | 3.11+ | Núcleo offline de `build_all.py` | PSF License | Execução determinística sem dependências externas obrigatórias |
| `pytest` | `>=8.0.0` | Testes do pipeline de dados | MIT | `data/pipeline/requirements.txt` |
| `pandas`, `numpy` | `>=2.2.0` / `>=1.26.0` | Ingestão tabular/arrays (opcional) | BSD-3-Clause | `data/pipeline/requirements.txt` |
| `xarray`, `rasterio` *(opcionais/futuro)* | — | Leitura futura de NetCDF/GeoTIFF brutos | Apache-2.0 / BSD-3-Clause | Referenciados em `docs/07` para ingestão bruta futura |
| `node:20-bookworm-slim` | Node 20 | Imagem base da API | MIT (Node.js) | — |
| PostgreSQL 16 (`postgis/postgis:16-3.4`) | 16 | Base de dados relacional | PostgreSQL License | Serviço isolado em contentor Docker |
| PostGIS 3.4 (`postgis/postgis:16-3.4`) | 3.4 | Extensão espacial (`ST_SetSRID`, índice GIST) | **GPL-2.0** | Executa como processo/serviço de BD separado via SQL em rede (sem *linking* GPL no código NestJS) |

### 4.3 Inventário e Licenças de Fontes de Dados Externas
| Fonte | Código | Licença / Termos | Restrições e Notas Operacionais |
|---|---|---|---|
| **Estações INAMET** | `INAMET_STATION` | **Exclusiva para este Hackathon** (INAMET / NOSSA / ITEL) | **Proibida a redistribuição ou exposição pública** de séries diárias brutas (`AGENTS.md`, `assert_no_public_inamet_exposure`). Produção exige acordo comercial com o INAMET. |
| **CHIRPS v3** | `CHIRPS_V3_FINAL`, `CHIRPS_V3_PRELIM` | **Public Domain / CC BY 4.0** (UCSB Climate Hazards Center) | Uso comercial permitido com citação. Versão **v3** obrigatória (v2 termina em Dezembro de 2026). Latência preliminar ~2 dias; final mensal. |
| **ERA5-Land** | `ERA5_LAND` | **Licença Copernicus / ECMWF** | Gratuita e compatível com uso comercial mediante atribuição ECMWF. |
| **GGPEN Tech-Agro** | `GGPEN_TECH_AGRO` | **Institucional GGPEN** | Integração em piloto/produção sujeita a protocolo institucional NOSSA–GGPEN; índice NDVI (`< 0.33` stress). |
| **Sentinel-2/1, Landsat, SRTM DEM** | — | **Copernicus Open / USGS Public Domain** | Evidência geoespacial e base topográfica para resolução de anomalias. |

---

## 5. Comandos Exactos de Verificação

### 5.1 Motor Actuarial Puro (`shared/`)
```bash
cd shared
npm ci
npm run typecheck
npm run build
npm test
```

### 5.2 Python Data Engine (`data/`)
```bash
python3 data/pipeline/build_all.py
pytest data/pipeline/tests/test_pipeline.py -v
# ou com uv:
# uv run --with pytest pytest data/pipeline/tests/test_pipeline.py -v
```

### 5.3 Base de Dados, Prisma, Build, Testes Unitários e E2E (`api/`)
```bash
# 1. Subir PostgreSQL + PostGIS
docker compose up -d db

# 2. Instalar dependências, validar schema, gerar cliente, migrar e popular seed (idempotente)
cd api
npm install
npx prisma validate
npx prisma generate
npx prisma migrate deploy
npm run prisma:seed

# 3. Compilar e executar testes unitários
npm run build
npm test

# 4. Executar suite completa E2E (434 testes em 15 suites: Tiers 1–5, 10 Demos, Icolo e Bengo, tarefas automáticas, estações, réplicas G9, risco de base, produtos vendáveis , pedido de apólice USSD, período de adesão, filtros da carteira e KYC da lavra)
DEMO_MODE=true npm run test:e2e
```

### 5.4 OpenAPI Export, Auditoria SHA-256 e Recibo Público
```bash
# Exportar especificação OpenAPI 3.0 para shared/openapi.json
cd api && npm run openapi:export

# Swagger UI interactivo (com API em execução)
# http://localhost:3000/docs

# Verificar integridade da cadeia SHA-256 de auditoria (JWT MANAGER)
curl -H "Authorization: Bearer <MANAGER_JWT>" http://localhost:3000/api/v1/admin/audit/verify

# Verificação pública e independente de recibo criptográfico (RN-96, sem autenticação)
curl -X POST -H "Content-Type: application/json" -d '<RECEIPT_JSON>' http://localhost:3000/api/v1/public/verify-receipt
```

---

## 6. Mapeamento das 10 Demonstrações Obrigatórias do Hackathon

| # | Demonstração Obrigatória | Papéis / Ecrãs | Rotas Principais (`/api/v1/...`) & Regras |
|---|---|---|---|
| **1** | Registar agricultor fictício e parcela agrícola | Cliente (`C1`, `C2`) | `POST /auth/register`, `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /farms`, `GET /admin/land-use` (`RN-02`, `RN-06`) |
| **2** | Simular cobertura, prémio e tabela de gravidade em linguagem simples | Cliente (`C3`) | `GET /products/active`, `POST /quotes`, `GET /policies/:id/explanation` (`RN-12`, `RN-14`, `RN-60..63`, `RN-89`) |
| **3** | Aceitar termos e simular pagamento de prémio | Cliente (`C4`) | `GET /terms/current`, `POST /quotes/:id/accept`, `POST /policies/:id/premium-payment` (`RN-04`, `RN-05`, `RN-12`) |
| **4** | Emitir e consultar apólice digital e PDF | Cliente / Gestor (`C5`, `G4`) | `GET /policies/:id`, `GET /policies/:id/pdf` (`%PDF-1.`, emissão via `ISSUANCE_EXTERNAL_PORT`) |
| **5** | Ingerir ou reproduzir dados climáticos externos | Gestor (`G7`, `G9`) | `POST /admin/observations/ingest`, `POST /demo/replay`, `GET /admin/sources/hierarchy` (SHA-256, `RN-31`, `RN-32`) |
| **6** | Caso sem pagamento (`2010/11`, `724.0 mm → 0 Kz`), caso com seca (`2018/19`, `195.3 mm → 91 760 Kz`) e novo Produto B via Studio | Gestor (`G9`, `G5`, `G3`) | `POST /demo/replay`, `POST /admin/evaluations/run`, `GET /admin/quadrants`, `POST /admin/products`, `POST /admin/products/:id/versions/:v/publish` (`RN-23`) |
| **7** | Cálculo automático da indemnização, Pagamento Antecipado (`RN-95`) e Recibo verificável (`RN-96`) | Gestor / Público (`G5`) | `GET /admin/claims/:id`, `POST /public/verify-receipt` (`ADVANCE` / `FINAL_SETTLEMENT`, `RN-57`) |
| **8** | Pagamento simulado, notificação ao agricultor e canal USSD `*123#` | Gestor / Cliente (`G6`, `C7`, `USSD`) | `GET /admin/payments`, `POST /admin/payments/:id/retry`, `GET /notifications`, `GET /demo/sms-outbox`, `POST /ussd` (`<= 160` chars ASCII, `RN-89`) |
| **9** | Painel, regras, evidências e concentração de carteira em stress | Gestor (`G2`, `G5`, `G10`) | `GET /admin/dashboard`, `GET /admin/claims/:id`, `GET /admin/portfolio/stress` (`RN-54`, isolamento `REPLAY`) |
| **10** | Falha de dados, prevenção de duplicado, Segunda Opinião, decisão do Operador e verificação da cadeia de auditoria | Gestor / Operador (`G9`, `O1`, `O2`, `G8`) | `POST /demo/failures`, `POST /admin/evaluations/run` (`RN-51`), `GET /admin/second-opinion/flags` (`RN-85`), `GET /ops/exceptions`, `POST /ops/exceptions/:id/decision` (`RN-81`, `RN-82`), `GET /admin/audit`, `GET /admin/audit/verify` (`RN-52`) |

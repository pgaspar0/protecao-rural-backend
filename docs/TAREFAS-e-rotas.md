# Tarefas e Rotas — Backend, Frontend, USSD e Dados

**Hackathon NOSSA Seguros · Protecção Rural · Seguro paramétrico de seca — massango — Cunene**
Complemento do documento **Escopo da Semana 1** · Versão 0.2 · 19 de Novembro de 2026

> Lista de trabalho para começar a desenvolver já. Cada tarefa tem um código, um dono, uma prioridade e a demonstração obrigatória que serve. **P0** = sem isto não há demonstração · **P1** = exigido pelo regulamento · **P2** = desejável.

---

## 0. O que mudou na v0.2 (19/11)

> A equipa decidiu seguir na íntegra as decisões da conversa com os mentores e a revisão dos documentos (ver **Escopo da Semana 1 v0.3, secção A**). Os códigos novos têm **datas propostas**: confirmar na revisão de 21/11.

| Tema | Alteração neste documento |
|---|---|
| Plataforma genérica (A2, A3) | Esquema de produto com 8 parâmetros e direcção do risco; produto B por configuração (BE-17, BE-18, FE-C-13) |
| Quatro quadrantes e relevo (A4) | Rotas `/admin/quadrants` e `/admin/indicators`; DA-08, DE-13 |
| IA como segunda opinião (A5) | Excepção "segunda opinião" (RN-85, registada no doc 02 v0.2), BE-19, secção 6.3 (ML-01 a ML-04) |
| Fontes e indicadores (A6) | Adaptadores DE-09 a DE-14, fonte combinada, cache com checksum |
| Linguagem simples (A8) | Rota `/policies/{id}/explanation`, FE-C-14, DOC-11 |
| Plano e carga (A9) | PWA em vez de Expo; Victor assume o estúdio de produto; Carlos assume inventário, estudo e microtexto |
| Entrega 21/11 às 14:00 (A10) | Pontos de integração (secção 9), DOC-09, DA-15 |
| Revisão dos documentos | Nova secção 7.1 (REV-01 a REV-14) |
| Workshop GGPEN e INAMET (14/11) | Papel do GGPEN (DE-15, BE-24), perfil de risco do campo (DA-18), dois limites e níveis de severidade (BE-17, BE-23, FE-C-13, FE-C-14), Landsat e P10/P30 (DE-12, DE-16), época chuvosa regional (DE-17, DA-07, DA-16), fonte de decisão (DA-17), calendário oficial (secção 9), correcção do ERA5 (REV-15) |

---

## 1. Stack e estrutura do repositório

| Camada | Tecnologia | Dono |
|---|---|---|
| API | **NestJS 10 + TypeScript** (Node 20); validação com class-validator; OpenAPI com @nestjs/swagger | Paulo |
| ORM e migrações | Prisma (consultas geográficas PostGIS com `$queryRaw`) | Paulo |
| Base de dados | PostgreSQL 16 + PostGIS | Paulo |
| Tarefas agendadas | @nestjs/schedule (dentro da API) | Paulo |
| Autenticação | @nestjs/jwt + Passport; palavras-passe com argon2 | Paulo |
| Cálculos monetários | decimal.js (nunca `number` para dinheiro) | Paulo |
| Dados — recolha em produção | Adaptadores NestJS; leitura de CHIRPS por ponto com geotiff.js | Paulo |
| Dados — análise, calibração e IA de apoio (fora da API) | **Python**: pandas, xarray; notebooks Jupyter. Saída: séries em ficheiro e **parâmetros versionados** (nunca decisões). Node só para o motor determinístico e a ingestão simples | Joisson |
| Dados — fontes | CHIRPS (principal) · estações INAMET (âncora) · ERA5-Land (Copernicus Climate Data Store, ECMWF) e/ou IMERG (confirmação independente) · GGPEN (áreas agrícolas, uso do solo, cultura) · Copernicus Data Space (Sentinel) e USGS Earth Explorer (Landsat) para NDVI · Observa+ (a confirmar) · NDVI e outros só como evidência | Paulo (ingestão) · Joisson (análise) |
| Web (cliente, gestor, operador, USSD) | Next.js + TypeScript + Tailwind; Recharts; Leaflet. O cliente é uma **PWA responsiva** (instalável) | Victor (cliente, USSD, UI do estúdio de produto) · Joisson (gestor, operador) |
| Mobile (cliente) | **PWA responsiva** (a mesma do cliente web). A app Expo já feita fica **congelada**: sem novo investimento | Victor |
| PDF da apólice | pdfmake | Paulo |
| Testes da API | Jest + Supertest | Paulo |
| Execução | Docker Compose | Paulo |

```
protecao-rural/
├── api/                 NestJS: src/modules/<módulo>/, prisma/, test/
├── web/                 Next.js: app/(cliente), app/gestor, app/operador, app/ussd
├── mobile/              Expo: app do agricultor
├── shared/              tipos TypeScript gerados do OpenAPI, guia visual
├── data/
│   ├── raw/             ficheiros descarregados (não versionados)
│   ├── replay/          épocas para o modo de repetição (2010/11, 2018/19, 2023/24)
│   ├── notebooks/       backtest, calibração, comparação de fontes, risco de base, quadrantes
│   ├── ml/              parâmetros e regras de sinalização versionados (saída do Python)
│   └── cache/           ficheiros locais com checksum (a solução corre sem Internet; dados INAMET só em repositório privado)
├── docs/                documentos 00–08, escopo, tarefas
├── docker-compose.yml
├── .env.example         nunca credenciais reais no repositório
└── README.md            instalar, configurar, executar; lista do que é pré-existente
```

**Convenções:**

- Tipos e clientes HTTP gerados automaticamente a partir do OpenAPI (`/openapi.json`). Assim, web e mobile usam exactamente o contrato do backend.
- Ramos `feat/<código-da-tarefa>`; *pull request* pequeno, revisto por outra pessoa; `main` sempre a funcionar.
- Valores monetários em **Kz inteiros** e cálculos com `decimal.js` (RN-57); datas em UTC na API e mostradas em hora de Angola.
- Cada módulo NestJS corresponde a um módulo da secção 3 do Escopo (`auth`, `farms`, `products`, `quotes`, `policies`, `observations`, `evaluation`, `claims`, `payments`, `notifications`, `audit`, `ops`, `demo`, `ussd`, `sources`, `second_opinion`, `portfolio`); perfis com `@Roles()` + *guard*.
- Todas as respostas de erro no formato `{ "code": "...", "message": "...", "rule": "RN-xx" }`.
- **Linguagem simples em duas camadas**: a API devolve, para cada decisão, uma `summary` (frase simples) e um `calculation` (regras RN, fontes, hash). O ecrã do cliente mostra a `summary`; o "ver cálculo" mostra o resto. Evitar "limiar", "indicador", "sinistro" e "evento" nos textos do cliente.
- **A IA nunca altera um valor.** Sinalizações e parâmetros vêm de ficheiros versionados em `data/ml/`; a API só os lê e abre excepções.
- Adaptadores de dados **versionados** (por exemplo CHIRPS v2/v3) e com **cache local com checksum**.

---

## 2. Rotas do backend (API)

Todas sob `/api/v1` (`app.setGlobalPrefix`), JSON, autenticação Bearer (JWT). Documentação OpenAPI em `/docs` (Swagger). Perfis: **C** cliente · **G** gestor · **O** operador · **S** sistema (tarefa interna) · **P** público.

### 2.1 Autenticação e conta

| Método | Rota | Função | Perfil | Demo | Pri. |
|---|---|---|---|---|---|
| POST | `/auth/register` | Criar conta de cliente (nome, telefone, documento fictício) | P | 1 | P0 |
| POST | `/auth/otp/request` | Pedir código OTP (simulado: aparece na caixa de SMS simulada) | P | 1 | P1 |
| POST | `/auth/otp/verify` | Validar OTP e devolver token | P | 1 | P1 |
| POST | `/auth/login` | Login de gestor e operador (email + palavra-passe) | P | — | P0 |
| GET | `/me` | Dados do utilizador e perfil | C G O | — | P0 |

### 2.2 Cliente: lavra, simulação, adesão, apólice

| Método | Rota | Função | Perfil | Demo | Pri. |
|---|---|---|---|---|---|
| POST | `/farms` | Registar lavra (coordenadas, área, cultura, município); valida região coberta (RN-02, RN-03, RN-06), com os mapas de áreas agrícolas do GGPEN quando existirem | C | 1 | P0 |
| GET | `/farms` · `/farms/{id}` | Listar / ver as minhas lavras | C | 1 | P0 |
| GET | `/products/active?farm_id=` | Produto disponível para a lavra (versão publicada), **filtrado por região e cultura** | C | 2 | P0 |
| POST | `/quotes` | Simular: prémio, parte do agricultor e do patrocinador, limiares, tabela de indemnização por **níveis de severidade** (leve, moderada, severa, máxima), histórico, explicação (RN-10 a RN-14) | C | 2 | P0 |
| GET | `/quotes/{id}` | Ver simulação (válida 7 dias, RN-12) | C | 2 | P0 |
| GET | `/terms/current` | Texto das condições em vigor (versão) | C | 3 | P0 |
| POST | `/quotes/{id}/accept` | Aceitar condições (regista utilizador, data, versão do texto, RN-20); cria apólice em PENDENTE_PAGAMENTO | C | 3 | P0 |
| POST | `/policies/{id}/premium-payment` | Pagamento simulado da parte do agricultor; emite a apólice (RN-21, RN-22) | C | 3, 4 | P0 |
| GET | `/policies` · `/policies/{id}` | As minhas apólices / detalhe | C | 4 | P0 |
| GET | `/policies/{id}/pdf` | Apólice digital em PDF | C G | 4 | P0 |
| GET | `/policies/{id}/index` | Chuva acumulada por década vs normal vs limiares; fonte e última actualização | C G | — | P1 |
| GET | `/notifications` | As minhas notificações | C | 8 | P0 |
| GET | `/policies/{id}/claims` | Resultado e indemnizações da apólice, com estado do pagamento | C | 8 | P0 |
| POST | `/complaints` | Abrir reclamação | C | — | P2 |

### 2.3 Gestor

| Método | Rota | Função | Perfil | Demo | Pri. |
|---|---|---|---|---|---|
| GET | `/admin/dashboard` | Apólices activas, capital exposto, prémios, eventos, indemnizações, pagamentos por estado, alertas, casos em análise | G | 9 | P0 |
| GET | `/admin/products` · `/admin/products/{id}` | Produto e versões, com os **8 parâmetros do INAMET** e a direcção do risco | G | — | P1 |
| POST | `/admin/products` | Criar produto (8 parâmetros, direcção, curva por pontos de quebra). Serve para o **produto B** | G | 6 | P1 |
| POST | `/admin/products/{id}/versions` | Criar versão (parâmetros: janela, T, E, curva, capital, taxa, subsídio, janela de subscrição) | G | — | P1 |
| POST | `/admin/products/{id}/versions/{v}/publish` | Publicar versão; apólices antigas mantêm a sua (RN-23) | G | — | P1 |
| GET | `/admin/policies?status=&municipio=&province=&product=&q=` | Carteira com filtros (q: n.º, nome ou telefone; product: código) | G | 9 | P0 |
| GET | `/admin/policies/summary` (mesmos filtros) | Contagens por estado, produto e província, e capital total, para os separadores do G4 | G | 9 | P0 |
| GET | `/admin/policies/{id}` | Detalhe da apólice com histórico de estados | G | 9 | P0 |
| GET | `/admin/claims` | Eventos e sinistros | G O | 6, 7, 9 | P0 |
| GET | `/admin/claims/{id}` | Regra aplicada, valores por fonte, limiares, cálculo, evidências (hash) | G O | 9 | P0 |
| GET | `/admin/payments` | Ordens de pagamento e estados | G | 8 | P0 |
| POST | `/admin/payments/{id}/retry` | Nova tentativa (máximo 3, RN-71) | G | 8 | P1 |
| GET | `/admin/sources` | Estado das fontes: última recolha, atraso, falhas, cobertura | G | 5, 10 | P0 |
| GET | `/admin/observations?source=&from=&to=&pixel=` | Observações gravadas, com fonte, versão e hash | G | 5 | P0 |
| POST | `/admin/observations/ingest` | Forçar recolha de uma fonte para um período | G | 5 | P0 |
| GET | `/admin/sources/comparison` | Comparação principal vs confirmação (correlação, viés, conflitos) | G | — | P1 |
| POST | `/admin/evaluations/run` | Executar a avaliação de uma janela (idempotente) | G | 6, 7, 10 | P0 |
| GET | `/admin/audit?entity=&from=&to=` | Registo de auditoria | G | 9, 10 | P0 |
| GET | `/admin/audit/verify` | Verificar a cadeia de hash | G | 10 | P1 |

### 2.4 Operador

| Método | Rota | Função | Perfil | Demo | Pri. |
|---|---|---|---|---|---|
| GET | `/ops/exceptions?reason=` | Fila de excepções (dados insuficientes, fonte indisponível, conflito, limite de carteira, reclamação, **segunda opinião**) | O | 10 | P0 |
| GET | `/ops/exceptions/{id}` | Caso com evidências de cada fonte | O | 10 | P0 |
| POST | `/ops/exceptions/{id}/decision` | Aprovar (fonte escolhida) / recusar / aguardar (prazo); justificação obrigatória (RN-81, RN-82); numa RECLAMACAO, `clientReply` em linguagem simples obrigatório para aprovar ou recusar (RN-83) | O | 10 | P0 |
| GET | `/admin/jobs` | Tarefas automáticas: agenda, última execução (`OK`/`FALHOU`/`SEM_DADOS`/`NUNCA`), mensagem e próxima execução; cada corrida na auditoria (`JOB_RUN`) | G, O | 10 | P0 |
| POST | `/admin/jobs/{code}/run` | Correr uma tarefa já (botão «Forçar») | G | 10 | P1 |
| GET | `/admin/stations/precipitation?province=cuanza-sul\|icolo-e-bengo` | Chuva por estação INAMET: total anual `{year, mm, valid, missingDays}` e média mensal `{month, mm, years}` (mm em texto com 1 casa; `null` se faltarem mais de 10% dos dias). Só agregados e só com sessão de Gestor (licença INAMET) | G | 7 | P1 |

### 2.5 Modo demonstração (só com `DEMO_MODE=true`)

| Método | Rota | Função | Perfil | Demo | Pri. |
|---|---|---|---|---|---|
| GET | `/demo/clock` | Data actual do sistema (real ou simulada) | G | — | P0 |
| POST | `/demo/clock` | Fixar a data (ex.: 2018-10-01) ou avançar (+10 dias) (RN-90) | G | 5, 6 | P0 |
| POST | `/demo/replay` | Repetir uma época histórica: `{ "season": "2018/19", "speed": "decada" }` (RN-91) | G | 5, 6 | P0 |
| GET | `/demo/replay/status` | Década actual, chuva acumulada, eventos gerados | G | 6 | P0 |
| POST | `/demo/failures` | Injectar falha: fonte indisponível, dias em falta, valor inválido, conflito | G | 10 | P0 |
| POST | `/demo/reset` | Repor o seed (RN-93) | G | — | P0 |
| GET | `/demo/sms-outbox?phone=` | Caixa de SMS simulados (para o simulador USSD e o OTP) | G C | 8 | P0 |

### 2.6 USSD (gateway simulado)

| Método | Rota | Função | Perfil | Demo | Pri. |
|---|---|---|---|---|---|
| POST | `/ussd` | Recebe `{ sessionId, phoneNumber, text }` como um gateway real (ex.: Africa's Talking); devolve texto que começa com `CON` (continua) ou `END` (termina) | P | 1–4, 8 | P1 |

### 2.7 Tarefas internas do sistema (agendadas)

| Tarefa | Quando | Faz | Regras |
|---|---|---|---|
| `ingest_primary` | Diária (ou por década no replay) | Descarrega CHIRPS para os píxeis com apólices activas; valida; grava | RN-30 a RN-32 |
| `ingest_confirmation` | Diária | Mesma coisa para a fonte de confirmação | RN-30, RN-36 |
| `check_quality` | Após cada recolha | Cobertura ≥ 90%, atrasos, alertas | RN-33, RN-34 |
| `send_alerts` | Fim de cada mês da janela | Alerta "até hoje choveu X mm" | RN-55 |
| `evaluate_window` | Após 31/3 com dados válidos | Índice, decisão, indemnização, conflito, sinistro idempotente | RN-50 a RN-57 |
| `create_payments` | Após sinistro aprovado | Ordem de pagamento com chave de idempotência | RN-70, RN-71 |
| `notify` | Em cada mudança de estado | SMS / push / in-app simulados | RN-55, RN-73 |
| `derive_indicators` | Após cada recolha | SPI, CDD, início e fim da época, balanço hídrico (evidência) | 11.4 do Escopo |
| `second_opinion` | Após `evaluate_window` | Lê as regras de `data/ml/`; **sinalização abre excepção**, nunca altera o valor; regista na auditoria | RN-85 |
| `ingest_land_use` | Mensal ou sob pedido | Carrega áreas agrícolas e uso do solo (GGPEN); alimenta a validação de RN-02, RN-03 e RN-06 | RN-94 |

### 2.8 Diferenciais (P1, depois das 10 demonstrações)

| Método | Rota | Função | Perfil | Demo | Pri. |
|---|---|---|---|---|---|
| GET | `/policies/{id}/explanation` | Explicação em **duas camadas**: `summary` (frase simples) e `calculation` (regras, fontes, hash) | C | 2, 4 | **P0** |
| GET | `/catalog/products` | Produtos publicados (região, cultura, direcção) para escolher | P C | 2 | P1 |
| GET | `/admin/sources/hierarchy` | Hierarquia das fontes e estado de cada uma (estações INAMET, fonte combinada, confirmação, evidência) | G | 5 | P1 |
| GET | `/admin/observations/combined?pixel=&from=&to=` | Série da fonte combinada (CHIRPS corrigido com estações) | G | 5 | P1 |
| GET | `/admin/indicators?policy_id=&season=` | Indicadores complementares (evidência, não decisão) | G O | 10 | P1 |
| GET | `/admin/quadrants?product_id=&season=` | Quadrantes do risco de base com a estação vizinha (até 40 km) como aproximação da lavra: `status` (`CALCULADO`/`SEM_DADOS`/`PENDENTE`), `method`, `reference`, `neighbour`, `quadrants` Q1–Q4, `seasonsByQuadrant`, `missedLossRatePct`, `unsupportedPaymentRatePct`, `conflictRatePct` e `pairs[]` (todos os pares e janelas) | G | 6 | P1 |
| GET | `/admin/second-opinion/flags?claim_id=` | Sinalizações com os indicadores que contribuíram e a incerteza | G O | 10 | P1 |
| GET | `/admin/portfolio/stress?product_id=&scenario=worst_year` | Carteira em stress: pior ano, sinistralidade, resseguro, com e sem subsídio | G | 9 | P1 |
| GET | `/admin/land-use?farm_id=` | Área agrícola, uso do solo e cultura estimados pelo GGPEN para a lavra; compara com a área e a cultura declaradas | G O | 1 | P1 |
| GET | `/admin/farms?kycStatus=EM_ANALISE` | Fila do KYC simulado da propriedade das lavras (RN-97) | G O | 9 | P1 |
| POST | `/admin/farms/{id}/kyc` | Confirmar ou recusar o KYC da lavra, com justificação (RN-97) | G O | 9 | P1 |
| GET | `/admin/farm-profile?farm_id=` | Perfil de risco do campo: histórico de vegetação e de chuva (evidência, não gatilho) | G O | 9 | P1 |

---

## 3. Rotas do frontend web (Next.js)

### 3.1 Cliente — Victor

| Rota | Ecrã | APIs usadas | Demo | Pri. |
|---|---|---|---|---|
| `/entrar` | C1 Entrar / registar com OTP | `/auth/register`, `/auth/otp/*` | 1 | P0 |
| `/lavra` | C2 A minha lavra (mapa Leaflet) | `/farms` | 1 | P0 |
| `/simular` | C3 Simulação em **duas camadas** (frase simples + "ver cálculo") | `/products/active`, `/quotes`, `/policies/{id}/explanation` | 2 | P0 |
| `/adesao/[quoteId]` | C4 Condições, aceitar, pagar | `/terms/current`, `/quotes/{id}/accept`, `/policies/{id}/premium-payment` | 3 | P0 |
| `/apolices` · `/apolices/[id]` | C5 A minha apólice + PDF | `/policies`, `/policies/{id}/pdf` | 4 | P0 |
| `/chuva/[policyId]` | C6 Chuva na minha zona | `/policies/{id}/index` | — | P1 |
| `/notificacoes` | C7 Notificações e pagamentos | `/notifications`, `/policies/{id}/claims` | 8 | P0 |
| `/reclamacao` | C8 Reclamação | `/complaints` | — | P2 |

### 3.2 Simulador USSD — Victor

| Rota | Ecrã | APIs usadas | Pri. |
|---|---|---|---|
| `/ussd` | Telefone no ecrã: marcar `*123#`, navegar no menu, ver os SMS recebidos | `/ussd`, `/demo/sms-outbox` | P1 |

### 3.3 Gestor — Joisson

| Rota | Ecrã | APIs usadas | Demo | Pri. |
|---|---|---|---|---|
| `/gestor/entrar` | G1 Login | `/auth/login` | — | P0 |
| `/gestor` | G2 Painel | `/admin/dashboard` | 9 | P0 |
| `/gestor/produto` · `/gestor/produto/[id]` | G3 **Estúdio de produto** (UI: **Victor**): 8 parâmetros, direcção, curva por pontos de quebra, publicar, produto B | `/admin/products*` | 6 | P1 |
| `/gestor/carteira` · `/gestor/carteira/[id]` | G4 Carteira | `/admin/policies*` | 9 | P0 |
| `/gestor/carteira/stress` | G10 Carteira em stress | `/admin/portfolio/stress` | 9 | P1 |
| `/gestor/sinistros` · `/gestor/sinistros/[id]` | G5 Eventos e sinistros | `/admin/claims*` | 6, 7, 9 | P0 |
| `/gestor/pagamentos` | G6 Pagamentos | `/admin/payments*` | 8 | P0 |
| `/gestor/fontes` | G7 Fontes de dados | `/admin/sources*`, `/admin/observations*` | 5, 10 | P0 |
| `/gestor/auditoria` | G8 Auditoria | `/admin/audit*` | 10 | P0 |
| `/gestor/demo` | G9 Modo demonstração | `/demo/*`, `/admin/evaluations/run` | 5, 6, 10 | P0 |

### 3.4 Operador — Joisson

| Rota | Ecrã | APIs usadas | Demo | Pri. |
|---|---|---|---|---|
| `/operador` | O1 Fila de excepções | `/ops/exceptions` | 10 | P0 |
| `/operador/casos/[id]` | O2 Caso e decisão (com **segunda opinião**: indicadores e incerteza) | `/ops/exceptions/{id}*`, `/admin/claims/{id}`, `/admin/second-opinion/flags`, `/admin/indicators` | 10 | P0 |

**Protecção de rotas:** `/gestor/*` só perfil G; `/operador/*` só perfil O; rotas do cliente só perfil C. A verificação é feita no frontend e **sempre também na API**.

---

## 4. PWA do cliente e app Expo (congelada) — Victor

Decisão A9: **uma PWA responsiva serve o cliente** (web e telemóvel). A app Expo já feita (C1–C8, demo e USSD, com o mesmo backend fictício) fica **congelada**: mantém-se como está, sem novo investimento, e o Victor passa a dedicar o tempo ao USSD, à linguagem simples e ao estúdio de produto.

| Navegação (PWA e app) | Ecrã | Pri. |
|---|---|---|
| Entrada | `Entrar` → `Otp` → `Lavra` | P0 |
| **Início** | `Simular` → `Condicoes` → `Pagamento` → `ApoliceEmitida` | P0 |
| **Apólice** | `Apolice` (+ PDF) · `Chuva` | P0 · P1 |
| **Avisos** | `Notificacoes` · `Pagamentos` | P0 |
| (opcional) | `Reclamacao` | P2 |

---

## 5. Árvore do USSD — Victor

```
*123#
CON NOSSA RURAL - Seguro de Seca
1. Simular   2. Aderir   3. Minha apolice   4. Pagamentos   0. Sair

1 → CON Capital a segurar: 1. 50 000 Kz  2. 100 000 Kz
1*2 → END Premio 12 900 Kz. Paga 5 160 Kz (patrocinador paga o resto).
      Recebe se chover menos de 310 mm (Dez-Mar). Marque *123*2# para aderir.
2 → CON Lavra registada: Ombadja. Capital 100 000 Kz. Pagar 5 160 Kz? 1. Sim 2. Nao
2*1 → END Pagamento enviado. Vai receber SMS com o n.o da apolice.
3 → END Apolice NS-PAR-2026-000123 ACTIVA. Chuva desde 1/12: 142 mm (normal 168).
4 → END Sem indemnizacoes. / Indemnizacao 38 880 Kz CONFIRMADA. Ref. P-77812.
```

**Regras:** cada ecrã cabe em 160 caracteres, sem acentos; a sessão expira em 180 s; o cliente USSD tem de ter conta (registo feito pela cooperativa ou pelo agente, ou pela opção 2 na primeira vez).

---

## 6. Dados — pipeline (Paulo) e análise (Joisson)

### 6.1 Pipeline (Paulo)

| Código | Tarefa | Saída | Regras | Pri. |
|---|---|---|---|---|
| DE-01 | Interface `SourceAdapter` (`fetch(pixel, from, to) → observações`) para trocar fontes sem mexer no resto | Código | Requisito "substituir fonte" | P0 |
| DE-02 | Adaptador CHIRPS (principal), diário, por ponto (geotiff.js sobre os ficheiros COG do CHC). **Versionado** (v2 ou v3: confirmar qual existe para 2026/27) | Observações gravadas | RN-30, RN-31 | P0 |
| DE-03 | Adaptador de confirmação (ERA5-Land ou ARC2; INAMET se disponível) | Observações gravadas | RN-35, RN-36 | P1 |
| DE-04 | Adaptador de ficheiro local (cache) **com checksum**, para correr **sem Internet**. Não contar com rede estável durante o evento | Observações a partir de ficheiros | Ambiente isolado | P0 |
| DE-05 | Validação: negativos, > 300 mm/dia, dias repetidos, versões | Observações marcadas | RN-32, RN-37 | P0 |
| DE-06 | Agregação por década (grelha CHIRPS) e índice da janela | Leituras do índice | RN-38, RN-39 | P0 |
| DE-07 | Hash de cada lote e referência ao ficheiro bruto | Evidência reproduzível | RN-31, RN-52 | P0 |
| DE-08 | Adaptador de repetição: lê `data/replay/<época>.csv` e entrega década a década segundo o relógio | Modo demo | RN-91 | P0 |
| DE-09 | Adaptador **ERA5-Land** (e/ou IMERG) do **Copernicus Climate Data Store (ECMWF)**: confirmação independente, humidade do solo, temperatura; reanálise para testes de consistência e contingência | Observações gravadas | RN-35, RN-36 | P1 |
| DE-10 | Adaptador das **estações INAMET** (ficheiros): validação e gravação. Dados só para este desafio: repositório privado | Observações gravadas | RN-30, RN-32 | P1 |
| DE-11 | **Fonte combinada** (CHIRPS corrigido com estações) e hierarquia das fontes; conflito (RN-36) com tolerância calibrada pela DA-11. Corrigir a RN-35 circular | Leitura combinada | RN-35, RN-36 | P1 |
| DE-12 | Indicadores derivados: **P10 e P30**, SPI-1/3, CDD, início e fim da época, balanço hídrico (evidência) | Indicadores por píxel | 11.4 do Escopo | P1 |
| DE-13 | Relevo: elevação, declive e drenagem por píxel (modelo digital de terreno; **fonte e licença a confirmar**) | Variáveis de relevo | 11.1 do Escopo | P1 |
| DE-14 | Adaptador **Observa+**, se os mentores derem acesso, formato e licença | Observações gravadas | — | P2 |
| DE-15 | Adaptador **GGPEN**: áreas agrícolas, uso do solo, tipo de cultura e área (Tech-Agro); acesso a pedir (DOC-15) | Camadas por lavra | RN-02, RN-06, RN-94 | P1 |
| DE-16 | NDVI com **Landsat** (USGS Earth Explorer) e Sentinel (Copernicus Data Space): séries longas como evidência e para o backtest | Séries de vegetação | 11.4 do Escopo | P1 |
| DE-17 | Tabela de **início e fim da época chuvosa por região** (INAMET) carregada como configuração do produto | Configuração | RN-04, RN-86 | P1 |

### 6.2 Análise (Joisson)

| Código | Tarefa | Saída | Pri. |
|---|---|---|---|
| DA-01 | Repetir o backtest em 5–10 píxeis de Ombadja e Cuanhama | Limiares e prémio por píxel (RN-60) | P1 |
| DA-02 | Comparação CHIRPS vs ERA5-Land (e INAMET se houver) | Tabela do doc 04 §5 | P0 |
| DA-03 | Matriz de risco de base com a lista final de secas (após 14/11) | Tabela do doc 06 §6 | P0 |
| DA-04 | Ficheiros de repetição: 2010/11 (normal), 2018/19 (seca), 2023/24 (perto do limiar) | `data/replay/*.csv` para o Paulo | P0 |
| DA-05 | Histórico "em X de N anos teria pago" por píxel, para a simulação | Tabela carregada na base | P0 |
| DA-06 | Gráficos para o pitch (série 1981–2025 com T e E; comparação de desenhos) | Imagens para o Carlos | P1 |
| DA-07 | **Justificar a janela única Dez–Mar** com a fase de maior sensibilidade e com a época chuvosa regional (o gatilho do INAMET é limiar + período + fase do ciclo): métrica e intervalos bootstrap (≈8 pagamentos em 44 anos) | Tabela e gráfico (doc 04) | **P0** |
| DA-08 | **Quatro quadrantes** por época e por píxel, com o efeito do relevo | Matriz e gráficos | P1 |
| DA-09 | **Tarifa de 12,9%**: intervalo, perda no pior ano, rácio de sinistralidade, comparação com os 7% da Viva (a verificar), com e sem subsídio, limites mín./máx. | Tabela (doc 04) | P1 |
| DA-10 | **CHIRPS vs estações INAMET (1990–2025)**: viés, correlação, erro, *leave-one-station-out* | Número de risco de base espacial | P1 |
| DA-11 | **Conflito entre fontes (RN-36)**: taxa de conflitos no back-test e tolerância calibrada (os 25 p.p. são arbitrários) | Parâmetro versionado | P1 |
| DA-12 | **Indicadores complementares** (11.4 do Escopo, incluindo **P10 e P30** e NDVI com Landsat), avaliados por época (*leave-one-season-out*), sem calibrar e testar nas mesmas épocas | Tabela de utilidade por indicador | P1 |
| DA-13 | **Produto B**: escolher região, cultura e direcção; back-test | Séries e parâmetros do produto B | P1 |
| DA-14 | **Independência das fontes**: confirmar na documentação que CHIRPS, ARC2 e TAMSAT (infravermelho) erram de forma correlacionada, antes de apresentar a confirmação como "independente" | Nota no doc 04 | P1 |
| DA-15 | **Resultados para a entrega de 21/11**: back-test, matriz de risco de base, tarifa provisória | Gráficos e números para o Carlos | **P0** |
| DA-16 | **Janela de subscrição vs início da época chuvosa** (RN-04): no sul a época pode começar em Setembro ou Outubro; confirmar com o INAMET qual linha da tabela é o Cunene | Decisão e RN-04 revista | **P0** |
| DA-17 | **Fonte de decisão por lavra**: estação INAMET (prioritária para a organização) ou CHIRPS corrigido; o CHIRPS passa a teste histórico? Justificar com o backtest | Decisão registada (RN-35) | **P0** |
| DA-18 | **Perfil de risco do campo**: histórico de vegetação e de chuva, com dados do GGPEN | Indicador por lavra | P1 |
| DA-19 | **Quatro quadrantes com NDVI de Landsat** (série longa) como proxy de perda | Matriz por época | P1 |

### 6.3 IA de apoio (Joisson, em Python) — segunda opinião, nunca juiz

| Código | Tarefa | Saída | Regras | Pri. |
|---|---|---|---|---|
| ML-01 | Regra explicável de segunda opinião ("pelo menos k de n indicadores em stress"), validada por época (*leave-one-season-out*) | `data/ml/second_opinion.json` (versionado) | RN-85 | P1 |
| ML-02 | Calibração de parâmetros versionados por píxel e relevo | `data/ml/params.json` | RN-60 | P1 |
| ML-03 | Formato das sinalizações (indicadores que contribuíram e incerteza) para a BE-19 e o O2 | Esquema JSON | RN-85 | P1 |
| ML-04 | Testar o "duplo gatilho": só entra no contrato se o back-test provar que reduz os falsos negativos | Relatório | — | P2 |

A IA usa dados do INAMET e do GGPEN (imagens Sentinel via Copernicus Data Space) e do Observa+ para melhorar o "paga ou não paga" quando o parâmetro não activa mas há perda, e vice-versa. **Não decide**: sinaliza.

---

## 7. Lista de tarefas por pessoa

### Paulo — Backend

| Código | Tarefa | Depende de | Prazo | Pri. |
|---|---|---|---|---|
| BE-01 | Repositório, projecto NestJS, Docker Compose (API + Postgres/PostGIS + web), `.env.example`, CI com Jest | — | 13/11 | P0 |
| BE-02 | Esquema Prisma e migrações: utilizador, lavra, produto, versão, simulação, apólice, observação, leitura do índice, sinistro, excepção, pagamento, notificação, auditoria | BE-01 | 15/11 | P0 |
| BE-03 | Autenticação JWT (@nestjs/jwt + Passport), *guards* de perfil C/G/O, OTP simulado, *rate limit* no login (@nestjs/throttler) | BE-01 | 15/11 | P0 |
| BE-04 | Contrato OpenAPI v0.1 (@nestjs/swagger, DTOs) com todas as rotas da secção 2 (podem devolver dados de exemplo) | BE-02 | 16/11 | P0 |
| BE-05 | Lavras e elegibilidade (polígono da região, RN-01 a RN-07) | BE-02 | 16/11 | P0 |
| BE-06 | Produto e versões; seed com o produto v0.2 (**produto A, piloto**) | BE-02 | 16/11 | P0 |
| BE-07 | Simulação: prémio, subsídio, tabela de indemnização, histórico, explicação | BE-06, DA-05 | 17/11 | P0 |
| BE-08 | Aceitação, pagamento simulado do prémio, emissão, numeração, PDF (pdfmake) | BE-07 | 18/11 | P0 |
| BE-09 | Auditoria encadeada (hash) em todas as escritas | BE-02 | 18/11 | P0 |
| BE-10 | Serviço `Clock` injectável e rotas `/demo/*` | BE-02 | 21/11 | P0 |
| BE-11 | Motor de avaliação: curva configurável, ROUND_DOWN (decimal.js), idempotência (restrição única na base), conflito → excepção | DE-06 | 22/11 | P0 |
| BE-12 | Pagamentos simulados (estados, tentativas) e notificações (SMS outbox, in-app) | BE-11 | 23/11 | P0 |
| BE-13 | Painel do gestor (agregados) e rotas `/admin/*` | BE-08, BE-11 | 23/11 | P0 |
| BE-14 | Rotas do operador e regras RN-81/82 | BE-11 | 24/11 | P0 |
| BE-15 | Gateway USSD `/ussd` | BE-08 | 24/11 | P1 |
| BE-16 | Testes T01–T24 e D01–D05 (doc 06) com Jest + Supertest; README de instalação | todos | 26/11 | P1 |
| BE-17 | **Esquema do produto = 8 parâmetros do INAMET** + direcção do risco + **curva por pontos de quebra** (linear e escalões), com suporte a **dois limites** (seca e excesso) na mesma apólice; **uma apólice = uma cultura, uma região, uma campanha** (RN-09); migração e seed do produto A | BE-06 | 22/11 | P1 |
| BE-18 | **Produto B só por configuração** (sem código novo) e rota `/catalog/products` | BE-17, DA-13 | 24/11 | P1 |
| BE-19 | Excepção **"segunda opinião"** (RN-85): lê `data/ml/`, abre excepção, regista na auditoria; nunca altera o valor | BE-14, ML-03 | 25/11 | P1 |
| BE-20 | `/policies/{id}/explanation`: resposta em **duas camadas** (`summary` e `calculation`) | BE-07 | 22/11 | **P0** |
| BE-21 | `/admin/quadrants`, `/admin/indicators`, `/admin/portfolio/stress`, `/admin/sources/hierarchy`, `/admin/observations/combined` | DE-11, DE-12, BE-13 | 25/11 | P1 |
| BE-22 | **Licenças e privacidade**: repositório privado, `.env.example` sem credenciais, nada de dados INAMET em exemplos públicos | BE-01 | 21/11 | P1 |
| BE-23 | **Níveis de severidade com nome** (leve, moderada, severa, máxima) derivados da curva e devolvidos em `/quotes` (RN-14) | BE-17 | 22/11 | P1 |
| BE-24 | **Validar região, cultura e área** com a camada de áreas agrícolas do GGPEN (RN-02, RN-03, RN-06); rotas `/admin/land-use` e `/admin/farm-profile` | DE-15 | 25/11 | P1 |

### Victor — Cliente (mobile, web, USSD)

| Código | Tarefa | Depende de | Prazo | Pri. |
|---|---|---|---|---|
| FE-C-01 | Guia visual comum com Joisson (cores, tipografia, componentes base) | — | 13/11 | P0 |
| FE-C-02 | **PWA do cliente** (Next.js, instalável): navegação, sessão, cliente HTTP gerado do OpenAPI. **A app Expo fica congelada** | BE-04 | 15/11 | P0 |
| FE-C-03 | C1 Entrar/registar + OTP | BE-03 | 15/11 | P0 |
| FE-C-04 | C2 Lavra com mapa | BE-05 | 16/11 | P0 |
| FE-C-05 | C3 Simulação (tabela de indemnização, explicação, histórico) | BE-07 | 17/11 | P0 |
| FE-C-06 | C4 Condições, aceitar, pagar | BE-08 | 18/11 | P0 |
| FE-C-07 | C5 Apólice e PDF | BE-08 | 18/11 | P0 |
| FE-C-08 | Portal web do cliente (Next.js): C1–C5 com os mesmos componentes, **como PWA responsiva** | FE-C-03…07 | 19/11 | P0 |
| FE-C-09 | C6 Chuva na minha zona (gráfico) | `/policies/{id}/index` | 22/11 | P1 |
| FE-C-10 | C7 Notificações e pagamentos | BE-12 | 23/11 | P0 |
| FE-C-11 | Simulador USSD `/ussd` com caixa de SMS | BE-15 | 25/11 | P1 |
| FE-C-12 | C8 Reclamação | `/complaints` | — | P2 |
| FE-C-13 | **UI do estúdio de produto (G3)**: 8 parâmetros, direcção, curva por pontos de quebra, **dois limites (seca e excesso)**, níveis de severidade, publicar versão, produto B | BE-17 | 24/11 | P1 |
| FE-C-14 | **Linguagem simples em duas camadas** (frase simples + "ver cálculo") em C3, C4, C5 e C7, com **níveis de severidade com nome** em C3; glossário aplicado (sem "limiar", "indicador", "sinistro", "evento") | BE-20, BE-23, DOC-11 | 22/11 | **P0** |
| FE-C-15 | **Congelar a app Expo**: registar o estado actual (o que funciona e o que não) e não investir mais | — | 20/11 | **P0** |

### Joisson — Gestor, Operador e análise de dados

| Código | Tarefa | Depende de | Prazo | Pri. |
|---|---|---|---|---|
| FE-G-01 | Guia visual comum com Victor; layout do portal (menu lateral, protecção de rotas) | — | 13/11 | P0 |
| FE-G-02 | G1 Login gestor/operador | BE-03 | 15/11 | P0 |
| FE-G-03 | G2 Painel (cartões e gráficos) | BE-04 (dados de exemplo) | 16/11 | P0 |
| FE-G-04 | G4 Carteira e detalhe | BE-13 | 17/11 | P0 |
| FE-G-05 | ~~G3 Produto: formulário de parâmetros, versões, publicar~~ **Transferida para o Victor (FE-C-13)** | — | — | — |
| FE-G-06 | G5 Sinistros: regra, cálculo passo a passo, evidências | BE-11 | 22/11 | P0 |
| FE-G-07 | G7 Fontes de dados e comparação, com a **hierarquia das fontes** e o conflito | DE-02, DE-03, DE-11 | 23/11 | P0 |
| FE-G-08 | G9 Modo demonstração (relógio, repetição, falhas, **trocar de produto A/B**, repor) | BE-10 | 23/11 | P0 |
| FE-G-09 | G6 Pagamentos | BE-12 | 24/11 | P0 |
| FE-G-10 | G8 Auditoria e verificação da cadeia | BE-09 | 24/11 | P0 |
| FE-O-01 | O1 Fila de excepções | BE-14 | 24/11 | P0 |
| FE-O-02 | O2 Caso e decisão com justificação; mostra a **segunda opinião** (indicadores e incerteza) | BE-14, BE-19 | 25/11 | P0 |
| FE-G-11 | G10 **Carteira em stress** (pior ano, sinistralidade, resseguro, com e sem subsídio) | BE-21 | 26/11 | P1 |
| FE-G-12 | Mostrar a **segunda opinião** em G5 (se houve e o que o operador decidiu) e os **quatro quadrantes** | BE-19, BE-21 | 25/11 | P1 |
| FE-G-13 | **Perfil de risco do campo** e áreas agrícolas do GGPEN no detalhe da apólice (G4) e no caso do operador (O2) | BE-24 | 25/11 | P1 |
| DA-01…19 e ML-01…04 | Análise de dados e IA de apoio (secções 6.2 e 6.3) | — | 13–25/11 | P0/P1 |

### Carlos — Pitch e documentação

| Código | Tarefa | Prazo | Pri. |
|---|---|---|---|
| DOC-01 | Notas do workshop 14/11 e actualização dos docs 00 e 04 | 15/11 | P0 |
| DOC-02 | Persona e estudo de campo (canais, Unitel Money, cooperativas, Kwenda) | 17/11 | P0 |
| DOC-03 | Textos para o cliente: simulação, condições, SMS e USSD (linguagem simples) | 17/11 | P0 |
| DOC-04 | BMC v0.2 | 18/11 | P1 |
| DOC-05 | Pitch v0.5 e guião da demonstração | 19/11 | P0 |
| DOC-06 | **Inventário de fontes, componentes, licenças, serviços e custos (doc 07)**: cobertura, resolução, atraso, licença, custo e limitações de cada fonte; dados INAMET "só para este desafio" | 24/11 | P0 |
| DOC-07 | Teste de usabilidade da app com alguém de fora, com **guiões de teste** escritos | 22/11 | P1 |
| DOC-08 | Documentação v1.0 e checklist dos entregáveis | 26/11 | P0 |
| DOC-09 | **Compilar a entrega de 21/11 às 14:00**: ficha do produto v0.2, fluxo C1–C5, resultados do back-test (DA-15), arquitectura. Submeter até às 12:00 | 21/11 | **P0** |
| DOC-10 | **Estudo de seguros não paramétricos** (como indemnizam, peritagem, apólice, sinistro): ideias e argumento de generalização | 22/11 | P1 |
| DOC-11 | **Microtexto e glossário** em linguagem simples (C3, C4, SMS, USSD), revistos por alguém de fora | 22/11 | **P0** |
| DOC-12 | Pedir aos mentores **acesso, formato e licença do Observa+** | 21/11 | P1 |
| DOC-13 | **Verificar cada número do doc 00** que vá para os slides (FEWS NET, IPC, rácio da Viva, 7%) | 24/11 | P1 |
| DOC-14 | Pitch e guião com **um momento de demonstração por diferencial** (secção 8) | 25/11 | P1 |
| DOC-15 | **Pedir acesso e dados ao GGPEN** (portal de serviços `ggpen.gov.ao/portal-de-servicos`; contacto no último slide do workshop): áreas agrícolas, uso do solo, tipo de cultura, Tech-Agro | 21/11 | P1 |
| DOC-16 | **Referências do INAMET no doc 07**: `agroclima.inamet.gov.ao`, guia da OMM sobre o SPI (WMO-No. 1090), índice 23 do ETCCDI (CDD), artigo sobre início e fim da época chuvosa, ERA5-Drought, calendário agrícola da FAO | 24/11 | P1 |
| DOC-17 | **Argumentos para o pitch**: Planet Labs 2023 (97% concordam que os satélites ajudam a mitigar o risco, 63% usam índices de vegetação, 52% humidade do solo, 70% usam satélite nas reclamações) e os três desafios do GGPEN (sem histórico dos campos, custo de campos dispersos, demora na validação) | 25/11 | P1 |

### 7.1 Revisão e coerência dos documentos

| Código | Tarefa | Dono | Pri. |
|---|---|---|---|
| REV-01 | **Definir a entrega de 21/11 às 14:00** (conteúdo, quem entrega, a que horas). Proposta: Carlos compila, Joisson revê e submete até às 12:00 | Joisson | **P0** |
| REV-02 | **Confirmação escrita do código pré-existente** no canal oficial (regulamento 4.2 e 4.3); manter a tag `pre-hackathon` e a lista no README | Joisson | **P0** |
| REV-03 | **Feito em 19/11:** docs 01 e 02 actualizados para a v0.2 (janela única, 310/185 mm, tarifa 12,9%, plataforma configurável). Antes: **Actualizar os docs 01 e 02 (v0.1) para a v0.2** e marcar as versões antigas como substituídas: eles ainda descrevem 3 fases, início dinâmico, falha de sementeira, tecto de 50 mm e venda até 15/11 | Joisson | **P0** |
| REV-04 | **Feito em 19/11:** RN-38, RN-39 e RN-90 a RN-93 já existiam e foram actualizadas; **RN-56 e RN-57 passaram a constar das tabelas** e a **RN-85 a RN-89** foram registadas. Antes: Confirmar que o doc 02 actual define RN-38, RN-39, RN-57 e RN-90 a RN-93 (o doc 10 cita-as) e **registar a RN-85** (segunda opinião) | Joisson | P1 |
| REV-05 | **Feito em 19/11 (RN-35 reescrita com a hierarquia de fontes).** Antes: **Corrigir a RN-35 circular** (o CHIRPS é a fonte principal e também o primeiro da lista de substituição) | Joisson | P1 |
| REV-06 | **Feito em 19/11 (RN-57 explícita: `ROUND_DOWN`).** Antes: Especificar **`ROUND_DOWN`** no doc 02 ("por defeito" é ambíguo), alinhado com o motor (BE-11) | Joisson, Paulo | P1 |
| REV-07 | **Verificar os números do doc 00** (o doc admite fontes consultadas por resumo) | Carlos | P1 |
| REV-08 | **Versão do CHIRPS** (o INAMET mostrou a v2; o doc 09 usa a v3): confirmar qual existe para 2026/27; adaptador versionado | Paulo, Joisson | P1 |
| REV-09 | **Cache local com checksum** (DE-04) | Paulo | **P0** |
| REV-10 | **Licenças**: INAMET só para este desafio; repositório privado; inventário no doc 07 (DOC-06) | Paulo, Carlos | P1 |
| REV-11 | **Observa+**: acesso, formato e licença (DOC-12) | Carlos | P1 |
| REV-12 | **Independência das fontes** antes de a apresentar como confirmação (DA-14) | Joisson | P1 |
| REV-13 | **Relógio simulado**: a demo é a 27–29/11, fora da janela de venda; o G9 fixa a data e tudo o que vem dele leva a etiqueta SIMULADO | Paulo, Joisson | **P0** |
| REV-14 | **Equilibrar a carga**: backend e dados somavam 24 tarefas em ~14 dias e o Joisson acumulava 11 ecrãs. Redistribuído nesta versão (G3 para o Victor; inventário, estudo e microtexto para o Carlos; Expo cortado) | Joisson | **P0** |
| REV-15 | **Feito em 19/11:** corrigir "ERA5-Land via Copernicus Data Space". O ERA5-Land vem do **Copernicus Climate Data Store (ECMWF)**; o Data Space serve imagens Sentinel | Joisson, Paulo | P1 |
| REV-16 | **CHIRPS v3:** o INAMET usa a v2, mas a v2 termina após Dezembro de 2026 (doc 00, secção 5): usar a v3 e avisar o INAMET | Paulo, Joisson | P1 |
| REV-17 | **Janela de subscrição vs época chuvosa** (RN-04): ver DA-16 | Joisson | **P0** |
| REV-18 | **Feito em 19/11:** escrever "uma apólice cobre uma cultura, uma região e uma campanha" (requisito do desafio) no doc 01 e na RN-09 | Joisson | P1 |
| REV-19 | Confirmar com o INAMET **qual linha da tabela de início e fim da época chuvosa corresponde ao Cunene** | Joisson | P1 |

> Os docs 04, 06, 07 e 08 não foram revistos na análise de 19/11: ficam para uma segunda passagem.

### 7.2 Ordem de trabalho

1. **10 demonstrações sólidas** em linguagem simples.
2. **Fonte combinada** com validação (DE-09 a DE-11, DA-10, DA-11).
3. **Estúdio de produto** com o produto B (BE-17, BE-18, FE-C-13).
4. **Segunda opinião** via excepção (ML-01 a ML-03, BE-19, FE-O-02).
5. **Vista de carteira** (BE-21, FE-G-11).
6. Se sobrar tempo: reclamação (C8) e USSD completo.

---

## 8. As 10 demonstrações obrigatórias → rotas

| # | Demonstração | Ecrã | Rotas da API | Momento de diferencial |
|---|---|---|---|---|
| 1 | Registar cliente fictício e localização | C1, C2 | `/auth/register`, `/farms`, `/admin/land-use` | Escolher região e cultura entre os produtos publicados; **área e cultura validadas com o GGPEN** |
| 2 | Simular cobertura, prémio e indemnização | C3 | `/products/active`, `/quotes`, `/policies/{id}/explanation` | **Linguagem simples em duas camadas** e **níveis de severidade** com nome |
| 3 | Aceitar condições e simular pagamento do prémio | C4 | `/quotes/{id}/accept`, `/policies/{id}/premium-payment` | — |
| 4 | Emitir e consultar apólice digital | C5, G4 | `/policies/{id}`, `/policies/{id}/pdf` | "Ver cálculo" |
| 5 | Receber ou simular dado climático externo | G7, G9 | `/admin/observations/ingest`, `/demo/replay`, `/admin/sources/hierarchy` | **Fonte combinada** e hierarquia das fontes |
| 6 | Cenário sem activação e com activação | G9, G5, G3 | `/demo/replay` (2016/17 paga, 1999/00 não paga, 2013/14 risco de base → `RISCO_DE_BASE` ao Operador), `/admin/evaluations/run`, `/admin/quadrants` | **Quatro quadrantes e relevo**; **produto B** por configuração no G3 |
| 7 | Calcular automaticamente a indemnização | G5 | `evaluate_window`, `/admin/claims/{id}` | — |
| 8 | Simular pagamento e notificar o cliente | G6, C7, USSD | `create_payments`, `/notifications`, `/demo/sms-outbox` | **USSD e SMS** (a Angola Telecom apoia o evento) |
| 9 | Evento, regra aplicada e evidência no painel | G2, G5, G10 | `/admin/dashboard`, `/admin/claims/{id}`, `/admin/portfolio/stress` | **Carteira em stress** |
| 10 | Falha de dados ou evento duplicado | G9, O1, O2, G8 | `/demo/failures`, `/admin/evaluations/run` (2.ª vez), `/ops/exceptions*`, `/admin/second-opinion/flags`, `/admin/audit` | **Segunda opinião**: o operador vê a sinalização e decide; a auditoria regista |

---

## 9. Pontos de integração (datas em que duas pessoas têm de se encontrar)

| Data | Quem | O quê |
|---|---|---|
| 13/11 | Victor + Joisson | Guia visual e componentes comuns |
| 16/11 | Paulo → Victor, Joisson | Contrato OpenAPI v0.1 publicado; geração dos tipos |
| 17/11 | Joisson → Paulo | Tabela "em X de N anos" e parâmetros finais do produto (DA-05) |
| 19/11 | Todos | Revisão da semana 1: cliente C1–C5 ponta a ponta |
| **21/11, 14:00** | Todos | **Entrega remota do protótipo inicial** (ficha do produto v0.2, fluxo C1–C5, back-test, arquitectura). Compilar até às 12:00 (DOC-09, DA-15, REV-01) |
| 21/11 | Joisson → Paulo | Ficheiros de repetição (DA-04) |
| 23/11 | Paulo → Joisson, Victor | Motor, pagamentos e notificações prontos para ligar |
| 24/11 | Paulo → Victor | Esquema de produto (BE-17) pronto para o estúdio de produto (FE-C-13) |
| 25/11 | Joisson → Paulo | Regras de segunda opinião (ML-01, ML-03) e parâmetros versionados para a BE-19 |
| 26/11 | Todos | Ensaio completo das 10 demonstrações, duas vezes, **com um momento por diferencial** (secção 8) |
| **22 a 26/11** | Organização → equipa | Feedback da organização e preparação do ambiente técnico: ligar o nosso ambiente ao deles nesta semana |
| **29/11, 13:00** | Todos | **Entrega final** (hackathon de 53 horas, 27 a 29/11) |
| 2/12 | — | Entrega dos prémios |

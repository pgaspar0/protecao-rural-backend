# AGENTS.md — NOSSA Seguros Protecção Rural (Seguro Paramétrico Agrícola)

> Regra de raiz sempre activa para todos os agentes que trabalham neste repositório.
> Mantém este ficheiro conciso (< 24 KB) e fiel aos documentos oficiais em `docs/`.

---

## 1. Contexto do Projecto e Critérios do Hackathon

- **Evento:** 3.ª Edição do Hackathon NOSSA Seguros | ITEL — *Protecção Rural: Seguro Paramétrico Agrícola* (Apoio: INAMET, GGPEN, Angola Telecom).
- **Produtos piloto (Cuanza Sul, seca):** `CS-MILHO` (piloto), `CS-BATATA`, `CS-FEIJAO-1`, `CS-FEIJAO-2` · Estação INAMET de referência até 20 km da lavra · Índice `I = chuva ÷ normal × 100` com escalões 75/60/45% → 25/50/100% (Anexo A.5, limites estritos; mm por estação, nunca no produto) · Prémio Anexo A.3 (λ 0,30/0,40, encargos 25%, máximo 12%) · Seca decidida só no fim + 10 dias · Referência: CS-MILHO em Cela EEAC, 7,14% (7 143 Kz em 100 000 Kz).
- **Icolo e Bengo (cheias):** `IB-MANDIOCA`, `IB-BANANA`, `IB-CITRINOS` · estações INAMET Quiminha e Zango (até 20 km) · período fixo 1/3–30/4 (culturas perenes) · excesso `I > 140/160/180%` → 25/50/100% (Anexo A.5, limites estritos) · Quiminha: normal 289,7 mm, taxa 7,79% · decisão no fim + 10 dias (`RN-50`).
- **Plataforma Genérica:** Região, cultura, calendário, direcção do risco (`SECA`, `EXCESSO`, `AMBOS`), janelas, curva (`LINEAR` ou `ESCALOES`) e modelo de liquidação (`PARAMETRIC_AUTOMATIC`, `HYBRID_REMOTE_SENSING`, `TRADITIONAL_INDEMNITY`) são **configuração versionada de produto**, nunca código rígido.
- **Critérios de Avaliação:** Adequação ao problema e valor para o cliente (20%) · Funcionamento completo do processo (20%) · Qualidade do indicador, dados e controlo do risco de base (15%) · Produto, preço e sustentabilidade financeira (15%) · Segurança, conformidade e auditoria (10%) · Capacidade de integração com a NOSSA (10%) · Facilidade de utilização (5%) · Plano de evolução para produção (5%).
- **8 Condições Eliminatórias (NUNCA violar):**
  1. Protótipo apenas visual ou sem processo ponta a ponta.
  2. Ausência de fonte externa e verificável de dados.
  3. Utilização não autorizada de dados pessoais reais.
  4. Cálculo não explicável do prémio ou da indemnização.
  5. Ausência de registos para auditoria.
  6. Dependência de componentes sem licença clara.
  7. Ausência de código-fonte e documentação técnica.
  8. Falhas críticas de segurança ou exposição de credenciais.

---

## 2. Invariantes Técnicas Inegociáveis

1. **Aritmética Decimal e Arredondamento (`RN-57`):**
   - **Proibido usar `number` / `float` para valores monetários ou cálculos de indemnização.** Usar sempre `decimal.js` em TypeScript (`shared/`, `api/`) e `decimal.Decimal` em Python (`data/`).
   - Precipitação agregada `R`: arredondada a **1 casa decimal com `ROUND_HALF_EVEN` apenas no valor final** de `R`, nunca em somas diárias intermédias.
   - Indemnização e valores monetários em **Kwanzas (Kz) inteiros**, com **`ROUND_DOWN`** aplicado apenas ao total final (ex.: `25 000,9 Kz → 25 000 Kz`).
2. **Relógio Injectável e Isolamento de Replay (`RN-90` a `RN-93`):**
   - **Proibido chamar `new Date()` ou `Date.now()` directamente na lógica de negócio.** Todos os serviços lêem a data/hora através de `ClockService.now()`.
   - Campanhas em `campaign_mode = REPLAY` nunca se misturam com apólices `PRODUCTION` nem entram no cálculo histórico de tarifa. Tudo em modo simulado leva etiqueta `SIMULADO`.
3. **Erros com Código de Regra (`RN-xx`):**
   - Toda recusa ou validação de regra de negócio devolve `{ "code": "...", "message": "...", "rule": "RN-xx" }`.
   - O código da regra `RN-xx` deve constar no código-fonte, nos testes e no registo de auditoria.
4. **Auditoria em Cadeia de Hash (`RN-52` / Condição Eliminatória):**
   - Tabela `AuditLog` estritamente *append-only* (`INSERT` apenas, sem `UPDATE`/`DELETE`).
   - Cada entrada guarda `prevHash` e `entryHash = sha256(canonicalPayload + prevHash)` e é verificável via `GET /admin/audit/verify`.
5. **Linguagem Simples em Duas Camadas (`RN-89`):**
   - Toda decisão de cotação, monitorização ou sinistro devolve:
     - `summary`: frase simples para o agricultor. **Palavras proibidas no ecrã/texto do cliente:** `"limiar"`, `"indicador"`, `"sinistro"`, `"evento"`. Usar *"limite"* (ex.: *"se na época chover menos de 552,8 mm, recebe dinheiro"*), *"pagamento"*, *"seca"*, *"choveu X mm"*; evitar *"chuva mínima para receber"* e *"chuva medida"*, que confundiam o agricultor (decisão de 20/12). Milímetros com vírgula e Kz com espaço nos milhares.
     - `calculation`: detalhe técnico auditável (regras `RN-xx`, fontes, versões, `R` por fonte, hash das observações).
6. **IA / Segunda Opinião Nunca Decide Valores (`RN-85`):**
   - Modelos e scripts Python em `data/` produzem **apenas ficheiros versionados** (`data/ml/*.json`).
   - O motor determinístico (`shared/engine/`) calcula o pagamento pelas regras do contrato. A *Segunda Opinião* lê as regras explicáveis (`k de n indicadores em stress`) e **abre uma excepção `SEGUNDA_OPINIAO`** na fila do Operador (`O1`/`O2`). O Operador (`RN-82`) nunca altera fórmulas ou valores: apenas escolhe entre evidências existentes e regista justificação obrigatória.
7. **Idempotência de Sinistros e Pagamentos (`RN-51`, `RN-70`, `RN-95`):**
   - Restrição única na base de dados para sinistros por `(policy_id, window_id, settlement_phase)` (`ADVANCE` ou `FINAL_SETTLEMENT`), evitando duplicados em reexecuções.
   - Ordem de pagamento com chave única `claim_id` e máximo de 3 tentativas (`RN-71`).
8. **Segurança e Licenças:**
   - Dados do INAMET têm licença *"exclusiva para este desafio"*: nunca expor séries brutas do INAMET em exemplos públicos; manter em cache local/privada sem credenciais no repositório (`.env.example` apenas).
   - Autenticação JWT + RBAC (`@Roles('CLIENT' | 'MANAGER' | 'OPERATOR')`) validada sempre na API.

---

## 3. Filosofia Arquitectural (Simplicidade Justificada)

- **Monólito Modular NestJS (`api/`) + Motor Puro (`shared/engine/`) + Python Data Engine (`data/`)**:
  - **Não usar** CQRS, Event Sourcing, Kafka/RabbitMQ, repositórios genéricos vazios ou microserviços em runtime.
  - Usar **funções puras** em `shared/engine/` para toda a matemática actuarial (sem I/O), **Prisma directo** nos serviços NestJS para persistência transaccional, e **4 Portas de Integração (`AuthExternalPort`, `IssuanceExternalPort`, `NotificationExternalPort`, `PaymentExternalPort`)** apenas onde a NOSSA ligará os serviços simulados dela em `22–26/11`.
  - Para dados climáticos, usar o **Contrato Universal de Observação** e `SourceAdapter` lendo de `data/cache/` com checksum SHA-256 (processado offline pelo Python Data Engine para todas as 18 províncias / 7 zonas climáticas do INAMET).

---

## 4. Casos de Referência Obrigatórios (`C = 100 000 Kz`)

Qualquer alteração ao motor, ao seed ou à cache tem de passar estes valores exactamente ao Kwanza (testes em `api/test/` e `data/pipeline/tests/`):
- **CS-MILHO, Cela EEAC** (normal `737,0 mm`, limites `552,75 / 442,20 / 331,65 mm`): prémio `7 143 Kz` (`7,14%`; agricultor `2 858`, subsídio `4 285`) · `1999/00` (`R = 743,4 mm`) → `0 Kz` · `2016/17` (`R = 445,1 mm`, `I = 60,39%`) → `25 000 Kz` · `R = 250 mm` (`33,92%`) → `100 000 Kz`.
- **IB-*, Quiminha** (normal `289,7 mm`, limites `405,58 / 463,52 / 521,46 mm`): `300 mm` → `0 Kz` · `405,5 mm` (`139,97%`) → `0 Kz` · `405,6 mm` (`140,01%`) → `25 000 Kz` · `530 mm` (`182,95%`) → `100 000 Kz`.
- Indemnização com `ROUND_DOWN` só no total final (ex.: `25 000,9 Kz → 25 000 Kz`).

---

## 5. Fluxo Agêntico e Skills do Workspace

- **Economia de Tokens (Leitura Obrigatória em Markdown):** Todos os documentos PDF e slides PPTX em `docs/` já foram convertidos para `.md` (`00-estudo-regiao-cultura-risco.md`, `01-definicao-do-produto.md`, `02-regras-de-negocio-e-calculos.md`, `09-escopo-semana-1.md`, `TAREFAS-e-rotas.md`, `caderno-oficial-hackathon-nossa-seguros.md`, `regulamento-e-termos-hackathon.md`, `workshop-inamet-ggpen-slides.md`). **Ler exclusivamente os ficheiros `.md` em `docs/`**; nunca abrir os `.pdf` ou `.pptx` binários para poupar tokens.

Antes de executar ou rever código neste projecto, consultar `docs/11-arquitetura-tecnica-backend-e-dados.md`, `docs/12-fluxo-agentico-e-subagentes.md` e activar as skills locais relevantes em `.agents/skills/`:
- `actuarial-and-rn-critic` — Validação de fórmulas, arredondamentos, regras `RN-01` a `RN-96`, Pagamento Antecipado Garantido (`RN-95`) e Verificador Independente (`RN-96`).
- `data-pipeline-and-basis-risk` — Pipeline Python, Contrato Universal, SHA-256, 18 províncias / 7 zonas INAMET, GGPEN Tech-Agro NDVI (`< 0.33`), 4 Quadrantes e Segunda Opinião.
- `ten-demos-and-audit-verifier` — Verificação E2E das 10 Demonstrações Obrigatórias, idempotência, falhas injectadas, auditoria SHA-256 e glossário de linguagem simples.
- `architecture-simplicity-guard` — Revisão contra over-engineering, acoplamento de dados e violações de fronteira entre `shared/`, `api/` e `data/`.

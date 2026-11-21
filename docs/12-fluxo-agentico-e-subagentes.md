# 12 — Fluxo Agêntico, Skills e Orquestração de Subagentes

**Objectivo:** Garantir que a construção, validação, revisão e demonstração de **Dados (`data/`)**, **Motor (`shared/`)** e **Backend (`api/`)** ocorrem com máxima velocidade e **zero violações** às regras actuariais (`RN-xx`), às 8 condições eliminatórias e às 10 demonstrações obrigatórias.

---

## 1. Mapa de Skills Utilizadas por Fase

### A. Skills Globais (Metodologia e Rigor)
| Fase | Skill | Quando usar |
|---|---|---|
| Planeamento | `writing-plans` | Já aplicada para gerar `docs/superpowers/plans/2026-11-20-backend-and-data-implementation.md`. |
| Execução TDD | `test-driven-development` | **Obrigatória** antes de escrever código em `shared/engine/` e nas regras `RN-xx` da `api/`. |
| Paralelismo | `dispatching-parallel-agents` | Para construir em simultâneo o Motor (`shared/`), o Data Engine (`data/`) e os Módulos base da `api/`. |
| Execução por Tarefa | `subagent-driven-development` | Para implementar uma tarefa de cada vez e passar por um revisor fresco antes de avançar. |
| Depuração | `systematic-debugging` | Sempre que um teste E2E, hash SHA-256 ou cálculo decimal falhar inesperadamente. |
| Revisão & Fecho | `requesting-code-review` + `verification-before-completion` | Antes de declarar o backend pronto: rodar todos os testes e verificar as 10 demos ao vivo. |

### B. Skills Locais do Workspace (`.agents/skills/`)
| Skill | Papel no Fluxo Agêntico |
|---|---|
| `actuarial-and-rn-critic` | Actua como "Actuário da NOSSA": caça floats, erros de `ROUND_DOWN`, falhas de idempotência (`RN-51`), erros no Pagamento Antecipado (`RN-95`) ou no Verificador (`RN-96`). |
| `data-pipeline-and-basis-risk` | Actua como "Especialista INAMET + GGPEN": audita checksums SHA-256, hierarquia de fontes (`RN-35`), tolerância `δ` (`RN-36`), 18 províncias e limiares NDVI Tech-Agro (`< 0.33`). |
| `ten-demos-and-audit-verifier` | Actua como "Júri do Hackathon": executa o guião das 10 Demos, tenta quebrar o RBAC, verifica `AuditLog` SHA-256 e bloqueia jargão técnico nas respostas ao agricultor. |
| `architecture-simplicity-guard` | Actua como "Tech Lead": impede over-engineering (CQRS, factories inúteis, chamadas Python em runtime, ou invenção de contratos HTTP externos). |

---

## 2. Pipeline de Execução por Ondas (Subagentes)

```mermaid
flowchart TD
    Onda1A["Agente 1: Motor Puro (shared/engine/) + TDD"] --> Gate1{"Crítico Actuarial + Simplicity Guard"}
    Onda1B["Agente 2: Python Data Engine (data/) + 18 Províncias"] --> Gate2{"Auditor Dados & Risco de Base"}
    Gate1 --> Onda2["Agente 3: Core NestJS + Prisma + Auth + Clock + Audit"]
    Gate2 --> Onda2
    Onda2 --> Onda3A["Agente 4A: Produtos, Lavras, Cotações, Apólices, PDF"]
    Onda2 --> Onda3B["Agente 4B: Fontes, Avaliação, Operador, Pagamentos, USSD, Demo"]
    Onda3A --> Gate3{"Verificador das 10 Demos + Segurança + Linguagem Simples"}
    Onda3B --> Gate3
```

---

## 3. Guiões Prontos de Delegação para Subagentes

### Agente 1 — Construtor do Motor Puro (`shared/engine/`)
- **Escopo exclusivo:** `shared/engine/` + testes Jest unitários.
- **Skills obrigatórias:** `test-driven-development`, `actuarial-and-rn-critic`, `architecture-simplicity-guard`.
- **Critério de conclusão:** 100% dos testes passam cobrindo `2010/11` (`0 Kz`), `2012/13` (`38 880 Kz`), `2018/19` (`91 760 Kz`), `ESCALOES`, `EXCESSO`, `AMBOS`, `ADVANCE` (`RN-95`), `FINAL_SETTLEMENT`, `verifyReceipt` (`RN-96`) e `buildExplanation` (`RN-89` sem palavras proibidas).

### Agente 2 — Construtor do Python Data Engine (`data/`)
- **Escopo exclusivo:** `data/pipeline/`, `data/cache/`, `data/replay/`, `data/ml/`.
- **Skills obrigatórias:** `data-pipeline-and-basis-risk`, `architecture-simplicity-guard`.
- **Critério de conclusão:** `python3 data/pipeline/build_all.py` executa offline, gera `manifest.json` com SHA-256 válidos, séries para as **18 províncias / 7 zonas INAMET**, replays para `2010/11`, `2018/19`, `2023/24`, e `data/ml/second_opinion.json` validado pelo script de auditoria.

### Agente 3 e 4 — Construtores da API NestJS (`api/`)
- **Escopo exclusivo:** `api/`, `docker-compose.yml`, `.env.example`, `openapi.json`.
- **Skills obrigatórias:** `test-driven-development`, `architecture-simplicity-guard`.
- **Critério de conclusão:** `docker compose up` levanta Postgres/PostGIS + API, `npx prisma migrate deploy` e seed criam Produto A e Produto B, e `/docs` serve o OpenAPI completo.

### Agente 5 — Crítico e Auditor Final (Red-Team)
- **Escopo:** Somente leitura + execução de testes/scripts contra a API em execução (`api/`, `shared/`, `data/`).
- **Skills obrigatórias:** `actuarial-and-rn-critic`, `data-pipeline-and-basis-risk`, `ten-demos-and-audit-verifier`, `verification-before-completion`.
- **Critério de entrega:** Relatório objectivo de aprovação ou lista exacta de ficheiros/linhas com falhas antes de entregar o backend ao Frontend (`Victor` e `Joisson`).

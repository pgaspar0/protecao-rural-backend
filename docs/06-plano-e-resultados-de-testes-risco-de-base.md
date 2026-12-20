# 06 — Plano e Resultados de Testes, Risco de Base e Casos de Erro

**Entregável oficial:** *«Resultados dos testes, incluindo o risco de base, falhas de dados e casos de erro»*
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 2.0 (20/12/2026): piloto Cuanza Sul (seca) e Icolo e Bengo (cheias).

---

## 1. Risco de base: o que o seguro mede e o que não mede (`RN-88`)

Um seguro paramétrico paga pela **chuva medida na estação INAMET de referência** (até 20 km da lavra), não pela perda medida na lavra. Por isso há quatro casos possíveis:

| | Houve perda na lavra | Não houve perda |
|---|---|---|
| **O seguro paga** | Q1 — acerto | Q3 — paga sem perda (falso positivo) |
| **O seguro não paga** | Q2 — perda sem pagamento (**risco de base**: o caso que mais prejudica o agricultor) | Q4 — acerto |

### 1.1 Épocas históricas em que o seguro teria pago (`burning cost`, Anexo A.2)

**CS-MILHO, Cela EEAC** (1/11–31/3, normal `737,0 mm`, seca quando `I < 75/60/45%`; 34 épocas válidas, 1991–2025):

| Época | Chuva | I | Pagamento |
|---|---|---|---|
| 2000/01 | 532,3 mm | 72,23% | 25% |
| 2011/12 | 486,9 mm | 66,06% | 25% |
| 2016/17 | 445,1 mm | 60,39% | 25% (é a réplica de demonstração: `25 000 Kz` em `100 000 Kz`) |
| 2020/21 | 493,8 mm | 67,00% | 25% |

Totais: 4 em 34 épocas, PE `2,94%`, σ `8,05%`, taxa comercial `7,14%`.

**IB-*, Quiminha** (1/3–30/4, normal `289,7 mm`, cheia quando `I > 140/160/180%`; 35 épocas válidas):

| Época | Chuva | I | Pagamento |
|---|---|---|---|
| 2000/01 | 431,0 mm | 148,77% | 25% |
| 2006/07 | 497,9 mm | 171,87% | 50% |
| 2010/11 | 406,5 mm | 140,32% | 25% |

Totais: 3 em 35 épocas, PE `2,86%`, σ `9,95%`, taxa `7,79%`. Zango, a outra estação do Icolo e Bengo: normal `257,3 mm`, taxa `10,18%`.

Fontes: `data/cache/cuanza_sul_inamet_1991_2025.json` e `data/cache/icolo_bengo_inamet_1991_2025.json` (SHA-256 no manifesto), calibração completa em `docs/calibracao-cuanza-sul.md` e `docs/04` §7. Os testes `data/pipeline/tests/test_pipeline.py` voltam a fazer estas contas à mão.

### 1.2 Quadrantes: estado `PENDENTE`

Para pôr cada época em Q1–Q4 é preciso uma **prova de perda independente da chuva da estação**:
- registos oficiais de seca ou cheia (MINAGRIF, protecção civil);
- NDVI GGPEN Tech-Agro;
- ou, pelo menos, uma segunda fonte de chuva no mesmo ponto (ERA5-Land ou CHIRPS).

Nas estações do piloto (Cela EEAC, Quiminha, Zango) ainda não temos essa segunda fonte. Por isso `GET /admin/quadrants` devolve `status: PENDENTE` e `conflictRatePct: null`, em vez de números inventados.

**O que falta:**
- extrair ERA5-Land e CHIRPS nos pontos das três estações;
- cruzar as 7 épocas da tabela 1.1 com os registos oficiais.

A primeira comparação feita (Cela EEAC contra Cela Bambuca, a cerca de 19 km) mostrou que as fontes diferem 10 p.p. ou mais de I em 14 de 32 épocas. Em 13 dessas, nenhuma das fontes pagaria (`docs/PLANO-EQUIPA-BACKEND.md`).

### 1.3 Como o produto reduz e mostra o risco de base

1. **Estação a menos de 20 km** (Anexo A.1/A.4). Fora do raio, a lavra não é coberta (`REGION_NOT_COVERED`, `RN-02`).
2. **Fontes em desacordo vão ao Operador** (`CONFLITO_FONTES`, `RN-36`), em vez de se pagar ou recusar sozinho.
3. **Segunda Opinião** (`RN-85`): quando `k ≥ 3` de `n` indicadores complementares mostram stress e a chuva não paga, abre-se uma excepção `SEGUNDA_OPINIAO`. O Operador regista a análise, mas nunca altera a chuva nem a fórmula (`RN-82`).
4. **Reclamação do cliente** (`RN-83`): vai à fila do Operador, que tem de responder por escrito em linguagem simples.
5. **Explicação antes de comprar**: a cotação mostra o limite de chuva («se na época chover menos de X mm, recebe dinheiro») e o que acontece se a lavra tiver perdas com chuva normal. O cliente aceita esse risco ao aderir.
6. **Aviso de chuva esperada** (`rain_alerts`, mensal; só informa, `RN-85`).

---

## 2. Testes automatizados

| Conjunto | Onde | O que cobre | Resultado (20/12/2026) |
|---|---|---|---|
| Motor puro | `shared/engine/__tests__` | Escalões A.5 (seca e cheias, limites estritos), arredondamentos (`ROUND_HALF_EVEN` em R, `ROUND_DOWN` em Kz), prémio A.2/A.3, conflito em p.p. de I, recibo verificável (`RN-96`), linguagem simples | 83 passam |
| API, unitários | `api/src/**/*.spec.ts` | Serviços: avaliação e espera do fim + 10 dias (`RN-50`), cotação, apólice, pagamentos, Operador, auditoria | 156 passam |
| API, ponta a ponta | `api/test/*.e2e-spec.ts`, `api/test/tiers/` | Processo completo com base PostgreSQL real: 10 demonstrações, 5 níveis de testes, Icolo e Bengo, tarefas automáticas e trigger da auditoria | 408 passam (8 conjuntos) |
| Pipeline de dados | `data/pipeline/tests` | Contrato universal, SHA-256 do manifesto, calibração Cuanza Sul e Icolo e Bengo refeita à mão, licença INAMET (só agregados), nenhum `float` | 16 passam |

### 2.1 Casos de referência (têm de dar exactamente estes valores, em `C = 100 000 Kz`)

| Caso | Chuva | Resultado |
|---|---|---|
| CS-MILHO 1999/00 (réplica) | 743,4 mm | `0 Kz` |
| CS-MILHO 2016/17 (réplica) | 445,1 mm (60,39%) | `25 000 Kz` |
| CS-MILHO seca extrema | 250 mm (33,92%) | `100 000 Kz` |
| Prémio CS-MILHO | — | `7 143 Kz` (agricultor `2 858`, subsídio `4 285`) |
| Quiminha, cheia normal | 300 mm (103,56%) | `0 Kz` |
| Quiminha, mesmo abaixo de 140% | 405,5 mm (139,97%) | `0 Kz` |
| Quiminha, mesmo acima de 140% | 405,6 mm (140,01%) | `25 000 Kz` |
| Quiminha, cheia extrema | 530 mm (182,95%) | `100 000 Kz` |

### 2.2 Falhas de dados e casos de erro testados

| Caso | Regra | Comportamento |
|---|---|---|
| Valores `< 0` ou `> 300 mm/dia` | `RN-32` | Marcados `INVALID`, não entram no cálculo |
| Menos de 90% dos dias com dados (135 de 151 dias falha, 136 passa) | `RN-33` | Sem pagamento automático; excepção `DADOS_INSUFICIENTES` |
| Fonte principal e confirmação em desacordo (600 mm contra 400 mm) | `RN-36` | `CONFLITO_FONTES` ao Operador |
| Avaliação final antes do fim + 10 dias | `RN-50` | Não decide; fica `EVALUATION_WAITING_WINDOW_END` na auditoria |
| Duas avaliações em simultâneo | `RN-51`, `RN-70` | Um só pedido de pagamento e uma só ordem de pagamento |
| Pagamento falhado | `RN-71` | Até 3 tentativas; a 4.ª é recusada |
| Lavra a mais de 20 km da estação | `RN-02` | `REGION_NOT_COVERED` |
| Subscrição fora do prazo | `RN-04` | `INVALID_SUBSCRIPTION_WINDOW` |
| Cliente a pedir a lavra ou a apólice de outro cliente; perfil sem permissão | RBAC | `403` (`RN-AUTH`) |
| Alteração directa da auditoria | `RN-52` | A base de dados recusa `UPDATE`, `DELETE` e `TRUNCATE` (trigger); `GET /admin/audit/verify` detecta qualquer alteração na cadeia |
| Réplica histórica | `RN-90`..`93` | Fica `SIMULADO`, nunca se mistura com produção |

### 2.3 Tarefas automáticas

O cliente não mede nada. As tarefas em `api/src/modules/jobs/` correm sozinhas e cada corrida fica na auditoria (`JOB_RUN`); o estado vê-se em `GET /admin/jobs`:

| Tarefa | Quando | O que faz |
|---|---|---|
| Chegada da chuva, fonte principal e confirmação | todos os dias, 01:00 e 02:00 | Verifica até que dia há chuva medida em cada estação com apólices activas |
| Qualidade dos dados | todos os dias, 03:00 | Conta leituras válidas e inválidas |
| Decisão de pagamento | todos os dias, 04:00 | Cada janela é decidida no seu fim + 10 dias; cria o pagamento e avisa o cliente |
| Novas tentativas de pagamento | todos os dias, 04:15 | Até 3 tentativas (`RN-71`) |
| Aviso de chuva esperada | dia 28, 09:00 | Só informa (`RN-85`) |
| Modelo de chuva esperada | dia 1, 06:00 | Verifica se o modelo responde e a idade do retrato |

**Limite actual:** a chuva da época 2026/27 ainda não chega sozinha à base de dados. As séries INAMET que temos vão até 2025 e chegaram em ficheiro; o ERA5-Land exige credenciais do Copernicus que a equipa ainda não tem. Até haver uma ligação ao INAMET ou ao CHIRPS, a chuva entra pelo pipeline (`data/pipeline`) ou por `POST /admin/observations/ingest`. A tarefa de chegada da chuva mostra `SEM_DADOS` enquanto faltar.

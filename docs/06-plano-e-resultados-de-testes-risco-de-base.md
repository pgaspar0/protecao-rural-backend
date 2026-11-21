# 06 — Plano e Resultados de Testes, Risco de Base e Casos de Erro

**Entregável Oficial:** *"Resultados dos testes, incluindo o risco de base, falhas de dados e casos de erro"*  
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 1.0 (20/11/2026)

---

## 1. Análise de Risco de Base: Os Quatro Quadrantes (`RN-88`)

Um seguro paramétrico mede um índice climático, não a perda física directa. Assumimos e medimos explicitamente os **quatro quadrantes possíveis**, usando séries históricas de chuva (`CHIRPS v3`, `ERA5-Land`), anos de seca documentados no Cunene (`2012/13`, `2015/16`, `2018/19`, `2020/21`, `2023/24`), NDVI de satélite (**escala oficial GGPEN Tech-Agro**, Landsat/MODIS/Sentinel) e relevo (`elevação`, `declive %`, `drenagem`):

| Decisão do Gatilho | Houve Perda / Stress Severo (`NDVI Tech-Agro ≤ 0.33` ou Seca Oficial) | Não Houve Perda (`NDVI Tech-Agro > 0.33`) |
|---|---|---|
| **Paga (`R ≤ 310 mm`)** | **Quadrante 1 — Acerto Positivo (Verdadeiro Positivo):** ex. `2018/19` (`195,3 mm` → `91 760 Kz`), `2012/13` (`261,4 mm` → `38 880 Kz`). | **Quadrante 2 — Falso Positivo:** pagou sem perda severa (ex.: lavra em baixa com acumulação de água ou variedade precoce). |
| **Não Paga (`R > 310 mm`)** | **Quadrante 3 — Falso Negativo (Risco de Base Crítico):** chuva total normal, mas má distribuição (`CDD ≥ 15 dias` na floração) ou escoamento em encosta (`slopePct ≥ 4%`). **Mitigado pela Segunda Opinião (`RN-85`)**, que abre excepção no Operador com evidência `Tech-Agro`. | **Quadrante 4 — Acerto Negativo (Verdadeiro Negativo):** ex. `2010/11` (`724,0 mm` → `0 Kz`). |

### Medidas Integradas de Redução do Risco de Base
1. **Localização por píxel (`~5,5 km`) + estação INAMET** em vez de média provincial.
2. **Pagamento Antecipado Garantido (`RN-95`)**: reduz o atraso temporal entre a falha da chuva e o socorro financeiro antes da venda forçada de gado.
3. **Segunda Opinião Explicável (`RN-85`)**: sinaliza para análise humana casos onde `k ≥ 3` de `6` indicadores complementares (`NDVI Tech-Agro < 0.33`, `SPI-3`, `CDD`, `P30`, `Humidade Solo`, `Declive`) divergem da chuva acumulada.
4. **Explicação transparente em `C4`**: o agricultor sabe à partida quando o seguro não paga.

---

## 2. Matriz de Testes Automatizados (`T01` a `T24`) e Demonstração (`D01` a `D05`)

| Código | Camada | Cenário Testado | Regra | Resultado Esperado |
|---|---|---|---|---|
| `T01`–`T04` | `shared/engine` | Produto A: `2010/11` (`724.0 mm`), `2012/13` (`261.4 mm`), `2018/19` (`195.3 mm`), saída (`185.0 mm`) | `RN-56`, `RN-57` | `0 Kz`, `38 880 Kz`, `91 760 Kz`, `100 000 Kz` exactos com `decimal.js` |
| `T05` | `shared/engine` | Truncagem `ROUND_DOWN` (`R = 309.9 mm`) e `ROUND_HALF_EVEN` em `R` | `RN-57` | `80 Kz` inteiros, zero floats |
| `T06` | `shared/engine` | Curva modo `ESCALOES` e direcção `EXCESSO` / `AMBOS` | `RN-56`, `RN-86` | Degrau exacto e níveis `LEVE`..`MAXIMA` |
| `T07` | `shared/engine` | **Pagamento Antecipado Garantido (`RN-95`)** a meio de `2018/19` + liquidação final `31/03` | `RN-95` | Soma `ADVANCE + FINAL_SETTLEMENT == 91 760 Kz` |
| `T08` | `shared/engine` | **Verificador Independente (`RN-96`)**: recibo autêntico vs recibo adulterado | `RN-96` | `hashValid: true, mathValid: true` / detecta fraude se alterado |
| `T09` | `shared/engine` | Linguagem simples (`RN-89`): verificação automática da lista de palavras proibidas | `RN-89` | Zero ocorrências de `"limiar"`, `"indicador"`, `"sinistro"`, `"evento"` em `summary` |
| `T10`–`T12` | `api` (E2E) | Registo, OTP, lavra dentro/fora da região (`RN-02`), validação área GGPEN (`RN-06`) | `RN-01`..`06` | `400/422` com `rule: "RN-02"` fora da área; `201` dentro |
| `T13`–`T14` | `api` (E2E) | Anti-selecção (`RN-04` com relógio `05/12`) vs janela válida (`15/10` simulado) e duplicado (`RN-05`) | `RN-04`, `RN-05` | Recusa fora da janela; emite `NS-PAR-2026-xxxxxx` dentro; gera PDF `%PDF-1.` |
| `T15`–`T16` | `api` (E2E) | Ingestão válida, exclusão de valores `< 0` ou `> 300 mm/dia` (`RN-32`) e cobertura `< 90%` (`RN-33`) | `RN-32`, `RN-33` | Valores inválidos marcados `INVALID`; cobertura `< 90%` abre `DADOS_INSUFICIENTES` |
| `T17`–`T18` | `api` (E2E) | **Idempotência (`RN-51`, `RN-70`)**: reexecução de `evaluate_window` e `create_payments` | `RN-51`, `RN-70` | Devolve sinistro existente, loga `"duplicado rejeitado"`, zero pagamentos duplos |
| `T19`–`T20` | `api` (E2E) | Conflito de fontes (`RN-36`), Segunda Opinião (`RN-85`), decisão do operador sem justificação vs com justificação (`RN-81`) | `RN-36`, `RN-81`, `RN-85` | Exige justificação (`400` se vazia); nunca altera `R` observado (`RN-82`) |
| `T21`–`T22` | `api` (E2E) | Pagamentos `PENDENTE -> ENVIADO -> CONFIRMADO`, limite 3 tentativas (`RN-71`), USSD `CON/END <= 160 chars` | `RN-71` | 4.ª tentativa bloqueada; SMS em `/demo/sms-outbox` |
| `T23`–`T24` | `api` (E2E) | RBAC (`CLIENT` bloqueado em `/admin/*`, `/ops/*`, `/demo/*`) + integridade da cadeia SHA-256 (`AuditLog`) | Eliminatórias | `403 Forbidden`; `/admin/audit/verify` devolve `{ valid: true }` |
| `D01`–`D05` | `api` (E2E) | Guião completo das 10 Demonstrações em modo `REPLAY` (`2010/11`, `2018/19`, `2023/24`, Produto B em `G3`, falha injectada) | `RN-90`..`93` | Todas as 10 demos passam ponta-a-ponta com `campaignMode = REPLAY` isolado |

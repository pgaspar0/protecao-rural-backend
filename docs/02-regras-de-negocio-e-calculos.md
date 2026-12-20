# 02 — Regras de Negócio e Especificação de Cálculos

> Versão Markdown extraída de `docs/02-regras-de-negocio-e-calculos.pdf` (v0.2 — 19 de Novembro de 2026).  
> Cada regra tem um código `RN-xx` que deve aparecer no código-fonte, nos testes e no registo de auditoria.

- **Entregável oficial:** *"Descrição das regras de simulação, subscrição, prémio e indemnização"*
- **Estado:** v0.2 — janela única e plataforma configurável; números provisórios; regras estruturais decididas

---

## O que mudou na v0.2 (19/11)

| Tema | v0.1 (substituída) | v0.2 (em vigor) |
|---|---|---|
| Monitorização | 3 fases (Dez, Jan, Fev–Mar) com pesos 20/30/50% | **Janela única**, 1 de Dezembro a 31 de Março |
| Indicador | Soma por décadas com tecto de 50 mm/década | Chuva total da janela, **sem tecto** |
| Início e falha de sementeira | Início dinâmico (`RN-40` a `RN-42`) | Retirados; início fixo a 1/12 |
| Limites | Por fase (45/15, 85/30, 170/70 mm) | `T = 310 mm` (começa a pagar), `E = 185 mm` (paga 100%) |
| Indemnização | Soma ponderada por fase | `C × (310 − R) / 125`, entre 0% e 100% |
| Janela de subscrição | Até 15/11 (monitorização a 1/11) | **15/09 – 31/10** (monitorização a 1/12) |
| Tarifa | Exemplo de 14,0% | **12,9% provisória** (backtest 1981/82–2024/25; 8 pagamentos em 44 anos) |
| Fontes | CHIRPS como principal e primeiro substituto | Hierarquia: estações INAMET, fonte combinada, confirmação independente, evidência (`RN-35`) |
| Âmbito | Uma região, uma cultura, seca | Plataforma configurável (`RN-86` a `RN-88`): Produto A e Produto B |
| IA | — | Segunda opinião: sinaliza, nunca decide (`RN-85`) |

---

## 1. Elegibilidade (`RN-01` a `RN-09`)

| Código | Regra | Se falhar |
|---|---|---|
| `RN-01` | O cliente tem conta activa, com nome, telefone e documento de identificação (fictício no hackathon). | Não pode simular nem subscrever |
| `RN-02` | A exploração tem coordenadas dentro do polígono da região coberta pelo produto escolhido (produto A: Ombadja e Cuanhama), validado, quando disponível, com os mapas de áreas agrícolas e uso do solo do GGPEN. A região é parâmetro do produto (`RN-86`). | `"Região ainda não coberta"` |
| `RN-03` | A cultura declarada é a do produto escolhido (produto A: massango) e é comparada, quando disponível, com o tipo de cultura estimado pelo GGPEN (aviso ao operador se divergir). A cultura é parâmetro do produto (`RN-86`). | Recusa |
| `RN-04` | A data de subscrição, segundo o relógio do sistema (`RN-90`), está dentro da janela `15/09 – 31/10`, que fecha antes do início da monitorização (`1/12`). Nenhum comprador vê chuva da janela antes de comprar. *(Nota: confirmar tabela INAMET se época começar antes de 31/10 — DA-16).* | Recusa; explica a razão (anti-selecção) |
| `RN-05` | Não existe outra apólice activa para a mesma exploração, produto e campanha. | Recusa por duplicado |
| `RN-06` | Área declarada entre `0,25 ha` e o máximo configurado (ex.: `5 ha`); comparada, quando disponível, com a área cultivada estimada pelo GGPEN (aviso ao operador se a diferença for grande). | Erro de validação |
| `RN-07` | Capital seguro entre o mínimo e o máximo do produto. | Erro de validação |
| `RN-08` | Um produto é um esquema configurável (`RN-86`): região, cultura e direcção do risco vêm do produto publicado. Acrescentar o produto B não exige alterar o motor. | Produto não publicado não aparece na simulação |
| `RN-09` | **Uma apólice cobre uma cultura, uma região e uma campanha agrícola** (requisito do desafio). A plataforma é genérica, mas cada apólice não mistura culturas nem regiões. | Erro de validação |

---

## 2. Simulação (`RN-10` a `RN-14`)

| Código | Regra |
|---|---|
| `RN-10` | A simulação devolve: localização, cultura, período, capital, indicador, limites `T` e `E`, prémio total, parte do agricultor, parte do patrocinador e indemnização por nível de severidade. |
| `RN-11` | A simulação usa a versão publicada do produto e guarda o identificador dessa versão. |
| `RN-12` | Uma simulação é válida por **7 dias** e nunca depois do fim da janela de subscrição. |
| `RN-13` | A simulação inclui a explicação em **duas camadas** (frase simples + `"ver cálculo"`, `RN-89`) e o histórico *"em X dos últimos N anos este seguro teria pago"* (produto A: `8 em 44`). |
| `RN-14` | **Níveis de severidade.** A simulação mostra a curva também como níveis com nome simples (`leve`, `moderada`, `severa`, `máxima`), com a chuva e o valor de cada um. A indemnização é calculada pela severidade do evento, sem avaliar o prejuízo, e continua a sair da curva (`RN-56`). |

---

## 3. Subscrição e emissão (`RN-20` a `RN-25`)

| Código | Regra |
|---|---|
| `RN-20` | A aceitação regista: utilizador, data/hora, versão do texto das condições, simulação de origem. |
| `RN-21` | A apólice só é emitida depois da confirmação do pagamento da parte do prémio a cargo do agricultor (simulado). A parte do patrocinador é registada como `"a receber"` do patrocinador. |
| `RN-22` | Número da apólice: `NS-PAR-<ano>-<sequencial 6 dígitos>`, único. |
| `RN-23` | A apólice congela a versão do produto. Mudanças futuras do produto não a alteram. |
| `RN-24` | Após o início da cobertura não há anulação com devolução do prémio. |
| `RN-25` | Adesão via cooperativa: a cooperativa submete a lista de membros; cada membro recebe a sua apólice individual e a sua notificação. |

---

## 4. Monitorização e qualidade de dados (`RN-30` a `RN-37`)

| Código | Regra |
|---|---|
| `RN-30` | Recolha diária da fonte principal e da fonte de confirmação para cada píxel/estação com apólices activas. |
| `RN-31` | Cada valor é guardado com: fonte, versão do conjunto de dados, data, localização, data de recolha e referência ao ficheiro bruto. |
| `RN-32` | Valores negativos ou acima de `300 mm/dia` são inválidos e excluídos. |
| `RN-33` | **Cobertura mínima:** a janela só pode ser avaliada automaticamente se a fonte de decisão tiver `≥ 90%` dos dias válidos. |
| `RN-34` | **Duas leituras da mesma fonte.** O CHIRPS publica um produto preliminar 2 dias após cada pêntada e o produto final uma vez por mês (~3.ª semana do mês seguinte; usar v3, adaptador versionado). No fim da janela (`31/3`) calcula-se `R` com o preliminar. Se `R` estiver fora da faixa de segurança (`T ± 10%`, no produto A fora de `279–341 mm`), a decisão é tomada com o preliminar (~5 dias). Dentro da faixa, espera-se o final (~3–4 semanas). O prazo de espera é um parâmetro por fonte. |
| `RN-35` | **Hierarquia de fontes e substituição.** Âncora: estações INAMET. Fonte de decisão: fonte combinada (CHIRPS corrigido com as estações). Fallback: `CHIRPS final` → `CHIRPS preliminar` → `ERA5-Land corrigido` (mapeamento de quantis 1981–2025). A confirmação independente (`ERA5-Land` e/ou `IMERG`) nunca é a mesma fonte que decidiu: se a substituição cair na fonte de confirmação, vai para o operador (`DADOS_INSUFICIENTES`). CHIRPS/ARC2/TAMSAT usam infravermelho e erram de forma correlacionada. NDVI e outros só como evidência. |
| `RN-36` | **Conflito, com tolerância medida.** A confirmação é primeiro corrigida para a climatologia da fonte de decisão. Só há conflito quando `R_conf >= T + δ` (quando decisão activa) ou `R_conf <= T − δ` (quando decisão não activa). `δ` é calibrado no backtest para taxa de conflito `≤ 10%`. Em conflito, vai para o operador. |
| `RN-37` | Valores simulados (modo demonstração) ficam marcados e nunca se misturam com dados reais no backtest. |

---

## 5. Cálculo do indicador (`RN-38` a `RN-42`)

`R = Σ chuva_d` para todos os dias `d` da janela (`1/12` a `31/3`).

| Código | Regra |
|---|---|
| `RN-38` | **Agregação.** O índice soma a janela inteira. Para alertas mensais e repetição agrega-se por décadas na grelha do CHIRPS (dias 1–10, 11–20 e 21–fim do mês). Retirados na v0.2: fases e tecto de 50 mm/década. |
| `RN-39` | Os limites são calibrados sobre o índice exactamente como é calculado em produção, com validação por época (sem calibrar e testar nas mesmas épocas). |
| `RN-40`–`42` | *(Retiradas na v0.2)* Início dinâmico e falha de sementeira substituídos pela janela fixa `1/12 a 31/3`. |

---

## 6. Activação e indemnização (`RN-50` a `RN-57`)

- Modo `LINEAR`: `curva = [ (T, 0%), (E, 100%) ]` · Produto A: `C × (310 − R) / 125`, entre `0%` e `100%`.
- Modo `ESCALOES`: `curva = [ (T, 0%), (0.85·T, 25%), (0.7·T, 50%), (E, 100%) ]` — paga a `%` do último ponto ultrapassado.
- **Arredondamento (`RN-57`):** `R` com 1 casa decimal (`ROUND_HALF_EVEN`) apenas no final; Kwanzas inteiros (`ROUND_DOWN`, ex.: `25 000,9 → 25 000`) apenas no total; aritmética em decimal (`decimal.js`), nunca em vírgula flutuante.

| Código | Regra |
|---|---|
| `RN-50` | Avaliação automática quando a janela termina (`31/3`) e dados cumprem `RN-33/34`. |
| `RN-51` | **Idempotência:** só pode existir um sinistro por `(apólice, janela)` (ou por fase de liquidação quando aplicável Pagamento Antecipado). Uma segunda avaliação devolve o existente e regista `"duplicado rejeitado"`. |
| `RN-52` | Cada sinistro guarda: regra aplicada (código), `R` de cada fonte, `T`, `E`, percentagem, valor e hash das observações usadas. |
| `RN-53` | Sinistros sem conflito e com dados válidos são aprovados automaticamente. |
| `RN-54` | Sinistros acima de limite de carteira (ex.: `100%` do capital para `> 30%` da carteira na mesma janela) passam por confirmação do gestor. |
| `RN-55` | O cliente é notificado dos alertas mensais e do resultado da janela, com ou sem pagamento, em duas camadas (`RN-89`). |
| `RN-56` | Curva configurável por pontos de quebra (`LINEAR` ou `ESCALOES`); versões imutáveis (`RN-23`). |
| `RN-57` | `R` 1 casa decimal (`ROUND_HALF_EVEN`); Kz inteiros com `ROUND_DOWN`; aritmética em decimal. |

### 6.1 Exemplos resolvidos (Produto A, `C = 100 000 Kz`)
- **A — sem activação (`2010/11`, `724 mm`):** `R ≥ 310 mm` → **`0 Kz`**
- **B — seca moderada (`250 mm`):** `100 000 × (310 − 250) / 125` → **`48 000 Kz`**
- **C — `2012/13` (`261,4 mm`):** `100 000 × (310 − 261,4) / 125` → **`38 880 Kz`**
- **D — `2018/19` (`195,3 mm`):** `100 000 × (310 − 195,3) / 125` → **`91 760 Kz`**
- **E — pagamento máximo (`R ≤ 185 mm`):** `100%` → **`100 000 Kz`**
- **F — conflito:** combinada `330 mm`, confirmação corrigida `280 mm` (`δ = 25 mm`) → `Em análise` (`RN-36`)

---

## 7. Prémio (`RN-60` a `RN-63`)

- `taxa_pura = média(perda_y)` (1981/82–2024/25)
- `taxa_comercial = taxa_pura × (1 + 0.30)`
- `taxa_final = clamp(taxa_comercial, 5%, 20%)` (provisória `12,9%` → prémio `12 900 Kz`, patrocinador 60% = `7 740 Kz`, agricultor = `5 160 Kz`).
- `RN-60`: Prémio por píxel/estação e por produto.
- `RN-61`: Carregamento ENSO opcional em anos de El Niño.
- `RN-62`: Mostra decomposição (taxa pura, carregamento, subsídio).
- `RN-63`: Ecrã do gestor mostra intervalo da tarifa, perda no pior ano e rácio de sinistralidade, com e sem subsídio.

---

## 8. Pagamento (`RN-70` a `RN-73`)

- `RN-70`: Sinistro aprovado → ordem de pagamento com referência única e chave de idempotência `claim_id`.
- `RN-71`: Estados: `PENDENTE → ENVIADO → CONFIRMADO | FALHADO`. Máximo **3 tentativas** automáticas; depois, alerta ao gestor.
- `RN-72`: Prazo-alvo: até 10 dias após `31/3`.
- `RN-73`: Notificação inclui valor, referência, chuva medida e mínimo de chuva do produto.

---

## 9. Excepções, operador e reclamações (`RN-80` a `RN-85`)

- `RN-80`: Motivos: `DADOS_INSUFICIENTES`, `FONTE_INDISPONIVEL`, `CONFLITO_FONTES`, `LIMITE_CARTEIRA`, `RECLAMACAO`, `SEGUNDA_OPINIAO`.
- `RN-81`: Operador decide aprovar (indicando fonte e valor usados), recusar, ou aguardar dados (com prazo). **Justificação escrita obrigatória.**
- `RN-82`: Operador **não pode alterar regras nem valores**; só escolhe entre evidências existentes.
- `RN-83`: Reclamação *"perdi a colheita e não recebi"*: consulta fontes alternativas e vegetação; aprova pela regra `RN-35/36` se confirmado, senão regista como risco de base.
- `RN-84`: Casos de risco de base alimentam o relatório de recalibração.
- `RN-85`: **Segunda opinião (IA de apoio).** Regras explicáveis (*"pelo menos k de n indicadores em stress"*) abrem excepção `SEGUNDA_OPINIAO` e **nunca alteram o valor**. Auditoria regista a sinalização.

---

## 10. Notificações

- Apólice emitida · Início da cobertura (`1/12`) · Alerta mensal · Fim sem pagamento · Fim com pagamento · Pagamento confirmado · Em análise. *(Sempre em linguagem simples, sem palavras proibidas).*

---

## 11. Produtos configuráveis, quadrantes e calibração (`RN-86` a `RN-89`, `RN-94`)

- `RN-86`: Esquema = 8 parâmetros INAMET + direcção (`SECA`/`EXCESSO`/`AMBOS`) + janela + `T/E` + curva + capitais + taxa + subsídio + subscrição.
- `RN-87`: Produto B só por configuração (sem alterar código).
- `RN-88`: Quatro quadrantes + relevo (elevação, declive, drenagem). Os quadrantes medem-se com a estação vizinha (até 40 km) como aproximação da chuva na lavra. Cada pagamento calculado guarda o resultado da vizinha. Quando a referência não paga e a vizinha pagaria (Q2), abre-se `RISCO_DE_BASE` ao Operador, que responde por escrito sem mudar o valor (RN-82, RN-83).
- `RN-89`: Linguagem em duas camadas (`summary` + `calculation`). Proibido no ecrã do cliente: `"limiar"`, `"indicador"`, `"sinistro"`, `"evento"`.
- `RN-94`: Perfil de risco do campo (histórico GGPEN + chuva como evidência).

---

## 12. Relógio do sistema e repetição de campanhas (`RN-90` a `RN-93`)

- `RN-90`: **Relógio injectável (`Clock`).** Nenhum módulo lê a hora do SO directamente. Data simulada mostra sempre etiqueta `SIMULADO`.
- `RN-91`: **Repetição de campanha histórica (`REPLAY`):** subscreve antes de `1/12`, avança década a década (`2010/11`, `2018/19`, `2023/24`) executando alertas, avaliação e pagamentos como em produção.
- `RN-92`: Dados em `campaign_mode = REPLAY` nunca se misturam com `PRODUCTION` nem entram no cálculo de prémio.
- `RN-93`: `"Repor demo"` apaga `REPLAY` e recria o seed. Regras `RN-04`, `RN-50` e `RN-51` aplicam-se sem excepções em `REPLAY`.
- `RN-97`: **KYC da propriedade da lavra (simulado).** Ao registar a lavra, o cliente declara a relação com a terra (`DONO`, `ARRENDATARIO`, `AUTORIZADO`), o documento (título de concessão, declaração da administração ou da autoridade tradicional, contrato de arrendamento), o titular e, se não for o dono, o BI do titular; confirma que é verdade e anexa a fotografia (simulada, não enviada).
  - **Bloqueia (409):** o mesmo tipo e número de documento (normalizado) já registado por outra pessoa (`DOCUMENTO_DA_TERRA_EM_USO`); contorno que se sobrepõe ao de outro titular (`LAVRA_DE_OUTRO_TITULAR`).
  - **`VERIFICADA`:** dono, nome do documento igual ao da conta (sem acentos), com fotografia e sem lavra de outra pessoa a menos de 100 m. **`EM_ANALISE`:** tudo o resto, incluindo lavras sem documento (clientes antigos e USSD), com o motivo em linguagem simples.
  - O Operador ou Gestor vê a fila em `GET /admin/farms?kycStatus=` e decide em `POST /admin/farms/:id/kyc` (`VERIFICADA` ou `RECUSADA`, justificação ≥ 10 caracteres, auditoria `FARM_KYC_DECIDED`). Lavra `RECUSADA` não adere (`422 LAVRA_RECUSADA`); `EM_ANALISE` ainda adere. Não consulta registos prediais reais: em produção, liga-se ao cadastro da administração municipal.

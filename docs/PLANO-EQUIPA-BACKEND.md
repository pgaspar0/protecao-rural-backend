# Plano da equipa de backend: Cuanza Sul e Icolo e Bengo

19/12/2026 · Carlos Barber, Victor Kangombe, Walter Santada

## Porque mudámos

O workshop sobre o Anexo A mostrou que o produto do Cunene não cumpria quatro regras:

1. **Preço:** cobrávamos `PE × 1,30`. O Anexo pede 4 camadas (risco médio + incerteza + 25% de encargos). Com a fórmula do Anexo, Cuanhama dava 22,6%, acima do máximo de 12%.
2. **Adiantamento:** o Anexo só decide a seca no fim da época + 10 dias.
3. **Fontes em desacordo:** o Anexo manda ao Operador quando as fontes diferem 10 p.p. ou mais do índice. A nossa regra era mais solta.
4. **Limites:** têm de estar em % da chuva normal, não só em mm.

Decidimos recomeçar com **duas províncias novas**: Cuanza Sul e Icolo e Bengo. Saem o Cunene e a Huíla.

## O que já está decidido

- **100% automático.** O agricultor diz onde fica a lavra, o que planta e a área. Nunca mede chuva nem escolhe o limite. O sistema lê a chuva das fontes e decide.
- **A chuva continua a ser o índice** (Anexo R2). Quem a mede são o INAMET e os satélites; o backend lê e calcula.
- **Fonte principal: CHIRPS v3**, com **λ = 0,40**, porque a série é de satélite (R15). Fica assim até existir o produto combinado INAMET + GGPEN. O ERA5-Land é a fonte de confirmação.
- **Demo: a época real 2026/27**, recolhida pelo próprio sistema. O replay de anos antigos fica como plano B.
- **Adiantamento desligado por omissão.** O gestor pode ligá-lo; apresenta-se como proposta de melhoria.
- **Uma cultura por apólice** (R1). Um agricultor com milho e feijão faz duas apólices.

## O que já está feito

**Motor de preço do Anexo A.3** (`shared/engine/pricing.ts`), com os testes em `shared/engine/__tests__/pricing-annex-a.spec.ts`:

- PP = C·PE · PR = C·(PE + λσ) · PC = PR ÷ (1 − encargos) · PT = PC + impostos, com prémio mínimo.
- Acima de 12% o produto **não se vende**: devolve `sellable: false` e a API responde `TAXA_ACIMA_DO_MAXIMO` (R18). A taxa já não é cortada.
- Os parâmetros ficam no bloco `pricingParams` de cada produto e a versão é gravada em cada cotação (R20).
- A decomposição do prémio é gravada na cotação, na coluna `pricingBreakdownJson`.
- Um produto **sem** `pricingParams` continua com o modelo antigo, para não mudar o que já foi emitido.
- Reproduz o exemplo R45: PE 4,17% · σ 11,33% · 4/30 · PP 20 833 · taxa 10,09%. Dá PR 37 835 e PC 50 446, contra 37 833 e 50 444 no Anexo. A diferença vem de o Anexo arredondar σ a meio; nós arredondamos só no fim, por defeito.

## Quem faz o quê

### Walter Santada: dados (a calibração das províncias depende disto)

**Situação de hoje:**
- Só 4 pontos têm dados reais: 2 do Cunene, Huíla e Benguela.
- As 15 províncias de `data/cache/angola_18provinces_chirps_era5.json` estão marcadas `CLIMATOLOGY_SYNTHETIC_PENDING_FULL_FETCH`, ou seja, são **sintéticas**.
- O ponto «Bengo» fica em Caxito, que **não** pertence a Icolo e Bengo.
- Os crons de recolha (`evaluation.service.ts`, `ingestPrimary`, `ingestConfirmation`, `checkQuality`…) só escrevem no log.

**Tarefas, por ordem:**
1. [ ] **Pontos de referência:** um por município do Cuanza Sul e os de Icolo e Bengo, com a lista oficial da divisão de 2024. Registar coordenadas, zona climática (R1–R7) e estação INAMET mais próxima em `data/pipeline/angola_zones.py`.
2. [ ] **CHIRPS v3 real, 1981–2025,** para esses pontos (há código em `data/pipeline/fetch_real_chirps.py` e `extract_chirps_v3_range.mjs`). Guardar manifesto com SHA-256 (R50).
3. [ ] **ERA5-Land real** para os mesmos pontos (`data/pipeline/extract_real_era5.py`).
4. [ ] **Normal e percentis por ponto** e por janela, de modo que Carlos e Victor possam pedir «a chuva normal deste ponto entre a data A e a data B».
5. [ ] **Crons a sério para a época 2026/27:** descarregar o CHIRPS (preliminar e final) e o ERA5 sozinhos, guardar como observações com versão, e nunca gravar zero onde falta um dado (R50).
6. [ ] **Qualidade (R39–R41):**
   - no máximo 10% de dias em falta e nenhuma falha de mais de 5 dias seguidos;
   - valores negativos ou acima de 300 mm/dia vão para quarentena;
   - sem dados consolidados no fim + 10 dias, espera-se até 30 dias.
7. [ ] **Comparação das fontes (R12):** PE com o CHIRPS contra PE com o ERA5. Se diferirem mais de 30%, o produto vai a revisão antes de vender.

**Pronto quando:** para cada ponto existem 44 épocas reais das duas fontes, com SHA-256, e o cron da época actual corre sozinho e grava observações novas.

### Carlos Barber: Cuanza Sul (seca)

**Produtos** (um por cultura e época), todos contra **seca**, com um ponto de referência por município:

| Produto | Cultura | Nota |
|---|---|---|
| CS-MILHO | Milho | |
| CS-BATATA | Batata-doce | |
| CS-FEIJAO-1 | Feijão, 1.ª época | |
| CS-FEIJAO-2 | Feijão, 2.ª época | produto separado, outra campanha |

**Tarefas:**
1. [ ] **As 8 variáveis do INAMET** para cada produto, com a fonte de cada valor (FAO GIEWS, FEWS NET, INAMET, GGPEN):
   - região;
   - cultura;
   - calendário agrícola (FAO);
   - duração do ciclo;
   - fases fenológicas;
   - risco climático;
   - índice relevante;
   - fase de maior sensibilidade.
   O que não tiver fonte fica marcado «a confirmar».
2. [ ] **Janelas por fase fenológica, com peso.** A fase sensível pesa mais. O motor já aceita várias janelas com `weightPct`.
3. [ ] **Limites em % da normal** com a tabela A.5:
   - seca: 75–60% → 25%, 60–45% → 50%, abaixo de 45% → 100%;
   - verificar os limites exactos 75, 60 e 45 (R28).
   Hoje o motor só aceita mm: é preciso o campo e a conversão.
4. [ ] **Proposta de limites (R18):** quando a taxa passa 12%, o sistema sugere limites mais baixos que fiquem abaixo do máximo.
5. [ ] **Calibração:** com os dados do Walter, correr os 44 anos de cada produto e de cada município. Registar PE, σ, frequência, pior ano e taxa, e dizer se é vendável.
6. [ ] **Seed** com os produtos e o bloco `pricingParams`.
7. [ ] **Teste ao estilo do R45** para pelo menos um produto, com os números escritos à mão no teste.

### Victor Kangombe: Icolo e Bengo (excesso de chuva e cheias)

**Produtos:** mandioca, banana e citrinos. São culturas **perenes** e muitas vezes regadas, por isso não seguimos o ciclo da planta. Cobrimos o **excesso de chuva e as cheias** num período fixo do ano.

| Produto | Cultura |
|---|---|
| IB-MANDIOCA | Mandioca |
| IB-BANANA | Banana |
| IB-CITRINOS | Citrinos |

**Tarefas:**
1. [x] **As 8 variáveis do INAMET** para cada cultura, como acima. Explicar porque o período é fixo (cultura perene).
   - Feito no seed (`inametParams` de IB-MANDIOCA, IB-BANANA, IB-CITRINOS).
2. [x] **Período de cobertura.** A zona R1 tem duas chuvas e uma pausa seca a meio (a «pequena estiagem»), por isso a janela de Dezembro a Março do Cunene **não serve**. Escolher o período das cheias com os dados do Walter.
   - Feito (provisório): **1/3–30/4** (`CHEIAS_MAR_ABR`), os dois meses seguidos mais chuvosos nas duas estações (Quiminha: Mar 117, Abr 172 mm). O pipeline volta a verificá-lo a cada execução. Falta confirmar com o INAMET.
3. [x] **Tabela A.5 do excesso:** acima de 140–160% → 25%, 160–180% → 50%, acima de 180% → 100%. Verificar os limites exactos 140, 160 e 180 (R28).
   - Feito em `shared/engine/annex-a5.ts`. Uma janela com `indexBasis: 'PERCENT_OF_NORMAL'`, `normalMm` e `indexTiers` usa a tabela; as janelas em mm (Produto A) ficam iguais.
   - **Regra assumida para os limites exactos:** o limite fica no escalão que paga menos (I = 140,0% → 0%; 140,1% → 25%; 160,0% → 25%). Na seca é ao contrário (I = 75,0% → 0%; 74,9% → 25%). **Confirmar com o texto do R28.**
   - I é arredondado a 1 casa (ROUND_HALF_EVEN) antes de se comparar, para que o valor mostrado seja o que decide.
   - As tabelas da seca e do excesso estão as duas no módulo: o Carlos pode usar a da seca.
4. [x] **Conflito entre fontes em p.p. de I (R35, R42):** se as duas fontes diferirem 10 p.p. ou mais, não há pagamento automático e o caso vai ao Operador com o motivo. Hoje `detectStrictConflictRn36` só vê lados opostos do limite em mm.
   - Feito: `detectIndexConflictPp` no motor; a avaliação final da API usa-o nas janelas em % da normal (tolerância `sourceConflictPp`, por omissão 10). A excepção `CONFLITO_FONTES` leva os dois I, a diferença em p.p. e a regra R35. As janelas em mm continuam com a regra antiga.
5. [ ] **Adiantamento desligável:** campo no produto, desligado por omissão. Hoje `evaluateEarlyAdvance` corre sempre.
   - Verificado: a API já só corre o adiantamento com `earlyPayout.enabled: true` no produto. Os produtos CS-* e IB-* do seed já vêm com `enabled: false`. Falta o ecrã do gestor para o ligar.
   - Numa janela em % da normal o adiantamento passa a usar a tabela A.5 (antes lia os limites em mm).
6. [ ] **Excesso antes do fim (R31):** pode decidir-se com dados consolidados; se depois subir de nível, paga só a diferença.
   - Feito no motor: com um valor já pago, `evaluateWindow` paga só a diferença e regista R31. Falta na API a decisão a meio da época com dados consolidados.
7. [x] **Calibração, seed e teste**, como o Carlos.
   - Feito: `data/pipeline/build_icolo_bengo.py` gera `data/cache/icolo_bengo_inamet_1991_2025.json` (SHA-256 no manifesto). Quiminha: normal 289,7 mm, 3 cheias em 35 épocas, PE 2,86%, σ 9,95%, taxa **7,79%**. Zango: normal 257,3 mm, taxa **10,18%**. As duas vendem.
   - Testes: `api/test/icolo-bengo.e2e-spec.ts` (9 casos com números à mão) e `data/pipeline/tests/test_pipeline.py`.

## Comum a todos

- **Parâmetros de preço** (`pricingParams`): λ 0,30 · λ agravado 0,40 · encargos 10 + 10 + 5 · taxa máxima 12% · série mínima 20 anos (30 para o λ base).
  - **Impostos e prémio mínimo: 0 até a NOSSA confirmar.** Não inventar.
- **Capital (R5):** custo de produção/ha × área. Falta saber **quem nos dá o custo por hectare** de cada cultura. Não inventar.
- **Seca só no fim + 10 dias (R30).** Durante a época, o índice é só estado provisório e não gera pagamento (R29).
  - Feito na API: numa apólice de produção, a decisão final antes do fim da janela + 10 dias não sai; fica `EVALUATION_WAITING_WINDOW_END` na auditoria (RN-50). Vale para a seca e para as cheias.
- **Dinheiro:** `decimal.js`, Kz inteiros, arredondamento por defeito.

## Ordem

Os três começam ao mesmo tempo.

1. **Carlos e Victor, primeiro em conjunto: o fluxo do sistema.**
   - Desenhar o caminho completo, de ponta a ponta: adesão (lavra, cultura, área), dados que o sistema deduz sozinho, cotação, apólice, época (índice provisório), decisão no fim + 10 dias, Operador, pagamento e notificação.
   - Para cada passo, anotar: que dados entram e saem, que regra do Anexo se aplica (R-xx), o que é automático e o que é do Operador ou do gestor.
   - Guardar o fluxo em `docs/` (diagrama + texto curto). É a referência para o backend e para o frontend.
2. **Carlos e Victor, ao mesmo tempo: o que acrescentar no frontend.**
   - A partir do fluxo, listar os ecrãs novos ou a mudar, e os campos da API que cada um precisa. Exemplos:
     - decomposição do prémio (PP, PR, PC, PT) no simulador e na apólice;
     - aviso «não se vende» com os limites propostos;
     - limites em mm e em % da normal;
     - ferramenta do gestor para ajustar o gatilho e ver a taxa;
     - índice provisório da época real;
     - escolha da cultura com uma apólice por cultura.
   - Não inventar campos: o que a API ainda não tiver fica anotado como pedido ao backend.
3. **Walter, em paralelo:** pontos de referência e CHIRPS real.
4. **Carlos e Victor:** as 8 variáveis e as janelas de cada produto, e os campos novos do motor (limites em % da normal para o Carlos; conflito em p.p. e adiantamento desligável para o Victor).
5. **Todos:** calibração e seed com os dados reais do Walter.
6. **Walter:** crons da época 2026/27. A demo depende disto.
7. **Ensaio da demo** com a época real; replay só como plano B.

## Como trabalhamos no repositório

- **`git pull` antes de começar e antes de cada `push`.**
- Um ramo por tarefa (`feat/<nome-curto>`), commits pequenos, e a outra pessoa revê antes de juntar.
- **Quem mudar `shared/engine/*.ts` tem de regenerar os `.js` que estão versionados ao lado:**
  ```bash
  cd shared && npx tsc -p tsconfig.json --outDir engine --declarationMap false --removeComments && npm run build
  ```
  Os testes da API (Jest) lêem o `.js` de `shared/engine`. Se ele ficar velho, os testes correm o motor antigo.
- **Antes de subir**, correr `cd shared && npx jest` e `cd api && npx jest`.
  - O teste `src/common/resend/resend.service.spec.ts` falha sem a variável `RESEND_API_KEY` no `.env`.
- **Se a API local não arrancar** com `Cannot find module …`: `rm -rf api/dist api/tsconfig.build.tsbuildinfo` e arrancar de novo.

## Primeira remessa de dados (19/12, `data/wherehouse.zip`)

Cuanza Sul, chuva diária 1991–2025 em 5 pontos: Calulo, Cela Bambuca, Cela EEAC, Gabela e Mussende.

- Sem dias em falta, sem negativos e nada acima de 300 mm/dia (R39–R40).
- **Calulo está errado até Junho de 2023:** a chuva cai de Junho a Setembro (Agosto 216 mm, Janeiro 3 mm), ao contrário das outras 4 estações. Comparado com a NASA POWER, coincide com a chuva a **10° Norte** (correlação mensal 0,84) e é oposto à de Calulo a 10° Sul (−0,50). A partir de Julho de 2023 a série passa a ter a forma certa. Na coluna `Location` aparece «Caculo» em vez de Calulo. **Não usar Calulo até ser corrigido.**
- As outras 4 estações têm o mesmo ciclo anual que a NASA POWER e concordam entre si (correlação anual 0,45–0,81). Os totais de cada ano batem mal com a NASA POWER (0,04–0,19), o que é normal para uma reanálise de ~50 km contra estação; falta comparar com o CHIRPS no mesmo ponto.
- Cela Bambuca acaba em 2023 (faltam 2024 e 2025).
- Calulo e Mussende são «Virtual Station»: falta dizer de onde vêm e com que licença, e o SHA-256 do ficheiro (R50; condições eliminatórias 2 e 6).
- O zip não vai para o git (`*.zip` no `.gitignore`).

**Teste dos fluxos com estes dados** (motor real, capital 500 000 Kz, parâmetros do Anexo):

| Ponto | Seca 01/11–31/03: épocas que pagam · taxa | Excesso 01/03–30/04: épocas que pagam · taxa |
|---|---|---|
| Cela EEAC | 4/34 · 7,14% | 1/35 · 2,62% |
| Cela Bambuca | 4/32 · 7,47% | 0/33 · 0% |
| Gabela | 6/34 · 11,58% (perto do máximo) | 3/35 · 5,66% |
| Mussende | 2/34 · 4,31% | 0/35 · 0% |
| Calulo (errado) | 15/34 · 62,74% · não vendável | 8/35 · 31,07% · não vendável |

- Com a série errada de Calulo o normal da seca dá 1,1 mm e o produto pagaria em quase metade das épocas: um erro de dados destes passa a preço. O pipeline deve recusar um ponto cujo normal da época de chuvas seja absurdo.
- **Conflito entre fontes:** entre Cela EEAC e Cela Bambuca (≈19 km), as fontes diferem 10 p.p. ou mais em 14 de 32 épocas, mas em 13 dessas nenhuma pagaria. Por isso o caso só vai ao Operador quando, além do conflito, pelo menos uma fonte paga; e cada fonte compara-se com o seu próprio normal (`confirmationNormalMm`). **Confirmar esta leitura do R35.**

## Segunda remessa de dados (20/12, `data/warehouse.zip`): Icolo e Bengo

Chuva diária 1991–2025 das estações INAMET de **Quiminha** (Catete, −9,055 / 13,756) e **Zango** (−9,076 / 13,422), num só ficheiro, com agregados anuais e mensais. Ficheiros originais em `data/datasets/icolo-bengo-inamet/`.

- Sem dias em falta, sem negativos e nada acima de 300 mm/dia (R39–R40).
- Zango fica no limite com Viana.
- Integração: estações `AO-ICB-QUIMINHA` e `AO-ICB-ZANGO` (lavra até 20 km), província «Icolo e Bengo» (R1), produtos IB-* no seed. A comparação de fontes fica `PENDENTE` até haver ERA5-Land nestas estações. Detalhe em `docs/04-dados-calibracao-e-comparacao-fontes.md`, secção 7.

## Duas implementações da tabela A.5 (a unificar)

Depois de juntar `master` e `feat/dados-reais-operador` em `feat/cuanza-sul` (20/12), o motor tem dois caminhos para o mesmo Anexo A.5. A tabela de escalões é uma só (`shared/engine/annex-a5.ts`, com `SEVERA` no escalão de 100%).

| | `pctOfNormal` (produtos CS-* e IB-* do seed) | `indexBasis: 'PERCENT_OF_NORMAL'` (Victor) |
|---|---|---|
| Como decide | converte os limites em mm com a normal da estação (2 casas) e compara a chuva R | calcula I = 100 × R ÷ N com 1 casa e compara I |
| Fontes em desacordo | regra antiga em mm (δ = 10% da normal, RN-36) | p.p. de I (R35), só se alguma fonte pagar |

- **Os dois dão resultados diferentes mesmo junto ao limite.** Quiminha com 405,6 mm: I = 140,01%. O primeiro paga 25%; o segundo arredonda para 140,0% e não paga. Os testes E2E seguem o primeiro.
- **A regra do conflito em p.p. (R35) ainda não se aplica aos produtos do seed**, porque as janelas deles chegam ao motor já convertidas em mm.
- Decidir com o texto do R28 (arredondar I antes de comparar, ou não) e passar os produtos para um só caminho.

## Perguntas em aberto

- [ ] Lista oficial dos municípios (divisão de 2024) do Cuanza Sul e de Icolo e Bengo.
- [ ] Custo de produção por hectare de cada cultura (para o capital, R5).
- [ ] Impostos e prémio mínimo da NOSSA (R17, R19).
- [ ] Datas reais das campanhas do feijão (1.ª e 2.ª épocas) no Cuanza Sul.
- [ ] Período das cheias em Icolo e Bengo: usamos 1/3–30/4 pelos dados; falta a confirmação do INAMET.
- [ ] ERA5-Land (ou outra 2.ª fonte) para Quiminha e Zango.
- [ ] Arredondar I a 1 casa antes de comparar com o limite? (ver «Duas implementações da tabela A.5»)
- [ ] Texto do R28: o limite exacto (140, 160, 180 / 75, 60, 45) fica no escalão que paga menos ou no que paga mais?

# 04 — Dados, Calibração e Comparação de Fontes

**Entregável Oficial:** *"Resultados da comparação entre a fonte principal e pelo menos uma fonte de confirmação"*  
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 2.0 (17/12/2026 — Dados Reais CHIRPS v3.0 + ERA5-Land + Validação Regional INAMET)

---

## 1. Desenho do Índice, Dados Reais Verificáveis e Calibração (Dez–Mar)

Na transição para dados observacionais reais (`1981/82–2024/25`, 44 épocas):
- **Remoção do tecto de 50 mm/década e Janela Única (`01/12 a 31/03`):** Alinhada com o período crítico vegetativo e de floração/enchimento de grão do massango no Cunene, e com a evidência da literatura (*Almeida, Zhu & Coelho, 2025*) de que produtos de satélite em Angola têm maior fiabilidade acumulados na janela sazonal.
- **Origens reais verificáveis por SHA-256 (`data/sources/`):**
  - **CHIRPS v3.0 (`CHIRPS_V3_FINAL`):** `528` décadas oficiais UCSB (`1981–2025`, `data.chc.ucsb.edu/products/CHIRPS/v3.0/dekads/africa/tifs/`), extraídas para `data/sources/chirps_v3_pilot_dekads_1981_2025.csv` (`SHA-256: 66d29e817dcc74283ff794be7ccb09a8642e3f8e57f1afb6c1edd75066947821`).
  - **Copernicus / ECMWF ERA5-Land (`ERA5_LAND`):** `reanalysis-era5-land-monthly-means` (`180` meses `1981–2025`, precipitação `tp` e humidade do solo `swvl1`, `data_stream-moda.nc` `SHA-256: f0cc81c8f1d491856e7d06f5e1ca4184c7f6eebb44d174c37875b81f6ec39145`), extraído para `data/sources/era5_land_pilot_monthly_1981_2025.csv` (`SHA-256: 975b986781d3e4afb4404b2aeb76f7226de6bae4e8e90923ce110133cea350be`).
- **Parâmetros reais do Produto A (Ondjiva `AO-CUN-CUANHAMA-01`, CHIRPS v3.0 `1981/82–2024/25`, 44 épocas):**
  - Média sazonal Dez–Mar de 44 anos: **`440,2 mm`** (Ombadja `AO-CUN-OMBADJA-01`: **`489,8 mm`**).
  - Activação `T = 310,0 mm` · Saída `E = 185,0 mm` · Curva `LINEAR` · Pagamento em **`7 de 44 épocas (15,91%)`**: `1986/87` (`250,1 mm`), `1987/88` (`266,5 mm`), `1992/93` (`261,2 mm`), `2012/13` (`226,6 mm` → `66,72%`), `2018/19` (`193,0 mm` → `93,60%`), `2020/21` (`304,4 mm` → `4,48%`) e `2022/23` (`218,8 mm` → `72,96%`).
  - **Bootstrap real (`10 000` reamostragens determinísticas, `seed = 20261120`):**
    - Intervalo de confiança 95% da frequência de pagamento: **`[6,82%, 27,27%]`**.
    - Intervalo de confiança 95% da taxa pura: **`[2,45%, 15,11%]`**.

---

## 2. Hierarquia, Comparação de Fontes e Mapeamento de Quantis (`RN-35`, `RN-36`)

Seguindo o **Modelo de Fontes Recomendado** pelo INAMET, GGPEN e NOSSA Seguros:

| Camada / Papel | Fonte | Resolução & Série | Função no Sistema |
|---|---|---|---|
| **Âncora Terrestre** | Estações INAMET | Pontual · Diária `1991–2025` | Referência nacional prioritária; validação regional de viés do satélite (sem exposição de séries brutas). |
| **Fonte de Decisão** | `FONTE_COMBINADA_NACIONAL` (se estação INAMET `≤ 15 km` e `≥ 90%`) ou **CHIRPS v3.0** | `~5,5 km` (`0.05°`) · `1981–2025` | Decisão do gatilho paramétrico `R`. Usa **CHIRPS v3** (visto que o CHIRPS v2 termina após Dez/2026). |
| **Confirmação Independente** | Copernicus / ECMWF **ERA5-Land** (reanálise) | `~9 km` (`0.1°`) · `1981–2025` | Confirmação física **não baseada em infravermelho** (`tp` + humidade do solo `swvl1`). |
| **Evidência & Risco de Base** | **GGPEN Tech-Agro** + Sentinel-2 / SRTM | `10 m – 250 m` | Validação de área/cultura (`RN-02`/`03`/`06`), perfil de risco do campo (`RN-94`) e Segunda Opinião (`RN-85`). |

### Resultados Reais da Comparação CHIRPS v3.0 vs. ERA5-Land (`44` épocas)

| Píxel | Zona | Média CHIRPS v3 | Média ERA5 bruto | Correlação (`r`) | Observação |
|---|---|---:|---:|---:|---|
| **`AO-CUN-CUANHAMA-01` (Ondjiva)** | `R6` | `440,2 mm` | `497,7 mm` | `0,688` | ERA5 apresenta viés húmido (`+57,5 mm`) removido por **QM**. |
| **`AO-CUN-OMBADJA-01` (Ombadja)** | `R5` | `489,8 mm` | `470,1 mm` | `0,732` | Forte concordância nas secas (`2018/19`: `215,5` vs `257,9 mm`). |
| **`AO-HUI-01` (Huíla · Matala/Quipungo)** | `R6` | `633,1 mm` | `649,1 mm` | `0,772` | Série ideal para o **Produto B (`EXCESSO`)**, até `925,1 mm`. |
| **`AO-BGU-01` (Benguela litoral)** | `R3` | `166,3 mm` | `219,2 mm` | `0,440` | Litoral semi-árido (`64,5–303,6 mm` Dez–Mar); impróprio para cheia `≥ 600 mm`. |

### Calibração Empírica de `δ` (`RN-36`) e Caso Real `2023/24`
- Antes de testar conflitos, o ERA5-Land sofre **mapeamento de quantis empírico (QM)** em `Decimal` para a distribuição do CHIRPS v3.0, removendo o viés sistemático de `+57,5 mm` em Ondjiva.
- Com a tolerância calibrada em **`δ = 75,0 mm`**, registam-se **`4` conflitos em `44` épocas (`9,09% ≤ 10%`)**.
- **Estudo de Caso Real (`2023/24`, El Niño):** O CHIRPS v3.0 mediu `445,7 mm` em Ondjiva (não activaria sozinho), enquanto o ERA5-Land registou apenas `180,4 mm` (`193,0 mm` após QM) e humidade do solo `swvl1` em stress (`z = -1,22`). O sistema sinaliza automaticamente **`CONFLITO_FONTES` (`RN-36`)** para revisão humana, protegendo o agricultor contra falso negativo.
- **4 Quadrantes Reais (Ondjiva, `44` épocas):** `Q1 = 4` (acerto seca), `Q2 = 3` (pagamento sem stress ERA5), `Q3 = 7` (stress sem activação CHIRPS), `Q4 = 30` (acerto normal).

---

## 3. Validação Regional Real: Estações INAMET vs. CHIRPS v3.0 (Zona `R6` — Huíla, `1991/92–2024/25`)

Calculada localmente sobre as `6` séries diárias reais da Huíla cedidas pelo INAMET para este desafio (`data/ml/inamet_regional_validation.json` — apenas métricas agregadas, zero séries diárias exportadas):

| Estação INAMET (Huíla · `R6`) | Distância a `AO-HUI-01` | Épocas | Média INAMET | Média CHIRPS (`AO-HUI-01`) | Viés (`CHIRPS−INAMET`) | Correlação (`r`) |
|---|---|---:|---:|---:|---:|---:|
| **Quipindo (Estação Virtual)** | `54,0 km` | `34` | `635,4 mm` | `643,0 mm` | `+7,5 mm` | **`0,868`** |
| **Libongue (Estação Virtual)** | `64,0 km` | `34` | `685,7 mm` | `643,0 mm` | `-42,7 mm` | **`0,873`** |
| **Dongo (Estação Virtual)** | `77,3 km` | `34` | `697,4 mm` | `643,0 mm` | `-54,5 mm` | **`0,827`** |
| **Caconda (Estação Virtual)** | `111,8 km` | `34` | `725,7 mm` | `643,0 mm` | `-82,7 mm` | **`0,868`** |
| **Chipindo (Estação Virtual)** | `130,8 km` | `34` | `734,5 mm` | `643,0 mm` | `-91,5 mm` | **`0,812`** |
| **MAPUNDA (Estação Física)** | `171,0 km` | `34` | `544,2 mm` | `643,0 mm` | `+98,7 mm` | **`0,804`** |

*(A forte correlação `r = 0,80–0,87` na mesma zona climática `R6` valida a fiabilidade do CHIRPS v3.0 para capturar a variabilidade interanual das secas e cheias no sul-centro de Angola.)*

---

## 4. Cobertura Nacional: 7 Zonas Climáticas do INAMET & 18 Províncias (GGPEN)

| Zona INAMET (`de Sousa Afonso et al., 2025`) | Início / Fim Típico da Época Chuvosa | Províncias Cobertas | Área Média Mapeada GGPEN (2018–2021) |
|---|---|---|---|
| **R1 Northwest** | 8/Set – 31/Mai | Cabinda, Zaire, Uíge, Bengo, Luanda, Cuanza Norte | Zaire `9 127 ha` · Uíge `10 287 ha` · Luanda `21 620 ha` |
| **R2 Northeast** | 1/Ago – 3/Jun | Malanje, Lunda Norte, Lunda Sul | Malanje `57 857 ha` · Lunda Norte `12 900 ha` · Lunda Sul `4 199 ha` |
| **R3 Central West** | 9/Set – 18/Mai | Cuanza Sul, Benguela, Huambo | Benguela `140 076 ha` · Huambo `204 782 ha` |
| **R4 Central East** | 29/Ago – 16/May | Bié, Moxico | Bié `65 635 ha` · Moxico `93 556 ha` |
| **R5 Southwest** | 7/Out – 9/Mai | Namibe, Cunene (Ombadja) | Namibe `6 793 ha` · Cunene `15 362 ha` |
| **R6 South Central** | 16/Set – 13/Mai | Huíla, Cunene (Cuanhama) | **Huíla `630 857 ha` (Produto B)** |
| **R7 Southeast** | 20/Set – 12/Mai | Cuando Cubango | Cuando Cubango `56 123 ha` |

---

## 5. Tarifas Reais: Produto A (Cunene) e Produto B (Huíla)

### Produto A — Seca · Massango · Cunene (`C = 100 000 Kz`, `T = 310 mm`, `E = 185 mm`)
| Componente | Sem Subsídio | Com Subsídio (`60%` Patrocinador) | Nota Actuarial |
|---|---|---|---|
| Taxa Pura Histórica (`burning cost`, 44 anos reais) | **`8,17%`** (`8 170 Kz`) | `8,17%` | `7` activações em `44` anos (`15,91%`) |
| Carregamento (`+30%` despesas, margem, resseguro) | `+2,45%` (`2 450 Kz`) | `+2,45%` | Explícito em `RN-62` |
| **Prémio Comercial Final** | **`10 620 Kz` (`10,62%`)** | **Agricultor: `4 248 Kz` · Patrocinador: `6 372 Kz`** | Abaixo da mediana Dalberg (`26 100 Kz/ano`) |
| Pior Ano Real (`2018/19`, `193,0 mm`) | `93 600 Kz` (`93,60%`, sinistralidade `881%`) | Idem | Exige camada de resseguro *Stop-Loss* em `G10` (`RN-63`) |

### Produto B — Excesso de Chuva · Milho e Feijão · Huíla (`AO-HUI-01`, `R6`, `ESCALOES`)
- **Porquê Huíla em vez do litoral de Benguela:** nos dados reais do CHIRPS v3.0, o píxel costeiro de Benguela (`AO-BGU-01`) regista apenas `64,5–303,6 mm` em Dez–Mar, enquanto a **Huíla (`AO-HUI-01`, `630 857 ha` cultivados no GGPEN)** atinge `346,1–925,1 mm`.
- **Escala calibrada nos dados reais (`11/44` activações):** `750 mm` (`25%`) · `825 mm` (`50%`) · `900 mm` (`100%`) → **Taxa pura `11,36%`** → **Tarifa comercial `14,77%`**.

## 6. Chuva esperada até ao fim da época (aviso antecipado, `RN-85`)

**O que faz.** A meio da época, soma a chuva já medida à chuva que o modelo espera para os dias que faltam. A chuva projectada passa pela curva do contrato da apólice (o mesmo `evaluateCurveAtRainfall` da liquidação), que devolve o escalão provável. **Nunca cria, altera nem adianta pagamentos**: a liquidação continua a ser feita com a chuva medida no fim da janela (`evaluateWindow`).

**Fonte.** Modelo RandomForest do Cuanza Sul, desenvolvido por Water Santana para a equipa (entradas: estação, mês e altitude; treino com 2010–2025). O script `data/pipeline/fetch_rain_outlook.py` tira um retrato versionado para `data/ml/rain_outlook_cuanza_sul.json`, com o SHA-256 de cada resposta. A API só lê esse retrato (funciona offline e não depende do servidor do modelo no dia da demonstração).

**Fórmula** (função pura `projectRainOutlook` em `shared/engine/outlook.ts`, `decimal.js`):

`R_proj = R_medida + Σ_meses (chuva_esperada_mês × dias_que_faltam ÷ dias_do_mês) × (normal ÷ soma_do_modelo_na_janela)`

`R_proj` é arredondada a 1 casa (`ROUND_HALF_EVEN`) e o valor em Kz a inteiro (`ROUND_DOWN`), como no `RN-57`.

**Controlo de qualidade.**

| Estação | CS-MILHO | CS-BATATA | CS-FEIJAO-1 | CS-FEIJAO-2 |
|---|---|---|---|---|
| Cela EEAC | 92,92% | 91,55% | 93,96% | 97,02% |
| Cela Bambuca | 94,89% | 96,73% | 96,58% | 92,00% |
| Gabela | 92,99% | 92,47% | 99,64% | 92,83% |
| Mussende (virtual) | 95,79% | 94,41% | 97,66% | 99,89% |

*Soma do modelo nos meses da janela ÷ normal INAMET da janela.* O modelo fica sistematicamente uns 5% abaixo da normal. Sem o factor de viés, a projecção puxaria as lavras para o escalão de 25% em anos normais.

- **Calulo excluído:** o mês de máxima chuva esperada é Agosto (185,8 mm) e o mínimo é Janeiro (7,4 mm). É a mesma falha de latitude da série `CaculoVS.csv`, já excluída da cache. O script exclui automaticamente qualquer estação com o pico fora de Outubro–Abril.
- **Limitação:** o modelo não usa dados do ano em curso. Dá a chuva típica de cada mês, não uma previsão sazonal da anomalia (ex.: El Niño). A projecção responde à pergunta *"se o resto da época for normal, onde fica esta lavra?"*.

**Validação no replay 2016/17 (Cela EEAC, CS-MILHO, normal 737,0 mm).**

| Data | Medida | + Esperada | = Projectada | Índice | Escalão |
|---|---|---|---|---|---|
| 10/11/2016 | 54,6 | 672,9 | 727,5 | 98,71% | 0% |
| 31/12/2016 | 273,6 | 400,6 | 674,2 | 91,48% | 0% |
| 31/01/2017 | 307,1 | 305,3 | 612,4 | 83,09% | 0% |
| **28/02/2017** | **345,0** | **195,8** | **540,8** | **73,38%** | **25% → 25 000 Kz** |
| 31/03/2017 | 445,1 | 0,0 | 445,1 | 60,39% | 25% → 25 000 Kz (igual à liquidação final) |

O aviso aparece **um mês antes do fim da janela**, com o mesmo valor que a liquidação final pagou.

**Rotas.** `GET /policies/:id/rain-outlook` (cliente, gestor, operador), `GET /admin/portfolio/rain-outlook?campaignMode=` (gestor: apólices por escalão projectado e reserva estimada, REPLAY separado de PRODUCTION, `RN-92`) e `GET /admin/sources/rain-outlook` (gestor, operador). Todas as respostas levam `label: "PREVISAO"` e `decidesPayment: false`.


## 7. Icolo e Bengo: seguro de cheias (excesso de chuva)

**Dados:** séries diárias do INAMET de **Quiminha** (Catete, −9,055 / 13,756, 36 m) e **Zango** (−9,076 / 13,422, 149 m), 1991–2025, sem dias em falta. Os ficheiros originais ficam só em cópia local, fora do git (licença INAMET). A cache `data/cache/icolo_bengo_inamet_1991_2025.json` é gerada por `data/pipeline/build_icolo_bengo.py`, está no manifesto com SHA-256 e só guarda totais por época (licença INAMET).

**Período fixo das cheias, 1 de Março a 30 de Abril.** Mandioca, banana e citrinos são culturas perenes, por isso não seguimos o ciclo da planta. A zona R1 tem duas chuvas, com a «pequena estiagem» em Janeiro e Fevereiro. Média mensal em Quiminha: Out 74 · Nov 93 · Dez 74 · Jan 45 · Fev 63 · **Mar 117 · Abr 172** mm. Março e Abril são os dois meses seguidos mais chuvosos nas duas estações. O pipeline volta a verificar isto a cada execução (`flood_window_from_monthly_means`).

**Produtos** (seed, configuração versionada; nenhum valor no código): `IB-MANDIOCA`, `IB-BANANA` e `IB-CITRINOS`.
- Direcção `EXCESSO`, curva `ESCALOES`, limites em % da normal (Anexo A.5): I > 140% → 25%, I > 160% → 50%, I > 180% → 100%. Os limites são estritos: I = 140% exactos não paga.
- Subscrição de 1/12 a 15/2, antes do período coberto (RN-04).
- Adiantamento desligado.
- Decisão no fim do período + 10 dias, a 10/5 (RN-50).
- Lavra a menos de 20 km de uma das estações; senão `REGION_NOT_COVERED` (RN-02).

| Estação | Normal 1/3–30/4 | 140% / 160% / 180% (mm) | Activações (35 épocas) | PE | σ | λ | Taxa comercial | Pior época |
|---|---|---|---|---|---|---|---|---|
| Quiminha | 289,7 mm | 405,58 / 463,52 / 521,46 | 3 | 2,86% | 9,95% | 0,30 | **7,79%** (vende) | 2006/07 (171,9%) |
| Zango | 257,3 mm | 360,22 / 411,68 / 463,14 | 5 | 4,29% | 11,16% | 0,30 | **10,18%** (vende) | 2006/07 (178,9%) |

Exemplos (Quiminha, `C = 100 000 Kz`):
- 300 mm (103,56%) → 0 Kz;
- 405,5 mm (139,97%) → 0 Kz;
- 405,6 mm (140,01%) → 25 000 Kz;
- 530 mm (182,95%) → 100 000 Kz.

Todos estão nos testes `api/test/icolo-bengo.e2e-spec.ts` e `data/pipeline/tests/test_pipeline.py`.

**Pendente:**
- Confirmar com o INAMET o período das cheias.
- ERA5-Land para as duas estações (a comparação de fontes fica `PENDENTE`, como no Cuanza Sul).
- O custo de produção por hectare de cada cultura (capital, R5).

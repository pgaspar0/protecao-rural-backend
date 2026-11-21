# Slides dos Workshops — INAMET & GGPEN Tech-Agro (`14/11/2026`)

> Versão Markdown consolidadora de `docs/INAMET-Hackathon.pptx.pdf` e `docs/Workshop GGPEN Hackathon ITEL NOSSA Seguros.pptx` (incluindo dados extraídos das imagens do painel Tech-Agro nos slides 14–16).

---

## Parte 1 — INAMET: *"Da chuva ao gatilho: a cadeia lógica"* (Lameira Gaspar)

- **Dados (Slide 2):** Estações com chuva diária de **1990–2025** para identificar défice ou excesso hídrico.
- **Lógica Conceptual (Slide 3):** `Dados Climáticos (Estações + CHIRPSv2)` → `Processamento (acumulação, agregação, climatologia, normalização)` → `Indicadores (chuva acumulada, SPI, CDD, etc.)` → `Gatilho (limiar, período de observação, fase ciclo agrícola)` → `Activação (verificação + cálculo da indemnização)`.
- **8 Parâmetros Oficiais de Activação do Seguro (Slide 4):**
  1. Região
  2. Cultura
  3. Calendário Agrícola
  4. Duração do ciclo
  5. Fases fenológicas
  6. Risco climático
  7. Índice relevante para a cultura
  8. Fase de maior sensibilidade ao risco climático

### 7 Zonas Climáticas de Angola — Início e Fim da Época Chuvosa (Slide 5, *de Sousa Afonso et al., 2025*)
| Região | Início Típico | Fim Típico |
|---|---|---|
| `R1 Northwest` | `8/Sep` | `31/May` |
| `R2 Northeast` | `1/Aug` | `3/Jun` |
| `R3 Central West` | `9/Sep` | `18/May` |
| `R4 Central East` | `29/Aug` | `16/May` |
| `R5 Southwest` | `7/Oct` | `9/May` |
| `R6 South Central` | `16/Sep` | `13/May` |
| `R7 Southeast` | `20/Sep` | `12/May` |

- **Indicadores Mostrados pelo INAMET (Slides 6–8):** `P10` (média móvel/acumulado 10 dias vs histórico 1990–2025), `P30` (30 dias), e `SPI-3` (escala de seca fraca `-0.50 a -0.99`, moderada `-1.00 a -1.49`, severa `-1.50 a -1.99`, extrema `<= -2.0`).
- **Recursos Metodológicos Oficiais (Slide 9):**
  - SPI User Guide WMO-No. 1090 · ERA5-Drought (ECMWF) · CDD (ETCCDI índice 23) · *de Sousa Afonso et al., 2025* (Springer) · `https://agroclima.inamet.gov.ao/` · FAO GIEWS Calendário Angola.

---

## Parte 2 — GGPEN, INAMET & NOSSA Seguros (`Workshop GGPEN`, 20 Slides)

- **3 Desafios do Seguro Agrícola segundo o GGPEN (Slide 5):**
  1. Falta de dados sobre o histórico dos campos agrícolas para criação de perfil de risco do cliente.
  2. Altos custos operacionais e administrativos para assegurar campos geograficamente dispersos.
  3. Demora na validação de reivindicações.
- **Evidência Planet Labs 2023 (Slide 7):** `97%` concordam que satélites mitigam risco · `63%` usam índices de vegetação · `52%` humidade do solo · `70%` usam dados de satélite nas reivindicações.
- **Fontes Abertas Apresentadas (Slides 9–12):** Copernicus Data Space (`Sentinel-1, 2, 3, 5P`) e USGS Earth Explorer (`Landsat`, décadas de histórico).
- **Contributo GGPEN para a Cobertura (Slide 13):** Cultura (identificação do tipo de cultivo e área cultivada) · Região (delimitação de áreas agrícolas e uso do solo) · Campanha (monitorização de vegetação ao longo do ciclo). *Requisito: uma apólice cobre uma cultura, uma região e uma campanha.*

### Dados Extraídos das Capturas Oficiais do Sistema **Tech-Agro** (Slides 14–16)
1. **Escala Oficial de NDVI (`TECH-AGRO FINALISSIMO V1`, Slide 15):**
   - `0.66 – 1.00` → **MUITO SAUDÁVEL**
   - `0.33 – 0.66` → **MODERADAMENTE SAUDÁVEL** *(Média de referência: `0.33`)*
   - `0.00 – 0.33` → **ALGUM TIPO DE DEFICIÊNCIA**
   - `-1.00 – 0.00` → **SEM ACTIVIDADE E ALVOS NÃO-VEGETAIS**
2. **Métricas do Painel por Campo (Slide 15):** Área de plantio reportada vs. estimada por sensoriamento (ha) · Produção anual reportada vs. estimada (Ton) · Rendimento (`Ton/ha`) · Variação NDVI Out–Jun.
3. **Área Cultivada Média por Província 2018–2021 (Slides 14 & 16):**
   - **Huíla:** `630 857,41 ha` · **Huambo:** `204 782,18 ha` · **Benguela:** `140 076,17 ha` · **Moxico:** `93 555,50 ha` · **Bié:** `65 635,21 ha` · **Malanje:** `57 857,02 ha` · **Cuando Cubango:** `56 123,42 ha` · **Luanda:** `21 619,61 ha` · **Cunene:** `15 362,10 ha` · **Lunda Norte:** `12 899,98 ha` · **Uíge:** `10 287,32 ha` · **Zaire:** `9 126,54 ha` · **Namibe:** `6 793,24 ha` · **Lunda Sul:** `4 199,04 ha`. *(Nota: restantes províncias visíveis no mapa/barra como Cuanza Sul ~82.3k ha, Bengo ~16.4k ha, Cuanza Norte ~15.4k ha).*
4. **Contactos GGPEN (Slide 20):** Portal `https://ggpen.gov.ao/portal-de-servicos` · Talatona, Edifício N.º 03, 6.º Andar, Luanda · Tel: `(+244) 949 867 377`.

# 04 — Dados, Calibração e Comparação de Fontes

**Entregável Oficial:** *"Resultados da comparação entre a fonte principal e pelo menos uma fonte de confirmação"*  
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 1.0 (20/11/2026)

---

## 1. Desenho do Índice e Escolha da Janela Única (Dez–Mar)

Na transição de `v0.1` para `v0.2`:
- **Remoção do tecto de 50 mm/década:** Evitou a distorção estatística que inflacionava artificialmente a frequência de pagamento face às normais sem tecto.
- **Janela única (`01/12 a 31/03`) vs. 3 fases:** Alinhada com o período crítico vegetativo e de floração/enchimento de grão do massango no Cunene, e com a evidência da literatura (*Almeida, Zhu & Coelho, 2025*) de que produtos de satélite em Angola têm maior fiabilidade acumulados na janela sazonal do que em janelas curtas ou diárias.
- **Parâmetros provisórios do Produto A (Ondjiva, CHIRPS 1981/82–2024/25, 44 épocas):**
  - Activação `T = 310,0 mm` · Saída `E = 185,0 mm` · Curva `LINEAR` · Pagamento em `8 de 44 épocas (18,2%)`.
  - **Bootstrap (10 000 reamostragens):** Como 8 eventos em 44 anos é uma amostra reduzida, os relatórios do gestor (`G2`/`G10`) apresentam sempre o intervalo de confiança de 95% da frequência e da taxa pura, evitando falsa precisão actuarial.

---

## 2. Hierarquia e Comparação de Fontes (`RN-35`, `RN-36`, `DA-17`)

Seguindo o **Modelo de Fontes Recomendado** pelo INAMET, GGPEN e NOSSA Seguros:

| Camada / Papel | Fonte | Resolução & Série | Função no Sistema |
|---|---|---|---|
| **Âncora Terrestre** | Estações INAMET | Pontual · Diária `1990–2025` | Referência nacional prioritária; calibração de viés do satélite e validação oficial. |
| **Fonte de Decisão (`FONTE_COMBINADA_NACIONAL`)** | Estação INAMET (`≤ 15 km` e `≥ 90%` válidos) ou CHIRPS v3 corrigido por viés regional | `~5,5 km` (`0.05°`) · `1981–presente` | Decisão do gatilho paramétrico `R`. Usa **CHIRPS v3** (visto que o CHIRPS v2 termina após Dez/2026). |
| **Confirmação Independente** | Copernicus / ECMWF **ERA5-Land** (reanálise) + IMERG | `~9 km` (`0.1°`) · `1950–presente` | Confirmação física **não baseada em infravermelho** (evita erro correlacionado entre CHIRPS, ARC2 e TAMSAT). |
| **Evidência & Risco de Base** | **GGPEN Tech-Agro** + Sentinel-2 / Landsat / MODIS + SRTM | `10 m – 250 m` | Validação de área cultivada/cultura (`RN-02`/`03`/`06`), perfil de risco do campo (`RN-94`) e Segunda Opinião (`RN-85`). |

### Calibração da Tolerância de Conflito `δ` (`RN-36`)
Antes de verificar conflitos, a série de confirmação (`ERA5-Land`) sofre **mapeamento de quantis (QM)** para a climatologia da fonte de decisão (`CHIRPS v3`/INAMET), removendo o viés sistemático entre ponto/grelha e reanálise. Só ocorre `CONFLITO_FONTES` quando a confirmação corrigida cruza o limiar `T` além da margem `δ`, calibrada nos dados históricos para manter a taxa de escalamento manual ao Operador `≤ 10%` das avaliações.

---

## 3. Cobertura Nacional: 7 Zonas Climáticas do INAMET & 18 Províncias (GGPEN)

Para suportar a criação de produtos em qualquer região de Angola no Estúdio de Produto (`G3`) sem limitar ao Cunene:

| Zona INAMET (`de Sousa Afonso et al., 2025`) | Início / Fim Típico da Época Chuvosa | Províncias Cobertas | Área Média Mapeada GGPEN (2018–2021) |
|---|---|---|---|
| **R1 Northwest** | 8/Set – 31/Mai | Cabinda, Zaire, Uíge, Bengo, Luanda, Cuanza Norte | Zaire `9 127 ha` · Uíge `10 287 ha` · Luanda `21 620 ha` |
| **R2 Northeast** | 1/Ago – 3/Jun | Malanje, Lunda Norte, Lunda Sul | Malanje `57 857 ha` · Lunda Norte `12 900 ha` · Lunda Sul `4 199 ha` |
| **R3 Central West** | 9/Set – 18/Mai | Cuanza Sul, Benguela, Huambo | Benguela `140 076 ha` · Huambo `204 782 ha` |
| **R4 Central East** | 29/Ago – 16/May | Bié, Moxico | Bié `65 635 ha` · Moxico `93 556 ha` |
| **R5 Southwest** | 7/Out – 9/Mai | Namibe, Cunene (Ombadja) | Namibe `6 793 ha` · Cunene `15 362 ha` |
| **R6 South Central** | 16/Set – 13/Mai | Huíla, Cunene (Cuanhama) | **Huíla `630 857 ha`** (Produto B candidato) |
| **R7 Southeast** | 20/Set – 12/Mai | Cuando Cubango | Cuando Cubango `56 123 ha` |

---

## 4. Decomposição da Tarifa Provisória (`12,9%` — Produto A) e Stress da Carteira

| Componente (`C = 100 000 Kz`) | Sem Subsídio | Com Subsídio (`60%` Patrocinador) | Nota Actuarial |
|---|---|---|---|
| Taxa Pura Histórica (`burning cost`, 44 anos) | `~9,92%` (`9 920 Kz`) | `~9,92%` | Inclui secas severas (`2012/13`, `2015/16`, `2018/19`, `2020/21`, `2023/24`) |
| Carregamento (`+30%` despesas, margem, resseguro) | `+2,98%` (`2 980 Kz`) | `+2,98%` | Explícito em `RN-62` |
| **Prémio Comercial Final** | **`12 900 Kz` (`12,9%`)** | **Agricultor: `5 160 Kz` · Patrocinador: `7 740 Kz`** | Abaixo da mediana Dalberg (`26 100 Kz/ano`) |
| Pior Ano Histórico (`1981–2025`) | Sinistralidade > `700%` sem resseguro | Idem | Exige camada de resseguro *Stop-Loss* visível no painel `G10` (`RN-63`) |

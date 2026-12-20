# 07 — Inventário de Fontes de Dados, Componentes e Licenças

**Entregáveis Oficiais:** *"Inventário das fontes de dados..."* e *"Lista de componentes, licenças, serviços externos e custos"*  
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 1.0 (20/11/2026)

---

## 1. Inventário de Fontes de Dados Externas

| Fonte | Cobertura | Resolução | Frequência & Atraso | Licença & Restrições | Custo | Limitações |
|---|---|---|---|---|---|---|
| **Estações INAMET** (Âncora Nacional) | Angola (`90` estações; `17` no Cunene; `8` na Huíla) | Pontual (estação) | Diária (`1990–2025`) | **Uso exclusivo para o Hackathon NOSSA/ITEL** — repositório privado, proibido redistribuir em exemplos públicos | Gratuito no desafio (acordo comercial futuro para produção) | Cobertura de ~60–65% do mínimo da OMM; potenciais lacunas de transmissão rural |
| **CHIRPS v3** (UCSB Climate Hazards Center) | Quase global (`50°S–50°N`, toda Angola) | `~5,5 km` (`0.05°`) | Diária; preliminar `+2 dias` pós-pêntada; final `~3.ª semana` do mês seguinte | Domínio Público / CC BY 4.0 (uso comercial permitido com citação) | Gratuito | Estimativa por satélite (infravermelho): menor precisão diária, robusta em agregações mensais/sazonais; **usar v3** (v2 termina após Dez/2026) |
| **Copernicus / ECMWF ERA5-Land** (via Climate Data Store) | Global (toda Angola) | `~9 km` (`0.1°`) | Horária/Diária (`1950–presente`); atraso `~5 dias` (ERA5T) | Licença Copernicus CDS (gratuita e compatível com uso comercial, com atribuição) | Gratuito | Reanálise atmosférica; pode subestimar picos convectivos locais (exige ajuste climatológico QM) |
| **GGPEN (`Tech-Agro`)** | Angola (18 províncias) | `10 m – 30 m` (derivado Sentinel/Landsat) | Campanha / Decadal | Institucional GGPEN (acordo para piloto/produção com NOSSA) | A definir em piloto | Acesso programático/API externa em confirmação com os mentores |
| **Sentinel-2 / Sentinel-1** (Copernicus Data Space) | Global | `10 m – 20 m` | `5 dias` (`2015–presente`) | Aberto e gratuito (Copernicus) | Gratuito | Nuvens afectam óptico (Sentinel-2) na época chuvosa; série curta (~10 anos) para calibrar prémios |
| **Landsat** (USGS Earth Explorer) | Global | `30 m` | `8–16 dias` (décadas) | Domínio Público USGS | Gratuito | Menor frequência temporal em períodos nublados |
| **SRTM / Copernicus DEM** | Global | `30 m` | Estático | Aberto / Domínio Público | Gratuito | Não capta micro-obras hidráulicas recentes na lavra |
| **Estações INAMET do Icolo e Bengo** (Quiminha, Zango) | Icolo e Bengo (zona R1) | Pontual (estação) | Diária (`1991–2025`), ficheiro `icolo_e_bengo_completo.csv` (cópia local, fora do git; SHA-256 na cache) | **Uso exclusivo para o Hackathon NOSSA/ITEL**: a cache `icolo_bengo_inamet_1991_2025.json` só guarda totais por época (SHA-256 no manifesto) | Gratuito no desafio | Zango fica no limite com Viana; período das cheias (Mar–Abr) a confirmar com o INAMET |
| **Modelo de chuva esperada do Cuanza Sul** (API interna da equipa, autor: Water Santana; RandomForest treinado com 2010–2025) | Cuanza Sul: Cela EEAC, Cela Bambuca, Gabela, Mussende (o Calulo está excluído: sazonalidade invertida) | Pontual (estação) · total mensal | Retrato versionado `data/ml/rain_outlook_cuanza_sul.json`, gerado por `data/pipeline/fetch_rain_outlook.py`, com o SHA-256 de cada resposta | Componente da própria equipa. Treinado com séries INAMET de uso exclusivo do Hackathon; o retrato só guarda totais mensais esperados, nunca séries diárias | Gratuito | **Só informativo (RN-85): nunca decide pagamentos.** Sem dados do ano em curso: dá a chuva típica de cada mês, não uma previsão sazonal. Dá entre 92% e 100% das normais INAMET; a diferença é corrigida por um factor de viés por janela |

---

## 2. Lista de Componentes de Software e Licenças

Todas as bibliotecas ligadas directamente no código da aplicação (Node.js/NestJS, motor `shared/engine` e pipeline Python) têm licença permissiva (**MIT, Apache-2.0, BSD ou PSF**), 100% compatíveis com uso comercial futuro pela NOSSA Seguros. A extensão espacial **PostGIS 3.4** tem licença **GPL-2.0**, mas executa exclusivamente como serviço/processo de base de dados isolado via SQL em rede (sem *linking* GPL no código-fonte da aplicação), conforme documentado no `README.md`.

| Camada | Componente / Biblioteca | Licença | Finalidade | Custo |
|---|---|---|---|---|
| **Runtime & API** | Node.js 20 LTS · NestJS 10 · TypeScript · `@nestjs/swagger` · `@nestjs/jwt` · `@nestjs/throttler` | MIT | Servidor HTTP modular, RBAC, rate-limit, OpenAPI 3.0 | Gratuito (OSS) |
| **Base de Dados** | PostgreSQL 16 · Prisma ORM | PostgreSQL License / Apache-2.0 | Persistência ACID, transacções e auditoria | Gratuito (OSS) |
| **Extensão Espacial (Serviço BD)** | PostGIS 3.4 (contentor `postgis/postgis:16-3.4`) | **GPL-2.0** *(processo de BD separado via SQL em rede, sem linking GPL na API)* | Consultas e índices espaciais (alternativa sem GPL: `postgres:16` puro + ponto-em-polígono GeoJSON em TypeScript) | Gratuito (OSS) |
| **Cálculo & Segurança** | `decimal.js` · `argon2` · `pdfmake` · `geotiff` | MIT | Aritmética financeira exacta (`RN-57`), hashes de senha, PDF apólice | Gratuito (OSS) |
| **Data Engine (Offline)** | Python 3.11+ · `pandas` · `numpy` · `xarray` · `rasterio` | BSD-3 / Apache-2.0 / MIT | Pipeline desacoplado de rasters, calibração, `data/cache/` e `data/ml/` | Gratuito (OSS) |
| **Frontend & Testes** | Next.js · Tailwind CSS · Recharts · Leaflet · Jest · Supertest | MIT / BSD | PWA cliente, portais gestor/operador, simulador USSD, testes | Gratuito (OSS) |

---

## 3. Referências Metodológicas Oficiais (Workshop INAMET & GGPEN)

- **WMO-No. 1090:** *Standardized Precipitation Index (SPI) User Guide*.
- **ETCCDI Índice 23 (CDD):** *Consecutive Dry Days*.
- **de Sousa Afonso et al. (2025):** *Regional rainfall patterns and onset/cessation dates across Angola* (Springer — 7 zonas `R1`–`R7`).
- **FAO GIEWS & `agroclima.inamet.gov.ao`:** Calendário agrícola de Angola e monitorização agro-climática nacional.
- **Planet Labs (2023):** *Satellite Data in Agriculture Insurance Survey Results* (97% mitigação de risco, 63% vegetação, 52% humidade do solo, 70% sinistros).

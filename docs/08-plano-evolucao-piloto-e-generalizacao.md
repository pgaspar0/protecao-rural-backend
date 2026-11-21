# 08 — Plano de Evolução para Piloto, Produção e Generalização

**Entregável Oficial:** *"Plano de evolução para piloto e produção"*  
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 1.0 (20/11/2026)

---

## 1. Roadmap em 3 Fases (Do MVP ao Core Nacional da NOSSA Seguros)

| Fase | Horizonte | Âmbito Geográfico & Produto | Integrações Reais & Regulação |
|---|---|---|---|
| **Fase 1: Piloto Controlado** | Campanha `2026/27` (`~6 meses`) | **Cunene (Ombadja e Cuanhama)** — Massango (Produto A) e **Huíla (Matala/Quipungo)** — Milho (Produto B), via cooperativas FRESAN (modelo meso + subsídio) para `1 000 – 5 000` famílias. | Ligação ao feed oficial **INAMET + GGPEN Tech-Agro**, gateway USSD/SMS **Angola Telecom**, pagamentos **Unitel Money**, resseguro *Stop-Loss* para o pior ano em 40, e aprovação de nota técnica na **ARSEG**. |
| **Fase 2: Escala Nacional** | `2027/28` | Expansão por configuração no Estúdio de Produto (`G3`) para todas as **18 províncias / 7 zonas INAMET (`R1–R7`)**, cobrindo seca e **excesso de chuva** (ex.: Benguela, Cuanza Sul, Huambo). | Substituição directa dos 4 adaptadores locais pelos serviços core produtivos da **NOSSA Seguros** (`AUTH`, `ISSUANCE`, `NOTIFICATION`, `PAYMENT`). Automatização da recolha de estações INAMET e Copernicus/ECMWF em tempo real. |
| **Fase 3: Plataforma Multi-Ramos** | `2028+` | Generalização para **seguros híbridos e não-paramétricos** aproveitando o campo `settlementModel` (`HYBRID_REMOTE_SENSING` e `TRADITIONAL_INDEMNITY`) já desenhado no modelo de dados. | Reutilização integral do motor de apólices, máquina de estados, fila do Operador (`O1/O2`), verificador de recibos e auditoria SHA-256 para **pecuária/pastagens (NDVI)**, **multirrisco agrícola** e **património rural**. |

---

## 2. Como a Arquitectura Actual Suporta esta Evolução Sem Reescrita

1. **Zero Acoplamento ao Cunene ou ao Massango:** As 18 províncias e 7 zonas climáticas já estão modeladas como configuração de produto e séries base em `data/cache/`.
2. **4 Portas Limpas para o Core NOSSA:** Os adaptadores `LocalSimulated*` trocam-se por adaptadores HTTP reais mantendo intactos os serviços de subscrição, avaliação, sinistro e auditoria.
3. **Generalização por `settlementModel`:** Um seguro tradicional com peritagem e franquia entra no mesmo fluxo de apólice, fila de decisão (`O1/O2`) e pagamento, reduzindo drasticamente o custo de lançamento de novos produtos na NOSSA Seguros.

# 09 — Escopo da Semana 1, Divisão de Tarefas, Ecrãs e Projecções

> Versão Markdown extraída de `docs/09-escopo-semana-1.pdf` (v0.3 — 19 de Novembro de 2026).

- **Equipa:** Joisson (líder, web gestor/operador, análise e IA de apoio) · Victor (PWA do cliente, USSD, estúdio de produto) · Paulo (backend, dados) · Carlos (pitch, documentação, inventário de fontes, estudo de seguros)
- **Complemento:** `docs/TAREFAS-e-rotas.md` (`10 · Tarefas e Rotas v0.2`)

---

## A. Decisões de 19/11 (v0.3) — o que mudou e porquê

| # | Decisão | O que muda no plano |
|---|---|---|
| A1 | Primeiro as 10 demonstrações sólidas, em linguagem simples; só depois os diferenciais. | Ordem de trabalho na secção 7 |
| A2 | A plataforma não fica presa ao Cunene (limitação desencorajada). Região, cultura e direcção passam a configuração. Cunene + massango são o **produto A**. | G3 passa a estúdio de produto; produto B só por configuração |
| A3 | A cultura define o risco (cada cultura tem necessidades hídricas diferentes). | Parâmetros "risco climático" e "direcção" no produto; curva configurável |
| A4 | Os quatro quadrantes (activa ou não × perda ou não) e o efeito do relevo (escoamento). | Análise e evidência (secção 11.1) |
| A5 | IA como segunda opinião, nunca como juiz. O motor determinístico decide; a IA só sinaliza. | Nova regra `RN-85` e excepção `"segunda opinião"` |
| A6 | Mais fontes e indicadores (dados abertos INAMET, GGPEN/Sentinel Copernicus Data Space, ERA5-Land Copernicus CDS ECMWF, Observa+). | Hierarquia de fontes e indicadores (11.3 e 11.4) |
| A7 | Generalizar para outros seguros também conta como inovação (estudar não paramétricos). | Produto como esquema configurável (11.5); estudo a cargo do Carlos |
| A8 | Linguagem simples, em duas camadas (frase simples + `"ver cálculo"`), e glossário. | Regra para todos os ecrãs |
| A9 | Plano e carga: cortar app Expo (PWA responsiva serve o cliente); Victor assume USSD e G3; Carlos assume inventário, estudo e microtexto; Python para calibração e IA. | Papéis e calendário |
| A10 | Entrega remota do protótipo inicial a 21/11 às 14:00. | Secções 0, 7 e 8 |
| A11 | Alinhamento com workshop GGPEN e INAMET (14/11): áreas agrícolas, perfil de risco do campo, dois limites, níveis de severidade, uma cultura/região/campanha por apólice, calendário oficial. | Secção 12 e actualizações transversais |

---

## 0. Decisão: desenvolver já e regras do regulamento

- Pedir confirmação escrita do código pré-existente no canal oficial (regulamento 4.2 e 4.3).
- Manter repositório com histórico e criar tag `pre-hackathon` no início do evento listando componentes pré-existentes no `README.md`.
- Entrega remota do protótipo inicial: **21/11 às 14:00** (compilado até às 12:00): ficha do produto v0.2, fluxo C1–C5, resultados do back-test e arquitectura.

---

## 1. Papéis e Regras de Trabalho

| Pessoa | Papel principal | Papel secundário | É dono de |
|---|---|---|---|
| **Joisson (líder)** | Frontend Web — portais Gestor e Operador | Análise de dados e IA de apoio (Python) | Regras de negócio (doc 02), números do produto, integração final |
| **Victor** | PWA do Cliente (Expo congelada) | Simulador USSD/SMS · UI do estúdio de produto (G3) | Experiência do agricultor e linguagem simples |
| **Paulo** | Backend (API, motor determinístico, esquema de produto, pagamentos, auditoria) | Engenharia de dados (recolha, validação, cache com checksum, fonte combinada) | Contrato da API, modelo de dados, segurança |
| **Carlos** | Pitch e documentação | Estudo de campo · inventário de fontes e licenças (doc 07) · seguros não paramétricos · microtexto e guiões | Documentos 00, 07, 08, BMC, apresentação |

- **Contrato da API (`Paulo`)** é o ponto de encontro; Python para calibração/IA, Node só para motor determinístico e ingestão simples; IA nunca altera valores sozinha.

---

## 2. Ecrãs necessários

### 2.1 Cliente — agricultor (`Victor`: PWA responsiva) + USSD (`*123#`)
- `C1` Entrar/Registar (OTP simulado) — Demo 1 [O]
- `C2` A minha lavra (mapa, área, cultura, validação GGPEN) — Demo 1 [O]
- `C3` Simular (duas camadas, histórico `8 em 44`, níveis de severidade) — Demo 2 [O]
- `C4` Condições e adesão (linguagem simples, risco de base, pagamento simulado) — Demo 3 [O+E]
- `C5` A minha apólice + PDF — Demo 4 [O]
- `C6` Chuva na minha zona (gráfico por década) — [E]
- `C7` Notificações e pagamentos (`PENDENTE → ENVIADO → CONFIRMADO`) — Demo 8 [O]
- `C8` Reclamação — [D]
- **Simulador USSD/SMS:** `*123#` (1. Simular, 2. Aderir, 3. Minha apólice, 4. Pagamentos, 0. Sair) + SMS automáticos.

### 2.2 Gestor NOSSA (`Joisson`, UI do `G3` pelo `Victor`)
- `G1` Entrar (`E`) · `G2` Painel (Demo 9, `O`) · `G3` Estúdio de Produto (8 parâmetros, dois limites, Produto B, Demo 6, `E + diferencial`) · `G4` Carteira (Demos 4, 9, `O`) · `G5` Eventos e sinistros (Demos 6, 7, 9, `O`) · `G6` Pagamentos (Demo 8, `O`) · `G7` Fontes de dados (Demos 5, 10, `O`) · `G8` Auditoria hash (Demo 10, `E`) · `G9` Modo demonstração (relógio, replay, falhas, trocar A/B, etiqueta `SIMULADO`, Demos 5, 6, 10, `O`) · `G10` Carteira em stress (Demo 9, `D`).

### 2.3 Operador (`Joisson`)
- `O1` Fila de excepções (`DADOS_INSUFICIENTES`, `FONTE_INDISPONIVEL`, `CONFLITO_FONTES`, `LIMITE_CARTEIRA`, `RECLAMACAO`, `SEGUNDA_OPINIAO`, Demo 10) · `O2` Detalhe do caso e decisão (evidências lado a lado, justificação obrigatória, sem alterar regras/valores, Demo 10).

---

## 3. Backend e Dados (`Paulo`) & 4. Análise e IA (`Joisson`) & 5. Pitch (`Carlos`)

*(Mapeamento integral de módulos e tarefas `BE-01..24`, `DE-01..17`, `DA-01..19`, `ML-01..04`, `DOC-01..17` encontra-se detalhado em [`docs/TAREFAS-e-rotas.md`](file:///home/gamekiller2111/Documentos/projects/nossa/docs/TAREFAS-e-rotas.md)).*

---

## 6. Números provisórios do Produto A (v0.2)

- **Risco · cultura · região:** Seca · massango · Ombadja e Cuanhama (Cunene)
- **Subscrição:** `15/09 – 31/10` · **Monitorização:** `01/12 – 31/03` (CHIRPS v3)
- **Limites:** `T = 310 mm`, `E = 185 mm` · **Fórmula:** `C × (310 − R) / 125` (`ROUND_DOWN`, Kz inteiros)
- **Frequência histórica:** `8 em 44 anos (18%)` · **Tarifa:** `12,9%` (C=100 000 Kz → prémio 12 900 Kz, patrocinador 60% = 7 740 Kz, agricultor 5 160 Kz)
- **Exemplos de demo:** `2010/11: 724 mm → 0 Kz` · `2012/13: 261,4 mm → 38 880 Kz` · `2018/19: 195,3 mm → 91 760 Kz`

---

## 7. Calendário Oficial e Ordem de Trabalho

- `15–20/11`: Construção do protótipo inicial
- `21/11 (14:00)`: Entrega do protótipo inicial
- `22–26/11`: Feedback da organização e preparação/integração com ambiente técnico
- `27–29/11 (13:00 dom)`: Hackathon de 53 horas e entrega final
- `2/12`: Entrega dos prémios
- **Ordem de trabalho:** (1) 10 demos sólidas → (2) Fonte combinada → (3) Estúdio de produto + Produto B → (4) Segunda opinião → (5) Vista de carteira → (6) Reclamação e USSD completo.

---

## 8. Fora do Escopo, 9. Pontos em Aberto e 11/12. Diferenciais & Alinhamento

- **11.1 Quatro quadrantes + relevo** (encosta vs baixa).
- **11.2 Segunda opinião (`RN-85`):** regras `"pelo menos k de n indicadores em stress"` validadas *leave-one-season-out*.
- **11.3 Hierarquia:** 1. Estações INAMET · 2. CHIRPS corrigido (fonte combinada) · 3. ERA5-Land / IMERG · 4. NDVI/indicadores só evidência.
- **11.4 Indicadores complementares:** NDVI/EVI/VCI (MODIS/VIIRS/Sentinel-2/Landsat), fAPAR, Humidade do solo (ERA5-Land/SMAP), SPI-1/3, P10/P30, CDD, Tmax > 35°C, P−PET, início/fim época chuvosa, LST.
- **11.5–11.7 Generalidade, Stress e GGPEN:** Tech-Agro (`15 362 ha` Cunene vs `630 857 ha` Huíla), perfil de risco do campo (`RN-94`), dois limites na mesma apólice e 8 parâmetros do INAMET.

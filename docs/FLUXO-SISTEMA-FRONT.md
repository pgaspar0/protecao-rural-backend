# Fluxo do sistema e o que muda no frontend (rascunho)

19/12/2026 · rascunho para Carlos Barber e Victor Kangombe corrigirem · base: Anexo A, `docs/PLANO-EQUIPA-BACKEND.md` e os ecrãs que já existem no frontend (`protecao-rural/src/app`)

Legenda: **[existe]** ecrã que já temos · **[muda]** ecrã que temos de alterar · **[novo]** ecrã ou bloco novo · **[API]** campo que o frontend precisa e o backend ainda não dá (pedido ao backend, não inventar)

## Visão geral

```mermaid
flowchart TD
  subgraph G[Gestor, antes de vender]
    G0[Dados reais por ponto<br/>CHIRPS + ERA5] --> G1[Produto: 8 variáveis INAMET<br/>janelas por fase, limites em % da normal]
    G1 --> G2[Calibração automática<br/>PE, σ, frequência, pior ano, taxa]
    G2 -->|taxa até 12%| G3[Publicar versão]
    G2 -->|taxa acima de 12%| G4[Sistema propõe limites mais baixos] --> G1
  end
  subgraph C[Agricultor]
    C1[Entrar: telefone + código] --> C2[Lavra: ponto ou polígono, área, cultura]
    C2 --> C3[Simular: prémio e tabela, sem escolher limites]
    C3 --> C4[Aceitar e pagar]
    C4 --> C5[Apólice digital]
  end
  subgraph S[Sistema, sozinho]
    S1[Recolha diária das fontes] --> S2[Qualidade]
    S2 --> S3[Índice provisório<br/>visível, não paga]
    S3 --> S4{Fim da época + 10 dias<br/>ou excesso consolidado}
    S4 --> S5{Tudo em ordem?<br/>qualidade, fontes a menos de 10 p.p., apólice paga}
    S5 -->|sim| S6[Indemnização automática]
    S5 -->|não| O1[Operador decide com justificação]
    O1 --> S6
    S6 --> S7[Pagamento e notificação<br/>com I, nível, regra e valor]
  end
  G3 --> C2
  C5 --> S1
  S7 --> V[Recibo verificável em /verificar]
```

Princípio: **o agricultor nunca escolhe limites nem calcula nada.** Só diz onde fica a lavra, o que planta e a área. Tudo o resto é deduzido e decidido pelo sistema.

## Passo 0. O gestor prepara o produto (antes da época de vendas)

| Ecrã | Estado | O que mostra |
|---|---|---|
| G3 `/gestor/produto` | **[muda]** | Catálogo por **província × cultura** (Cuanza Sul: milho, batata-doce, feijão 1.ª e 2.ª época; Icolo e Bengo: mandioca, banana, citrinos). Formulário com as 8 variáveis do INAMET, cada uma com a sua fonte. |
| G3 janelas | **[novo]** | Fases fenológicas como janelas com peso (a fase sensível pesa mais). Limites em **mm e em % da normal** (tabela A.5: 75/60/45 na seca, 140/160/180 no excesso). |
| G3 preço | **[muda]** | Parâmetros do Anexo (λ, λ agravado, encargos 10 + 10 + 5, impostos, prémio mínimo, taxa máxima 12%) em vez de «carregamento». Interruptor do adiantamento, **desligado por omissão**. |
| G3 calibração | **[novo]** | Ao mexer num limite ou num peso, mostra logo: PE, σ, frequência, pior ano, PP/PR/PC/PT para um capital de exemplo, taxa e **vendável / não vendável**. Por município. Se passar 12%, botão «Usar limites propostos». |
| G7 `/gestor/fontes` | **[muda]** | Estado da **recolha real** (última recolha, atraso, versão, SHA-256), comparação CHIRPS × ERA5 por ponto e alerta se o PE diferir mais de 30% (R12). |

**[API]**
- `POST /admin/products/calibrate`: recebe uma configuração em rascunho e devolve a calibração por ponto, mais `proposedLimits` quando a taxa passa 12%.
- Campos novos no produto: limites em % (`triggerPctOfNormal`…), `pricingParams` (o motor já aceita), `advanceEnabled`.

## Passo 1. Entrar

| Ecrã | Estado | Nota |
|---|---|---|
| C1 `/cliente/entrar` + código | **[existe]** | Sem mudanças. |
| USSD | **[existe]** | Sem mudanças nesta fase. |

## Passo 2. A lavra

| Ecrã | Estado | O que muda |
|---|---|---|
| C2 `/lavra` | **[muda]** | Mapa só com Cuanza Sul e Icolo e Bengo. Ponto ou polígono, área e cultura (só as culturas com produto publicado **naquele município**). |
| C2 «O que sabemos da sua lavra» | **[novo]** | Depois de marcar o ponto, mostra o que o sistema deduziu sozinho: município, ponto de medição da chuva (estação INAMET ou célula de 5 km) e a que distância fica, e a chuva normal da época. Não pede nada ao agricultor. |
| C2 validação | **[novo]** | Se a área declarada passar a área medida + 20% (R21), ou se a lavra estiver fora da máscara agrícola, mostra a mensagem e não deixa continuar. |

**[API]**
- `POST /farms` deve devolver `referencePoint` (tipo, id, distância em km), `municipality`, `climateZoneCode`, `normalMm` e `measuredAreaHa`.
- Erros com `rule` R21 e R22.

**Pergunta:** um agricultor com milho e feijão na mesma lavra marca a lavra uma vez e faz duas apólices? Proposta: **uma lavra, várias apólices, uma por cultura** (R1).

## Passo 3. Simular (C3 `/simular`) **[muda]**

- **Sem `CapitalPicker`.** O capital é custo de produção/ha × área (R5). O ecrã mostra a conta: «2 ha × 250 000 Kz/ha = 500 000 Kz».
- **Prémio em duas camadas** (RN-89):
  - frase simples: «Paga X Kz; o patrocinador paga Y Kz»;
  - «Ver cálculo» **[novo]**: PE, σ, λ, PP, PR, PC, impostos, PT e a versão dos parâmetros. Vem de `premiumBreakdown`, que a API **já devolve**.
- **Tabela de pagamentos** por nível, com o limite em mm **e** em % da normal.
- **Histórico:** «Nos últimos 44 anos, teria recebido em N anos», com a lista dos anos.
- **Produto não vendável** (erro `TAXA_ACIMA_DO_MAXIMO`, R18): o agricultor vê «Esta protecção ainda não está disponível para a sua lavra». A regra só aparece no portal.
- **Proposta: tirar o slider de chuva.** Era uma forma de o agricultor «brincar» com a chuva e vai contra o princípio de não o pôr a calcular. A tabela chega.

**[API]**
- `capitalKz` calculado pela API a partir da área e do custo/ha da cultura.
- Lista dos anos com pagamento (`historicalPayoutYears`).

## Passo 4. Aceitar, pagar e receber a apólice

| Ecrã | Estado | O que muda |
|---|---|---|
| C4 `/adesao/[quoteId]` | **[muda]** | Data de fecho das vendas (15 dias antes do início da cobertura, R23) bem visível. «Quando não recebe» passa a incluir: «se as duas fontes de chuva discordarem, o caso é revisto por uma pessoa antes de pagar». |
| C4b emitida | **[existe]** | Sem mudanças. |
| C5 `/apolices/[id]` e PDF | **[muda]** | Tudo o que o R26 pede: parcela e coordenadas, ponto de medição, cultura, período, normal em mm, limites em mm e em %, tabela, capital, prémio e decomposição, fonte principal e de confirmação, o que acontece se faltarem dados, versão do produto e dos dados. |

**[API]**
- `GET /policies/{id}` com `referencePoint`, `normalMm`, limites em % e versão dos dados.
- Os dados do prémio estão na cotação ligada à apólice (`quote.pricingBreakdownJson`).

**Pergunta:** alterações depois de emitir só por endosso (R27). Precisamos de um ecrã de endosso já, ou fica fora do âmbito do hackathon?

## Passo 5. Durante a época (é aqui que entra a época real 2026/27)

| Ecrã | Estado | O que muda |
|---|---|---|
| C5 resumo + C6 `/chuva/[policyId]` | **[muda]** | Chuva **real** recolhida pelo sistema. Frase: «Até hoje choveu X mm; o normal até hoje é Y mm; o limite é T mm». Gráfico por década **com as fases da cultura** e a fase actual destacada. «Ainda não há decisão.» Última actualização e fonte. |
| C6 estados | **[muda]** | «Dados atrasados», «Em confirmação», «Dados em falta» (nunca mostrar 0 mm quando falta um dado, R50). |
| G2 `/gestor` | **[muda]** | Índice provisório da carteira por produto e município. Bloco «Precisa de atenção»: fontes atrasadas, pontos com mais de 10% de dias em falta, conflitos entre fontes. |
| G2 acumulação | **[novo]** | Capital exposto por ponto e por região contra o limite (R13, R24). |

**[API]**
- `GET /policies/{id}/index`: índice provisório **por fase**, com o normal até à data e `dataStatus`.
- `GET /admin/accumulation`: exposição por ponto e região.

**Regra de ouro (regra 3 do CLAUDE.md):** durante a época **nunca** aparece «vai receber». Excepção: o excesso de chuva já consolidado (R31) ou um adiantamento que o gestor tenha ligado.

## Passo 6. A decisão (o sistema decide sozinho)

**Quando decide:**
- **Seca:** no fim da época + 10 dias (R30).
- **Excesso:** pode decidir antes, com dados consolidados; se depois subir de nível, paga só a diferença (R31).

**Paga sozinho só se** (R35):
- a apólice está activa e paga;
- os dados têm qualidade;
- as fontes diferem menos de 10 p.p. de I;
- o evento é novo;
- o montante está abaixo do limite automático;
- a conta está validada.

**Se não, vai ao Operador** com o motivo (R36).

| Ecrã | Estado | O que muda |
|---|---|---|
| C7 `/notificacoes` | **[muda]** | Cartão com I (% da normal), nível, regra e montante (R37). Estado «Em revisão» quando foi ao Operador, com frase simples. |
| SMS e USSD | **[muda]** | A mesma informação, em frases curtas, sem «limiar», «indicador», «sinistro» nem «evento». |

## Passo 7. O Operador

| Ecrã | Estado | O que muda |
|---|---|---|
| O1 `/operador` | **[muda]** | Separadores por motivo: conflito entre fontes, dados insuficientes, dados atrasados há mais de 30 dias (R41), segunda opinião. |
| O2 `/operador/casos/[id]` | **[muda]** | Conflito mostrado **em p.p. de I** (ex.: «CHIRPS 55% · ERA5 74% · diferença 19 p.p.; o limite é 10 p.p.»). O resto mantém-se: justificação obrigatória e valores só de leitura. |

**[API]** `deltaPp` e `I` de cada fonte no caso de excepção. Hoje só existe `deltaMm`.

## Passo 8. Pagamento e prova

| Ecrã | Estado | Nota |
|---|---|---|
| G6 `/gestor/pagamentos` | **[existe]** | Ordem de pagamento em até 5 dias úteis (R37); falhados e «Tentar de novo». |
| G5 `/gestor/sinistros/[id]` | **[muda]** | Evidência com I em %, nível, fonte, data de extracção, versão e hash do conjunto de dados, versão da regra (R38). Adiantamento só aparece se o produto o tiver ligado. |
| `/verificar` | **[existe]** | Sem mudanças. |

## Demo

| Ecrã | Estado | O que muda |
|---|---|---|
| G9 `/gestor/demo` | **[muda]** | Separador «Época real 2026/27» (o que o sistema recolheu até hoje) e replay como plano B, com épocas dos novos pontos. Relógio para fixar 15/10/2026 (vendas abertas). |

## Pedidos ao backend (resumo)

1. `POST /farms`: `referencePoint`, `municipality`, `normalMm`, `measuredAreaHa`; erros R21 e R22.
2. Capital calculado pela API (custo/ha × área).
3. `historicalPayoutYears` na cotação.
4. Limites em % da normal no produto e na apólice.
5. `POST /admin/products/calibrate` com `proposedLimits`.
6. `advanceEnabled` no produto.
7. Índice provisório por fase com `dataStatus`.
8. `deltaPp` e I por fonte nos casos do Operador.
9. Exposição por ponto e por região.

**Já disponível:** `premiumBreakdown` na cotação; erro `TAXA_ACIMA_DO_MAXIMO` (R18).

## Perguntas para Carlos e Victor

1. Uma lavra com várias apólices (uma por cultura): concordam?
2. Tiramos o slider de chuva do simulador?
3. O ecrã de endosso (R27) entra agora ou fica fora do âmbito?
4. No Icolo e Bengo (cheias), o agricultor vê o índice durante o ano todo ou só no período das cheias?
5. Que culturas mostramos como «Em breve» nos municípios sem produto?

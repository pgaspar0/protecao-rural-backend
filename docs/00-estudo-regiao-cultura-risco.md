# 00 — Onde, o quê e contra quê? Estudo de região, cultura e risco

> Versão Markdown extraída de `docs/00-estudo-regiao-cultura-risco.pdf` (para leitura económica pelos agentes).

- **Decisão recomendada:** Cunene (Ombadja / Cuanhama) · Massango · Seca
- **Alternativa:** Huíla (Quipungo / Matala) · Massango ou milho · Seca
- **Fontes:** FAO GIEWS, FEWS NET, INE (ICAPP 2023/24), EC-JRC/INAMET, ANGOP, Ver Angola/Lusa, Expansão, Forbes África Lusófona, artigos científicos 2025
- **Estado:** v0.1 — pesquisa documental de Novembro de 2026 · nota de actualização v0.2 (19/11)

---

## Actualização v0.2 (19/11) — o que muda neste estudo

- **Região:** o Cunene continua como produto piloto, mas os mentores desencorajaram limitar a plataforma a uma região. Região, cultura e direcção do risco passam a parâmetros do produto; as secções 3 e 8 (ranking) justificam apenas o piloto.
- **Seca ou excesso de chuva (secção 2):** a cultura define o risco. Cada cultura tem necessidades hídricas diferentes: a que morre de seca pode não ser a que morre de excesso de água. A direcção do risco é agora parâmetro do produto, e o excesso de água entra como produto B por configuração.
- **Risco de base:** o relevo pode permitir escoamento e afastar a chuva medida da perda real; os quatro quadrantes (paga ou não, com ou sem perda) são possíveis. Ver doc 02, secção 11.
- **Fontes de dados (secção 5):** INAMET e GGPEN através de sites abertos (Copernicus Data Space para imagens Sentinel; o ERA5-Land vem do Copernicus Climate Data Store, do ECMWF) e Observa+ (acesso, formato e licença por confirmar). O CHIRPS pode ser a v2 ou a v3: confirmar.
- **Por registar (Carlos):** notas do workshop de 14/11 e a decisão Cunene/Huíla desta secção 8 (tarefa DOC-01).
- **Números a verificar antes de irem para os slides** (o documento foi feito com fontes consultadas por resumo): FEWS NET, IPC, rácio da Viva Seguros (~192%), os 7% e os dados do ICAPP 2023/24 (tarefas REV-07 e DOC-13).

### O que o workshop de 14/11 (GGPEN, INAMET e NOSSA Seguros) trouxe
- **INAMET:** estações com chuva diária de 1990 a 2025; indicadores P10, P30, SPI e CDD; tabela de início e fim da época chuvosa por região (de Sousa Afonso et al., 2025); os 8 parâmetros do produto; plataforma de monitorização agro-climática (`agroclima.inamet.gov.ao`). O INAMET usa o CHIRPS v2; a secção 5 recomenda o v3, porque o v2 termina após Dezembro de 2026.
- **GGPEN:** áreas agrícolas, uso do solo, tipo de cultura, área cultivada e vegetação (Tech-Agro). No painel mostrado (2018–2021), a área cultivada média é de 15 362 ha no Cunene e 630 857 ha na Huíla (valor lido de um slide, por verificar). É relevante para a decisão Cunene/Huíla da secção 8 e para a escolha do produto B.
- **Organização:** cada apólice cobre uma cultura, uma região e uma campanha; indicador = precipitação acumulada; indemnização por níveis de severidade, sem avaliar o prejuízo; produto contra seca ou excesso de chuva.
- **Calendário:** entrega do protótipo a 21/11; feedback e preparação do ambiente técnico de 22 a 26/11; hackathon de 53 horas de 27 a 29/11, com a entrega final no domingo às 13:00; prémios a 2/12.

---

## Resumo executivo

> **Recomendação:** Manter o Cunene como região-piloto, com o massango como cultura e a seca como risco coberto, focando os municípios de Ombadja e Cuanhama. É a combinação com maior impacto social e com a melhor rede de estações meteorológicas do país. Mas tem uma fragilidade que temos de assumir no pitch: os agricultores do Cunene quase não conseguem pagar um prémio sozinhos. O produto tem de ser apresentado como seguro com prémio partilhado (agricultor + patrocinador), distribuído através de cooperativas.

| Pergunta | Resposta curta |
|---|---|
| Seca ou excesso de chuva? | **Seca.** Domina o impacto humanitário no sul (IPC 3, gado, migração). O excesso de chuva é mais frequente em Benguela e no litoral, e pontual no vale do Cuvelai. |
| Cunene é a região certa? | **Sim, com condições**, e a confirmar com dados depois de 14/11 (Huíla como alternativa). Pobreza de 62%, seca recorrente, 169 mil famílias camponesas e 17 estações INAMET (o maior número do país). Precisa de prémio subsidiado. |
| Que cultura? | **Massango (milheto).** O Cunene produz ~32% do massango nacional; é o alimento base local; o milho de sequeiro é marginal com ~450–600 mm de chuva. |
| Que municípios? | **Ombadja** (vale do Cunene, estação automática FRESAN) e **Cuanhama** (estação de Ondjiva, série mais longa). Evitar Curoca e Cahama, mais pastoris. |
| Quem paga? | **Modelo híbrido:** agricultor paga uma parte via cooperativa ou na colheita; patrocinador (Governo, programas como Kwenda/PCESSA, UE/FRESAN, PAM) subsidia 50–75%. |
| Porquê agora? | A FEWS NET projecta Fase 3 (crise) no sul agropastoril entre Outubro de 2026 e Janeiro de 2027, com El Niño em curso. |

---

## 1. Impacto da seca no sul de Angola

### 1.1 Cunene — cronologia
| Ano | Facto | Fonte |
|---|---|---|
| Fev. 2019 | Província declarada em "estado de calamidade" devido à seca. | Ver Angola [9] |
| 2019 | Pessoas a precisar de ajuda passaram de 249 884 (Jan.) para 857 443 (Mar.). Cerca de 73 mil bovinos morreram entre Abril e Dezembro. | Africanews, Ver Angola [9] |
| 2020/21 | "Pior seca em 30 anos" no sudoeste. Chuva de Out.–Nov. a ~40% da média no Cunene, ~60% na Huíla, ~70% no Namibe. | EC-JRC/INAMET [4] |
| 2021 | IPC em 17 municípios do sul: 1,32 milhões de pessoas (49%) em IPC 3+. | Ver Angola/Lusa [10] |
| Mar. 2022 | 133 202 famílias (~867 mil pessoas) a precisar de apoio no Cunene. | Ver Angola [9] |
| 2023/24 | El Niño: chuva a 75–90% da média no Cunene e Huíla; Fase 3 IPC; PAM fala da "seca mais severa em 40 anos" na Huíla e Cunene. No Curoca, ~700 campos de sorgo e milho afectados pela estiagem. | FEWS NET [3], PAM, ANGOP [8] |
| 2023/24 | Inquérito INE (ICAPP): 55,2% das culturas com perdas. Maior incidência no massango (73,9% das áreas), massambala (70,4%), milho (65,2%) e feijão (57,6%). | INE via Ver Angola [5] |
| 2025/26 | Versões contraditórias: o Governo provincial anuncia 452 820 t de cereais (chuva "acima da média"); a FEWS NET reporta colheitas de massango e sorgo "bem abaixo da média" e falhas em partes do Cunene. | ANGOP [6], FEWS NET [2] |
| 2026/27 | Projecção de Fase 3 no sul agropastoril (Cunene, Namibe, Cuando Cubango) de Out. 2026 a Jan. 2027; 1,0–1,49 milhões de pessoas a precisar de ajuda. | FEWS NET [2] |

*Leitura para o produto:* As estatísticas oficiais de produção do Cunene contradizem-se entre fontes (2025/26). Isto é um argumento a favor de um seguro baseado num índice de chuva medido de forma independente, em vez de rendimentos declarados.

### 1.2 Comparação entre províncias
| Província | Risco de seca | Produção / culturas | Capacidade de pagar | Dados |
|---|---|---|---|---|
| Cunene | Muito alto e recorrente (2019, 2021, 2024, 2026) | ~32% do massango nacional; 169 315 famílias na campanha 2025/26 | Muito baixa: pobreza 62%, PIB per capita mais baixo do país (529 USD) | 17 estações INAMET; plataforma agroclimática FRESAN |
| Huíla | Alto | Maior área de cultivo do país; 358 696 famílias; 118 cooperativas FRESAN | Baixa a média; incluída no estudo de disposição a pagar | 8 estações; FRESAN |
| Namibe | Alto | Sobretudo pastoril; cultivo marginal | Baixa | FRESAN |
| Huambo | Médio (choque de ~50% abaixo da média em 2025/26) | ~30% do milho nacional | Média; cadeias de valor organizadas | A confirmar |
| Bié / Benguela | Médio (2025/26); Benguela com cheias graves | Milho; Benguela mais exposta a cheias | Média | A confirmar |

---

## 2. Seca ou excesso de chuva?

O inquérito ICAPP 2023/24 do INE indica que, a nível nacional, as cheias e o excesso de chuva foram citados por mais explorações (25% na 1.ª época) do que a seca (16%). Mas este número conta explorações, não hectares nem gravidade, e é nacional. No sul, os grandes choques humanitários (IPC, perda de gado, apoio alimentar) estão ligados à seca. O excesso de chuva aparece sobretudo em Benguela (373 mortos e 129 110 afectados na época 2025/26) e, de forma pontual, nas cheias "efundja" do Cuvelai (2009) [5], [23].

- **Decisão:** Seca como risco coberto no MVP. O motor de regras fica preparado para um segundo gatilho de excesso de chuva (e Produto B por configuração), útil para alargar a Benguela ou ao vale do Cuvelai.

---

## 3. Porquê massango?

| Critério | Massango (milheto) | Milho |
|---|---|---|
| Importância no Cunene | ~32% da produção nacional vem do Cunene; agricultores familiares produzem 85% do massango, massambala e feijão-macunde da província | Só 27,1% das explorações do Cunene cultivam milho (vs 76,4% no país) |
| Necessidade de água (FAO) | 450–650 mm por ciclo; ciclo 105–140 dias; sensibilidade à seca baixa | 500–800 mm; ciclo 125–180 dias; sensibilidade média-alta |
| Adequação ao clima de Ondjiva | Dez.–Mar. ≈ 450–480 mm em ano normal: no limite, por isso uma falta de chuva tem impacto directo e mensurável | Marginal em sequeiro |
| Perdas em 2023/24 (INE) | 73,9% das áreas com perdas | 65,2% |
| Diferenciação | Nenhum produto conhecido em Angola | A Viva Seguros já segurou milho em 2023/24 |

*Nota:* Massango em anos secos teve rendimento acima da média em 31% dos casos (2000–2023): é resistente, por isso o seguro deve pagar em secas severas e não em qualquer défice.

---

## 4. Calendário e clima (Ondjiva, Cunene)

| Mês | Out | Nov | Dez | Jan | Fev | Mar | Abr | Mai | Jun–Set |
|---|---|---|---|---|---|---|---|---|---|
| Chuva média (mm) | ~25 | ~70 | ~70 | ~130 | ~135 | ~125 | ~43 | ~5 | ~0 |
| Fase agrícola | Prep. | Sementeira | Estabelec. | Vegetativa | Floração e grão | Colheita | Seca | | |

*(Valores aproximados WorldClim 1970–2000; Ondjiva ~606 mm/ano. A calibrar com CHIRPS e a estação INAMET de Ondjiva. Na v0.2, o início dinâmico foi substituído pela janela fixa 1/12 a 31/3.)*

---

## 5. Dados disponíveis

| Fonte | O que sabemos | Implicação |
|---|---|---|
| INAMET | 90 estações no país; o Cunene tem o maior número (17). Cobertura nacional de 60–65% do mínimo da OMM [11]. | Melhor confirmação terrestre do país |
| Plataforma agroclimática FRESAN/INAMET | Boletins de desvio de chuva e temperatura para Cunene, Huíla e Namibe; 6 estações automáticas, incluindo Ombadja e Curoca [12]. | Pedir acesso no workshop |
| CHIRPS | ~5,5 km, diário desde 1981. **O CHIRPS v2 termina após Dezembro de 2026; já existe o v3 [13].** | Usar v3 como fonte principal histórica e operacional |
| ERA5-Land | Reanálise global; usada em estudos recentes por as estações serem inconsistentes [15]. | Confirmação e contingência |
| Estudo de validação | Oito produtos de chuva em Angola (2011–2023): fracos à escala diária; bons a detectar dias secos [14]. | Agregar por décadas/fases ou janela, nunca por dia isolado |

---

## 6. Seguros agrícolas existentes — lições

| Experiência | O que aconteceu | Lição para nós |
|---|---|---|
| Viva Seguros 2023/24 (Angola) | Milho para 100 000 agricultores familiares em 17 municípios (incluindo Cunene e Huíla), com Pula e BCI. Prémios 650 milhões Kz, indemnizações 1 250 milhões Kz (rácio ~192%). Taxa de 7% sobre ~300 000 Kz/ha [18]. | Tarifar com histórico longo (backtest), carregamento, resseguro e fecho das vendas antes da época |
| Governo + IFC (2023) | Acordo de assistência técnica para o seguro agrícola, com a ARSEG [18]. | Há interesse institucional e regulador |
| Mercado angolano | Seguro agrícola = 3,93% dos prémios no 1.º trimestre de 2026; só 5% dos agricultores conhecem o produto; 84% aderiam se fosse acessível [19]. | Educação + explicação simples são parte do produto |
| ARC (African Risk Capacity) | Angola não assinou nem ratificou o tratado (Out. 2024) [20]. | Oportunidade de resseguro soberano futuro |
| Zâmbia / Malawi | Prémio subsidiado (PAM 75% na Zâmbia); obstáculos: confiança, risco de base, experiência com pagamentos [24]. | Reduzir o risco de base é prioridade n.º 1; mostrar pagamentos rápidos |

---

## 7. Capacidade de pagamento e canais

- **Pobreza:** 41% nacional, 57,2% rural, **62% no Cunene** (IDR 2018/19) [22]. O Curoca tem o maior índice de pobreza multidimensional.
- **Estudo Dalberg (6 províncias, sem o Cunene):** disposição a pagar mediana de 26 100 Kz/ano; 65% preferem pagar em dinheiro; 30% preferem pagar na colheita; seca é o risco n.º 1 [19].
- **Canais:** Unitel Money (~2 milhões de utilizadores, >50 000 pontos); o programa Kwenda já paga por telemóvel e desembolsou mais de 3 mil milhões Kz no Cunene; cooperativas FRESAN (67 no Cunene).
- **Implicação financeira:** Modelo **meso + subsídio**: a cooperativa adere em nome dos membros, o patrocinador paga 50–75% do prémio e o agricultor paga o resto. A indemnização é paga directamente a cada família por carteira móvel.

---

## 8. Ranking ponderado pelos critérios oficiais

| Critério oficial (peso) | Cunene + massango | Huíla + massango/milho | Huambo + milho |
|---|---|---|---|
| Adequação ao problema e valor para o cliente (20%) | 5 — seca recorrente, maior vulnerabilidade | 4 | 3 |
| Qualidade do indicador, dados e risco de base (15%) | 3 — provisório | 3 | 3 |
| Produto, preço e sustentabilidade financeira (15%) | 2 — risco alto, pobreza 62%; só viável com subsídio | 3 | 4 |
| Facilidade de utilização (5%) | 2 — poucos smartphones; exige USSD/SMS e agentes | 3 | 4 |
| Plano de evolução para produção (5%) | 4 — FRESAN, Kwenda, expansão a Huíla/Namibe | 4 | 3 |
| **Média ponderada** | **3,67** | **3,42** | **3,33** |

*Regra de decisão:* Mantemos o Cunene se existir série diária ≥ 15 anos (ou CHIRPS + segunda fonte) e o índice pagar em ≥ 4 das 5 secas documentadas (2012/13, 2015/16, 2018/19, 2020/21, 2023/24).

---

## 9. Perguntas e Referências

Ver referências `[1]` a `[25b]` e bibliografia do workshop de 14/11 registadas em `docs/07-inventario-fontes-componentes-e-licencas.md` e no PDF original `docs/00-estudo-regiao-cultura-risco.pdf`.

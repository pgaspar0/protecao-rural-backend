# Calibração do Cuanza Sul (seca): primeira passagem

19/12/2026 · Tarefa 5 do Carlos no `PLANO-EQUIPA-BACKEND.md` · Script: `data/pipeline/build_cuanza_sul.py` · Resultado: `data/cache/cuanza_sul_inamet_1991_2025.json`

## Regras aplicadas (Anexo A)

- **Índice:** I = chuva acumulada na janela ÷ normal (média) × 100 (A.5).
- **Tabela de seca:** 60 ≤ I < 75 → 25% · 45 ≤ I < 60 → 50% · I < 45 → 100% (A.5).
- **PE** = média de r(ano). **σ** = desvio-padrão populacional, que reproduz o A.8: PE 4,17% e σ 11,33% (A.2).
- **Taxa comercial** = (PE + λσ) ÷ 0,75. Vende-se se for ≤ 12% (A.3).
- **λ = 0,30** para estações INAMET com ≥ 30 épocas válidas; **λ = 0,40** para estações virtuais (satélite) (A.3).
- **Épocas excluídas** quando têm > 10% de dias em falta ou uma falha de > 5 dias seguidos (A.7).

## Dados

| Estação | Tipo | Épocas | Nota |
|---|---|---|---|
| Cela Bambuca | INAMET | 32–33 | 2024 e 2025 em falta (excluídas) |
| Cela EEAC | INAMET | 34–35 | Completa |
| Gabela | INAMET | 34–35 | Completa |
| Mussende | Virtual | 34–35 | λ = 0,40 |
| ~~Caculo~~ | Virtual | — | **Excluída:** pico de chuva em Agosto e seca em Janeiro. A latitude deve ter sido extraída sem o sinal (10° N). **Pedir de novo.** |

Os ficheiros de `wherehouse/` deixam bem os dias em falta vazios (2024 e 2025 de Cela Bambuca), mas herdam o erro de Caculo. **Não usar a coluna Caculo** de `wherehouse/`.

## Janelas usadas (a confirmar: tarefa 1)

| Produto | Janela | Racional provisório |
|---|---|---|
| CS-MILHO | 01/11–31/03 | Sementeira em Novembro, enchimento do grão em Fevereiro e Março |
| CS-BATATA | 01/11–28/02 | Ciclo de cerca de 4 meses |
| CS-FEIJAO-1 | 01/10–31/12 | 1.ª época, com as primeiras chuvas |
| CS-FEIJAO-2 | 01/02–30/04 | 2.ª época, depois da pequena estiagem |

## Resultados (limites-padrão 75/60/45)

| Produto | Estação | Normal (mm) | PE | σ | Activações | λ | Taxa | Vende? | Aptidão |
|---|---|---:|---:|---:|---:|---:|---:|---|---|
| CS-MILHO | Cela Bambuca | 713 | 3,91% | 9,08% | 5/32 | 0,30 | 8,84% | ✅ | Boa |
| CS-MILHO | Cela EEAC | 737 | 2,94% | 8,05% | 4/34 | 0,30 | 7,14% | ✅ | Boa |
| CS-MILHO | Gabela | 680 | 5,88% | 13,64% | 6/34 | 0,30 | **13,30%** | ❌ | sem mapa |
| CS-MILHO | Mussende | 816 | 0,74% | 4,22% | 1/34 | 0,40 | 3,23% | ✅ | sem mapa |
| CS-BATATA | Cela Bambuca | 538 | 5,47% | 13,60% | 5/32 | 0,30 | **12,73%** | ❌ | Boa |
| CS-BATATA | Cela EEAC | 549 | 4,41% | 11,30% | 5/34 | 0,30 | 10,40% | ✅ | Boa |
| CS-BATATA | Gabela | 503 | 8,82% | 17,02% | 8/34 | 0,30 | **18,57%** | ❌ | Não satisfatório |
| CS-BATATA | Mussende | 612 | 2,21% | 7,09% | 3/34 | 0,40 | 6,72% | ✅ | Muito boa |
| CS-FEIJAO-1 | Cela Bambuca | 456 | 4,55% | 12,99% | 4/33 | 0,30 | 11,26% | ✅ | Satisfatório |
| CS-FEIJAO-1 | Cela EEAC | 525 | 2,14% | 7,00% | 3/35 | 0,30 | 5,66% | ✅ | Satisfatório |
| CS-FEIJAO-1 | Gabela | 439 | 8,57% | 20,65% | 7/35 | 0,30 | **19,69%** | ❌ | sem mapa |
| CS-FEIJAO-1 | Mussende | 492 | 1,43% | 8,33% | 1/35 | 0,40 | 6,35% | ✅ | sem mapa |
| CS-FEIJAO-2 | Cela Bambuca | 526 | 3,03% | 10,22% | 3/33 | 0,30 | 8,13% | ✅ | Satisfatório |
| CS-FEIJAO-2 | Cela EEAC | 423 | 3,57% | 12,16% | 3/35 | 0,30 | 9,63% | ✅ | Satisfatório |
| CS-FEIJAO-2 | Gabela | 391 | 4,29% | 11,16% | 5/35 | 0,30 | 10,18% | ✅ | sem mapa |
| CS-FEIJAO-2 | Mussende | 461 | 0,71% | 4,16% | 1/35 | 0,40 | 3,17% | ✅ | sem mapa |

"Sem mapa" quer dizer que o ponto fica fora dos polígonos de aptidão dessa cultura.

## Proposta de limites quando a taxa passa 12% (R18)

O sistema desce os três limites 5 p.p. de cada vez até a taxa ficar ≤ 12%:

| Produto | Estação | Limites propostos | Taxa |
|---|---|---|---:|
| CS-MILHO | Gabela | 70 / 55 / 40% | 9,19% |
| CS-BATATA | Cela Bambuca | 70 / 55 / 40% | 9,62% |
| CS-BATATA | Gabela | 60 / 45 / 30% | 7,14% (e a aptidão é Não satisfatório: **não vender**) |
| CS-FEIJAO-1 | Gabela | 65 / 50 / 35% | 9,00% |

## Leitura

1. **12 dos 16 casos vendem-se** com a tabela do Anexo sem mexer em nada, ao contrário do Cunene (22,6%).
2. **A Gabela é a zona de maior risco:** é a mais seca no período e a mais variável.
3. **Mussende quase nunca paga** (1 em 34 no milho). Um produto que nunca paga é difícil de vender; vale a pena rever a janela ali.
4. **2016/17 e 2014/15** são os piores anos em várias estações: servem de casos para a demo.

## Em aberto

- Confirmar as janelas com FAO GIEWS e INAMET (tarefa 1) e definir as fases com peso (tarefa 2).
- Pedir de novo a série de Caculo e as de 2024–2025 de Cela Bambuca.
- Teste de consistência com a fonte de confirmação (A.2 Passo 6): falta o ERA5 para estes pontos (Walter).

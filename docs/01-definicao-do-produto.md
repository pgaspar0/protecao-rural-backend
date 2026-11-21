# 01 — Definição do Produto

> Versão Markdown extraída de `docs/01-definicao-do-produto.pdf` (v0.2 — 19 de Novembro de 2026).

- **Responsável:** Líder da equipa
- **Apoio:** Pitch (visão, cliente) · Dados (região, indicador)
- **Depende de:** `00-estudo-regiao-cultura-risco`
- **Estado:** v0.2 — números provisórios; os pendentes serão substituídos pelos da NOSSA

---

## O que mudou na v0.2 (19/11)

- **Janela única de monitorização** (1 de Dezembro a 31 de Março) no lugar das 3 fases; limites **310 mm** (começa a pagar) e **185 mm** (paga 100%); sem tecto por década, sem início dinâmico nem falha de sementeira.
- **Janela de subscrição** de 15/09 a 31/10; **tarifa provisória de 12,9%**; o seguro teria pago em 8 dos 44 anos.
- **Plataforma genérica:** região, cultura e direcção do risco (falta ou excesso de água) são parâmetros do produto. O Cunene e o massango são o **produto A** (piloto); o **produto B** demonstra a generalidade só por configuração.
- **Alinhamento com o workshop GGPEN e INAMET (14/11):** uma apólice cobre uma cultura, uma região e uma campanha; limites de seca e de excesso; indemnização por níveis de severidade; papel do GGPEN (áreas agrícolas, cultura, perfil de risco do campo).
- **IA como segunda opinião** (sinaliza, nunca decide), **fonte combinada** (CHIRPS corrigido com as estações INAMET) e **linguagem simples em duas camadas**.

---

## 1. Visão

Dar a cada família camponesa uma protecção financeira simples contra o clima (começando pela seca no Cunene), que **paga automaticamente, em dias e por telemóvel**, quando dados climáticos independentes mostram que a chuva falhou, sem peritagem, sem papelada e com uma explicação que o agricultor entende.

---

## 2. O problema

- **A seca é recorrente e devastadora no Cunene.** Estado de calamidade em 2019, "pior seca em 30 anos" em 2020/21, El Niño em 2023/24 e nova crise prevista para 2026/27. Em 2023/24, 73,9% das áreas de massango no país tiveram perdas.
- **Quando a colheita falha, a família vende o gado ou passa fome.** O preço do bovino caiu de ~400 000 Kz (2023) para ~150 000 Kz (2026) porque muitos vendem ao mesmo tempo.
- **O seguro tradicional não chega lá.** Exige peritos em campo, demora meses e custa caro para explorações pequenas e dispersas. Só 5% dos agricultores conhecem o seguro agrícola.
- **A ajuda de emergência chega tarde.** Depende de declarações de calamidade e de campanhas humanitárias.

---

## 3. Cliente

### Persona principal — "Dona Ndapandula" (fictícia)
- 45 anos, Ombadja, 1,5 ha de massango e feijão-macunde, algumas cabras.
- Membro de uma cooperativa apoiada pelo FRESAN.
- Telemóvel simples ou smartphone partilhado; usa Unitel Money / recebe Kwenda.
- Lê pouco português; prefere voz e números simples.
- Medo: *"pagar e depois não receber nada"*.

### Clientes do lado da oferta
- **Cooperativa / associação:** adere em nome dos membros (modelo "meso"), recolhe a parte do prémio.
- **Patrocinador:** Governo provincial, programas sociais e de resiliência (Kwenda, PCESSA), parceiros (UE/FRESAN, PAM, FAO), bancos que exigem seguro para crédito.
- **NOSSA Seguros:** subscreve o risco, gere a carteira, procura resseguro.

---

## 4. Proposta de valor

| Para | Valor |
|---|---|
| Agricultor | Recebe dinheiro quando a chuva falha, antes de ter de vender o gado; sabe à partida quanto recebe em cada cenário; acompanha a chuva no telemóvel e recebe alertas. |
| Cooperativa | Protege os membros e a capacidade de reembolsar créditos e insumos. |
| Patrocinador | Transforma ajuda de emergência em protecção previsível, com regras claras e auditáveis; cada kwanza de subsídio tem rasto. |
| NOSSA Seguros | Produto escalável sem peritagem; regras configuráveis; carteira e exposição em tempo real; base para piloto controlado e expansão a outras províncias e culturas. |

---

## 5. Ficha técnica do produto (v0.2)

| Elemento | Definição | Estado |
|---|---|---|
| Nome de trabalho | Seguro Paramétrico de Seca — Massango Cunene (produto A, piloto da plataforma) | ILUSTRATIVO |
| Risco coberto | Seca: chuva total da janela de monitorização abaixo do mínimo para receber. A plataforma admite também excesso de água (direcção do risco), configurada por produto | DECIDIDO |
| Cliente | Pequeno agricultor familiar (adesão individual ou via cooperativa) | DECIDIDO |
| Região | Produto A (piloto): Cunene — Ombadja e Cuanhama. A plataforma não fica limitada a uma região: a região é parâmetro do produto | DECIDIDO (validar INAMET) |
| Cultura | Produto A: massango (milheto) de sequeiro. A cultura é parâmetro do produto | DECIDIDO |
| Campanha | 2026/2027 | DECIDIDO |
| Esquema do produto | 8 parâmetros do INAMET: região, cultura, calendário agrícola, duração do ciclo, fases fenológicas, risco climático, índice, fase mais sensível; mais direcção, janela, limites e curva | DECIDIDO |
| Cobertura por apólice | Uma cultura, uma região e uma campanha agrícola (requisito do desafio). A plataforma é genérica, mas a apólice não mistura culturas nem regiões | DECIDIDO |
| Níveis de severidade | Calculada pela severidade do evento, sem avaliar o prejuízo, mostrada em níveis com nome simples (leve, moderada, severa, máxima) | DECIDIDO |
| Áreas agrícolas e cultura (GGPEN) | Mapas de uso do solo, área e tipo de cultura do GGPEN validam a região, a área e a cultura declaradas e alimentam o perfil de risco do campo | A pedir ao GGPEN |
| Janela de subscrição | 15 de Setembro a 31 de Outubro (fecha antes de 1/12 para evitar anti-selecção) | ILUSTRATIVO |
| Indicador | Chuva total de 1 de Dezembro a 31 de Março no píxel da exploração (fonte combinada), sem tecto por década. Janela única, sem fases | DECIDIDO |
| Início da cobertura | Fixo, a 1 de Dezembro (retirados na v0.2: início dinâmico e falha de sementeira) | DECIDIDO |
| Janela de monitorização | Uma única janela, Dezembro a Março | DECIDIDO |
| Limites (activação / saída) | Activação **310 mm** (começa a pagar) · saída **185 mm** (paga 100%). Pode ter dois limites (seca e excesso) na mesma apólice | PENDENTE NOSSA + INAMET |
| Indemnização | `Capital × (310 − chuva) / 125`, entre 0% e 100%, arredondada para baixo (`ROUND_DOWN`) e em Kz inteiros. Curva configurável (linear ou escalões) | PENDENTE tabela NOSSA |
| Capital seguro | 50 000 – 100 000 Kz por família (≈ custo de produção de 1–2 ha) | PENDENTE limites NOSSA |
| Prémio | Tarifa provisória de **12,9%** do capital (backtest 1981/82–2024/25, intervalo de confiança), partilhada (subsídio de 60% no exemplo). Com C = 100 000 Kz: prémio 12 900 Kz, patrocinador 7 740 Kz, agricultor 5 160 Kz | PENDENTE fórmula NOSSA |
| Fonte principal | Fonte combinada: CHIRPS v3 corrigido com as estações INAMET (âncora); adaptador versionado | A validar com INAMET |
| Confirmação | Confirmação independente: ERA5-Land (Copernicus Climate Data Store, ECMWF) e/ou IMERG; Sentinel/Landsat/NDVI só como evidência, nunca como gatilho | A validar |
| Segunda opinião (IA) | Regras explicáveis sinalizam casos para o operador, com indicadores e incerteza. Nunca altera o valor (`RN-85`) | DECIDIDO |
| Pagamento | Carteira móvel (Unitel Money) ou conta bancária, até 10 dias após 31/03 | ILUSTRATIVO |
| Exclusões | Produto A: perdas por pragas, doenças, cheias, roubo, gado; explorações fora da região; subscrições fora da janela | DECIDIDO |

---

## 6. Como o agricultor entende o produto

> "Este seguro protege o seu massango contra a falta de chuva. Medimos a chuva na sua zona com satélite e com a estação do INAMET. Se de 1 de Dezembro a 31 de Março chover menos de 310 mm, recebe dinheiro. Quanto menos chover, mais recebe: se chover 185 mm ou menos, recebe todo o capital. Exemplo: na campanha de 2018/19 choveu 195 mm e teria recebido 91 760 Kz de um capital de 100 000 Kz. Não precisa de chamar ninguém: o pagamento chega ao seu telemóvel. Atenção: o seguro olha para a chuva, não para a sua lavra. Pode acontecer chover pouco na sua lavra e mais na zona medida. Se isso acontecer, pode reclamar e o caso é analisado."

*Regra:* Duas camadas (`summary` simples + `"ver cálculo"` para auditores). Evitar `"limiar"`, `"indicador"`, `"sinistro"` e `"evento"` no ecrã do cliente.

---

## 7. Âmbito do MVP e 8. Diferenciais

- **Dentro:** Produto A (piloto) + Produto B por configuração · Estúdio de produto (8 parâmetros + curva) · Perfis cliente, gestor, operador · Ciclo completo + pagamento simulado · Fonte combinada + confirmação independente + modo simulado · Tratamento de falhas, conflito e duplicados · Painel NOSSA com auditoria · Backtest, 4 quadrantes e relevo · Validação GGPEN + perfil de risco do campo · IA como segunda opinião · Linguagem simples em duas camadas.
- **Fora:** App publicada em loja, pagamentos reais, outros riscos além do Produto B em produção, seguro de pastagens/gado, IA que decide valores sozinha.
- **Diferenciais (secção 8):** *"O seguro teria pago em…"* (8 em 44 anos) · Fonte combinada e validação multi-fonte · Seguro explicável em linguagem simples · Alerta antecipado mensal · Modelo meso + subsídio · Plataforma genérica · Segunda opinião e quatro quadrantes · Carteira em stress · Perfil de risco do campo (GGPEN).

---

## 9. Pressupostos e limitações

- Limites provisórios (`310` e `185 mm`) recalibrados por píxel com estações INAMET e intervalos bootstrap (amostra pequena de 8/44 anos).
- Produção oficial contraditória: risco de base validado por anos de seca documentados e índices de vegetação.
- Dados do INAMET exclusivos para este desafio (repositório privado, nada em exemplos públicos).
- Sustentabilidade para famílias mais pobres depende de subsídio/patrocinador; gado não está coberto no Produto A.

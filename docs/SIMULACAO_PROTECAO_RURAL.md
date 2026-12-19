# Simulação: 32 pessoas perante o seguro de seca da Protecção Rural

Dezembro de 2026. Simulámos oito grupos de 4 pessoas do ecossistema rural angolano (32 no total), do agricultor de Ombadja ao ressegurador. Cada pessoa avaliou duas coisas:

> **Actualização:** a simulação foi corrida contra o código e os dados reais. O relatório completo está no artifact «Simulação Protecção Rural» (fonte em `docs/simulacao/index.html`).

- o **produto actual**: seguro de seca do massango no Cunene, com cotação, adesão, monitorização da chuva, pagamento automático e painel da NOSSA;
- o **Pagamento Antecipado** (`RN-95`): quando já é certo que a chuva não vai chegar ao mínimo, o agricultor recebe uma parte antes do fim da janela (com os dados reais, a partir de 11–20 de Março), sem ter de devolver nada depois.

> **Isto é uma simulação, não uma pesquisa.** As pessoas são fictícias e ninguém foi entrevistado. Todas as notas e números são estimativas feitas a partir dos documentos do projecto (docs 00 a 12) e do que se sabe do Cunene. Serve para escolher o que testar no piloto e o que dizer no pitch. Não substitui o trabalho de campo com as cooperativas.

---

## 1. Resultado em uma página

- **Produto actual: 5,9 de 10.** A ideia convence: pagar sem perito, pelo telemóvel e com regras claras. O problema está em três sítios:
  1. **Na adesão.** A janela de 15/09 a 31/10 calha no fim da época seca, quando ninguém tem dinheiro. A lavra precisa de coordenadas (`RN-02`). A maior parte das famílias não consegue aderir sozinha.
  2. **Na confiança.** "Pagar e depois não receber nada" é o medo n.º 1. Em 37 dos 44 anos o seguro não teria pago.
  3. **No risco de base.** "Choveu na estação, não na minha lavra." Bastam poucas famílias com seca na lavra e sem pagamento para a notícia correr no mercado.
- **Pagamento Antecipado: 7,4 de 10, com pouca divergência.**

  | Grupo | Nota média ao Pagamento Antecipado |
  |---|---|
  | Agricultores, comunidade, cooperativas e patrocinadores | 8 a 9 |
  | Actuário, ressegurador, regulador e cépticos | 5 a 6 |

  É **o argumento mais forte contra a venda de gado ao desbarato**: o bovino caiu de cerca de 400 000 Kz para 150 000 Kz porque todos vendem ao mesmo tempo. Também é **o que mais facilmente se explica mal**. Se o agricultor ouvir "vais receber" em Março e o valor final for pequeno, perde-se a confiança.
- **Veredicto: manter o Pagamento Antecipado no centro do pitch**, com as regras da secção 4. Ao mesmo tempo, **a adesão tem de passar pela cooperativa e por um agente local**, e não pela app. Sem isso, nem o melhor motor chega às famílias.

---

## 2. Notas por pessoa

| Grupo | Pessoa (fictícia) | Produto | Antecipado | Frase |
|---|---|---|---|---|
| **Agricultores** | Mãe de família, Ombadja, 1,5 ha de massango, telemóvel simples | 6 | 9 | "Se o dinheiro chega antes de vender as cabras, eu entro." Não lê bem português; percebe números em Kz, não percentagens. |
| | Jovem agricultor, Cuanhama, smartphone Itel partilhado | 7 | 8 | Usa a app e o `*123#`. Quer ver "a chuva da minha zona" toda a semana. |
| | Chefe de família mais velho, fala oshikwanyama | 4 | 7 | "Quem mede a chuva? O satélite não vive aqui." Só confia se o soba e a cooperativa estiverem presentes. |
| | Viúva sem saldo, telemóvel do filho | 4 | 8 | O número não é dela. Tem medo de que o pagamento vá para o filho em Luanda. |
| **Comunidade** | Soba de uma aldeia de Ombadja | 5 | 8 | "Se pagar num ano mau, no ano seguinte entra a aldeia toda. Se falhar uma vez, ninguém volta." |
| | Catequista ou pastor local | 6 | 7 | A reunião depois do culto é o melhor sítio para explicar. Pede material em oshikwanyama. |
| | Agente Unitel Money ou cantineiro de Ondjiva | 6 | 6 | "Se 2 000 famílias recebem no mesmo dia, não tenho dinheiro na caixa para todos." |
| | Filho em Luanda que paga o prémio pelo pai | 7 | 8 | Quer pagar por Multicaixa Express e receber o SMS do pai em cópia. |
| **Cooperativas e extensão** | Presidente de cooperativa apoiada pelo FRESAN | 7 | 9 | Adere pelos membros (`cooperativeEnroll`), mas precisa de saber quem já pagou e quem falta. |
| | Técnico da EDA / IDA municipal | 6 | 7 | Marca as lavras no mapa se tiver tablet e dados móveis; sozinho chega a 15 a 25 lavras por dia. |
| | ONG de desenvolvimento rural | 6 | 8 | Junta o seguro às sementes e à formação. Quer relatório por aldeia. |
| | Fornecedor de sementes e insumos | 5 | 6 | Daria crédito de insumos a quem tem apólice: "o seguro paga, a dívida fica paga". |
| **Patrocinadores** | Governo provincial do Cunene | 6 | 9 | Prefere pagar 60% do prémio a gastar depois na emergência. Quer ver por município e por kwanza gasto. |
| | Programa de transferências sociais (tipo Kwenda) | 6 | 8 | Já paga por telemóvel no Cunene: usar a mesma lista e o mesmo canal evita fraude. |
| | Doador internacional (UE/FRESAN, PAM, FAO) | 7 | 8 | Financia o subsídio dos primeiros 2 a 3 anos se houver auditoria independente e metas medidas. |
| | Banco de crédito agrícola | 5 | 6 | Aceitaria a apólice como garantia se o banco for beneficiário do pagamento até ao valor da dívida. |
| **Seguradora (NOSSA)** | Actuário | 6 | 5 | "7 em 44 anos é uma amostra pequena. A seca é correlacionada: um ano mau atinge todas as apólices." |
| | Gestor de carteira | 6 | 6 | Quer o limite de exposição por zona no painel e o alerta de "carteira em stress". |
| | Operador de excepções (O1/O2) | 6 | 7 | A fila de Segunda Opinião ajuda, mas no pico de Abril não dá conta de centenas de reclamações. |
| | Ressegurador | 5 | 5 | Só cobre com 15 ou mais anos de dados, fonte independente e o modelo de cálculo auditável. Gosta da cadeia de hash. |
| **Dados e técnicos** | Meteorologista do INAMET | 6 | 6 | O CHIRPS é bom no total da época e fraco no dia a dia. Pede que o mínimo seja calibrado com as estações do Cunene, não só com as da Huíla. |
| | Técnico do GGPEN | 6 | 6 | O NDVI confirma a seca, mas chega tarde. Serve para a Segunda Opinião, nunca para decidir. |
| | Especialista em risco de base | 5 | 6 | Os 4 quadrantes estão bem pensados; falta medir na lavra (pluviómetro comunitário) num ano de piloto. |
| | Engenheiro de integração da NOSSA | 6 | 6 | As 4 portas são o desenho certo; quer saber quem chama quem, com que contrato e quantas vezes. |
| **Regulação e cépticos** | Técnico da ARSEG | 5 | 5 | Precisa de nota técnica actuarial, condições gerais em português simples e o produto registado antes de vender. |
| | Jurista de protecção de dados | 5 | 6 | Coordenadas da lavra e número de telefone são dados pessoais: Lei 22/11, consentimento e notificação à APD. |
| | Jornalista económico | 4 | 6 | Lembra a Viva Seguros 2023/24: pagou 192% dos prémios. Pergunta "quem paga se houver dois anos maus seguidos?". |
| | Economista céptico | 4 | 5 | "Mais um piloto financiado por doadores que morre quando o dinheiro acaba." Quer o plano de sustentabilidade. |

O oitavo grupo (operação da campanha) não deu notas; deu a linha do tempo e os incidentes da secção 5.

---

## 3. O que quase todos disseram

1. **A adesão faz-se na cooperativa, com um agente, não na app** (7 grupos em 8). Reunião na aldeia, técnico com tablet que marca a lavra, presidente da cooperativa que confirma o número de telefone. A app e o `*123#` servem depois, para acompanhar.
2. **O dinheiro do prémio não existe em Outubro.** O patrocinador paga primeiro a sua parte e a cooperativa adianta a do agricultor, que devolve na colheita ou em produto. A apólice só fica activa quando o prémio está todo pago.
3. **A confiança vem das pessoas, não do satélite.** Soba, igreja e cooperativa explicam. Mostrar "o seguro teria pago em 2012/13, 2018/19…" com os anos que a aldeia lembra vale mais do que qualquer gráfico.
4. **Explicar antes que, na maior parte dos anos, não há pagamento.** Quem recebe isto por escrito no dia da adesão não se sente enganado. Quem só descobre em Abril sente.
5. **O telemóvel não é de uma pessoa.** É partilhado, troca de SIM e às vezes pertence a um familiar fora da província. O número de pagamento tem de ser validado pela cooperativa, e mudá-lo deixa rasto na auditoria.
6. **Os pagamentos chegam todos ao mesmo tempo.** O agente da carteira móvel em Ondjiva ou Xangongo não tem dinheiro para todos no mesmo dia. É preciso escalonar e avisar os agentes antes.
7. **Voz e língua local.** Mensagens de voz curtas em oshikwanyama e português, além do SMS. Muitas famílias ouvem melhor do que lêem.
8. **A seca é de todos ao mesmo tempo.** Com o actuário, o ressegurador e o jornalista: um ano como 2018/19 custa perto de 9 vezes os prémios do ano. Sem resseguro ou fundo de patrocínio, o produto não aguenta.

---

## 4. Pagamento Antecipado: o desenho validado

**O que funciona** (já está no motor: `evaluateEarlyAdvance`, `RN-95`)
- O antecipado só se paga **quando é matematicamente garantido**. Junta-se a chuva já medida à chuva máxima ainda possível até 31/03 (P95). Se mesmo assim o total fica abaixo de 310 mm, uma parte do pagamento já é certa.
- O valor final em Abril é **o total menos o que já foi antecipado**. **Nunca se pede dinheiro de volta.**
- Cada fase tem um só pagamento por apólice: a chave `(policy_id, window_id, settlement_phase)` impede duplicados.
- Com o P95 actual, o antecipado só fica garantido em meados de Março (2018/19: 34 000 Kz na década de 11 a 20/03; 59 600 Kz no fim). Para chegar em Fevereiro seria preciso um P80 com tecto no valor antecipado (produto v2).

**Regras de comunicação (obrigatórias)**

| Regra | Porquê |
|---|---|
| Nunca prometer valores antes de serem certos. Dizer "já recebeu X Kz; pode receber mais em Abril", nunca "vai receber Y Kz". | Uma promessa falhada destrói a confiança da aldeia toda. |
| Dizer "chuva medida na sua zona", nunca "na sua lavra". | É a verdade do produto e prepara a conversa sobre o risco de base. |
| Valores em Kz inteiros, sem percentagens no ecrã do agricultor. | Percentagens não se percebem; "93 600 Kz" percebe-se. |
| Nada de "sinistro", "evento", "limiar" nem "indicador" (`RN-89`, já validado por `assertPlainLanguage`). | São palavras de seguradora, não de agricultor. |
| SMS com 160 caracteres ou menos, sem acentos (como o USSD já faz), e uma versão de voz. | Telemóveis simples e pouca leitura. |
| Pagar só ao número validado pela cooperativa. Mudar o número exige confirmação e fica na auditoria. | Telemóveis partilhados; evita desvios dentro da família. |
| Antes do pagamento, avisar por SMS e pelo presidente da cooperativa: "o dinheiro chega na semana de X". | Os agentes preparam a caixa e as famílias não fazem fila em vão. |

**Exemplo para o agricultor (2018/19, capital de 100 000 Kz):**
> "Choveu pouco na sua zona. Já recebeu 34 000 Kz no telemóvel. No fim de Março medimos a chuva toda: se continuar a chover pouco, recebe o resto. Não tem de devolver nada."
>
> Final: chuva medida 193,0 mm → 34 000 Kz antecipados (década de 11 a 20/03) + 59 600 Kz no fim = 93 600 Kz.

---

## 5. A campanha: o que vai correr mal

Campanha 2026/27: piloto com 2 000 famílias de 20 a 30 cooperativas em Ombadja e Cuanhama (estimativa).

| Período | O que acontece |
|---|---|
| Agosto e Setembro | Reuniões nas aldeias, formação dos agentes, lista de membros das cooperativas |
| 15/09 a 31/10 | Adesão: marcar a lavra, validar o telefone, pagar o prémio, emitir a apólice |
| 1/12 a 31/03 | Monitorização por década; SMS mensal "chuva na sua zona" |
| 11 a 31 de Março | Pagamento Antecipado, quando se activa |
| 1 a 10 de Abril | Liquidação final, ordens de pagamento e reclamações |

| # | Incidente | Prevenção | Plano B |
|---|---|---|---|
| 1 | Lavras sem coordenadas, ou marcadas com a localização do telemóvel na cooperativa e não na lavra (`RN-02`) | Técnico marca no mapa durante a visita; aviso quando o ponto coincide com a sede da cooperativa | Visita de correcção antes de 31/10; depois dessa data, a apólice não é emitida |
| 2 | Prémio por pagar a 31/10 | Patrocinador paga a parte dele em Setembro; cooperativa adianta a do agricultor | Não se aceita depois de 31/10 (anti-selecção); o agricultor fica para a campanha seguinte |
| 3 | Número de telefone errado, partilhado ou trocado | Validação pela cooperativa e SMS de teste na adesão | O pagamento falhado (3 tentativas, `RN-71`) abre excepção; pagamento por banco ou pela cooperativa com recibo |
| 4 | Dados de chuva atrasados (CHIRPS preliminar, rede INAMET em baixo) | ERA5-Land como confirmação; cache com SHA-256 | Excepção `DADOS_INSUFICIENTES`; avisar que o pagamento atrasa, nunca inventar valores |
| 5 | CHIRPS e ERA5 discordam | Regra de conflito documentada | Excepção `CONFLITO_FONTES`; o operador escolhe uma das evidências e justifica (`RN-82`) |
| 6 | "Choveu pouco na minha lavra e não recebi" | Explicar o risco de base na adesão; pluviómetros comunitários no piloto | Reclamação (`createComplaint`) com Segunda Opinião NDVI; resposta em menos de 15 dias |
| 7 | Os agentes da carteira móvel ficam sem dinheiro | Pagar em lotes de 3 a 4 dias por município; avisar os agentes antes | Levantamento na sede da cooperativa, em dia marcado |
| 8 | Boato de "burla" ou uso político ("é dinheiro do partido") | Soba, igreja e cooperativa na adesão; recibo verificável em `/verificar` | O gestor publica um aviso; a rádio local lê os números da aldeia |
| 9 | Ano normal: ninguém recebe e as famílias desistem na renovação | Explicar por escrito na adesão; SMS em Abril: "este ano choveu bem, a sua lavra esteve protegida" | Renovação com subsídio maior para quem renova |
| 10 | Pico de reclamações em Abril que o operador não consegue tratar | Segunda Opinião ordena por prioridade | Reforço temporário de operadores; prazos publicados |

**Números do piloto (estimativas, capital de 100 000 Kz):**

| | Tarifa 10,62% (calibração CHIRPS v3) | Tarifa 12,9% (publicada hoje) |
|---|---|---|
| Prémio por família | 10 620 Kz | 12 900 Kz |
| Agricultor (40%) | 4 248 Kz | 5 160 Kz |
| Patrocinador (60%) | 6 372 Kz | 7 740 Kz |
| Prémios do piloto (2 000 famílias) | 21,2 M Kz | 25,8 M Kz |
| Pagamento médio esperado por ano (taxa pura 8,17%) | 16,3 M Kz | 16,3 M Kz |
| Ano como 2012/13 (66,72%) | 133,4 M Kz | 133,4 M Kz |
| Ano como 2018/19 (93,6%) | 187,2 M Kz | 187,2 M Kz |

> A decisão entre 10,62% e 12,9% ainda está aberta: ver `docs/Urgente para fechar o projecto.md`, ponto 1. Depois da decisão, usar só um valor em todo o lado.

A parte do agricultor (4 248 a 5 160 Kz) fica abaixo da disposição a pagar mediana do estudo Dalberg (26 100 Kz por ano). Esse estudo **não incluiu o Cunene**, onde a pobreza é de 62%. O problema não é o valor; é **o momento**: em Outubro não há dinheiro.

---

## 6. Negócio

**Mercado (estimativa):**

| Âmbito | Famílias |
|---|---|
| Famílias camponesas no Cunene (campanha 2025/26) | ~169 000 |
| Em cooperativas do FRESAN no Cunene (67 cooperativas) | 8 000 a 15 000 |
| Piloto realista em 2026/27 | 1 000 a 3 000 |
| Ano 3, com Huíla e Namibe e o produto B (excesso de chuva em Benguela) | 20 000 a 50 000 |

- **Quem paga de facto:** nos primeiros anos, o patrocinador (50 a 75% do prémio). O negócio é **B2G e B2D** (governo e doadores) com distribuição B2B2C (cooperativas). A venda directa ao agricultor fica para mais tarde.
- **Custo de adesão (estimativa):** 1 500 a 3 000 Kz por família pela cooperativa (transporte do técnico, dados móveis, tempo). Pelo `*123#` sem visita é perto de zero, mas sem lavra marcada a apólice não sai.
- **Sustentabilidade:** a carteira só é viável com
  1. resseguro de excesso de perda, ou um fundo de reserva do patrocinador para os anos maus;
  2. diversificação geográfica (Huíla, Namibe, Huambo), porque a seca do Cunene não é a mesma do planalto;
  3. o produto B, para equilibrar a carteira (o excesso de chuva no litoral não coincide com a seca do sul).
- **O que torna a NOSSA diferente da Viva Seguros 2023/24:** tarifa calibrada com 44 anos de dados, vendas fechadas antes da época, auditoria em cadeia e pagamento sem peritagem.

---

## 7. As 20 melhores ideias que saíram da simulação

Ordenadas por impacto a dividir por esforço. A coluna "Estado" diz o que já existe neste repositório.

| # | Ideia | Grupos | Estado no projecto |
|---|---|---|---|
| 1 | Adesão pela cooperativa, com agente e lista de membros | 7 | **Existe** (`cooperativeEnroll`); falta o ecrã do agente no terreno |
| 2 | Pagamento Antecipado (hoje em Março; Fevereiro só com P80), com SMS claro | 6 | **Existe** no motor (`RN-95`); rever o texto do SMS com as regras da secção 4 |
| 3 | "O seguro teria pago em…" com os anos que a aldeia lembra | 5 | **Existe** no backtest; levar para a cotação e para o USSD |
| 4 | O patrocinador paga primeiro e a cooperativa adianta a parte do agricultor | 5 | Parcial (divisão patrocinador/agricultor existe); falta o estado "adiantado pela cooperativa" |
| 5 | SMS mensal "chuva medida na sua zona" | 4 | Parcial (`*123#` opção 4 e notificações); falta o envio mensal automático (`sendAlerts` está vazio) |
| 6 | Mensagens de voz em oshikwanyama e português | 4 | **Falta** |
| 7 | Validação do número de pagamento pela cooperativa, com mudança auditada | 4 | Parcial (auditoria existe); falta o fluxo de mudança de número |
| 8 | Pagamento em lotes por município, com aviso prévio aos agentes | 3 | **Falta** (as ordens de pagamento existem, sem escalonamento) |
| 9 | Pluviómetros comunitários num ano de piloto, para medir o risco de base | 3 | **Falta** (pode entrar como fonte de evidência pelo `SourceAdapter`) |
| 10 | Recibo verificável mostrado na reunião da aldeia | 3 | **Existe** (`/verificar`) |
| 11 | Aviso que corrige a localização quando a lavra coincide com a sede da cooperativa | 2 | **Falta** (regra simples sobre `RN-02`) |
| 12 | Apólice como garantia de crédito de insumos, com o banco como beneficiário | 3 | **Falta** (plano de evolução) |
| 13 | Usar a lista e o canal de um programa de transferências sociais | 2 | **Falta** (fica atrás da `PaymentExternalPort`) |
| 14 | Pagamento do prémio por familiar em Luanda (Multicaixa Express) | 2 | **Falta** (canal de pagamento do prémio) |
| 15 | SMS em Abril num ano sem pagamento: "a sua lavra esteve protegida" | 2 | **Falta** (texto e regra de envio) |
| 16 | Painel por município para o patrocinador (kwanzas e famílias) | 3 | Parcial (painel do gestor); falta a vista do patrocinador |
| 17 | Limite de exposição por zona e alerta de carteira em stress | 2 | Parcial (excepção `LIMITE_CARTEIRA`); falta o bloco "Alertas" no painel |
| 18 | Validar CHIRPS e INAMET numa estação do próprio Cunene | 2 | **Falta** (validação actual só na Huíla) |
| 19 | Reclamação pelo `*123#`, não só pela app | 2 | **Falta** (a reclamação existe na API) |
| 20 | Material da campanha: folheto com desenhos, guião da rádio local e da reunião | 4 | **Falta** (fora do código; equipa de pitch) |

---

## 8. Checklist legal e regulatório antes de vender

1. **ARSEG:** registo do produto, nota técnica actuarial e condições gerais e especiais em linguagem simples, antes da primeira venda.
2. **Protecção de dados (Lei 22/11, APD):** consentimento na adesão (também pelo `*123#`), notificação à APD, finalidade limitada ao seguro e prazo de conservação definido. As coordenadas da lavra e o telefone são dados pessoais.
3. **Sem dados reais no protótipo** (condição eliminatória 3): só pessoas fictícias e contas "(Demo)".
4. **Pagamentos:** só através de instituições licenciadas pelo BNA (carteira móvel, banco). A NOSSA e a plataforma nunca guardam dinheiro de terceiros.
5. **Licenças de dados:** INAMET exclusivo para o desafio, sem séries brutas em público. CHIRPS e ERA5 com atribuição (doc 07).
6. **Fiscal:** confirmar com o contabilista o tratamento do IVA e do imposto do selo sobre prémios de seguro agrícola e subsidiados.
7. **Contrato com a cooperativa:** papel de mediador ou agente, o que pode cobrar e quem responde por erros de adesão.
8. **Contrato com o patrocinador:** subsídio, calendário de pagamento e o que acontece num ano mau (fundo de reserva).
9. **Reclamações:** prazo de resposta publicado e registo auditável (já existe a excepção `RECLAMACAO`).
10. **Parecer de advogado angolano** sobre o seguro paramétrico, que paga por índice e não por prejuízo, à luz da lei da actividade seguradora.

---

## 9. O que testar no piloto (hipóteses mensuráveis)

| Hipótese | Medida | Meta |
|---|---|---|
| A cooperativa resolve a adesão | Famílias da lista com apólice activa a 31/10 | ≥ 60% |
| As lavras ficam bem marcadas | Lavras com o ponto a mais de 200 m da sede da cooperativa | ≥ 95% |
| O agricultor percebe o produto | Respondem bem a "recebe se chover pouco na zona, não na lavra" | ≥ 70% |
| O Antecipado chega a tempo | Dias entre a activação e o dinheiro no telemóvel | ≤ 5 dias |
| O Antecipado reduz a venda de gado | Famílias que venderam gado entre Fevereiro e Março, comparando quem recebeu com quem não recebeu | −20 pontos percentuais |
| O risco de base é controlado | Reclamações de seca na lavra sem pagamento, confirmadas pelo pluviómetro comunitário | ≤ 5% das apólices |
| As famílias renovam | Renovação depois de um ano sem pagamento | ≥ 50% |
| A auditoria aguenta | `GET /admin/audit/verify` em todas as etapas | Sempre válida |

O desenho do piloto, o plano de evolução e a generalização para outras províncias estão no `docs/08-plano-evolucao-piloto-e-generalizacao.md`.

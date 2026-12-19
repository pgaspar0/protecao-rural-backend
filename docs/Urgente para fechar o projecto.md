# Protecção Rural: o que falta verificar e mudar

Lista para a equipa de backend e frontend · 18/12/2026

O pitch, os slides e o vídeo de contingência ficam com o responsável do pitch, numa lista à parte. Esta lista é só do que é preciso mudar no sistema e na documentação técnica.

Revimos o projecto contra os critérios oficiais do hackathon: o ciclo de 6 etapas, os 3 utilizadores, as fontes de dados, os 8 critérios com peso e as 6 condições eliminatórias. **O projecto cumpre o essencial.** O backend faz o ciclo completo, o site está online e ligado à API, e há auditoria, documentação e testes.

O que falta é sobretudo **coerência e ensaio**. Há números diferentes entre o sistema e os documentos, o login do cliente não funciona online e a demo ainda não foi ensaiada de ponta a ponta. Um jurado que encontre números diferentes pode considerar o cálculo "não explicável", que é condição eliminatória.

Prioridades:
- **P0:** fazer sem excepção;
- **P1:** sobe pontos nos critérios;
- **P2:** acabamento.

Preencham a coluna "Responsável" e marquem cada tarefa quando estiver feita.

---

## P0: obrigatório

### 1. Decidir a tarifa e pôr tudo igual

O produto publicado online cobra **12,9%**. Confirmado em REPLAY: 4 apólices de 100 000 Kz geraram 51 600 Kz de prémios. A calibração com os 44 anos de dados reais (CHIRPS v3) dá **10,62%**: taxa pura 8,17% + 30% de carregamento. É o valor que está no doc 04 e em `data/ml/params_pilot.json`.

| Tarefa | Onde | Área | Responsável | Feito |
|---|---|---|---|---|
| Fechar com o responsável do pitch qual das duas taxas fica: 10,62% (recomendado, explica-se com os dados) ou 12,9% | — | Backend + pitch | | [ ] |
| Se 10,62%: publicar uma nova versão do Produto A no Estúdio de Produto com essa taxa | Portal do gestor | Backend / Gestor | | [ ] |
| Trocar o valor por omissão `12.9` pelo valor escolhido | `api/src/modules/ussd/ussd.service.ts:94` e `api/src/modules/portfolio/portfolio.service.ts:525` | Backend | | [ ] |
| Confirmar que o simulador da página inicial mostra a mesma taxa | https://protecao-rural.vercel.app (secção "Simular") | Frontend | | [ ] |

### 2. Actualizar os números na documentação

O commit `1ab0997` (migração para CHIRPS v3 real) mudou os resultados. O código e os testes já usam os números novos, mas estes ficheiros ainda têm os antigos: **README.md, docs 01, 02, 06, 09, 12 e TAREFAS-e-rotas.md**.

| Valor | Antigo (apagar) | Novo (usar) |
|---|---|---|
| 2010/11 | 724,0 mm → 0 Kz | 707,4 mm → 0 Kz |
| 2012/13 | 261,4 mm → 38 880 Kz | 226,6 mm → 66 720 Kz |
| 2018/19 | 195,3 mm → 91 760 Kz | 193,0 mm → 93 600 Kz |
| Anos com pagamento | 8 em 44 | 7 em 44 (15,9%) |
| Tarifa | 12,9% · agricultor 5 160 Kz · patrocinador 7 740 Kz | 10,62% · agricultor 4 248 Kz · patrocinador 6 372 Kz *(se for esta a decisão do ponto 1)* |

| Tarefa | Área | Responsável | Feito |
|---|---|---|---|
| Corrigir README e docs 01, 02, 06, 09, 12 e TAREFAS (pesquisar por `724`, `261,4`, `195,3`, `38 880`, `91 760`, `12,9`, `8 em 44`) | Documentação | | [ ] |
| Regenerar os PDFs dos docs 00, 01, 02, 09 e 10, se forem entregues em PDF | Documentação | | [ ] |

### 3. Login do cliente em produção

A palavra-passe de cliente do `.env` local dá "credenciais inválidas" na API online. A do gestor funciona. Em produção, as palavras-passe vêm do Coolify.

| Tarefa | Onde | Área | Responsável | Feito |
|---|---|---|---|---|
| Ir buscar `SERVICE_PASSWORD_CLIENTE` ao Coolify e testar o login da conta de demonstração `ndapandula.demo@rural.nossa.ao` | Coolify + https://protecao-rural.vercel.app/cliente/entrar | Backend / DevOps | | [ ] |
| Confirmar se essa conta já tem uma lavra no Cunene, para a demo não depender de registar uma | Portal do cliente | Frontend cliente | | [ ] |
| Confirmar como a app/web obtém a localização da lavra. A regra RN-02 verifica as coordenadas **da lavra**, não as do telemóvel. Garantir que se pode marcar a lavra no mapa sem estar no Cunene. | App + portal web do cliente | Frontend cliente | | [ ] |

### 4. Ensaiar a demo completa no site online

O júri avalia o ciclo de ponta a ponta. Ensaiar em modo REPLAY e verificar cada etapa. Quando tudo passar, avisar o responsável do pitch: o vídeo de contingência é gravado a partir deste ensaio.

| # | Etapa | Verificar | Responsável | Feito |
|---|---|---|---|---|
| 1 | Simulação | Capital, local, cultura, limite (310 mm), prémio e tabela de indemnização aparecem, com a taxa decidida no ponto 1 | | [ ] |
| 2 | Subscrição | Elegibilidade (fora da região dá erro), pagamento simulado do prémio, apólice digital e PDF | | [ ] |
| 3 | Monitorização | O replay de 2018/19 carrega os dados, compara com os 310 mm e mostra a origem e a evidência | | [ ] |
| 4 | Sinistro | Activação automática: antecipado + final = 93 600 Kz. Repetir a avaliação **não** duplica. | | [ ] |
| 5 | Pagamento | Ordem de pagamento com estado actualizado; SMS na caixa do agricultor; USSD `*123#` funciona | | [ ] |
| 6 | Gestão | O painel mostra apólices, capital exposto, eventos e alertas. A Segunda Opinião abre um caso, o operador decide com justificação e a verificação da auditoria responde "válida". | | [ ] |
| — | Contraste | 2010/11: 707,4 mm → 0 Kz | | [ ] |
| — | Recibo | Verificar um recibo em `/verificar` | | [ ] |
| — | Reset | Fazer reset do REPLAY no fim, para o painel começar limpo no dia | | [ ] |

### 5. Testes

| Tarefa | Como | Área | Responsável | Feito |
|---|---|---|---|---|
| Correr todos os testes e enviar o resultado ao responsável do pitch (número de testes que passam, data, captura de ecrã), para entrar nos slides | `shared`: `npm ci && npm test` · `data`: `pytest data/pipeline/tests/test_pipeline.py -v` · `api`: `npm test` e `DEMO_MODE=true npm run test:e2e` | Backend | | [ ] |

---

## P1: sobe pontos nos critérios

| # | Tarefa | Porquê | Onde | Área | Responsável | Feito |
|---|---|---|---|---|---|---|
| 6 | Mostrar um bloco **"Alertas"** no painel do gestor: dados em falta, pagamento falhado, casos da Segunda Opinião | A etapa 6 pede "painel com apólices, exposição, eventos **e alertas**". Hoje os alertas só aparecem como excepções abertas. | Painel do gestor + `/admin/dashboard` | Frontend gestor / Backend | | [ ] |
| 7 | Implementar ou apagar os crons vazios `checkQuality`, `sendAlerts` e `createPayments` (só escrevem um log) | Parecem código morto numa revisão, e o `sendAlerts` é justamente o dos alertas | `api/src/modules/evaluation/evaluation.service.ts:2150–2175` | Backend | | [ ] |
| 8 | Validar CHIRPS × INAMET numa estação do **Cunene**, ou escrever porque a Huíla (zona R6, a mesma de Cuanhama) serve de referência | A validação actual (r 0,80–0,87) é só na Huíla, e 5 das 6 estações são virtuais | `data/ml/inamet_regional_validation.json`, doc 04 | Dados | | [ ] |
| 9 | Re-exportar o OpenAPI | O `shared/openapi.json` tem 60 rotas; a API online tem 65 | `cd api && npm run openapi:export` | Backend | | [ ] |
| 10 | Confirmar que o repositório do **frontend** tem README, instruções de instalação e lista de componentes e licenças | As eliminatórias 5 e 6 (documentação e licenças) valem para a solução inteira. O inventário actual só cobre o backend. | Repositório do frontend + doc 07 | Frontend | | [ ] |

---

## P2: acabamento

| # | Tarefa | Onde | Área | Responsável | Feito |
|---|---|---|---|---|---|
| 11 | Corrigir o SHA-256 do ficheiro GGPEN: o manifesto diz `2c82…`, as observações dizem `539b…` | `data/cache/manifest.json` vs `data/cache/ggpen_tech_agro_provinces.json` | Dados | | [ ] |
| 12 | Depois do hackathon, mudar a palavra-passe do gestor em produção: é igual à do `.env` local e circulou em fotos | Coolify | DevOps | | [ ] |
| 13 | Confirmar que nenhuma foto ou dado real de agricultores (pasta `cliente/`) aparece no sistema | — | Backend / Frontend | | [ ] |

---

## O que já está bem

Não é preciso mexer nisto:

- Ciclo completo no backend, com testes E2E das 10 demonstrações obrigatórias.
- Site online (Vercel) ligado à API real (Coolify), com as rotas reais de cliente, gestor, operador e auditoria.
- Dados externos verificáveis: CHIRPS v3 e ERA5-Land reais (44 anos), validação INAMET e NDVI GGPEN, com manifesto SHA-256.
- Auditoria em cadeia SHA-256 e recibo público verificável.
- Segurança: JWT, perfis de acesso, argon2, limite de pedidos e nenhum segredo no Git.
- 4 portas de integração com a NOSSA, com adaptadores simulados. A NOSSA não disponibilizou sandbox, por isso esta é a solução certa.
- Plano de evolução (doc 08) e deploy em produção.

Documento de apoio na mesma pasta: `Criterios-e-Avaliacao-Hackathon.md` (avaliação completa contra os critérios oficiais).

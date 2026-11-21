# Caderno Oficial do Desafio — Hackathon NOSSA Seguros 3.ª Edição

> Versão Markdown extraída de `docs/Hackathon Nossa Seguros 3ª Edição.pdf` (13/10/2026).

---

## 1. Propósito e O Desafio

**Como poderá a NOSSA disponibilizar um seguro paramétrico agrícola simples, acessível, transparente e escalável, capaz de calcular o risco e o prémio, emitir uma apólice e pagar automaticamente uma indemnização quando dados independentes confirmarem a ocorrência do evento coberto?**

### Cenário Obrigatório
- **Produto:** seguro agrícola paramétrico contra seca ou excesso de chuva.
- **Cliente:** pequeno ou médio agricultor.
- **Indicador:** precipitação acumulada numa localização e período definidos.
- **Cobertura:** uma cultura, uma região e uma campanha agrícola.
- **Activação:** o valor observado atinge um dos limites definidos na apólice.
- **Indemnização:** valor calculado conforme a severidade do evento, sem avaliação tradicional do prejuízo.

### Utilizadores Obrigatórios
1. **Cliente:** simula, adere, consulta a apólice, acompanha o indicador e recebe notificações.
2. **Gestor da NOSSA:** configura o produto, consulta a carteira, acompanha eventos, excepções e pagamentos.
3. **Operador:** analisa casos que não podem ser decididos automaticamente e regista a decisão.

### Liberdade de Inovação
As equipas podem propor modelos alternativos de preço, experiência do cliente, análise de risco, prevenção de fraude, uso de inteligência artificial e canais de distribuição, desde que cumpram o cenário obrigatório e expliquem os pressupostos, limitações e custos.

---

## 2. O Que a Solução Deve Fazer & 10 Demonstrações Obrigatórias

| Área | Capacidades Obrigatórias |
|---|---|
| Simulação | Identificar cliente, localização, cultura, período de cobertura, capital seguro, indicador, limiar, prémio estimado e indemnização por nível de severidade. |
| Subscrição | Registar cliente, validar elegibilidade, aceitar condições, simular pagamento do prémio, emitir apólice digital e permitir consulta. |
| Monitorização | Consumir dados externos, acompanhar o indicador, comparar valores observados com os limites da apólice e guardar evidências. |
| Sinistro | Gerar automaticamente o evento, calcular a indemnização, evitar duplicações, aprovar ou encaminhar para análise e notificar o cliente. |
| Pagamento | Simular a ordem de pagamento, actualizar o estado e registar todas as operações para auditoria. |
| Gestão | Disponibilizar painel com apólices, exposição, eventos, indemnizações, alertas e indicadores operacionais. |

### As 10 Demonstrações Obrigatórias
1. Registar um cliente fictício e a respectiva localização.
2. Simular cobertura, prémio e possível indemnização.
3. Aceitar as condições e simular o pagamento do prémio.
4. Emitir e consultar uma apólice digital.
5. Receber ou simular um dado climático externo.
6. Demonstrar um cenário sem activação e outro com activação.
7. Calcular automaticamente a indemnização.
8. Simular o pagamento e notificar o cliente.
9. Apresentar o evento, a regra aplicada e a evidência no painel da NOSSA.
10. Demonstrar o tratamento de uma falha de dados ou de um evento duplicado.

---

## 3. Fontes de Dados e Modelo Recomendado

| Finalidade | Fonte / Parceiro | Utilização no Desafio | Prioridade |
|---|---|---|---|
| Dados meteorológicos e validação oficial | **INAMET** | Fonte nacional prioritária para precipitação, temperatura, estações, séries históricas e validação dos limites. | Crítica |
| Observação da Terra e dados geoespaciais | **GGPEN** | Imagens de satélite, mapas de uso e ocupação do solo, índices de vegetação, delimitação de áreas agrícolas e monitorização territorial. | Crítica |
| Modelo nacional combinado | **INAMET e GGPEN** | Combinação de observações terrestres e satélite para definir, confirmar e auditar o evento paramétrico. | Crítica |
| Comparação histórica de precipitação | **CHIRPS** | Fonte complementar para testes históricos, análise de lacunas e comparação com os dados nacionais. | Alta |
| Confirmação internacional | **Copernicus/ECMWF ERA5** | Reanálise climática, testes de consistência e contingência quando as fontes nacionais estiverem incompletas ou indisponíveis. | Alta |

---

## 4. Requisitos Obrigatórios, Dados Externos e Risco de Base

### Requisitos Obrigatórios
- Usar apenas dados fictícios, anónimos ou autorizados; proteger dados em trânsito e armazenamento; autenticação, RBAC e separação entre equipas; logs para auditoria; explicar indicador, limites, pagamento e não-pagamento ao cliente; **sem credenciais no código-fonte**; componentes com licença compatível com a NOSSA; documentar dependências/custos/limitações; configuração de regras sem alteração profunda do código; instruções de instalação e execução.

### Ambiente Técnico da Organização
- Ambiente isolado (sem sistemas produtivos), repositório e regras de entrega, interfaces/exemplos/credenciais de teste, e **4 serviços simulados: autenticação, emissão, notificações e pagamentos**.

### Dados Externos & Risco de Base
- Permitir substituir a fonte principal sem reconstruir a solução; guardar valor, data, localização, fonte e versão do dataset; regras de atraso/indisponibilidade/falta/conflito; **não activar pagamento sem qualidade mínima**; evidência suficiente para reproduzir o cálculo; contingência.
- Medir e explicar o **risco de base** com testes históricos positivos/negativos, casos de pagamento indevido e de perda sem pagamento, medidas de redução (localização, fontes alternativas, severidade) e explicação em linguagem simples.

---

## 5. Critérios de Avaliação e Condições Eliminatórias

| Critério | Peso |
|---|---|
| Adequação ao problema e valor para o cliente | 20% |
| Funcionamento completo do processo | 20% |
| Qualidade do indicador, dados e controlo do risco de base | 15% |
| Produto, preço e sustentabilidade financeira | 15% |
| Segurança, conformidade e auditoria | 10% |
| Capacidade de integração com a NOSSA | 10% |
| Facilidade de utilização | 5% |
| Plano de evolução para produção | 5% |

**8 Condições Eliminatórias:** (1) Protótipo apenas visual ou sem processo ponta a ponta · (2) Ausência de fonte externa verificável · (3) Dados pessoais reais não autorizados · (4) Cálculo não explicável do prémio ou indemnização · (5) Ausência de registos de auditoria · (6) Dependências sem licença clara · (7) Ausência de código-fonte e documentação técnica · (8) Falhas críticas de segurança ou exposição de credenciais.

**12 Entregáveis Obrigatórios:** Aplicação funcional · Código-fonte + histórico · Instruções de instalação/execução · Arquitectura/modelo de dados/interfaces · Regras (simulação, subscrição, prémio, indemnização) · Inventário de fontes · Comparação fonte principal vs confirmação · Resultados de testes (risco de base, falhas, erros) · Plano de continuidade · Lista de componentes/licenças/custos · Plano de evolução · Apresentação final (6 blocos: Problema, Produto, Demonstração, Dados, Tecnologia, Viabilidade), demo ao vivo e vídeo curto de contingência.

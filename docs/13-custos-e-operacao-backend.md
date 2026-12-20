# 13 · Custos e operação do backend

> Âmbito: só o backend (API NestJS, base de dados, pipeline de dados). Os custos do portal web e da app mobile
> (Vercel, Expo, lojas) estão no README do repositório do frontend, que junta tudo num quadro único:
> https://github.com/joissonm1/protecao-rural
>
> Última revisão: 20/12/2026. Coluna «Estado»: **confirmado** = valor da factura ou do contrato; **estimado** =
> preço público do fornecedor, por confirmar; **a confirmar** = ainda sem valor.

## 1. Custos mensais (protótipo do hackathon)

| Item | Para quê | Custo/mês | Estado |
|---|---|---|---|
| VPS Contabo | Corre a API, a base de dados PostgreSQL e o Coolify | 12 USD | confirmado pela equipa |
| Coolify (auto-alojado) | Deploy automático a cada push no `master`, variáveis secretas, reinício | 0 (open source, Apache-2.0) | confirmado |
| Domínio | Hoje usa `sslip.io` (DNS público gratuito a partir do IP) | 0 | confirmado |
| Certificado TLS | Let's Encrypt, renovado pelo Coolify | 0 | confirmado |
| GitHub | Repositório do código | 0 (plano gratuito) | confirmado |
| Resend (e-mail) | Códigos de acesso e avisos por e-mail | 0 no plano gratuito | estimado |
| TelcoSMS (SMS) | Avisos por SMS ao agricultor | Por SMS enviado | a confirmar com o fornecedor |
| API de previsão de chuva da equipa | Chuva esperada até ao fim da época (só informa, RN-85) | Alojada fora deste servidor | a confirmar |
| **Total fixo conhecido** | | **12 USD/mês** | |

## 2. Fontes de dados

| Fonte | Uso | Custo | Licença |
|---|---|---|---|
| INAMET (estações) | Fonte principal de decisão | 0 no hackathon | Uso exclusivo do desafio, proibido redistribuir. As séries diárias não estão no repositório (`data/datasets/README.md`). **Em produção é preciso um acordo com o INAMET.** |
| CHIRPS v3 (UCSB CHC) | Confirmação e preenchimento | 0 | Domínio público / CC BY 4.0 |
| ERA5-Land (Copernicus) | Confirmação (chuva e humidade do solo) | 0 (conta gratuita no CDS) | Licença Copernicus, com atribuição |
| GGPEN Tech-Agro | Segunda opinião (NDVI) | 0 no hackathon | Por acordo |

## 3. Passagem a produção (estimativa por confirmar)

| Item | Porquê | Ordem de grandeza |
|---|---|---|
| Base de dados gerida ou segundo servidor com réplica | Cópias de segurança e recuperação; hoje a base está no mesmo servidor da API | 1 a 3 vezes o custo do VPS actual |
| Cópias de segurança fora do servidor (armazenamento de objectos) | Recuperar a base e a cadeia de auditoria se o servidor falhar | Poucos USD/mês |
| Domínio próprio (ex.: subdomínio da NOSSA) | Confiança do cliente e e-mail com domínio próprio | Custo anual do registo, ou 0 se for da NOSSA |
| SMS em volume | Um aviso mensal por apólice mais os avisos de pagamento | Preço por SMS × apólices × mensagens |
| Acordo de dados com o INAMET | Fonte de decisão do contrato | A negociar |

## 4. Operação

- **Deploy:** um push no `master` dispara o Coolify. O contentor corre `prisma migrate deploy`, depois o seed (só
  `upsert`, pode repetir-se; desliga-se com `SEED_ON_START=false`) e arranca a API.
- **Segredos:** só nas variáveis do Coolify (`JWT_SECRET`, `DATABASE_URL`, `SERVICE_PASSWORD_*`, chaves de e-mail e SMS).
  O repositório só tem `.env.example`.
- **Tarefas automáticas:** `GET /admin/jobs` mostra cada tarefa, a última corrida e a próxima. Cada corrida fica
  na auditoria (`JOB_RUN`).
- **Auditoria:** `GET /admin/audit/verify` confirma a cadeia de hashes. A base de dados recusa alterar ou apagar
  registos.
- **Manutenção de dados:** a limpeza do antigo piloto do Cunene tem um script próprio, com contagem prévia, cópia
  de segurança e registo na auditoria (`api/prisma/scripts/cleanup-cunene.ts`).

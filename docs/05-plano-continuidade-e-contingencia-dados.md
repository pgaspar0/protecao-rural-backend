# 05 — Plano de Continuidade e Contingência para Dados Externos

**Entregável Oficial:** *"Plano de continuidade para indisponibilidade ou alteração do fornecedor de dados"*  
**Hackathon NOSSA Seguros · Protecção Rural · 3.ª Edição** · Versão 1.0 (20/11/2026)

---

## 1. Objectivo

Garantir que nenhuma falha de conectividade, atraso de satélite, descontinuação de versão ou indisponibilidade de um fornecedor externo comprometa:
1. A exactidão matemática das avaliações automáticas (`RN-33`, `RN-50`).
2. A capacidade de operar em ambiente isolado/offline durante o hackathon e no piloto rural (`DE-04`).
3. A transparência auditável sobre que fonte foi usada em cada decisão (`RN-31`, `RN-35`).

---

## 2. Cenários de Falha e Resposta do Sistema

| Cenário de Risco | Regra Aplicável | Comportamento Automático do Sistema | Intervenção Humana (Operador/Gestor) |
|---|---|---|---|
| **Atraso do produto final mensal** | `RN-34` | Calcula `R` provisório com produto preliminar (2 dias pós-pêntada). Se `R` estiver fora da faixa de incerteza `T ± 10%` (`279–341 mm` no Produto A), decide logo sem atrasar o pagamento ao agricultor. Dentro da faixa, coloca em espera até à janela do final (~3–4 semanas). | Visível em `G7` (Fontes) e notifica o cliente em linguagem simples (*"Os dados da sua zona estão a ser confirmados"*). |
| **Falha ou lacuna da Fonte Principal (`CHIRPS v3` / `INAMET`)** | `RN-35` | Segue a cadeia determinística: `FONTE_COMBINADA_NACIONAL` → `CHIRPS_V3_FINAL` → `CHIRPS_V3_PRELIM` → `ERA5_LAND_BIAS_CORRECTED`. **Nunca** usa a mesma fonte como decisão e confirmação simultaneamente. | Se a cadeia cair na fonte de confirmação (ficando sem verificação independente), abre excepção `FONTE_INDISPONIVEL` / `DADOS_INSUFICIENTES` no Operador (`O1`). |
| **Cobertura de dias válidos `< 90%`** | `RN-33` | Bloqueia a liquidação automática (Condição de qualidade mínima não cumprida). | Abre excepção `DADOS_INSUFICIENTES` em `O1`/`O2` com prazo de espera (`RN-81`). |
| **Descontinuação do `CHIRPS v2` após Dez/2026** | `REV-16`, `DE-02` | Os adaptadores são versionados (`datasetVersion`). O sistema já nasce configurado para **CHIRPS v3**, mantendo compatibilidade para comparação histórica com séries v2 mostradas pelo INAMET. | Gestor escolhe a versão activa da fonte em `G7`/configuração sem alteração de código. |
| **Sem Internet no local do evento / Falha de rede rural** | `DE-04` | Todos os conectores lêem automaticamente de `data/cache/` verificado por checksum `SHA-256` em `manifest.json`. | Zero impacto nas 10 demonstrações ou nos testes E2E. |
| **Choque sistémico / Erro massivo de ingestão (`> 30%` carteira em `100%`)** | `RN-54` | Travão de segurança suspende pagamento automático massivo (`LIMITE_CARTEIRA`). | Requer aprovação explícita do Gestor/Operador após confirmar os dados em `G7`. |
| **Mudança de contrato ou queda dos serviços da NOSSA** | Portas `integration` | As 4 portas (`Auth`, `Issuance`, `Notification`, `Payment`) comutam por configuração de ambiente para o adaptador simulado local ou fila de retry (`RN-71`, max 3 tentativas). | Alertas operacionais registados em `AuditLog`. |

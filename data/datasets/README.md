# Datasets de origem (Cuanza Sul e Icolo e Bengo)

Ficheiros originais recebidos para o Hackathon NOSSA Seguros | ITEL (19/12/2026).
**Repositório privado.** As séries do INAMET são de uso exclusivo do Hackathon:
não copiar para repositórios públicos, exemplos públicos, Swagger nem caches públicas.

| Pasta | Conteúdo | Origem |
|---|---|---|
| `cuanza-sul-inamet/` | Precipitação diária (mm) das estações Cela EEAC, Cela Bambuca, Gabela, Mussende (virtual) e Caculo (virtual) | INAMET |
| `culturas-agricolas/` | Mapas de aptidão das culturas (GeoJSON, EPSG:32733 / UTM 33S, campo `SUITABILIT`) | Delimitação das áreas de estudo |
| `wherehouse/` | Agregados anuais e mensais do Cuanza Sul (a coluna do Caculo está errada) | Equipa |
| `icolo-bengo-inamet/` | Precipitação diária (mm) das estações Quiminha (Catete) e Zango, 1991–2025, num só ficheiro, mais agregados anuais e mensais | INAMET (recebido a 20/12/2026) |

Notas:
- `CaculoVS.csv` **não é usada**: sazonalidade invertida, a latitude parece ter perdido o sinal (≈ 10° N). Pedir ao INAMET que reenvie.
- Cela Bambuca não tem 2024 nem 2025.
- A cache que a API usa gera-se a partir destes ficheiros:

```
python -I data/pipeline/build_cuanza_sul.py data/datasets/cuanza-sul-inamet data/datasets/culturas-agricolas
python -I data/pipeline/build_icolo_bengo.py data/datasets/icolo-bengo-inamet data/datasets/culturas-agricolas
cd data/pipeline && python -I build_all.py
```

- Icolo e Bengo: série completa (sem dias em falta) nas duas estações. A média mensal tem dois picos
  (Out–Dez e Mar–Abr) com a «pequena estiagem» em Jan–Fev; o período das cheias é Março–Abril.

---
name: data-pipeline-and-basis-risk
description: >-
  Use this skill when building, modifying, or validating the Python data engine,
  canonical observation caches, SHA-256 manifests, source hierarchy (INAMET,
  CHIRPS, ERA5-Land, GGPEN Tech-Agro), 18-province coverage, or Second Opinion
  basis-risk rules in data/ or api/src/modules/sources/.
---

# Data Pipeline & Basis-Risk Auditor

Use this runbook to guarantee that external climate/satellite data is decoupled, verifiable, offline-capable, and aligned with INAMET and GGPEN Tech-Agro specifications.

## Inspection Checklist

1. **Universal Observation Contract & SHA-256 Manifests (`DE-04`, `RN-31`)**:
   - Verify every file under `data/cache/` is indexed in `data/cache/manifest.json` with `source_code`, `dataset_version`, `raw_file_sha256`, `generated_at_utc`, and `record_count`.
   - Verify daily values obey `RN-32` (`0.0 <= value <= 300.0` mm/day; out-of-range flagged `INVALID`, never silently included in `R`).
   - Verify automatic claim evaluation requires `>= 90%` valid days (`RN-33`).

2. **Source Hierarchy & Conflict Detection (`RN-35`, `RN-36`, `DA-17`)**:
   - Verify decision hierarchy order:
     1. `FONTE_COMBINADA_NACIONAL` (INAMET station anchor `<= 15 km` with `>= 90%` coverage, gap-filled/bias-corrected with CHIRPS v3)
     2. `CHIRPS_V3_FINAL` → `CHIRPS_V3_PRELIM`
     3. `ERA5_LAND_BIAS_CORRECTED`
   - Verify `ERA5_LAND` (or `IMERG`) is strictly used as independent confirmation (`RN-35`: never reuse the same source as both decision and confirmation; CHIRPS/ARC2/TAMSAT are infrared-correlated and cannot confirm each other without documentation).
   - Verify `RN-36` applies climatological bias correction to confirmation before comparing against `T ± δ`, routing conflicts to `CONFLITO_FONTES` (`ExceptionCase`).

3. **National Coverage (18 Provinces / 7 INAMET Zones) & High-Res Pilot**:
   - Verify `data/cache/` covers representative pixels/stations for all **18 Angolan provinces** mapped to INAMET's **7 climate zones (`R1` to `R7`, de Sousa Afonso et al., 2025)** so Produto B creation works live in `G3` for any province.
   - Verify high-resolution pixel/station series exist for **Cuanza Sul (estações INAMET Cela EEAC, Cela Bambuca, Gabela, Mussende — produtos CS-*)** and **Huíla / Benguela (Produto B)**.
   - Verify `data/replay/` contains deterministic dekadal replay files for `2010/11` (normal, `724.0 mm`), `2018/19` (severe drought, `195.3 mm`), and `2023/24` (near threshold / El Niño).

4. **GGPEN Tech-Agro & Second Opinion (`RN-85`, `RN-88`, `RN-94`)**:
   - Verify NDVI classification matches Tech-Agro's official 4-tier scale (Slide 15):
     - `0.66 - 1.00`: `MUITO_SAUDAVEL`
     - `0.33 - 0.66`: `MODERADAMENTE_SAUDAVEL`
     - `0.00 - 0.33`: `ALGUM_TIPO_DE_DEFICIENCIA`
     - `-1.00 - 0.00`: `SEM_ACTIVIDADE_NAO_VEGETAL`
   - Verify `data/ml/second_opinion.json` uses explainable `"k of n indicators in stress"` rules combining `NDVI < 0.33`, `SPI-3 <= -1.0`, `CDD >= 15 days`, `P30 < threshold`, `SoilMoisture anomaly`, and `Relief runoff factor (slopePct)`.
   - Verify Second Opinion **never** alters payout values automatically: it only creates an `ExceptionCase` with reason `SEGUNDA_OPINIAO` and full indicator breakdown.

5. **Data Licensing Isolation**:
   - Confirm no raw INAMET station datasets are placed in public example fixtures or client-exposed downloads without challenge-only attribution.

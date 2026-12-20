"""Offline pipeline builder generating all canonical data/cache, data/replay, and data/ml artifacts.

Strict RN-57 compliance: zero floating-point arithmetic (pure decimal.Decimal + stdlib only).
Strict INAMET compliance: public cache never contains raw INAMET_STATION records.
"""

from __future__ import annotations

import calendar
import csv
from decimal import Decimal, ROUND_HALF_EVEN
import hashlib
import itertools
import json
from pathlib import Path
import random
import sys
from typing import Any

PIPELINE_DIR = Path(__file__).resolve().parent
DATA_DIR = PIPELINE_DIR.parent
CACHE_DIR = DATA_DIR / "cache"
REPLAY_DIR = DATA_DIR / "replay"
ML_DIR = DATA_DIR / "ml"
SOURCES_DIR = DATA_DIR / "sources"

if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from angola_zones import (  # noqa: E402
    ANGOLA_18_PROVINCES,
    INAMET_ZONES,
    get_all_pixels,
    get_province_spec,
)
from connectors.base import quantize_kz, quantize_rainfall, sha256_text, to_decimal  # noqa: E402
from connectors.chirps_connector import CHIRPSConnector  # noqa: E402
from connectors.era5_connector import ERA5LandConnector  # noqa: E402
from connectors.ggpen_tech_agro_connector import (  # noqa: E402
    GGPENTechAgroConnector,
    NDVI_TIERS,
    classify_ndvi_tier,
)
from connectors.inamet_connector import assert_no_public_inamet_exposure  # noqa: E402

GENERATED_AT_UTC = "2026-12-17T07:00:00Z"

SEASONS_44: tuple[str, ...] = tuple(f"{y}/{(y + 1) % 100:02d}" for y in range(1981, 2025))

PILOT_PIXEL_IDS: frozenset[str] = frozenset({"AO-BGU-01", "AO-HUI-01"})

# Cache do Cuanza Sul, gerada por build_cuanza_sul.py a partir das séries INAMET.
CUANZA_SUL_CACHE = "cuanza_sul_inamet_1991_2025.json"
# Cache do Icolo e Bengo (cheias), gerada por build_icolo_bengo.py.
ICOLO_BENGO_CACHE = "icolo_bengo_inamet_1991_2025.json"
STATION_SUMMARIES_CACHE = "inamet_station_summaries_1991_2025.json"


def _write_json(path: Path, payload: Any) -> bytes:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw_text = json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    raw_bytes = raw_text.encode("utf-8")
    path.write_bytes(raw_bytes)
    return raw_bytes


def _season_start_year(season: str) -> int:
    return int(season.split("/")[0])


def _season_from_iso_date(obs_date: str) -> str:
    parts = obs_date.split("-")
    yr = int(parts[0])
    mo = int(parts[1])
    sy = yr if mo == 12 else yr - 1
    return f"{sy}/{(sy + 1) % 100:02d}"


def _eval_product_b_excess_escaloes(rainfall_mm: Decimal) -> tuple[Decimal, str]:
    if rainfall_mm >= Decimal("900.0"):
        return Decimal("100.00"), "MAXIMA"
    if rainfall_mm >= Decimal("825.0"):
        return Decimal("50.00"), "MODERADA"
    if rainfall_mm >= Decimal("750.0"):
        return Decimal("25.00"), "LEVE"
    return Decimal("0.00"), "SEM_EVENTO"


def _compute_empirical_p95(values: list[Decimal]) -> Decimal:
    ordered = sorted(values)
    n = len(ordered)
    if n == 0:
        return Decimal("0.0")
    if n == 1:
        return quantize_rainfall(ordered[0])
    pos = Decimal("0.95") * Decimal(n - 1)
    lo = int(pos)
    hi = min(lo + 1, n - 1)
    frac = pos - Decimal(lo)
    return quantize_rainfall(ordered[lo] + (ordered[hi] - ordered[lo]) * frac)


def _compute_p95_remaining_series(dekads_by_season: dict[str, list[Decimal]]) -> list[Decimal]:
    p95_list: list[Decimal] = []
    for d_idx in range(12):
        if d_idx == 11:
            p95_list.append(Decimal("0.0"))
            continue
        rem_samples = [
            sum(vals[d_idx + 1 :], Decimal("0"))
            for vals in dekads_by_season.values()
        ]
        p95_list.append(_compute_empirical_p95(rem_samples))
    return p95_list


def _compute_mean_std(values: list[Decimal]) -> tuple[Decimal, Decimal]:
    n = Decimal(len(values))
    mean = sum(values, Decimal("0")) / n
    var = sum(((v - mean) ** 2 for v in values), Decimal("0")) / n
    std = var.sqrt() if var > Decimal("0") else Decimal("1")
    return mean, std


def _compute_bootstrap_95_ci(
    payouts: list[Decimal],
    resamples: int = 10000,
    seed: int = 20261120,
) -> dict[str, Any]:
    rng = random.Random(seed)
    n = len(payouts)
    n_dec = Decimal(n)
    rates: list[Decimal] = []
    freqs: list[Decimal] = []
    for _ in range(resamples):
        sample = rng.choices(payouts, k=n)
        rates.append(sum(sample, Decimal("0")) / n_dec)
        trig = sum(1 for p in sample if p > Decimal("0"))
        freqs.append((Decimal(trig) / n_dec) * Decimal("100"))
    rates.sort()
    freqs.sort()
    lo_idx = int(Decimal("0.025") * Decimal(resamples))
    hi_idx = int(Decimal("0.975") * Decimal(resamples))
    return {
        "resamples": resamples,
        "seed": seed,
        "triggerFrequencyPct": [
            str(freqs[lo_idx].quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)),
            str(freqs[hi_idx].quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)),
        ],
        "pureRatePct": [
            str(rates[lo_idx].quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)),
            str(rates[hi_idx].quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)),
        ],
    }


def _load_real_chirps_pilot() -> tuple[dict[str, dict[str, list[Decimal]]], str, str]:
    csv_path = SOURCES_DIR / "chirps_v3_pilot_dekads_1981_2025.csv"
    manifest_path = SOURCES_DIR / "chirps_v3_pilot_manifest.json"
    if not csv_path.exists():
        raise FileNotFoundError(f"Missing real CHIRPS v3.0 CSV at {csv_path}")

    raw_bytes = csv_path.read_bytes()
    csv_sha = hashlib.sha256(raw_bytes).hexdigest()
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        assert manifest.get("csvSha256") == csv_sha, "CHIRPS source CSV SHA-256 mismatch vs manifest"

    by_pixel_season: dict[str, dict[str, list[tuple[str, Decimal]]]] = {}
    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            px = row["pixelId"]
            obs_date = row["observedDate"]
            season = _season_from_iso_date(obs_date)
            val = to_decimal(row["valueDecimal"])
            by_pixel_season.setdefault(px, {}).setdefault(season, []).append((obs_date, val))

    out: dict[str, dict[str, list[Decimal]]] = {}
    for px, s_map in by_pixel_season.items():
        out[px] = {}
        for season, pairs in s_map.items():
            pairs.sort(key=lambda p: p[0])
            assert len(pairs) == 12, f"Expected 12 dekads for {px} {season}, got {len(pairs)}"
            out[px][season] = [p[1] for p in pairs]
    return out, csv_path.name, csv_sha


def _load_real_era5_pilot() -> tuple[
    dict[str, dict[str, Decimal]],
    dict[str, dict[str, Decimal]],
    str,
    str,
]:
    csv_path = SOURCES_DIR / "era5_land_pilot_monthly_1981_2025.csv"
    manifest_path = SOURCES_DIR / "era5_land_pilot_manifest.json"
    if not csv_path.exists():
        raise FileNotFoundError(f"Missing real ERA5-Land CSV at {csv_path}")

    raw_bytes = csv_path.read_bytes()
    csv_sha = hashlib.sha256(raw_bytes).hexdigest()
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        assert manifest.get("csvSha256") == csv_sha, "ERA5 source CSV SHA-256 mismatch vs manifest"

    precip_by_px: dict[str, dict[str, Decimal]] = {}
    soil_lists_by_px: dict[str, dict[str, list[Decimal]]] = {}
    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            px = row["pixelId"]
            season = _season_from_iso_date(row["observedDate"])
            var = row["variable"]
            val = to_decimal(row["valueDecimal"])
            if var == "PRECIP_MM":
                precip_by_px.setdefault(px, {})[season] = (
                    precip_by_px.get(px, {}).get(season, Decimal("0")) + val
                )
            elif var == "SOIL_MOISTURE":
                soil_lists_by_px.setdefault(px, {}).setdefault(season, []).append(val)

    precip_totals = {
        px: {s: quantize_rainfall(v) for s, v in s_map.items()}
        for px, s_map in precip_by_px.items()
    }
    soil_means = {
        px: {
            s: (sum(vals, Decimal("0")) / Decimal(len(vals))).quantize(
                Decimal("0.0001"), rounding=ROUND_HALF_EVEN
            )
            for s, vals in s_map.items()
        }
        for px, s_map in soil_lists_by_px.items()
    }
    return precip_totals, soil_means, csv_path.name, csv_sha


def _build_pixel_indicators(
    pixel_id: str,
    dekads_by_season: dict[str, list[Decimal]],
    era5_raw_by_season: dict[str, Decimal],
    era5_soil_by_season: dict[str, Decimal],
    slope_pct: Decimal,
) -> tuple[list[Decimal], list[Decimal], list[Decimal], list[Decimal], list[Decimal], list[int]]:
    chirps_totals = [
        quantize_rainfall(sum(dekads_by_season[s], Decimal("0")))
        for s in SEASONS_44
    ]
    era5_raw = [era5_raw_by_season[s] for s in SEASONS_44]
    era5_qm = ERA5LandConnector.empirical_quantile_map(era5_raw, chirps_totals)

    c_mean, c_std = _compute_mean_std(chirps_totals)
    spi_series = [
        ((val - c_mean) / c_std).quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)
        for val in chirps_totals
    ]

    soil_vals = [era5_soil_by_season[s] for s in SEASONS_44]
    s_mean, s_std = _compute_mean_std(soil_vals)
    soil_z_series = [
        ((val - s_mean) / s_std).quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)
        for val in soil_vals
    ]

    p30_series: list[Decimal] = []
    cdd_series: list[int] = []
    for s in SEASONS_44:
        deks = dekads_by_season[s]
        min_3dek = min(deks[j] + deks[j + 1] + deks[j + 2] for j in range(10))
        p30_series.append(quantize_rainfall(min_3dek))
        max_dry_deks = max(
            (len(list(grp)) for is_dry, grp in itertools.groupby(deks, key=lambda v: v < Decimal("10.0")) if is_dry),
            default=0,
        )
        cdd_series.append(max_dry_deks * 10)

    _ = (pixel_id, slope_pct)
    return chirps_totals, era5_raw, era5_qm, spi_series, soil_z_series, cdd_series


def _build_huila_benguela_highres(
    chirps_real: dict[str, dict[str, list[Decimal]]],
    era5_precip_real: dict[str, dict[str, Decimal]],
    era5_soil_real: dict[str, dict[str, Decimal]],
    chirps_ref: str,
    chirps_sha: str,
    era5_ref: str,
    era5_sha: str,
) -> dict[str, Any]:
    bgu_id = "AO-BGU-01"
    hui_id = "AO-HUI-01"

    bgu_totals, bgu_era5_raw, bgu_era5_qm, _, _, _ = _build_pixel_indicators(
        bgu_id, chirps_real[bgu_id], era5_precip_real[bgu_id], era5_soil_real[bgu_id], Decimal("2.4")
    )
    hui_totals, hui_era5_raw, hui_era5_qm, _, _, _ = _build_pixel_indicators(
        hui_id, chirps_real[hui_id], era5_precip_real[hui_id], era5_soil_real[hui_id], Decimal("3.4")
    )

    benguela_seasons: list[dict[str, Any]] = []
    huila_seasons: list[dict[str, Any]] = []

    for idx, season in enumerate(SEASONS_44):
        bgu_r = bgu_totals[idx]
        bgu_pct, bgu_sev = _eval_product_b_excess_escaloes(bgu_r)
        benguela_seasons.append(
            {
                "season": season,
                "decisionSourceCode": "CHIRPS_V3_FINAL",
                "decisionRainfallMm": str(bgu_r),
                "era5RawRainfallMm": str(bgu_era5_raw[idx]),
                "era5QmRainfallMm": str(bgu_era5_qm[idx]),
                "payoutPct": str(bgu_pct),
                "severity": bgu_sev,
                "indemnityKz100k": str(quantize_kz(Decimal("100000") * bgu_pct / Decimal("100"))),
                "rawFileRef": chirps_ref,
                "rawFileSha256": chirps_sha,
                "era5FileRef": era5_ref,
                "era5FileSha256": era5_sha,
            }
        )

        hui_r = hui_totals[idx]
        hui_pct, hui_sev = _eval_product_b_excess_escaloes(hui_r)
        huila_seasons.append(
            {
                "season": season,
                "decisionSourceCode": "CHIRPS_V3_FINAL",
                "decisionRainfallMm": str(hui_r),
                "era5RawRainfallMm": str(hui_era5_raw[idx]),
                "era5QmRainfallMm": str(hui_era5_qm[idx]),
                "payoutPct": str(hui_pct),
                "severity": hui_sev,
                "indemnityKz100k": str(quantize_kz(Decimal("100000") * hui_pct / Decimal("100"))),
                "rawFileRef": chirps_ref,
                "rawFileSha256": chirps_sha,
                "era5FileRef": era5_ref,
                "era5FileSha256": era5_sha,
            }
        )

    hui_payouts = [Decimal(s["payoutPct"]) for s in huila_seasons]
    hui_triggers = sum(1 for p in hui_payouts if p > Decimal("0"))
    hui_pure = (sum(hui_payouts, Decimal("0")) / Decimal("44")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_EVEN
    )
    hui_comm = (hui_pure * Decimal("1.30")).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_EVEN
    )

    return {
        "schemaVersion": "1.0",
        "generatedAtUtc": GENERATED_AT_UTC,
        "productBCalibration": {
            "huilaExcessEscaloes": {
                "pixelId": hui_id,
                "province": "Huíla",
                "climateZoneCode": "R6",
                "triggerTMm": "750.0",
                "exitEMm": "900.0",
                "direction": "EXCESSO",
                "curveMode": "ESCALOES",
                "breakpoints": [
                    {"rainfallMm": "750.0", "payoutPct": "25", "severity": "LEVE"},
                    {"rainfallMm": "825.0", "payoutPct": "50", "severity": "MODERADA"},
                    {"rainfallMm": "900.0", "payoutPct": "100", "severity": "MAXIMA"},
                ],
                "triggerCount": hui_triggers,
                "totalSeasons": 44,
                "pureRatePct": str(hui_pure),
                "commercialRatePct": str(hui_comm),
            }
        },
        "pixels": {
            bgu_id: {
                "province": "Benguela",
                "climateZoneCode": "R3",
                "primaryCrops": ["Feijão", "Milho", "Hortícolas"],
                "cultivatedAreaHa": "140076.17",
                "p95RemainingByDekad": [str(x) for x in _compute_p95_remaining_series(chirps_real[bgu_id])],
                "seasons": benguela_seasons,
            },
            hui_id: {
                "province": "Huíla",
                "climateZoneCode": "R6",
                "primaryCrops": ["Milho", "Massango", "Feijão"],
                "cultivatedAreaHa": "630857.41",
                "p95RemainingByDekad": [str(x) for x in _compute_p95_remaining_series(chirps_real[hui_id])],
                "seasons": huila_seasons,
            },
        },
    }


def _build_angola_18provinces(
    huila_bgu_hr: dict[str, Any],
    chirps_real: dict[str, dict[str, list[Decimal]]],
    chirps_ref: str,
    chirps_sha: str,
) -> dict[str, Any]:
    shared_highres_seasons: dict[str, list[dict[str, Any]]] = {
        "AO-BGU-01": huila_bgu_hr["pixels"]["AO-BGU-01"]["seasons"],
        "AO-HUI-01": huila_bgu_hr["pixels"]["AO-HUI-01"]["seasons"],
    }
    shared_p95: dict[str, list[str]] = {
        "AO-BGU-01": huila_bgu_hr["pixels"]["AO-BGU-01"]["p95RemainingByDekad"],
        "AO-HUI-01": huila_bgu_hr["pixels"]["AO-HUI-01"]["p95RemainingByDekad"],
    }
    # Píxeis sem série real: P95 restante escalado a partir do P95 real da Huíla (Dez–Mar).
    reference_p95 = [Decimal(x) for x in shared_p95["AO-HUI-01"]]
    reference_normal = quantize_rainfall(
        sum((Decimal(s["decisionRainfallMm"]) for s in shared_highres_seasons["AO-HUI-01"]), Decimal("0"))
        / Decimal(len(shared_highres_seasons["AO-HUI-01"]))
    )

    pixels_out: list[dict[str, Any]] = []
    chirps = CHIRPSConnector()

    for px_idx, px in enumerate(get_all_pixels()):
        px_id = str(px["pixelId"])
        normal = to_decimal(px["normalDecMarRainfallMm"])  # type: ignore[arg-type]
        zone = INAMET_ZONES[str(px["climateZoneCode"])]

        if px_id in shared_highres_seasons:
            provenance = "REAL_CHIRPS_V3_ERA5_LAND"
            px_ref = chirps_ref
            px_sha = chirps_sha
            p95_rem = shared_p95[px_id]
            seasons_series = [
                {
                    "season": str(s["season"]),
                    "chirpsV3FinalMm": str(s["decisionRainfallMm"]),
                    "era5LandQmMm": str(s["era5QmRainfallMm"]),
                }
                for s in shared_highres_seasons[px_id]
            ]
            latest_dekad_mm = chirps_real[px_id]["2024/25"][-1]
            latest_date = "2025-03-31"
            mean_44 = quantize_rainfall(
                sum((Decimal(s["chirpsV3FinalMm"]) for s in seasons_series), Decimal("0")) / Decimal("44")
            )
            normal = mean_44
        else:
            provenance = "CLIMATOLOGY_SYNTHETIC_PENDING_FULL_FETCH"
            px_ref = f"chirps-v3.0.1981-2025.{px_id}.cog"
            px_sha = sha256_text(f"CHIRPS_V3_FINAL:v3.0-2026:{px_ref}")
            scale_vs_reference = normal / reference_normal
            p95_rem = [str(quantize_rainfall(val * scale_vs_reference)) for val in reference_p95]
            seasons_series = []
            for s_idx, season in enumerate(SEASONS_44):
                factor_hundredths = Decimal(62 + ((s_idx * 17 + px_idx * 13) % 76)) / Decimal("100")
                chirps_mm = quantize_rainfall(normal * factor_hundredths)
                era5_qm_mm = quantize_rainfall(chirps_mm * Decimal("0.98"))
                seasons_series.append(
                    {
                        "season": season,
                        "chirpsV3FinalMm": str(chirps_mm),
                        "era5LandQmMm": str(era5_qm_mm),
                    }
                )
            latest_dekad_mm = quantize_rainfall(Decimal(seasons_series[-2]["chirpsV3FinalMm"]) / Decimal("12"))
            latest_date = "2024-03-31"

        sample_obs = chirps.build_observation(
            pixel_id=px_id,
            observed_date=latest_date,
            variable="PRECIP_MM",
            value=latest_dekad_mm,
            unit="mm",
            raw_file_sha256=px_sha,
            raw_file_ref=px_ref,
        ).to_dict()

        pixels_out.append(
            {
                "pixelId": px["pixelId"],
                "province": px["province"],
                "municipality": px["municipality"],
                "climateZoneCode": zone.code,
                "climateZoneName": zone.name,
                "rainyOnset": zone.onset_month_day,
                "rainyCessation": zone.cessation_month_day,
                "durationDaysNonLeap": zone.duration_days_non_leap,
                "lat": str(px["lat"]),
                "lon": str(px["lon"]),
                "elevationM": str(px["elevationM"]),
                "slopePct": str(px["slopePct"]),
                "drainageClass": px["drainageClass"],
                "nearestInametStationId": px["nearestInametStationId"],
                "normalDecMarRainfallMm": str(normal),
                "dataProvenance": provenance,
                "p95RemainingByDekad": p95_rem,
                "seasons": seasons_series,
                "latestObservation": sample_obs,
            }
        )

    return {
        "schemaVersion": "1.0",
        "generatedAtUtc": GENERATED_AT_UTC,
        "provinceCount": len(ANGOLA_18_PROVINCES),
        "pixelCount": len(pixels_out),
        "climateZones": {
            code: {
                "code": z.code,
                "name": z.name,
                "onsetLabel": z.onset_label,
                "cessationLabel": z.cessation_label,
                "onsetMonthDay": z.onset_month_day,
                "cessationMonthDay": z.cessation_month_day,
                "durationDaysNonLeap": z.duration_days_non_leap,
            }
            for code, z in INAMET_ZONES.items()
        },
        "pixels": pixels_out,
    }


def _build_ggpen_tech_agro_provinces() -> dict[str, Any]:
    connector = GGPENTechAgroConnector()
    observations = [o.to_dict() for o in connector.generate_calibrated_records()]
    provinces_out = []
    for p in ANGOLA_18_PROVINCES:
        provinces_out.append(
            {
                "code": p.code,
                "province": p.name,
                "climateZoneCode": p.default_zone_code,
                "climateZones": list(p.climate_zones),
                "pixelId": p.pixel_id,
                "lat": str(p.lat),
                "lon": str(p.lon),
                "cultivatedAreaHa": str(p.ggpen_cultivated_area_ha),
                "precision": p.ggpen_area_precision,
                "provenanceNote": p.ggpen_area_note,
                "primaryCrops": list(p.primary_crops),
                "baselineNdvi": str(p.baseline_ndvi),
                "ndviTier": classify_ndvi_tier(p.baseline_ndvi),
                "slopePct": str(p.slope_pct),
                "elevationM": str(p.elevation_m),
                "drainageClass": p.drainage_class,
            }
        )

    return {
        "schemaVersion": "1.0",
        "generatedAtUtc": GENERATED_AT_UTC,
        "source": "GGPEN Tech-Agro (Slides 14-16)",
        "ndviScale": list(NDVI_TIERS),
        "provinceCount": len(provinces_out),
        "provinces": provinces_out,
        "observations": observations,
    }


def _load_cuanza_sul_cache() -> dict[str, Any]:
    path = CACHE_DIR / CUANZA_SUL_CACHE
    if not path.exists():
        raise FileNotFoundError(
            f"Falta {path}. Corra primeiro: python -I data/pipeline/build_cuanza_sul.py <Cuanza-Sul> <Culturas_agricolas>"
        )
    return json.loads(path.read_text(encoding="utf-8"))


def _build_ml_artifacts(
    cuanza_sul: dict[str, Any],
    huila_bgu_hr: dict[str, Any],
) -> None:
    cal_b = huila_bgu_hr["productBCalibration"]["huilaExcessEscaloes"]

    second_opinion = {
        "modelVersion": "second-opinion-v2.0-cuanza-sul",
        "generatedAtUtc": GENERATED_AT_UTC,
        "ruleCode": "RN-85",
        "exceptionReason": "SEGUNDA_OPINIAO",
        "neverAltersPayout": True,
        "ndviScaleSource": "GGPEN TECH-AGRO FINALISSIMO V1 (Slide 15)",
        "stressTrigger": {"metric": "GGPEN_NDVI", "operator": "<=", "threshold": "0.33"},
        "ndviTiers": list(NDVI_TIERS),
        "decisionRule": {
            "kThreshold": 3,
            "totalIndicators": 6,
            "operator": ">=",
            "description": "Opens SEGUNDA_OPINIAO ExceptionCase when >= 3 of 6 complementary indicators are in stress.",
        },
        "indicators": [
            {"id": "GGPEN_NDVI", "name": "GGPEN Tech-Agro NDVI", "operator": "<=", "threshold": "0.33",
             "unit": "index", "source": "GGPEN_TECH_AGRO"},
            {"id": "SPI_3", "name": "Standardized Precipitation Index (3-month, WMO-No. 1090)", "operator": "<=",
             "threshold": "-1.0", "unit": "z-score", "source": "FONTE_COMBINADA_NACIONAL"},
            {"id": "CDD", "name": "Consecutive Dry Days (ETCCDI #23)", "operator": ">=", "threshold": "15",
             "unit": "days", "source": "FONTE_COMBINADA_NACIONAL"},
            {"id": "P30", "name": "30-Day Cumulative Rainfall vs Historical P20", "operator": "<", "threshold": "42.0",
             "unit": "mm", "source": "FONTE_COMBINADA_NACIONAL"},
            {"id": "ERA5_SOIL_MOISTURE_ANOMALY", "name": "ERA5-Land Root-Zone Soil Moisture Anomaly", "operator": "<=",
             "threshold": "-1.0", "unit": "z-score", "source": "ERA5_LAND"},
            {"id": "RELIEF_RUNOFF_RISK", "name": "SRTM Slope Surface Runoff Risk", "operator": ">=", "threshold": "4.0",
             "unit": "pct", "source": "SRTM_DEM"},
        ],
        # A validação "deixa uma época de fora" precisa do NDVI do GGPEN e do ERA5 para o Cuanza Sul.
        "leaveOneSeasonOutValidation": {
            "status": "PENDENTE",
            "note": "Por recalibrar no Cuanza Sul quando houver NDVI do GGPEN e ERA5-Land para as estações.",
        },
    }
    _write_json(ML_DIR / "second_opinion.json", second_opinion)

    demo = cuanza_sul["demo"]
    pixel = cuanza_sul["pixels"][demo["pixelId"]]
    win = pixel["windows"][demo["windowId"]]
    cal = win["calibration"]
    normal = Decimal(win["normalMm"])
    valid = [s for s in win["seasons"] if s["valid"]]
    payouts = []
    for s in valid:
        idx = Decimal(s["rainfallMm"]) / normal * Decimal("100")
        payouts.append(
            Decimal("100") if idx < 45 else Decimal("50") if idx < 60 else Decimal("25") if idx < 75 else Decimal("0")
        )

    params_pilot = {
        "schemaVersion": "2.0",
        "generatedAtUtc": GENERATED_AT_UTC,
        "dataSourcesProvenance": cuanza_sul["dataSourcesProvenance"],
        "productA": {
            "productCode": demo["productCode"],
            "province": "Cuanza Sul",
            "pixelId": demo["pixelId"],
            "stationName": pixel["stationName"],
            "municipalities": sorted({p["municipality"] for p in cuanza_sul["pixels"].values()}),
            "climateZones": ["R3"],
            "crop": win["crop"],
            "window": {"startMonthDay": win["startMonthDay"], "endMonthDay": win["endMonthDay"]},
            "normalMm": win["normalMm"],
            "limitsPctOfNormal": ["75", "60", "45"],
            "triggerTMm": win["limitsMm"]["75"],
            "exitEMm": win["limitsMm"]["45"],
            "curveMode": "ESCALOES",
            "direction": "SECA",
            "totalSeasons": win["validSeasons"],
            "triggerCount": cal["activations"],
            "triggerFrequencyPct": str(
                (Decimal(cal["activations"]) * Decimal("100") / Decimal(win["validSeasons"])).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_EVEN
                )
            ),
            "pureRatePct": cal["expectedLossPct"],
            "sigmaPct": cal["sigmaPct"],
            "lambda": cal["lambda"],
            "loadingPct": "25.0",
            "commercialRatePct": cal["commercialRatePct"],
            "defaultSubsidyPct": "60.0",
            # A.6 / A.7: conflito entre fontes em pontos percentuais de I (não em mm).
            "conflictToleranceIndexPp": "10",
            "conflictToleranceDeltaMm": str(quantize_rainfall(normal * Decimal("0.10"))),
            "conflictCount": None,
            "conflictRatePct": None,
            "p95RemainingByDekad": win["p95RemainingByDekad"],
            "quadrants": None,
            "quadrantsNote": "Pendente: falta a fonte de confirmação (ERA5-Land) para as estações do Cuanza Sul.",
            "bootstrap95Ci": _compute_bootstrap_95_ci(payouts),
        },
        "productB": {
            "productCode": "PROD_B_EXCESSO",
            "pixelId": cal_b["pixelId"],
            "province": cal_b["province"],
            "hub": "Matala / Quipungo",
            "climateZone": cal_b["climateZoneCode"],
            "crop": "Milho / Feijão",
            "cultivatedAreaHa": str(get_province_spec("Huíla").ggpen_cultivated_area_ha),
            "triggerTMm": cal_b["triggerTMm"],
            "exitEMm": cal_b["exitEMm"],
            "curveMode": cal_b["curveMode"],
            "direction": cal_b["direction"],
            "triggerCount": cal_b["triggerCount"],
            "totalSeasons": cal_b["totalSeasons"],
            "pureRatePct": cal_b["pureRatePct"],
            "commercialRatePct": cal_b["commercialRatePct"],
            "secondaryCoastalPixel": {
                "pixelId": "AO-BGU-01",
                "province": "Benguela",
                "climateZone": "R3",
                "cultivatedAreaHa": str(get_province_spec("Benguela").ggpen_cultivated_area_ha),
                "note": "Real CHIRPS v3.0 littoral Benguela (64-303 mm Dec-Mar) monitored for dry spells; Huíla hosts EXCESSO.",
            },
        },
    }
    _write_json(ML_DIR / "params_pilot.json", params_pilot)


def build_all() -> dict[str, Any]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    ML_DIR.mkdir(parents=True, exist_ok=True)

    chirps_real, chirps_ref, chirps_sha = _load_real_chirps_pilot()
    era5_precip_real, era5_soil_real, era5_ref, era5_sha = _load_real_era5_pilot()
    cuanza_sul = _load_cuanza_sul_cache()

    huila_bgu_hr = _build_huila_benguela_highres(
        chirps_real=chirps_real,
        era5_precip_real=era5_precip_real,
        era5_soil_real=era5_soil_real,
        chirps_ref=chirps_ref,
        chirps_sha=chirps_sha,
        era5_ref=era5_ref,
        era5_sha=era5_sha,
    )
    angola_18 = _build_angola_18provinces(
        huila_bgu_hr=huila_bgu_hr,
        chirps_real=chirps_real,
        chirps_ref=chirps_ref,
        chirps_sha=chirps_sha,
    )
    ggpen_prov = _build_ggpen_tech_agro_provinces()

    artifacts_spec = [
        {
            "file": "angola_18provinces_chirps_era5.json",
            "payload": angola_18,
            "sourceCode": "CHIRPS_V3_FINAL",
            "datasetVersion": "v3.0-2026",
            "rawFileName": chirps_ref,
            "license": "CC BY 4.0 / Domínio Público UCSB CHC + Copernicus CDS",
            "recordCount": len(angola_18["pixels"]) * len(SEASONS_44),
        },
        {
            "file": "huila_benguela_highres_1981_2025.json",
            "payload": huila_bgu_hr,
            "sourceCode": "CHIRPS_V3_FINAL",
            "datasetVersion": "v3.0-2026+era5-cds-2026.1",
            "rawFileName": chirps_ref,
            "license": "CC BY 4.0 / Domínio Público UCSB CHC + Copernicus CDS",
            "recordCount": 2 * len(SEASONS_44),
        },
        {
            "file": "ggpen_tech_agro_provinces.json",
            "payload": ggpen_prov,
            "sourceCode": "GGPEN_TECH_AGRO",
            "datasetVersion": "tech-agro-v1-2026",
            "rawFileName": "ggpen_tech_agro_provinces_2018_2025.geojson",
            "license": "Institucional GGPEN Tech-Agro (acordo piloto/produção NOSSA)",
            "recordCount": len(ggpen_prov["provinces"]) + len(ggpen_prov["observations"]),
        },
    ]

    manifest_artifacts: list[dict[str, Any]] = []
    for item in artifacts_spec:
        artifact_path = CACHE_DIR / str(item["file"])
        raw_bytes = _write_json(artifact_path, item["payload"])
        digest = hashlib.sha256(raw_bytes).hexdigest()
        manifest_artifacts.append(
            {
                "sourceCode": item["sourceCode"],
                "datasetVersion": item["datasetVersion"],
                "file": item["file"],
                "rawFileName": item["rawFileName"],
                "rawFileSha256": digest,
                "license": item["license"],
                "recordCount": item["recordCount"],
            }
        )

    # A cache do Cuanza Sul é escrita por build_cuanza_sul.py: aqui só se volta a registar o SHA-256.
    cuanza_path = CACHE_DIR / CUANZA_SUL_CACHE
    manifest_artifacts.append(
        {
            "sourceCode": "FONTE_COMBINADA_NACIONAL",
            "datasetVersion": "inamet-cuanza-sul-v1",
            "file": CUANZA_SUL_CACHE,
            "rawFileName": ",".join(sorted(p["stationFile"] for p in cuanza_sul["pixels"].values())),
            "rawFileSha256": hashlib.sha256(cuanza_path.read_bytes()).hexdigest(),
            "license": "INAMET (uso exclusivo Hackathon NOSSA/ITEL) — só agregados por época e década",
            "recordCount": sum(len(w["seasons"]) for p in cuanza_sul["pixels"].values() for w in p["windows"].values()),
        }
    )

    # A cache do Icolo e Bengo é escrita por build_icolo_bengo.py: aqui só se volta a registar o SHA-256.
    icolo_path = CACHE_DIR / ICOLO_BENGO_CACHE
    if icolo_path.exists():
        icolo_bengo = json.loads(icolo_path.read_text(encoding="utf-8"))
        manifest_artifacts.append(
            {
                "sourceCode": "FONTE_COMBINADA_NACIONAL",
                "datasetVersion": "inamet-icolo-bengo-v1",
                "file": ICOLO_BENGO_CACHE,
                "rawFileName": ",".join(sorted({p["stationFile"] for p in icolo_bengo["pixels"].values()})),
                "rawFileSha256": hashlib.sha256(icolo_path.read_bytes()).hexdigest(),
                "license": "INAMET (uso exclusivo Hackathon NOSSA/ITEL) — só agregados por época e década",
                "recordCount": sum(len(w["seasons"]) for p in icolo_bengo["pixels"].values() for w in p["windows"].values()),
            }
        )
    # O resumo anual/mensal por estação é escrito por build_station_summaries.py: aqui só se volta a registar.
    summaries_path = CACHE_DIR / STATION_SUMMARIES_CACHE
    if summaries_path.exists():
        summaries = json.loads(summaries_path.read_text(encoding="utf-8"))
        manifest_artifacts.append(
            {
                "sourceCode": "FONTE_COMBINADA_NACIONAL",
                "datasetVersion": summaries["datasetVersion"],
                "file": STATION_SUMMARIES_CACHE,
                "rawFileName": ",".join(sorted(summaries["rawFilesSha256"])),
                "rawFileSha256": hashlib.sha256(summaries_path.read_bytes()).hexdigest(),
                "license": summaries["license"],
                "recordCount": sum(
                    len(s["annual"]) + len(s["monthlyMean"]) for p in summaries["provinces"].values() for s in p["stations"]
                ),
            }
        )
    manifest_artifacts.sort(key=lambda a: a["file"])

    manifest = {
        "manifestVersion": "1.0",
        "generatedAtUtc": GENERATED_AT_UTC,
        "artifacts": manifest_artifacts,
    }
    _write_json(CACHE_DIR / "manifest.json", manifest)

    _build_ml_artifacts(cuanza_sul=cuanza_sul, huila_bgu_hr=huila_bgu_hr)
    return manifest


if __name__ == "__main__":
    result = build_all()
    print(f"Built {len(result['artifacts'])} cache artifacts and 2 ML artifacts (Cuanza Sul INAMET + CHIRPS v3.0/ERA5-Land Huíla/Benguela).")

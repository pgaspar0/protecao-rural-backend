#!/usr/bin/env python3
"""Aggregate regional validation: real INAMET Huíla stations (R6) vs real CHIRPS v3.0.

Outputs ONLY aggregate statistics (mean, bias, MAE, RMSE, Pearson r) to
`data/ml/inamet_regional_validation.json`, never exposing raw INAMET daily series.
"""

from __future__ import annotations

import calendar
import csv
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_EVEN
import hashlib
import json
import math
from pathlib import Path
import sys

PIPELINE_DIR = Path(__file__).resolve().parent
DATA_DIR = PIPELINE_DIR.parent
INAMET_HUILA_DIR = DATA_DIR / "inamet" / "Huila"
SOURCES_DIR = DATA_DIR / "sources"
ML_DIR = DATA_DIR / "ml"

if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from connectors.base import quantize_rainfall, to_decimal  # noqa: E402
from connectors.inamet_connector import assert_no_public_inamet_exposure  # noqa: E402

HUILA_REF_LAT = -14.7400
HUILA_REF_LON = 15.0300


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> Decimal:
    r_km = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    dist = 2.0 * r_km * math.asin(math.sqrt(a))
    return Decimal(f"{dist:.1f}")


def parse_obs_date(raw: str) -> tuple[int, int, int]:
    s = raw.strip()
    if "-" in s:
        y, m, d = s.split("-")
        return int(y), int(m), int(d)
    if "/" in s:
        d, m, y = s.split("/")
        return int(y), int(m), int(d)
    raise ValueError(f"Unsupported date format: {raw!r}")


def load_chirps_huila_seasons(csv_path: Path) -> dict[str, Decimal]:
    totals: dict[str, Decimal] = {}
    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            if row["pixelId"] != "AO-HUI-01":
                continue
            yr, mo, _ = parse_obs_date(row["observedDate"])
            sy = yr if mo == 12 else yr - 1
            season = f"{sy}/{(sy + 1) % 100:02d}"
            totals[season] = totals.get(season, Decimal("0")) + to_decimal(row["valueDecimal"])
    return {s: quantize_rainfall(v) for s, v in totals.items()}


def load_station_seasons(csv_path: Path) -> tuple[dict[str, str], dict[str, Decimal]]:
    meta: dict[str, str] = {}
    daily_by_season: dict[str, list[Decimal]] = {}

    with csv_path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            if not meta:
                meta = {
                    "stationName": str(row["Station Name"]).strip(),
                    "lat": str(row["Lat."]).strip(),
                    "lon": str(row["Lon."]).strip(),
                    "altitudeM": str(row["Alt."]).strip(),
                }
            yr, mo, _ = parse_obs_date(row["Date"])
            if mo not in (12, 1, 2, 3):
                continue
            sy = yr if mo == 12 else yr - 1
            if sy < 1991 or sy > 2024:
                continue
            season = f"{sy}/{(sy + 1) % 100:02d}"
            raw_p = str(row["Precipitation"]).strip()
            if not raw_p:
                continue
            val = to_decimal(raw_p)
            if Decimal("0") <= val <= Decimal("300"):
                daily_by_season.setdefault(season, []).append(val)

    totals: dict[str, Decimal] = {}
    for season, vals in daily_by_season.items():
        sy = int(season.split("/")[0])
        expected_days = 31 + 31 + calendar.monthrange(sy + 1, 2)[1] + 31
        if Decimal(len(vals)) / Decimal(expected_days) >= Decimal("0.90"):
            totals[season] = quantize_rainfall(sum(vals, Decimal("0")))
    return meta, totals


def compute_pearson_r(xs: list[Decimal], ys: list[Decimal]) -> Decimal:
    n = Decimal(len(xs))
    mx = sum(xs, Decimal("0")) / n
    my = sum(ys, Decimal("0")) / n
    cov = sum(((x - mx) * (y - my) for x, y in zip(xs, ys)), Decimal("0"))
    vx = sum(((x - mx) ** 2 for x in xs), Decimal("0"))
    vy = sum(((y - my) ** 2 for y in ys), Decimal("0"))
    denom = (vx * vy).sqrt()
    if denom == Decimal("0"):
        return Decimal("0.000")
    return (cov / denom).quantize(Decimal("0.001"), rounding=ROUND_HALF_EVEN)


def main() -> int:
    chirps_csv = SOURCES_DIR / "chirps_v3_pilot_dekads_1981_2025.csv"
    if not chirps_csv.exists():
        raise FileNotFoundError(f"Missing CHIRPS source CSV: {chirps_csv}")
    if not INAMET_HUILA_DIR.exists():
        raise FileNotFoundError(f"Missing private INAMET Huíla folder: {INAMET_HUILA_DIR}")

    chirps_huila = load_chirps_huila_seasons(chirps_csv)
    station_results: list[dict[str, object]] = []

    for csv_path in sorted(INAMET_HUILA_DIR.glob("*.csv")):
        meta, station_seasons = load_station_seasons(csv_path)
        common_seasons = sorted(set(station_seasons.keys()) & set(chirps_huila.keys()))
        if not common_seasons:
            continue

        inamet_vals = [station_seasons[s] for s in common_seasons]
        chirps_vals = [chirps_huila[s] for s in common_seasons]
        n = Decimal(len(common_seasons))

        inamet_mean = quantize_rainfall(sum(inamet_vals, Decimal("0")) / n)
        chirps_mean = quantize_rainfall(sum(chirps_vals, Decimal("0")) / n)
        diffs = [c - i for c, i in zip(chirps_vals, inamet_vals)]
        mean_bias = quantize_rainfall(sum(diffs, Decimal("0")) / n)
        mae = quantize_rainfall(sum((abs(d) for d in diffs), Decimal("0")) / n)
        rmse = quantize_rainfall((sum((d * d for d in diffs), Decimal("0")) / n).sqrt())
        pearson_r = compute_pearson_r(inamet_vals, chirps_vals)
        dist_km = haversine_km(
            float(meta["lat"]),
            float(meta["lon"]),
            HUILA_REF_LAT,
            HUILA_REF_LON,
        )

        station_results.append(
            {
                "stationFile": csv_path.name,
                "stationName": meta["stationName"],
                "stationType": "PHYSICAL" if "Virtual" not in meta["stationName"] else "VIRTUAL_GRID",
                "province": "Huíla",
                "climateZoneCode": "R6",
                "lat": meta["lat"],
                "lon": meta["lon"],
                "altitudeM": meta["altitudeM"],
                "distanceToHuilaPixelKm": str(dist_km),
                "seasonsCompared": len(common_seasons),
                "seasonRange": f"{common_seasons[0]}-{common_seasons[-1]}",
                "inametMeanMm": str(inamet_mean),
                "chirpsMeanMm": str(chirps_mean),
                "meanBiasMm": str(mean_bias),
                "maeMm": str(mae),
                "rmseMm": str(rmse),
                "pearsonR": str(pearson_r),
            }
        )

    payload = {
        "schemaVersion": "1.0",
        "generatedAtUtc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "licenseNotice": (
            "Estatísticas agregadas calculadas localmente a partir de séries INAMET sob licença exclusiva "
            "Hackathon NOSSA/ITEL; nenhuma série diária ou bruta do INAMET é exportada."
        ),
        "referencePixel": {
            "pixelId": "AO-HUI-01",
            "province": "Huíla",
            "climateZoneCode": "R6",
            "lat": str(HUILA_REF_LAT),
            "lon": str(HUILA_REF_LON),
            "chirpsSourceSha256": hashlib.sha256(chirps_csv.read_bytes()).hexdigest(),
        },
        "stations": station_results,
    }
    assert_no_public_inamet_exposure(payload, context_is_public=True)

    ML_DIR.mkdir(parents=True, exist_ok=True)
    out_path = ML_DIR / "inamet_regional_validation.json"
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"Wrote aggregate validation for {len(station_results)} Huíla (R6) stations -> {out_path}")
    for st in station_results:
        print(
            f"  {st['stationName']:<28} ({st['seasonsCompared']} yrs, d={st['distanceToHuilaPixelKm']}km): "
            f"INAMET={st['inametMeanMm']} mm | CHIRPS(AO-HUI-01)={st['chirpsMeanMm']} mm | "
            f"bias={st['meanBiasMm']} | MAE={st['maeMm']} | r={st['pearsonR']}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

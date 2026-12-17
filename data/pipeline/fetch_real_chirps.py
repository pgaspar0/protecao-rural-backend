#!/usr/bin/env python3
"""Download real CHIRPS v3.0 Africa dekadal rainfall (1981/82-2024/25) for Angola.

Uses HTTP Range Requests via Node `geotiff` (MIT) against UCSB CHC official GeoTIFFs,
computes real SHA-256 checksums, writes canonical CSV + manifest to `data/raw/chirps/`,
and prints real Product A / Pilot verification metrics using Decimal arithmetic (RN-57).
"""

from __future__ import annotations

import argparse
import calendar
import csv
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_EVEN
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

PIPELINE_DIR = Path(__file__).resolve().parent
DATA_DIR = PIPELINE_DIR.parent
RAW_CHIRPS_DIR = DATA_DIR / "raw" / "chirps"

if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from angola_zones import get_all_19_pixels  # noqa: E402
from connectors.base import quantize_rainfall, to_decimal  # noqa: E402
from connectors.chirps_connector import CHIRPSConnector  # noqa: E402

BASE_URL = "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/dekads/africa/tifs"
LICENSE_NOTE = "Public Domain / CC BY 4.0 — UCSB Climate Hazards Center (CHIRPS v3.0)"
DATASET_VERSION = "v3.0-2026"
START_SEASON_YEAR = 1981
END_SEASON_YEAR = 2024  # 2024/25 ends 2025-03-31 -> 44 seasons

PILOT_PIXEL_IDS: tuple[str, ...] = (
    "AO-CUN-CUANHAMA-01",
    "AO-CUN-OMBADJA-01",
    "AO-BGU-01",
    "AO-HUI-01",
)


def build_44_season_dekads() -> list[dict[str, object]]:
    """Build exact 528 Dec-Mar dekad entries for 1981/82 through 2024/25."""
    dekads: list[dict[str, object]] = []
    for y in range(START_SEASON_YEAR, END_SEASON_YEAR + 1):
        season = f"{y}/{(y + 1) % 100:02d}"
        month_specs = [
            (y, 12),
            (y + 1, 1),
            (y + 1, 2),
            (y + 1, 3),
        ]
        idx_in_season = 0
        for year, month in month_specs:
            last_day = calendar.monthrange(year, month)[1]
            for dek in (1, 2, 3):
                day = 10 if dek == 1 else (20 if dek == 2 else last_day)
                observed_date = f"{year:04d}-{month:02d}-{day:02d}"
                filename = f"chirps-v3.0.{year:04d}.{month:02d}.{dek}.tif"
                url = f"{BASE_URL}/{filename}"
                dekads.append(
                    {
                        "season": season,
                        "dekadIndexInSeason": idx_in_season,
                        "year": year,
                        "month": month,
                        "dekad": dek,
                        "observedDate": observed_date,
                        "filename": filename,
                        "url": url,
                    }
                )
                idx_in_season += 1
    return dekads


def compute_empirical_p95(values: list[Decimal]) -> Decimal:
    """Compute empirical 95th percentile using linear interpolation in Decimal (RN-57)."""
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
    val = ordered[lo] + (ordered[hi] - ordered[lo]) * frac
    return quantize_rainfall(val)


def eval_product_a_payout_pct(r_mm: Decimal) -> Decimal:
    """Exact Product A LINEAR SECA curve: T=310.0, E=185.0."""
    t_val = Decimal("310.0")
    e_val = Decimal("185.0")
    if r_mm >= t_val:
        return Decimal("0")
    if r_mm <= e_val:
        return Decimal("100")
    return ((t_val - r_mm) / (t_val - e_val)) * Decimal("100")


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch real CHIRPS v3.0 Africa dekads for Angola.")
    parser.add_argument(
        "--scope",
        choices=("pilot", "all"),
        default="pilot",
        help="Pixel scope: 'pilot' (4 priority pixels) or 'all' (19 provincial pixels).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=RAW_CHIRPS_DIR,
        help="Destination directory for real CHIRPS v3 CSV and fetch manifest.",
    )
    args = parser.parse_args()

    out_dir: Path = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    pixels_raw = get_all_19_pixels()
    if args.scope == "pilot":
        pixels_raw = [px for px in pixels_raw if str(px["pixelId"]) in PILOT_PIXEL_IDS]

    pixels = [
        {
            "pixelId": str(px["pixelId"]),
            "province": str(px["province"]),
            "lat": str(px["lat"]),
            "lon": str(px["lon"]),
        }
        for px in pixels_raw
    ]
    dekads = build_44_season_dekads()
    assert len(dekads) == 44 * 12, f"Expected 528 dekads, got {len(dekads)}"

    node_script = PIPELINE_DIR / "extract_chirps_v3_range.mjs"
    if not node_script.exists():
        raise FileNotFoundError(f"Missing helper script: {node_script}")

    checkpoint_path = out_dir / f".chirps_v3_checkpoint_{args.scope}.jsonl"

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        cfg_file = tmp_path / "chirps_config.json"
        out_file = tmp_path / "chirps_extracted.json"
        cfg_file.write_text(
            json.dumps({"pixels": pixels, "dekads": dekads}, ensure_ascii=False),
            encoding="utf-8",
        )

        print(
            f"Downloading CHIRPS v3.0 Africa dekads (scope={args.scope}: {len(dekads)} files x {len(pixels)} pixels) via Range Requests...",
            flush=True,
        )
        proc = subprocess.run(
            ["node", str(node_script), str(cfg_file), str(out_file), str(checkpoint_path)],
            cwd=str(PIPELINE_DIR),
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"Node extraction failed with exit code {proc.returncode}")

        extracted = json.loads(out_file.read_text(encoding="utf-8"))

    remote_files = extracted["remoteFiles"]
    raw_rows = extracted["rows"]

    csv_rows: list[dict[str, str]] = []
    neighbor_fallback_pixels: dict[str, int] = {}
    seasonal_dekads: dict[str, dict[str, list[Decimal | None]]] = {
        px["pixelId"]: {} for px in pixels
    }

    for row in raw_rows:
        pixel_id = str(row["pixelId"])
        observed_date = str(row["observedDate"])
        season = str(row["season"])
        dekad_idx = int(row["dekadIndexInSeason"])
        val_str = row["valueStr"]
        used_neighbor = bool(row.get("usedNeighbor", False))

        if used_neighbor:
            neighbor_fallback_pixels[pixel_id] = neighbor_fallback_pixels.get(pixel_id, 0) + 1

        if season not in seasonal_dekads[pixel_id]:
            seasonal_dekads[pixel_id][season] = [None] * 12

        if val_str is None:
            quality_flag = "INVALID"
            stored_val = "-9999.00"
            seasonal_dekads[pixel_id][season][dekad_idx] = None
        else:
            raw_dec = to_decimal(str(val_str))
            if Decimal("-0.0001") < raw_dec < Decimal("0"):
                raw_dec = Decimal("0")
            if raw_dec < Decimal("0"):
                quality_flag = "INVALID"
                stored_val = str(raw_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN))
                seasonal_dekads[pixel_id][season][dekad_idx] = None
            else:
                quality_flag = "VALID"
                stored_val = str(raw_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN))
                seasonal_dekads[pixel_id][season][dekad_idx] = raw_dec

        csv_rows.append(
            {
                "pixelId": pixel_id,
                "observedDate": observed_date,
                "variable": "PRECIP_MM",
                "valueDecimal": stored_val,
                "unit": "mm",
                "qualityFlag": quality_flag,
                "stationId": "",
            }
        )

    csv_rows.sort(key=lambda r: (r["pixelId"], r["observedDate"]))

    if args.scope == "pilot":
        csv_filename = "chirps_v3_pilot_dekads_1981_2025.csv"
        manifest_filename = "chirps_v3_pilot_manifest.json"
    else:
        csv_filename = "chirps_v3_angola_dekads_1981_2025.csv"
        manifest_filename = "chirps_v3_fetch_manifest.json"

    csv_path = out_dir / csv_filename
    with csv_path.open("w", encoding="utf-8", newline="") as fh:
        fieldnames = [
            "pixelId",
            "observedDate",
            "variable",
            "valueDecimal",
            "unit",
            "qualityFlag",
            "stationId",
        ]
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(csv_rows)

    csv_sha256 = hashlib.sha256(csv_path.read_bytes()).hexdigest()

    # Self-verify with CHIRPSConnector.load_from_raw()
    connector = CHIRPSConnector(prelim=False)
    loaded_obs = connector.load_from_raw(csv_path)
    expected_count = len(pixels) * len(dekads)
    assert len(loaded_obs) == expected_count, (
        f"Expected {expected_count} CanonicalObservation rows, got {len(loaded_obs)}"
    )
    assert all(obs.rawFileSha256 == csv_sha256 for obs in loaded_obs), (
        "SHA-256 mismatch inside CHIRPSConnector.load_from_raw()"
    )

    manifest_path = out_dir / manifest_filename
    manifest_payload = {
        "scope": args.scope,
        "sourceCode": "CHIRPS_V3_FINAL",
        "datasetVersion": DATASET_VERSION,
        "sourceUrlBase": BASE_URL,
        "license": LICENSE_NOTE,
        "fetchedAtUtc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "seasonsRange": "1981/82-2024/25",
        "seasonsCount": 44,
        "dekadsCount": len(dekads),
        "pixelsCount": len(pixels),
        "observationsCount": len(csv_rows),
        "csvFile": csv_path.name,
        "csvSha256": csv_sha256,
        "neighborFallbackPixels": neighbor_fallback_pixels,
        "remoteFiles": remote_files,
    }
    manifest_path.write_text(
        json.dumps(manifest_payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    # Compute seasonal totals (RN-57: sum unrounded dekads, round only final R to 0.1 mm ROUND_HALF_EVEN)
    seasonal_totals: dict[str, dict[str, Decimal]] = {}
    for px_id, seasons_map in seasonal_dekads.items():
        seasonal_totals[px_id] = {}
        for season, vals in seasons_map.items():
            valid_vals = [v for v in vals if v is not None]
            if len(valid_vals) == 12:
                seasonal_totals[px_id][season] = quantize_rainfall(sum(valid_vals, Decimal("0")))
            else:
                seasonal_totals[px_id][season] = Decimal("-1.0")

    print("\n=== CHIRPS v3.0 REAL DATA DOWNLOAD COMPLETE ===")
    print(f"Scope      : {args.scope}")
    print(f"CSV file   : {csv_path}")
    print(f"CSV rows   : {len(csv_rows)} ({len(pixels)} pixels x {len(dekads)} dekads)")
    print(f"CSV SHA-256: {csv_sha256}")
    print(f"Manifest   : {manifest_path}")
    if neighbor_fallback_pixels:
        print(f"3x3 coastal fallback used: {neighbor_fallback_pixels}")

    focus_pixels = [
        ("AO-CUN-CUANHAMA-01", "Ondjiva (Cuanhama)"),
        ("AO-CUN-OMBADJA-01", "Ombadja"),
        ("AO-BGU-01", "Benguela"),
        ("AO-HUI-01", "Huíla"),
    ]
    ref_seasons = ["2010/11", "2012/13", "2015/16", "2018/19", "2020/21", "2023/24"]

    print("\n=== Real CHIRPS v3.0 Dec-Mar Seasonal Totals (mm) ===")
    header = f"{'Pixel':<22} | " + " | ".join(f"{s:>7}" for s in ref_seasons)
    print(header)
    print("-" * len(header))
    for px_id, _label in focus_pixels:
        if px_id not in seasonal_totals:
            continue
        vals_str = " | ".join(
            f"{str(seasonal_totals[px_id][s]):>7}" for s in ref_seasons
        )
        print(f"{px_id:<22} | {vals_str}")

    # Product A real calibration diagnostics on Ondjiva (AO-CUN-CUANHAMA-01)
    if "AO-CUN-CUANHAMA-01" in seasonal_totals:
        ondjiva_totals = seasonal_totals["AO-CUN-CUANHAMA-01"]
        trigger_seasons = [
            (s, r) for s, r in sorted(ondjiva_totals.items()) if r < Decimal("310.0")
        ]
        payouts = [eval_product_a_payout_pct(r) for r in ondjiva_totals.values()]
        pure_rate = (sum(payouts, Decimal("0")) / Decimal(len(payouts))).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_EVEN
        )
        commercial_rate = (pure_rate * Decimal("1.30")).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_EVEN
        )
        mean_44 = quantize_rainfall(
            sum(ondjiva_totals.values(), Decimal("0")) / Decimal(len(ondjiva_totals))
        )

        p95_by_dekad: list[str] = []
        ondjiva_dekads = seasonal_dekads["AO-CUN-CUANHAMA-01"]
        for d_idx in range(12):
            if d_idx == 11:
                p95_by_dekad.append("0.0")
                continue
            rem_samples: list[Decimal] = []
            for s_vals in ondjiva_dekads.values():
                rem = [v for v in s_vals[d_idx + 1 :] if v is not None]
                rem_samples.append(sum(rem, Decimal("0")))
            p95_by_dekad.append(str(compute_empirical_p95(rem_samples)))

        print("\n=== Ondjiva (AO-CUN-CUANHAMA-01) Real CHIRPS v3.0 vs Product A (T=310, E=185) ===")
        print(f"44-year mean Dec-Mar : {mean_44} mm")
        print(f"Trigger seasons (<310): {len(trigger_seasons)}/44")
        for s, r in trigger_seasons:
            print(f"  - {s}: {r} mm -> payout {eval_product_a_payout_pct(r).quantize(Decimal('0.01'))}%")
        print(f"Real pureRatePct      : {pure_rate}%")
        print(f"Real commercialRatePct: {commercial_rate}% (x 1.30 loading)")
        print(f"Real P95 remaining D1..D12: {p95_by_dekad}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Extract real ERA5-Land monthly precipitation & soil moisture (1981/82-2024/25) from CDS NetCDF.

Note: Runs standalone with h5py/numpy so `build_all.py` and runtime connectors remain
pure Python stdlib + Decimal (`RN-57` AST zero-float compliance).
"""

from __future__ import annotations

import calendar
import csv
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_EVEN
import hashlib
import json
from pathlib import Path
import tempfile
import zipfile

import h5py
import numpy as np

PIPELINE_DIR = Path(__file__).resolve().parent
DATA_DIR = PIPELINE_DIR.parent
RAW_ERA5_DIR = DATA_DIR / "raw" / "era5"
DEFAULT_ZIP = RAW_ERA5_DIR / "67106e3d419719a69d285ceba5aa6fb9.zip"

PILOT_PIXELS: tuple[tuple[str, str, str], ...] = (
    ("AO-CUN-CUANHAMA-01", "-17.0667", "15.7333"),
    ("AO-CUN-OMBADJA-01", "-16.7478", "14.9708"),
    ("AO-BGU-01", "-12.5763", "13.4055"),
    ("AO-HUI-01", "-14.7400", "15.0300"),
)


def main() -> int:
    zip_path = DEFAULT_ZIP.resolve()
    if not zip_path.exists():
        raise FileNotFoundError(f"Missing ERA5-Land zip archive: {zip_path}")

    zip_bytes = zip_path.read_bytes()
    zip_sha256 = hashlib.sha256(zip_bytes).hexdigest()

    csv_rows: list[dict[str, str]] = []
    missing_months: list[str] = []

    with zipfile.ZipFile(zip_path) as zf:
        nc_members = [n for n in zf.namelist() if n.endswith(".nc")]
        if not nc_members:
            raise RuntimeError(f"No .nc file found inside {zip_path}")
        nc_name = nc_members[0]
        nc_bytes = zf.read(nc_name)
        nc_sha256 = hashlib.sha256(nc_bytes).hexdigest()

        with tempfile.TemporaryDirectory() as tmp_dir:
            nc_path = Path(tmp_dir) / nc_name
            nc_path.write_bytes(nc_bytes)

            with h5py.File(nc_path, "r") as ds:
                lats = ds["latitude"][:]
                lons = ds["longitude"][:]
                times = ds["valid_time"][:] if "valid_time" in ds else ds["time"][:]
                tp = ds["tp"][:]
                swvl1 = ds["swvl1"][:]

                time_index_by_ym: dict[tuple[int, int], int] = {}
                for ti, ts in enumerate(times):
                    dt = datetime.fromtimestamp(int(ts), tz=timezone.utc)
                    time_index_by_ym[(dt.year, dt.month)] = ti

                for px_id, lat_str, lon_str in PILOT_PIXELS:
                    lat = float(lat_str)
                    lon = float(lon_str)
                    li = int(np.argmin(np.abs(lats - lat)))
                    lo = int(np.argmin(np.abs(lons - lon)))

                    for sy in range(1981, 2025):
                        for yr, mo in ((sy, 12), (sy + 1, 1), (sy + 1, 2), (sy + 1, 3)):
                            if (yr, mo) not in time_index_by_ym:
                                missing_months.append(f"{yr:04d}-{mo:02d}")
                                continue
                            ti = time_index_by_ym[(yr, mo)]
                            days = calendar.monthrange(yr, mo)[1]
                            obs_date = f"{yr:04d}-{mo:02d}-{days:02d}"

                            tp_val = float(tp[ti, li, lo])
                            swvl_val = float(swvl1[ti, li, lo])
                            if np.isnan(tp_val) or np.isnan(swvl_val):
                                tp_sub = tp[ti, max(0, li - 1) : li + 2, max(0, lo - 1) : lo + 2]
                                sw_sub = swvl1[ti, max(0, li - 1) : li + 2, max(0, lo - 1) : lo + 2]
                                tp_val = float(np.nanmean(tp_sub))
                                swvl_val = float(np.nanmean(sw_sub))

                            if np.isnan(tp_val) or tp_val < 0.0:
                                precip_str = "-9999.00"
                                precip_flag = "INVALID"
                            else:
                                precip_mm = Decimal(f"{tp_val * 1000.0 * days:.6f}").quantize(
                                    Decimal("0.01"), rounding=ROUND_HALF_EVEN
                                )
                                precip_str = str(precip_mm)
                                precip_flag = "VALID"

                            if np.isnan(swvl_val) or swvl_val < 0.0:
                                soil_str = "-9999.0000"
                                soil_flag = "INVALID"
                            else:
                                soil_dec = Decimal(f"{swvl_val:.6f}").quantize(
                                    Decimal("0.0001"), rounding=ROUND_HALF_EVEN
                                )
                                soil_str = str(soil_dec)
                                soil_flag = "VALID"

                            csv_rows.append(
                                {
                                    "pixelId": px_id,
                                    "observedDate": obs_date,
                                    "variable": "PRECIP_MM",
                                    "valueDecimal": precip_str,
                                    "unit": "mm",
                                    "qualityFlag": precip_flag,
                                    "stationId": "",
                                }
                            )
                            csv_rows.append(
                                {
                                    "pixelId": px_id,
                                    "observedDate": obs_date,
                                    "variable": "SOIL_MOISTURE",
                                    "valueDecimal": soil_str,
                                    "unit": "m3/m3",
                                    "qualityFlag": soil_flag,
                                    "stationId": "",
                                }
                            )

    if missing_months:
        raise RuntimeError(f"Missing months in ERA5-Land NetCDF: {sorted(set(missing_months))}")

    csv_rows.sort(key=lambda r: (r["pixelId"], r["observedDate"], r["variable"]))

    csv_path = RAW_ERA5_DIR / "era5_land_pilot_monthly_1981_2025.csv"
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

    manifest_path = RAW_ERA5_DIR / "era5_land_pilot_manifest.json"
    manifest = {
        "sourceCode": "ERA5_LAND",
        "datasetId": "reanalysis-era5-land-monthly-means",
        "datasetVersion": "era5-land-cds-2026.1",
        "license": "Copernicus CDS License (ECMWF) — attribution required",
        "extractedAtUtc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "zipFile": zip_path.name,
        "zipSha256": zip_sha256,
        "ncFile": nc_name,
        "ncSha256": nc_sha256,
        "csvFile": csv_path.name,
        "csvSha256": csv_sha256,
        "seasonsRange": "1981/82-2024/25",
        "seasonsCount": 44,
        "pixelsCount": len(PILOT_PIXELS),
        "variables": ["PRECIP_MM", "SOIL_MOISTURE"],
        "observationsCount": len(csv_rows),
    }
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    print(f"Extracted {len(csv_rows)} ERA5-Land rows to {csv_path}")
    print(f"ZIP SHA-256: {zip_sha256}")
    print(f"NC  SHA-256: {nc_sha256}")
    print(f"CSV SHA-256: {csv_sha256}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

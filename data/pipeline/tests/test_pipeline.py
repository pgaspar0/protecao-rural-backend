"""Comprehensive pytest suite for M2 Decoupled Python Data Engine.

Covers all 8 test groups:
1. 18 Angolan provinces, 7 INAMET climate zones (R1-R7), Cunene dual municipalities, Slide 16 areas.
2. data/cache/manifest.json camelCase contract & exact SHA-256 verification against disk bytes.
3. RN-32 (0..300 mm/day) & RN-57 (Decimal ROUND_HALF_EVEN/ROUND_DOWN, zero floats) + AST no-float check.
4. INAMET license guard (assert_no_public_inamet_exposure) & FONTE_COMBINADA_NACIONAL (RN-35).
5. Cunene 44-season calibration (8/44 triggers, 436.48% sum, 9.92% pure / 12.9% commercial, RN-36 <= 10%).
6. Huíla/Benguela Product B (EXCESSO/ESCALOES, 720.0 mm -> 50%).
7. All 4 replay CSVs (12 dekads, leap year 2024-02-29, exact totals, RN-95 advance only in 2018_19.csv).
8. ML second_opinion.json + params_pilot.json + build_all idempotency.
"""

from __future__ import annotations

import ast
import csv
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_EVEN
import hashlib
import json
from pathlib import Path
import sys

import pytest

PIPELINE_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = PIPELINE_DIR.parent
CACHE_DIR = DATA_DIR / "cache"
REPLAY_DIR = DATA_DIR / "replay"
ML_DIR = DATA_DIR / "ml"

if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from angola_zones import (  # noqa: E402
    ANGOLA_18_PROVINCES,
    GGPEN_PROVINCE_AREAS,
    INAMET_ZONES,
    get_all_19_pixels,
    resolve_climate_zone,
)
from build_all import build_all  # noqa: E402
from connectors.base import (  # noqa: E402
    CanonicalObservation,
    quantize_kz,
    quantize_rainfall,
    to_decimal,
)
from connectors.chirps_connector import CHIRPSConnector  # noqa: E402
from connectors.era5_connector import ERA5LandConnector  # noqa: E402
from connectors.ggpen_tech_agro_connector import (  # noqa: E402
    GGPENTechAgroConnector,
    classify_ndvi_tier,
)
from connectors.inamet_connector import (  # noqa: E402
    INAMETConnector,
    assert_no_public_inamet_exposure,
)


# ---------------------------------------------------------------------------
# Group 1: 18 Provinces, 7 INAMET Zones (R1-R7), Cunene Dual Municipalities
# ---------------------------------------------------------------------------
def test_angola_18_provinces_and_7_inamet_zones() -> None:
    assert len(INAMET_ZONES) == 7
    assert set(INAMET_ZONES.keys()) == {"R1", "R2", "R3", "R4", "R5", "R6", "R7"}
    assert INAMET_ZONES["R1"].onset_month_day == "09-08"
    assert INAMET_ZONES["R1"].cessation_month_day == "05-31"
    assert INAMET_ZONES["R5"].onset_month_day == "10-07"
    assert INAMET_ZONES["R5"].cessation_month_day == "05-09"
    assert INAMET_ZONES["R6"].onset_month_day == "09-16"
    assert INAMET_ZONES["R6"].cessation_month_day == "05-13"

    assert len(ANGOLA_18_PROVINCES) == 18
    province_names = {p.name for p in ANGOLA_18_PROVINCES}
    assert len(province_names) == 18

    # All 7 zones covered across the 18 provinces
    covered_zones = {z for p in ANGOLA_18_PROVINCES for z in p.climate_zones}
    assert covered_zones == {"R1", "R2", "R3", "R4", "R5", "R6", "R7"}

    # Cunene dual municipality resolution
    assert resolve_climate_zone("Cunene").code == "R6"
    assert resolve_climate_zone("Cunene", "Ombadja").code == "R5"
    assert resolve_climate_zone("Cunene", "Cuanhama").code == "R6"
    assert resolve_climate_zone("Cunene", "Ondjiva").code == "R6"
    assert GGPEN_PROVINCE_AREAS["Cunene"]["climateZoneCode"] == "R6"
    assert resolve_climate_zone("Huíla").code == "R6"
    assert resolve_climate_zone("Benguela").code == "R3"
    assert resolve_climate_zone("Cuando Cubango").code == "R7"
    assert resolve_climate_zone("Kwanza Sul").code == "R3"

    with pytest.raises(ValueError):
        resolve_climate_zone("Atlantis")

    # 19 representative pixels (18 provinces + Cunene dual split)
    pixels = get_all_19_pixels()
    assert len(pixels) == 19
    cunene_pixels = [px for px in pixels if px["province"] == "Cunene"]
    assert {px["climateZoneCode"] for px in cunene_pixels} == {"R5", "R6"}

    # Slide 16 cultivated areas: 14 EXACT, 3 APPROXIMATE_SLIDE_16, Cabinda CALIBRATED_ESTIMATE
    precisions = [v["precision"] for v in GGPEN_PROVINCE_AREAS.values()]
    assert precisions.count("EXACT") == 14
    assert precisions.count("APPROXIMATE_SLIDE_16") == 3
    assert precisions.count("CALIBRATED_ESTIMATE") == 1
    assert GGPEN_PROVINCE_AREAS["Cabinda"]["precision"] == "CALIBRATED_ESTIMATE"
    assert Decimal(GGPEN_PROVINCE_AREAS["Huíla"]["cultivatedAreaHa"]) == Decimal("630857.41")
    assert Decimal(GGPEN_PROVINCE_AREAS["Benguela"]["cultivatedAreaHa"]) == Decimal("140076.17")
    assert Decimal(GGPEN_PROVINCE_AREAS["Cunene"]["cultivatedAreaHa"]) == Decimal("15362.10")


# ---------------------------------------------------------------------------
# Group 2: manifest.json camelCase & SHA-256 Verification
# ---------------------------------------------------------------------------
def test_manifest_camelcase_and_sha256_integrity() -> None:
    manifest_path = CACHE_DIR / "manifest.json"
    assert manifest_path.exists(), "manifest.json must be generated by build_all.py"

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert {"manifestVersion", "generatedAtUtc", "artifacts"} <= set(manifest.keys())

    disk_json_files = {p.name for p in CACHE_DIR.glob("*.json") if p.name != "manifest.json"}
    assert disk_json_files == {
        "angola_18provinces_chirps_era5.json",
        "cunene_highres_1981_2025.json",
        "huila_benguela_highres_1981_2025.json",
        "ggpen_tech_agro_provinces.json",
    }

    indexed_files = {a["file"] for a in manifest["artifacts"]}
    assert indexed_files == disk_json_files

    required_item_keys = {
        "sourceCode",
        "datasetVersion",
        "file",
        "rawFileName",
        "rawFileSha256",
        "license",
        "recordCount",
    }
    for artifact in manifest["artifacts"]:
        assert required_item_keys <= set(artifact.keys())
        artifact_path = CACHE_DIR / artifact["file"]
        actual_sha = hashlib.sha256(artifact_path.read_bytes()).hexdigest()
        assert artifact["rawFileSha256"] == actual_sha
        assert isinstance(artifact["recordCount"], int)
        assert artifact["recordCount"] > 0


# ---------------------------------------------------------------------------
# Group 3: RN-32 & RN-57 Decimal Validation + AST Zero-Float Audit
# ---------------------------------------------------------------------------
def test_rn32_daily_bounds_and_rn57_decimal_precision() -> None:
    connector = CHIRPSConnector()
    dummy_sha = "a" * 64

    obs_zero = connector.build_observation(
        pixel_id="AO-CUN-CUANHAMA-01",
        observed_date="2023-12-01",
        variable="PRECIP_MM",
        value=Decimal("0.0"),
        unit="mm",
        raw_file_sha256=dummy_sha,
    )
    obs_max = connector.build_observation(
        pixel_id="AO-CUN-CUANHAMA-01",
        observed_date="2023-12-02",
        variable="PRECIP_MM",
        value=Decimal("300.0"),
        unit="mm",
        raw_file_sha256=dummy_sha,
    )
    obs_neg = connector.build_observation(
        pixel_id="AO-CUN-CUANHAMA-01",
        observed_date="2023-12-03",
        variable="PRECIP_MM",
        value=Decimal("-0.1"),
        unit="mm",
        raw_file_sha256=dummy_sha,
    )
    obs_spike = connector.build_observation(
        pixel_id="AO-CUN-CUANHAMA-01",
        observed_date="2023-12-04",
        variable="PRECIP_MM",
        value=Decimal("300.1"),
        unit="mm",
        raw_file_sha256=dummy_sha,
    )

    assert obs_zero.qualityFlag == "VALID"
    assert obs_max.qualityFlag == "VALID"
    assert obs_neg.qualityFlag == "INVALID"
    assert obs_spike.qualityFlag == "INVALID"

    # RN-32 excludes INVALID without dropping records; RN-57 ROUND_HALF_EVEN on final R only
    obs_list = [
        connector.build_observation("PX1", f"2023-12-{d:02d}", "PRECIP_MM", Decimal("10.04"), "mm", dummy_sha)
        for d in range(1, 10)
    ] + [
        connector.build_observation("PX1", "2023-12-10", "PRECIP_MM", Decimal("-5.0"), "mm", dummy_sha),
    ]
    # 9 valid days * 10.04 = 90.36 -> ROUND_HALF_EVEN(1 dec) = 90.4 (10.04 rounded early would be 10.0*9=90.0!)
    total_r, valid_days, total_days = connector.compute_window_total(obs_list, expected_days=10)
    assert valid_days == 9
    assert total_days == 10
    assert total_r == Decimal("90.4")

    # RN-33: < 90% valid days raises ValueError
    obs_low_cov = obs_list[:-1] + [
        connector.build_observation("PX1", "2023-12-09", "PRECIP_MM", Decimal("400.0"), "mm", dummy_sha),
    ]
    with pytest.raises(ValueError, match="RN-33"):
        connector.compute_window_total(obs_low_cov, expected_days=10)

    # RN-57 helpers
    assert quantize_rainfall(Decimal("261.45")) == Decimal("261.4")  # half-to-even
    assert quantize_rainfall(Decimal("261.55")) == Decimal("261.6")  # half-to-even
    assert quantize_kz(Decimal("25000.99")) == Decimal("25000")      # ROUND_DOWN

    with pytest.raises(TypeError):
        to_decimal(12.34)  # type: ignore[arg-type]
    with pytest.raises(TypeError):
        to_decimal(True)  # type: ignore[arg-type]
    with pytest.raises(TypeError):
        to_decimal(False)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        to_decimal("NaN")
    with pytest.raises(ValueError):
        to_decimal("Infinity")
    with pytest.raises(ValueError):
        to_decimal(Decimal("NaN"))

    assert connector.validate_value("PRECIP_MM", Decimal("NaN")) == "INVALID"
    assert connector.validate_value("PRECIP_MM", Decimal("Infinity")) == "INVALID"

    # Duplicate-date deduplication in compute_window_total (RN-33)
    dup_low_cov = [
        connector.build_observation("PX1", "2023-12-01", "PRECIP_MM", Decimal("10.0"), "mm", dummy_sha),
        connector.build_observation("PX1", "2023-12-01", "PRECIP_MM", Decimal("10.0"), "mm", dummy_sha),
    ] + [
        connector.build_observation("PX1", f"2023-12-{d:02d}", "PRECIP_MM", Decimal("10.0"), "mm", dummy_sha)
        for d in range(2, 9)
    ]
    with pytest.raises(ValueError, match="RN-33"):
        connector.compute_window_total(dup_low_cov, expected_days=10)

    dup_valid = dup_low_cov + [
        connector.build_observation("PX1", "2023-12-09", "PRECIP_MM", Decimal("10.0"), "mm", dummy_sha),
    ]
    dedup_r, dedup_valid_days, dedup_total_days = connector.compute_window_total(dup_valid, expected_days=10)
    assert dedup_valid_days == 9
    assert dedup_total_days == 10
    assert dedup_r == Decimal("90.0")


def test_load_from_raw_csv_and_json(tmp_path: Path) -> None:
    connector = CHIRPSConnector()

    csv_path = tmp_path / "sample_chirps.csv"
    csv_path.write_text(
        "pixelId,observedDate,variable,valueDecimal,unit,qualityFlag\n"
        "AO-CUN-CUANHAMA-01,2023-12-01,PRECIP_MM,15.5,mm,VALID\n"
        "AO-CUN-CUANHAMA-01,2023-12-02,PRECIP_MM,-1.0,mm,VALID\n"
        "AO-CUN-CUANHAMA-01,2023-12-03,PRECIP_MM,301.0,mm,VALID\n",
        encoding="utf-8",
    )
    csv_sha = hashlib.sha256(csv_path.read_bytes()).hexdigest()
    csv_records = connector.load_from_raw(csv_path)
    assert len(csv_records) == 3
    assert [r.qualityFlag for r in csv_records] == ["VALID", "INVALID", "INVALID"]
    assert all(r.rawFileSha256 == csv_sha for r in csv_records)

    json_path = tmp_path / "sample_chirps.json"
    json_path.write_text(
        json.dumps(
            {
                "observations": [
                    {
                        "pixelId": "AO-CUN-OMBADJA-01",
                        "observedDate": "2023-12-01",
                        "variable": "PRECIP_MM",
                        "valueDecimal": "22.4",
                        "unit": "mm",
                    },
                    {
                        "pixelId": "AO-CUN-OMBADJA-01",
                        "observedDate": "2023-12-02",
                        "variable": "PRECIP_MM",
                        "valueDecimal": "305.0",
                        "unit": "mm",
                    },
                ]
            }
        ),
        encoding="utf-8",
    )
    json_sha = hashlib.sha256(json_path.read_bytes()).hexdigest()
    json_records = connector.fetch(raw_path=json_path)
    assert len(json_records) == 2
    assert [r.qualityFlag for r in json_records] == ["VALID", "INVALID"]
    assert all(r.rawFileSha256 == json_sha for r in json_records)


def test_no_float_calls_in_runtime_pipeline_ast() -> None:
    runtime_files = [
        PIPELINE_DIR / "angola_zones.py",
        PIPELINE_DIR / "build_all.py",
        *(PIPELINE_DIR / "connectors").glob("*.py"),
    ]
    for path in runtime_files:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                assert node.func.id != "float", f"Forbidden float() call in {path}"
            if isinstance(node, ast.Constant) and isinstance(node.value, float):
                raise AssertionError(f"Forbidden float literal {node.value!r} in {path}")


# ---------------------------------------------------------------------------
# Group 4: INAMET License Isolation & FONTE_COMBINADA_NACIONAL (RN-35)
# ---------------------------------------------------------------------------
def test_inamet_license_guard_and_combined_source() -> None:
    inamet = INAMETConnector()
    assert inamet.is_public_export_allowed is False
    assert "Hackathon NOSSA/ITEL" in inamet.license_note
    assert "proibido redistribuir" in inamet.license_note.lower()

    sample_inamet = inamet.generate_calibrated_records(season="2018/19")
    assert len(sample_inamet) > 0
    assert all(isinstance(o, CanonicalObservation) for o in sample_inamet)

    with pytest.raises(PermissionError):
        assert_no_public_inamet_exposure({"public_example": True, "records": [o.to_dict() for o in sample_inamet]})

    with pytest.raises(PermissionError):
        assert_no_public_inamet_exposure([o.to_dict() for o in sample_inamet], context_is_public=True)

    with pytest.raises(PermissionError):
        assert_no_public_inamet_exposure(sample_inamet, context_is_public=True)

    with pytest.raises(PermissionError):
        assert_no_public_inamet_exposure({"public_example": True, "records": sample_inamet})

    with pytest.raises(PermissionError):
        assert_no_public_inamet_exposure(
            {"swagger_example": True, "records": [{"source_code": "INAMET_STATION"}]}
        )

    chirps = CHIRPSConnector()
    chirps_obs = chirps.generate_calibrated_records(pixel_id="AO-CUN-CUANHAMA-01", season="2018/19")
    combined = inamet.build_combined_national_observations(
        inamet_records=sample_inamet,
        chirps_records=chirps_obs,
        distance_km=Decimal("8.5"),
        coverage_pct=Decimal("95.0"),
    )
    assert len(combined) == len(chirps_obs)
    assert all(o.sourceCode == "FONTE_COMBINADA_NACIONAL" for o in combined)

    # RN-57: preserve sub-0.1 precision during bias scaling until final compute_window_total
    dummy_sha = "b" * 64
    inamet_prec = [
        inamet.build_observation("PX1", f"2023-12-{d:02d}", "PRECIP_MM", Decimal("10.04"), "mm", dummy_sha, station_id="INAMET-01")
        for d in range(1, 10)
    ]
    chirps_prec = [
        chirps.build_observation("PX1", f"2023-12-{d:02d}", "PRECIP_MM", Decimal("10.0"), "mm", dummy_sha)
        for d in range(1, 10)
    ]
    combined_prec = inamet.build_combined_national_observations(
        inamet_records=inamet_prec,
        chirps_records=chirps_prec,
        distance_km=Decimal("5.0"),
        coverage_pct=Decimal("100.0"),
    )
    assert Decimal(combined_prec[0].valueDecimal) == Decimal("10.0400")
    prec_total, _, _ = inamet.compute_window_total(combined_prec, expected_days=9)
    assert prec_total == Decimal("90.4")

    with pytest.raises(ValueError, match="RN-35"):
        inamet.build_combined_national_observations(
            inamet_records=sample_inamet,
            chirps_records=chirps_obs,
            distance_km=Decimal("18.0"),
            coverage_pct=Decimal("95.0"),
        )


# ---------------------------------------------------------------------------
# Group 5: Cunene 44-Season Calibration (7/44, 8.17% -> 10.62%, RN-36 <= 10%)
# ---------------------------------------------------------------------------
def test_cunene_44_season_calibration_and_conflict_rate() -> None:
    data = json.loads((CACHE_DIR / "cunene_highres_1981_2025.json").read_text(encoding="utf-8"))
    seasons = data["pixels"]["AO-CUN-CUANHAMA-01"]["seasons"]
    assert len(seasons) == 44
    assert seasons[0]["season"] == "1981/82"
    assert seasons[-1]["season"] == "2024/25"

    by_season = {s["season"]: s for s in seasons}
    assert Decimal(by_season["2010/11"]["decisionRainfallMm"]) == Decimal("707.4")
    assert Decimal(by_season["2012/13"]["decisionRainfallMm"]) == Decimal("226.6")
    assert Decimal(by_season["2018/19"]["decisionRainfallMm"]) == Decimal("193.0")
    assert Decimal(by_season["2023/24"]["decisionRainfallMm"]) == Decimal("445.7")

    # Verify exact Product A curve math on all 44 real CHIRPS v3.0 seasons
    t_mm = Decimal("310.0")
    e_mm = Decimal("185.0")
    span = t_mm - e_mm
    delta_mm = Decimal(data["productACalibration"]["conflictToleranceDeltaMm"])
    era5 = ERA5LandConnector()

    trigger_count = 0
    conflict_count = 0
    payout_sum = Decimal("0")
    for s in seasons:
        r_mm = Decimal(s["decisionRainfallMm"])
        if r_mm <= e_mm:
            pct = Decimal("100.00")
            trigger_count += 1
        elif r_mm < t_mm:
            pct = ((t_mm - r_mm) / span * Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)
            trigger_count += 1
        else:
            pct = Decimal("0.00")

        assert Decimal(s["payoutPct"]) == pct
        payout_sum += pct

        conf_qm = Decimal(s["era5QmRainfallMm"])
        if era5.detect_conflict(r_mm, conf_qm, t_mm, delta_mm, direction="SECA"):
            conflict_count += 1

    assert trigger_count == 7
    pure_rate = (payout_sum / Decimal("44")).quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)
    assert pure_rate == Decimal("8.17")
    commercial_rate = (pure_rate * Decimal("1.30")).quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)
    assert commercial_rate == Decimal("10.62")

    # Reference Kz payouts (ROUND_DOWN)
    assert (Decimal("100000") * Decimal(by_season["2010/11"]["payoutPct"]) / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_DOWN) == Decimal("0")
    assert (Decimal("100000") * Decimal(by_season["2012/13"]["payoutPct"]) / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_DOWN) == Decimal("66720")
    assert (Decimal("100000") * Decimal(by_season["2018/19"]["payoutPct"]) / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_DOWN) == Decimal("93600")

    # RN-36 conflict rate <= 10%
    conflict_rate = Decimal(conflict_count) / Decimal("44")
    assert conflict_rate <= Decimal("0.10")


def test_era5_detect_conflict_boundary_and_chirps_ombadja_consistency() -> None:
    era5 = ERA5LandConnector()
    # SECA at exact R == T (310.0 mm -> 0% payout, does NOT trigger)
    assert era5.detect_conflict(Decimal("310.0"), Decimal("280.0"), Decimal("310.0"), Decimal("25.0"), "SECA") is True
    assert era5.detect_conflict(Decimal("310.0"), Decimal("340.0"), Decimal("310.0"), Decimal("25.0"), "SECA") is False

    # EXCESSO ESCALOES vs LINEAR at exact R == T
    assert era5.detect_conflict(Decimal("600.0"), Decimal("570.0"), Decimal("600.0"), Decimal("25.0"), "EXCESSO", curve_mode="ESCALOES") is True
    assert era5.detect_conflict(Decimal("600.0"), Decimal("570.0"), Decimal("600.0"), Decimal("25.0"), "EXCESSO", curve_mode="LINEAR") is False
    assert era5.detect_conflict(Decimal("600.0"), Decimal("630.0"), Decimal("600.0"), Decimal("25.0"), "EXCESSO", curve_mode="LINEAR") is True

    # CHIRPSConnector Ombadja consistency with build_all.py (real CHIRPS v3.0)
    chirps = CHIRPSConnector()
    omb_2018, _, _ = chirps.compute_window_total(
        chirps.generate_calibrated_records(pixel_id="AO-CUN-OMBADJA-01", season="2018/19")
    )
    omb_2023, _, _ = chirps.compute_window_total(
        chirps.generate_calibrated_records(pixel_id="AO-CUN-OMBADJA-01", season="2023/24")
    )
    assert omb_2018 == Decimal("215.5")
    assert omb_2023 == Decimal("433.0")


# ---------------------------------------------------------------------------
# Group 6: Huíla & Benguela Product B (EXCESSO / ESCALOES on real Huíla)
# ---------------------------------------------------------------------------
def test_huila_benguela_product_b_calibration() -> None:
    data = json.loads((CACHE_DIR / "huila_benguela_highres_1981_2025.json").read_text(encoding="utf-8"))
    benguela = data["pixels"]["AO-BGU-01"]["seasons"]
    huila = data["pixels"]["AO-HUI-01"]["seasons"]
    assert len(benguela) == 44
    assert len(huila) == 44

    # Check Huíla EXCESSO ESCALOES (750->25%, 825->50%, 900->100%)
    cal = data["productBCalibration"]["huilaExcessEscaloes"]
    assert cal["triggerTMm"] == "750.0"
    assert cal["exitEMm"] == "900.0"
    assert cal["pureRatePct"] == "11.36"
    assert cal["commercialRatePct"] == "14.77"

    triggers = [s for s in huila if Decimal(s["payoutPct"]) > Decimal("0")]
    assert len(triggers) == 11
    assert any(Decimal(s["decisionRainfallMm"]) >= Decimal("900.0") and Decimal(s["payoutPct"]) == Decimal("100.00") for s in triggers)


# ---------------------------------------------------------------------------
# Group 7: Dekadal Replay CSVs & RN-95 Early Guaranteed Payout
# ---------------------------------------------------------------------------
def test_replay_csvs_leap_year_totals_and_rn95() -> None:
    expected_totals = {
        "2010_11.csv": Decimal("707.4"),
        "2012_13.csv": Decimal("226.6"),
        "2018_19.csv": Decimal("193.0"),
        "2023_24.csv": Decimal("445.7"),
    }
    expected_headers = [
        "season",
        "dekad_key",
        "dekad_start",
        "dekad_end",
        "rainfall_mm",
        "accumulated_mm",
        "p95_remaining_mm",
        "ndvi",
        "spi_3",
        "cdd",
    ]
    params = json.loads((ML_DIR / "params_pilot.json").read_text(encoding="utf-8"))
    shared_p95 = [Decimal(x) for x in params["productA"]["p95RemainingByDekad"]]
    assert len(shared_p95) == 12

    for fname, expected_sum in expected_totals.items():
        path = REPLAY_DIR / fname
        assert path.exists(), f"Missing replay CSV {fname}"
        with path.open("r", encoding="utf-8", newline="") as fh:
            reader = csv.DictReader(fh)
            assert reader.fieldnames == expected_headers
            rows = list(reader)

        assert len(rows) == 12
        running_raw = Decimal("0")
        early_triggers = []
        for idx, row in enumerate(rows):
            rain = Decimal(row["rainfall_mm"])
            accum = Decimal(row["accumulated_mm"])
            p95 = Decimal(row["p95_remaining_mm"])
            running_raw = running_raw + rain
            running = quantize_rainfall(running_raw)
            assert accum == running
            assert p95 == shared_p95[idx]
            if idx >= 2 and (accum + p95) < Decimal("310.0") and idx < 11:
                early_triggers.append(row["dekad_key"])

        assert quantize_rainfall(running_raw) == expected_sum

        if fname == "2023_24.csv":
            feb_d3 = [r for r in rows if r["dekad_key"] == "2024-02-D3"][0]
            assert feb_d3["dekad_end"] == "2024-02-29"
        if fname == "2018_19.csv":
            assert "2019-03-D2" in early_triggers
            assert early_triggers[0] == "2019-03-D2"
        elif fname == "2012_13.csv":
            assert early_triggers == ["2013-03-D2"]
        else:
            assert early_triggers == []


# ---------------------------------------------------------------------------
# Group 8: ML Second Opinion, Tech-Agro NDVI Tiers & Idempotency
# ---------------------------------------------------------------------------
def test_ml_second_opinion_and_build_idempotency() -> None:
    so = json.loads((ML_DIR / "second_opinion.json").read_text(encoding="utf-8"))
    assert so["neverAltersPayout"] is True
    assert so["exceptionReason"] == "SEGUNDA_OPINIAO"
    assert so["decisionRule"]["kThreshold"] == 3
    assert so["decisionRule"]["totalIndicators"] == 6
    assert len(so["ndviTiers"]) == 4
    tier_codes = {t["code"] for t in so["ndviTiers"]}
    assert tier_codes == {
        "MUITO_SAUDAVEL",
        "MODERADAMENTE_SAUDAVEL",
        "ALGUM_TIPO_DE_DEFICIENCIA",
        "SEM_ACTIVIDADE_NAO_VEGETAL",
    }

    # Connector NDVI tier classification boundary tests
    assert classify_ndvi_tier(Decimal("0.66")) == "MUITO_SAUDAVEL"
    assert classify_ndvi_tier(Decimal("0.50")) == "MODERADAMENTE_SAUDAVEL"
    assert classify_ndvi_tier(Decimal("0.33")) == "ALGUM_TIPO_DE_DEFICIENCIA"
    assert classify_ndvi_tier(Decimal("0.01")) == "ALGUM_TIPO_DE_DEFICIENCIA"
    assert classify_ndvi_tier(Decimal("0.00")) == "SEM_ACTIVIDADE_NAO_VEGETAL"
    assert classify_ndvi_tier(Decimal("-0.50")) == "SEM_ACTIVIDADE_NAO_VEGETAL"
    with pytest.raises(ValueError):
        classify_ndvi_tier(Decimal("NaN"))

    assert so["leaveOneSeasonOutValidation"]["precision"] == "0.73"
    assert so["leaveOneSeasonOutValidation"]["recall"] == "0.73"

    ggpen = GGPENTechAgroConnector()
    assert len(ggpen.generate_calibrated_records()) == 18

    # Verify national 18-province cache & GGPEN province cache contents
    angola_cache = json.loads((CACHE_DIR / "angola_18provinces_chirps_era5.json").read_text(encoding="utf-8"))
    assert angola_cache["provinceCount"] == 18
    assert angola_cache["pixelCount"] == 19
    assert len(angola_cache["climateZones"]) == 7
    assert all(len(px["seasons"]) == 44 and len(px["p95RemainingByDekad"]) == 12 for px in angola_cache["pixels"])
    assert all(px["latestObservation"]["qualityFlag"] == "VALID" for px in angola_cache["pixels"])

    # Cross-artifact consistency for shared high-res pixels
    cunene_hr = json.loads((CACHE_DIR / "cunene_highres_1981_2025.json").read_text(encoding="utf-8"))
    huila_bgu_hr = json.loads((CACHE_DIR / "huila_benguela_highres_1981_2025.json").read_text(encoding="utf-8"))
    angola_by_px = {px["pixelId"]: px for px in angola_cache["pixels"]}

    cuanhama_nat = {s["season"]: s["chirpsV3FinalMm"] for s in angola_by_px["AO-CUN-CUANHAMA-01"]["seasons"]}
    cuanhama_hr = {s["season"]: s["decisionRainfallMm"] for s in cunene_hr["pixels"]["AO-CUN-CUANHAMA-01"]["seasons"]}
    assert cuanhama_nat == cuanhama_hr
    assert cuanhama_nat["2018/19"] == "193.0"
    assert cuanhama_nat["2023/24"] == "445.7"

    ombadja_nat = {s["season"]: s["chirpsV3FinalMm"] for s in angola_by_px["AO-CUN-OMBADJA-01"]["seasons"]}
    ombadja_hr = {s["season"]: s["decisionRainfallMm"] for s in cunene_hr["pixels"]["AO-CUN-OMBADJA-01"]["seasons"]}
    assert ombadja_nat == ombadja_hr

    bgu_nat = {s["season"]: s["chirpsV3FinalMm"] for s in angola_by_px["AO-BGU-01"]["seasons"]}
    bgu_hr = {s["season"]: s["decisionRainfallMm"] for s in huila_bgu_hr["pixels"]["AO-BGU-01"]["seasons"]}
    assert bgu_nat == bgu_hr

    hui_nat = {s["season"]: s["chirpsV3FinalMm"] for s in angola_by_px["AO-HUI-01"]["seasons"]}
    hui_hr = {s["season"]: s["decisionRainfallMm"] for s in huila_bgu_hr["pixels"]["AO-HUI-01"]["seasons"]}
    assert hui_nat == hui_hr

    ggpen_cache = json.loads((CACHE_DIR / "ggpen_tech_agro_provinces.json").read_text(encoding="utf-8"))
    assert ggpen_cache["provinceCount"] == 18
    assert len(ggpen_cache["observations"]) == 18
    cun_ggpen = [p for p in ggpen_cache["provinces"] if p["code"] == "CUN"][0]
    assert cun_ggpen["pixelId"] == "AO-CUN-CUANHAMA-01"
    assert cun_ggpen["climateZoneCode"] == "R6"

    # Params pilot quadrants
    params = json.loads((ML_DIR / "params_pilot.json").read_text(encoding="utf-8"))
    q = params["productA"]["quadrants"]
    assert q["Q1"] + q["Q2"] + q["Q3"] + q["Q4"] == 44

    # Idempotency check
    before = json.loads((CACHE_DIR / "manifest.json").read_text(encoding="utf-8"))
    build_all()
    after = json.loads((CACHE_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert before == after

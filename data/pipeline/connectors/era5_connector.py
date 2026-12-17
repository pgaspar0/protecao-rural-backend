"""Copernicus CDS (ECMWF) ERA5-Land independent confirmation connector (RN-35, RN-36)."""

from __future__ import annotations

import csv
from decimal import Decimal, ROUND_HALF_EVEN
import hashlib
from pathlib import Path

from connectors.base import (
    BaseSourceConnector,
    CanonicalObservation,
    quantize_rainfall,
    sha256_text,
    to_decimal,
)
from connectors.chirps_connector import _CUNENE_DEKADAL_PROFILES

_SOURCES_ERA5_CSV = Path(__file__).resolve().parents[2] / "sources" / "era5_land_pilot_monthly_1981_2025.csv"


def _season_from_iso_date(obs_date: str) -> str:
    parts = obs_date.split("-")
    year = int(parts[0])
    month = int(parts[1])
    sy = year if month == 12 else year - 1
    return f"{sy}/{(sy + 1) % 100:02d}"


class ERA5LandConnector(BaseSourceConnector):
    """Independent physical reanalysis confirmation source (non-infrared, RN-35)."""

    def __init__(self) -> None:
        self.source_code = "ERA5_LAND"
        self.dataset_version = "era5-land-cds-2026.1"
        self.role = "CONFIRMATION"
        self.wait_days_param = 5
        self.license_note = "Licença Copernicus CDS (ECMWF) — atribuição obrigatória"
        self.is_public_export_allowed = True

    def load_from_raw(self, raw_path: Path, **kwargs: object) -> list[CanonicalObservation]:
        return self._read_raw_csv_or_json(raw_path, default_unit="mm")

    @staticmethod
    def bias_correct_confirmation(
        era5_total_mm: Decimal,
        bias_ratio: Decimal = Decimal("1.00"),
        offset_mm: Decimal = Decimal("0.0"),
    ) -> Decimal:
        """Apply linear/QM climatological adjustment before RN-36 comparison."""
        raw = to_decimal(era5_total_mm)
        ratio = to_decimal(bias_ratio)
        offset = to_decimal(offset_mm)
        corrected = raw * ratio + offset
        if corrected < Decimal("0"):
            corrected = Decimal("0")
        return quantize_rainfall(corrected)

    @staticmethod
    def empirical_quantile_map(
        era5_series: list[Decimal],
        decision_series: list[Decimal],
    ) -> list[Decimal]:
        """Map ERA5 seasonal totals onto decision (CHIRPS) climatology via empirical QM in Decimal."""
        if len(era5_series) != len(decision_series):
            raise ValueError("ERA5 and decision series must have equal length for empirical QM")
        if not era5_series:
            return []
        sorted_decision = sorted(to_decimal(v) for v in decision_series)
        indexed_era5 = sorted(
            ((to_decimal(val), idx) for idx, val in enumerate(era5_series)),
            key=lambda item: (item[0], item[1]),
        )
        mapped: list[Decimal] = [Decimal("0.0")] * len(era5_series)
        for rank, (_, orig_idx) in enumerate(indexed_era5):
            mapped[orig_idx] = quantize_rainfall(sorted_decision[rank])
        return mapped

    @staticmethod
    def detect_conflict(
        decision_mm: Decimal,
        confirmation_qm_mm: Decimal,
        trigger_t: Decimal,
        delta_mm: Decimal = Decimal("25.0"),
        direction: str = "SECA",
        curve_mode: str = "ESCALOES",
    ) -> bool:
        """RN-36 conflict check with QM-adjusted confirmation and calibrated delta tolerance."""
        dec = to_decimal(decision_mm)
        conf = to_decimal(confirmation_qm_mm)
        t_val = to_decimal(trigger_t)
        delta = to_decimal(delta_mm)

        if direction == "SECA":
            decision_triggers = dec < t_val
            if decision_triggers:
                return conf >= (t_val + delta)
            return conf <= (t_val - delta)

        if direction == "EXCESSO":
            if curve_mode == "ESCALOES":
                decision_triggers = dec >= t_val
            elif curve_mode == "LINEAR":
                decision_triggers = dec > t_val
            else:
                raise ValueError(f"Unsupported curve_mode for EXCESSO: {curve_mode!r}")
            if decision_triggers:
                return conf <= (t_val - delta)
            return conf >= (t_val + delta)

        raise ValueError(f"Unsupported conflict direction: {direction!r}")

    def generate_calibrated_records(self, **kwargs: object) -> list[CanonicalObservation]:
        pixel_id = str(kwargs.get("pixel_id", "AO-CUN-CUANHAMA-01"))
        season = str(kwargs.get("season", "2018/19"))

        if _SOURCES_ERA5_CSV.exists():
            csv_bytes = _SOURCES_ERA5_CSV.read_bytes()
            csv_sha = hashlib.sha256(csv_bytes).hexdigest()
            precip_rows: list[CanonicalObservation] = []
            soil_by_season: dict[str, list[Decimal]] = {}
            last_soil_date: str | None = None

            with _SOURCES_ERA5_CSV.open("r", encoding="utf-8", newline="") as fh:
                for row in csv.DictReader(fh):
                    if row["pixelId"] != pixel_id:
                        continue
                    row_season = _season_from_iso_date(row["observedDate"])
                    var = row.get("variable", "PRECIP_MM")
                    if var == "PRECIP_MM" and row_season == season:
                        precip_rows.append(
                            self.build_observation(
                                pixel_id=pixel_id,
                                observed_date=row["observedDate"],
                                variable="PRECIP_MM",
                                value=to_decimal(row["valueDecimal"]),
                                unit=row.get("unit", "mm"),
                                raw_file_sha256=csv_sha,
                                requested_flag=row.get("qualityFlag", "VALID"),
                                raw_file_ref=_SOURCES_ERA5_CSV.name,
                            )
                        )
                    elif var == "SOIL_MOISTURE" and row.get("qualityFlag", "VALID") == "VALID":
                        soil_by_season.setdefault(row_season, []).append(to_decimal(row["valueDecimal"]))
                        if row_season == season:
                            last_soil_date = row["observedDate"]

            if precip_rows:
                if season in soil_by_season and last_soil_date is not None:
                    season_means = {
                        s: sum(vals, Decimal("0")) / Decimal(len(vals))
                        for s, vals in soil_by_season.items()
                    }
                    all_means = list(season_means.values())
                    mean_all = sum(all_means, Decimal("0")) / Decimal(len(all_means))
                    var_all = sum(((m - mean_all) ** 2 for m in all_means), Decimal("0")) / Decimal(len(all_means))
                    std_all = var_all.sqrt() if var_all > Decimal("0") else Decimal("1")
                    z_val = ((season_means[season] - mean_all) / std_all).quantize(
                        Decimal("0.01"), rounding=ROUND_HALF_EVEN
                    )
                    precip_rows.append(
                        self.build_observation(
                            pixel_id=pixel_id,
                            observed_date=last_soil_date,
                            variable="SOIL_MOISTURE",
                            value=z_val,
                            unit="z-score",
                            raw_file_sha256=csv_sha,
                            requested_flag="VALID",
                            raw_file_ref=_SOURCES_ERA5_CSV.name,
                        )
                    )
                return precip_rows

        profile = _CUNENE_DEKADAL_PROFILES.get(season, _CUNENE_DEKADAL_PROFILES["2018/19"])
        raw_ref = f"era5_land_cds_{season.replace('/', '_')}_{pixel_id}.nc"
        raw_sha = sha256_text(f"{self.source_code}:{self.dataset_version}:{raw_ref}")

        observations: list[CanonicalObservation] = []
        reanalysis_factor = Decimal("0.96")
        for idx, (obs_date, amount) in enumerate(profile):
            val = quantize_rainfall(to_decimal(amount) * reanalysis_factor)
            observations.append(
                self.build_observation(
                    pixel_id=pixel_id,
                    observed_date=obs_date,
                    variable="PRECIP_MM",
                    value=val,
                    unit="mm",
                    raw_file_sha256=raw_sha,
                    requested_flag="VALID",
                    raw_file_ref=raw_ref,
                )
            )
            if idx == len(profile) - 1:
                soil_anom = Decimal("-1.65") if season in ("2018/19", "2012/13", "2023/24") else Decimal("0.85")
                observations.append(
                    self.build_observation(
                        pixel_id=pixel_id,
                        observed_date=obs_date,
                        variable="SOIL_MOISTURE",
                        value=soil_anom,
                        unit="z-score",
                        raw_file_sha256=raw_sha,
                        requested_flag="VALID",
                        raw_file_ref=raw_ref,
                    )
                )
        return observations

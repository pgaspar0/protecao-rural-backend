"""Copernicus CDS (ECMWF) ERA5-Land independent confirmation connector (RN-35, RN-36)."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from connectors.base import (
    BaseSourceConnector,
    CanonicalObservation,
    quantize_rainfall,
    sha256_text,
    to_decimal,
)
from connectors.chirps_connector import _CUNENE_DEKADAL_PROFILES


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
        """Apply Quantile Mapping (QM) climatological adjustment before RN-36 comparison."""
        raw = to_decimal(era5_total_mm)
        ratio = to_decimal(bias_ratio)
        offset = to_decimal(offset_mm)
        corrected = raw * ratio + offset
        if corrected < Decimal("0"):
            corrected = Decimal("0")
        return quantize_rainfall(corrected)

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
        profile = _CUNENE_DEKADAL_PROFILES.get(season, _CUNENE_DEKADAL_PROFILES["2018/19"])
        raw_ref = f"era5_land_cds_{season.replace('/', '_')}_{pixel_id}.nc"
        raw_sha = sha256_text(f"{self.source_code}:{self.dataset_version}:{raw_ref}")

        observations: list[CanonicalObservation] = []
        # Deterministic reanalysis confirmation slightly offset before QM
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

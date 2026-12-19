"""INAMET Ground Station Anchor & FONTE_COMBINADA_NACIONAL builder (RN-35).

License restriction (AGENTS.md §2.8 / docs/07):
INAMET station series are challenge-exclusive ("NOSSA/ITEL") and MUST NEVER be
redistributed in public examples or Swagger fixtures.
"""

from __future__ import annotations

from dataclasses import asdict, is_dataclass
from decimal import Decimal, ROUND_HALF_EVEN
from pathlib import Path
from typing import Any

from connectors.base import (
    BaseSourceConnector,
    CanonicalObservation,
    sha256_text,
    to_decimal,
)
from connectors.chirps_connector import _FALLBACK_DEKADAL_PROFILES


def assert_no_public_inamet_exposure(payload: Any, context_is_public: bool = False) -> None:
    """Reject any attempt to export raw INAMET_STATION records in public examples/fixtures."""

    def _contains_inamet_station(node: Any) -> bool:
        if is_dataclass(node) and not isinstance(node, type):
            node = asdict(node)
        if isinstance(node, dict):
            if node.get("sourceCode") == "INAMET_STATION" or node.get("source_code") == "INAMET_STATION":
                return True
            return any(_contains_inamet_station(v) for v in node.values())
        if isinstance(node, (list, tuple)):
            return any(_contains_inamet_station(item) for item in node)
        return False

    def _scan(node: Any, inherited_public: bool) -> None:
        if is_dataclass(node) and not isinstance(node, type):
            node = asdict(node)
        if isinstance(node, dict):
            is_public_flag = inherited_public or bool(
                node.get("public_example")
                or node.get("swagger_example")
                or node.get("publicExport")
                or node.get("isPublic")
            )
            if is_public_flag and _contains_inamet_station(node):
                raise PermissionError(
                    "Condição Eliminatória / RN-35: Raw INAMET_STATION data cannot be "
                    "exported in public examples or Swagger fixtures."
                )
            for value in node.values():
                _scan(value, is_public_flag)
        elif isinstance(node, (list, tuple)):
            for item in node:
                _scan(item, inherited_public)

    _scan(payload, context_is_public)


class INAMETConnector(BaseSourceConnector):
    """Connector for INAMET ground stations (anchor) and combined national source."""

    def __init__(self) -> None:
        self.source_code = "INAMET_STATION"
        self.dataset_version = "inamet-1990-2025-v1"
        self.role = "ANCHOR"
        self.wait_days_param = 2
        self.license_note = (
            "Uso exclusivo para o Hackathon NOSSA/ITEL — repositório privado, "
            "proibido redistribuir em exemplos públicos"
        )
        self.is_public_export_allowed = False

    def load_from_raw(self, raw_path: Path, **kwargs: object) -> list[CanonicalObservation]:
        return self._read_raw_csv_or_json(raw_path, default_unit="mm")

    def generate_calibrated_records(self, **kwargs: object) -> list[CanonicalObservation]:
        pixel_id = str(kwargs.get("pixel_id", "AO-CSU-CELA-EEAC"))
        station_id = str(kwargs.get("station_id", "INAMET-CELA-EEAC"))
        season = str(kwargs.get("season", "2018/19"))
        profile = _FALLBACK_DEKADAL_PROFILES.get(season, _FALLBACK_DEKADAL_PROFILES["2018/19"])

        raw_ref = f"private://inamet/restricted/{station_id}_{season.replace('/', '_')}.csv"
        raw_sha = sha256_text(f"{self.source_code}:{self.dataset_version}:{raw_ref}")

        observations: list[CanonicalObservation] = []
        for obs_date, amount in profile:
            observations.append(
                self.build_observation(
                    pixel_id=pixel_id,
                    station_id=station_id,
                    observed_date=obs_date,
                    variable="PRECIP_MM",
                    value=to_decimal(amount),
                    unit="mm",
                    raw_file_sha256=raw_sha,
                    requested_flag="VALID",
                    raw_file_ref=raw_ref,
                )
            )
        return observations

    def build_combined_national_observations(
        self,
        inamet_records: list[CanonicalObservation],
        chirps_records: list[CanonicalObservation],
        distance_km: Decimal,
        coverage_pct: Decimal,
    ) -> list[CanonicalObservation]:
        """RN-35: Build FONTE_COMBINADA_NACIONAL if INAMET anchor <= 15 km and coverage >= 90%."""
        dist = to_decimal(distance_km)
        cov = to_decimal(coverage_pct)
        if dist > Decimal("15") or cov < Decimal("90"):
            raise ValueError(
                f"RN-35 fallback required: INAMET anchor distance ({dist} km) > 15 km "
                f"or coverage ({cov}%) < 90%."
            )
        if not inamet_records or not chirps_records:
            raise ValueError("RN-35: Both inamet_records and chirps_records are required")

        inamet_sum = sum(
            (to_decimal(r.valueDecimal) for r in inamet_records if r.qualityFlag == "VALID"),
            Decimal("0"),
        )
        chirps_sum = sum(
            (to_decimal(r.valueDecimal) for r in chirps_records if r.qualityFlag == "VALID"),
            Decimal("0"),
        )
        bias_ratio = (inamet_sum / chirps_sum) if chirps_sum > Decimal("0") else Decimal("1")
        station_id = inamet_records[0].stationId or "INAMET-CELA-EEAC"
        raw_sha = sha256_text(f"FONTE_COMBINADA_NACIONAL:{station_id}:{chirps_records[0].rawFileSha256}")

        combined: list[CanonicalObservation] = []
        for ch in chirps_records:
            corrected = (to_decimal(ch.valueDecimal) * bias_ratio).quantize(
                Decimal("0.0001"), rounding=ROUND_HALF_EVEN
            )
            combined.append(
                self.build_observation(
                    pixel_id=ch.pixelId,
                    station_id=station_id,
                    observed_date=ch.observedDate,
                    variable="PRECIP_MM",
                    value=corrected,
                    unit="mm",
                    raw_file_sha256=raw_sha,
                    requested_flag=ch.qualityFlag,
                    raw_file_ref=f"combined://{station_id}+{ch.rawFileRef or 'chirps_v3'}",
                    source_code_override="FONTE_COMBINADA_NACIONAL",
                )
            )
        return combined

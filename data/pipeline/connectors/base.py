"""Base source connector and Universal Observation Contract (RN-31, RN-32, RN-33, RN-57).

Zero floating-point arithmetic: all values pass through decimal.Decimal.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
import csv
from dataclasses import dataclass
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_EVEN
import hashlib
import json
from pathlib import Path
from typing import Iterable

VALID_SOURCES: frozenset[str] = frozenset(
    {
        "INAMET_STATION",
        "CHIRPS_V3_FINAL",
        "CHIRPS_V3_PRELIM",
        "ERA5_LAND",
        "FONTE_COMBINADA_NACIONAL",
        "GGPEN_TECH_AGRO",
        "REPLAY_SOURCE",
    }
)

VALID_VARIABLES: frozenset[str] = frozenset(
    {"PRECIP_MM", "NDVI", "SOIL_MOISTURE", "TMAX_C", "SPI_3"}
)

VALID_QUALITY_FLAGS: frozenset[str] = frozenset({"VALID", "INVALID", "SIMULATED"})


def to_decimal(raw: Decimal | int | str) -> Decimal:
    """Convert raw numeric input to Decimal, strictly rejecting bool, float, and non-finite values (RN-57)."""
    if isinstance(raw, bool):
        raise TypeError(f"RN-57 violation: bool value {raw!r} is forbidden; pass Decimal, int, or str")
    if isinstance(raw, float):
        raise TypeError(f"RN-57 violation: float value {raw!r} is forbidden; pass Decimal, int, or str")
    if isinstance(raw, Decimal):
        dec = raw
    elif isinstance(raw, int):
        dec = Decimal(raw)
    elif isinstance(raw, str):
        cleaned = raw.strip()
        if not cleaned:
            raise ValueError("Empty decimal string")
        dec = Decimal(cleaned)
    else:
        raise TypeError(f"Unsupported type for Decimal conversion: {type(raw).__name__}")

    if not dec.is_finite():
        raise ValueError(f"Non-finite Decimal value {raw!r} is forbidden")
    return dec


def quantize_rainfall(value: Decimal) -> Decimal:
    """RN-57: Round final aggregated R to 1 decimal place using ROUND_HALF_EVEN."""
    return to_decimal(value).quantize(Decimal("0.1"), rounding=ROUND_HALF_EVEN)


def quantize_kz(value: Decimal) -> Decimal:
    """RN-57: Round final total Kwanzas down to integer using ROUND_DOWN."""
    return to_decimal(value).quantize(Decimal("1"), rounding=ROUND_DOWN)


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def sha256_text(text: str) -> str:
    return sha256_bytes(text.encode("utf-8"))


@dataclass(frozen=True)
class CanonicalObservation:
    """ObservationCanonicalSchema (camelCase) consumed by NestJS GenericCacheAdapter."""

    sourceCode: str
    datasetVersion: str
    pixelId: str
    observedDate: str
    variable: str
    valueDecimal: str
    unit: str
    qualityFlag: str
    rawFileSha256: str
    stationId: str | None = None
    rawFileRef: str | None = None

    def to_dict(self) -> dict[str, str]:
        data: dict[str, str] = {
            "sourceCode": self.sourceCode,
            "datasetVersion": self.datasetVersion,
            "pixelId": self.pixelId,
            "observedDate": self.observedDate,
            "variable": self.variable,
            "valueDecimal": self.valueDecimal,
            "unit": self.unit,
            "qualityFlag": self.qualityFlag,
            "rawFileSha256": self.rawFileSha256,
        }
        if self.stationId is not None:
            data["stationId"] = self.stationId
        if self.rawFileRef is not None:
            data["rawFileRef"] = self.rawFileRef
        return data


class BaseSourceConnector(ABC):
    """Abstract pluggable connector for climate and remote-sensing data sources."""

    source_code: str
    dataset_version: str
    role: str
    license_note: str
    wait_days_param: int
    is_public_export_allowed: bool = True

    def validate_value(
        self,
        variable: str,
        value: Decimal,
        requested_flag: str = "VALID",
    ) -> str:
        if variable not in VALID_VARIABLES:
            raise ValueError(f"Unsupported variable: {variable!r}")
        if requested_flag not in VALID_QUALITY_FLAGS:
            raise ValueError(f"Unsupported qualityFlag: {requested_flag!r}")
        if not value.is_finite():
            return "INVALID"

        if variable == "PRECIP_MM":
            # RN-32: negative or > 300 mm/day are invalid and excluded from R
            if value < Decimal("0") or value > Decimal("300"):
                return "INVALID"
        elif variable == "NDVI":
            if value < Decimal("-1.00") or value > Decimal("1.00"):
                return "INVALID"
        elif variable == "SOIL_MOISTURE":
            if value < Decimal("-5.0") or value > Decimal("5.0"):
                return "INVALID"
        elif variable == "TMAX_C":
            if value < Decimal("-10.0") or value > Decimal("60.0"):
                return "INVALID"
        elif variable == "SPI_3":
            if value < Decimal("-5.0") or value > Decimal("5.0"):
                return "INVALID"
        return requested_flag

    def build_observation(
        self,
        pixel_id: str,
        observed_date: str,
        variable: str,
        value: Decimal | int | str,
        unit: str,
        raw_file_sha256: str,
        requested_flag: str = "VALID",
        station_id: str | None = None,
        raw_file_ref: str | None = None,
        source_code_override: str | None = None,
    ) -> CanonicalObservation:
        src = source_code_override or self.source_code
        if src not in VALID_SOURCES:
            raise ValueError(f"Invalid sourceCode: {src!r}")
        if len(raw_file_sha256) != 64:
            raise ValueError(f"rawFileSha256 must be 64-char hex SHA-256, got {raw_file_sha256!r}")

        dec_val = to_decimal(value)
        quality_flag = self.validate_value(variable, dec_val, requested_flag=requested_flag)
        return CanonicalObservation(
            sourceCode=src,
            datasetVersion=self.dataset_version,
            pixelId=pixel_id,
            stationId=station_id,
            observedDate=observed_date,
            variable=variable,
            valueDecimal=str(dec_val),
            unit=unit,
            qualityFlag=quality_flag,
            rawFileRef=raw_file_ref,
            rawFileSha256=raw_file_sha256,
        )

    @staticmethod
    def compute_window_total(
        observations: Iterable[CanonicalObservation],
        expected_days: int | None = None,
        min_coverage_ratio: Decimal = Decimal("0.90"),
    ) -> tuple[Decimal, int, int]:
        """Sum valid PRECIP_MM records (RN-32), enforce >=90% coverage (RN-33), round final R (RN-57)."""
        deduped: dict[tuple[str, str], CanonicalObservation] = {}
        for obs in observations:
            if obs.variable == "PRECIP_MM":
                deduped[(obs.pixelId, obs.observedDate)] = obs

        precip_records = list(deduped.values())
        total_days = expected_days if expected_days is not None else len(precip_records)
        if total_days <= 0:
            raise ValueError("RN-33: expected_days / observation count must be > 0")

        raw_sum = Decimal("0")
        valid_days = 0
        for obs in precip_records:
            if obs.qualityFlag in ("VALID", "SIMULATED"):
                raw_sum += to_decimal(obs.valueDecimal)
                valid_days += 1

        coverage = Decimal(valid_days) / Decimal(total_days)
        if coverage < min_coverage_ratio:
            raise ValueError(
                f"RN-33 DADOS_INSUFICIENTES: valid coverage {valid_days}/{total_days} "
                f"({coverage:.4f}) is below {min_coverage_ratio}"
            )

        return quantize_rainfall(raw_sum), valid_days, total_days

    def _read_raw_csv_or_json(
        self,
        raw_path: Path,
        default_unit: str = "mm",
    ) -> list[CanonicalObservation]:
        raw_bytes = raw_path.read_bytes()
        digest = sha256_bytes(raw_bytes)
        ref = raw_path.name
        records: list[CanonicalObservation] = []

        if raw_path.suffix.lower() == ".json":
            payload = json.loads(raw_bytes.decode("utf-8"))
            items = payload if isinstance(payload, list) else payload.get("observations", [])
            for item in items:
                records.append(
                    self.build_observation(
                        pixel_id=str(item["pixelId"]),
                        observed_date=str(item["observedDate"]),
                        variable=str(item.get("variable", "PRECIP_MM")),
                        value=str(item["valueDecimal"]),
                        unit=str(item.get("unit", default_unit)),
                        raw_file_sha256=digest,
                        requested_flag=str(item.get("qualityFlag", "VALID")),
                        station_id=item.get("stationId"),
                        raw_file_ref=ref,
                    )
                )
            return records

        with raw_path.open("r", encoding="utf-8", newline="") as fh:
            reader = csv.DictReader(fh)
            for row in reader:
                records.append(
                    self.build_observation(
                        pixel_id=str(row["pixelId"]),
                        observed_date=str(row["observedDate"]),
                        variable=str(row.get("variable", "PRECIP_MM")),
                        value=str(row["valueDecimal"]),
                        unit=str(row.get("unit", default_unit)),
                        raw_file_sha256=digest,
                        requested_flag=str(row.get("qualityFlag", "VALID")),
                        station_id=row.get("stationId") or None,
                        raw_file_ref=ref,
                    )
                )
        return records

    @abstractmethod
    def load_from_raw(self, raw_path: Path, **kwargs: object) -> list[CanonicalObservation]:
        """Ingest and normalize a real raw file drop from disk."""

    @abstractmethod
    def generate_calibrated_records(self, **kwargs: object) -> list[CanonicalObservation]:
        """Produce deterministic offline calibrated observations."""

    def fetch(self, raw_path: Path | None = None, **kwargs: object) -> list[CanonicalObservation]:
        if raw_path is not None and raw_path.exists():
            return self.load_from_raw(raw_path, **kwargs)
        return self.generate_calibrated_records(**kwargs)

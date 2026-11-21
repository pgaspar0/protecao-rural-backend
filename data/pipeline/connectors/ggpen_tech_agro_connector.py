"""GGPEN Tech-Agro NDVI (4-tier Slide 15 scale) & Province Areas (Slide 16) connector."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from angola_zones import ANGOLA_18_PROVINCES
from connectors.base import (
    BaseSourceConnector,
    CanonicalObservation,
    sha256_text,
    to_decimal,
)

NDVI_TIERS: tuple[dict[str, str], ...] = (
    {
        "code": "MUITO_SAUDAVEL",
        "labelPt": "MUITO SAUDÁVEL",
        "rangeLabel": "0.66 - 1.00",
        "minInclusive": "0.66",
        "maxInclusive": "1.00",
    },
    {
        "code": "MODERADAMENTE_SAUDAVEL",
        "labelPt": "MODERADAMENTE SAUDÁVEL",
        "rangeLabel": "0.33 - 0.66",
        "minExclusive": "0.33",
        "maxExclusive": "0.66",
    },
    {
        "code": "ALGUM_TIPO_DE_DEFICIENCIA",
        "labelPt": "ALGUM TIPO DE DEFICIÊNCIA",
        "rangeLabel": "0.00 - 0.33",
        "minExclusive": "0.00",
        "maxInclusive": "0.33",
    },
    {
        "code": "SEM_ACTIVIDADE_NAO_VEGETAL",
        "labelPt": "SEM ACTIVIDADE E ALVOS NÃO-VEGETAIS",
        "rangeLabel": "-1.00 - 0.00",
        "minInclusive": "-1.00",
        "maxInclusive": "0.00",
    },
)


def classify_ndvi_tier(ndvi: Decimal | int | str) -> str:
    """Classify NDVI using the official GGPEN Tech-Agro 4-tier scale (Slide 15)."""
    val = to_decimal(ndvi)
    if not val.is_finite():
        raise ValueError(f"NDVI value {val} must be finite")
    if val < Decimal("-1.00") or val > Decimal("1.00"):
        raise ValueError(f"NDVI value {val} out of valid range [-1.00, 1.00]")
    if val >= Decimal("0.66"):
        return "MUITO_SAUDAVEL"
    if val > Decimal("0.33"):
        return "MODERADAMENTE_SAUDAVEL"
    if val > Decimal("0.00"):
        return "ALGUM_TIPO_DE_DEFICIENCIA"
    return "SEM_ACTIVIDADE_NAO_VEGETAL"


class GGPENTechAgroConnector(BaseSourceConnector):
    """Connector for GGPEN Tech-Agro vegetation, cultivated area, and relief evidence."""

    def __init__(self) -> None:
        self.source_code = "GGPEN_TECH_AGRO"
        self.dataset_version = "tech-agro-v1-2026"
        self.role = "EVIDENCE"
        self.wait_days_param = 10
        self.license_note = "Institucional GGPEN Tech-Agro (acordo piloto/produção NOSSA)"
        self.is_public_export_allowed = True

    def load_from_raw(self, raw_path: Path, **kwargs: object) -> list[CanonicalObservation]:
        return self._read_raw_csv_or_json(raw_path, default_unit="index")

    def generate_calibrated_records(self, **kwargs: object) -> list[CanonicalObservation]:
        observed_date = str(kwargs.get("observed_date", "2024-02-29"))
        raw_ref = "ggpen_tech_agro_provinces_2018_2025.geojson"
        raw_sha = sha256_text(f"{self.source_code}:{self.dataset_version}:{raw_ref}")

        records: list[CanonicalObservation] = []
        for prov in ANGOLA_18_PROVINCES:
            records.append(
                self.build_observation(
                    pixel_id=prov.pixel_id,
                    observed_date=observed_date,
                    variable="NDVI",
                    value=prov.baseline_ndvi,
                    unit="index",
                    raw_file_sha256=raw_sha,
                    requested_flag="VALID",
                    raw_file_ref=raw_ref,
                )
            )
        return records

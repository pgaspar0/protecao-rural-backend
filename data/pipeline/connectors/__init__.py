"""Pluggable climate and satellite data connectors for the decoupled Python data engine."""

from .base import (
    BaseSourceConnector,
    CanonicalObservation,
    VALID_QUALITY_FLAGS,
    VALID_SOURCES,
    VALID_VARIABLES,
    quantize_kz,
    quantize_rainfall,
    sha256_bytes,
    sha256_text,
    to_decimal,
)
from .chirps_connector import CHIRPSConnector
from .era5_connector import ERA5LandConnector
from .ggpen_tech_agro_connector import (
    GGPENTechAgroConnector,
    NDVI_TIERS,
    classify_ndvi_tier,
)
from .inamet_connector import INAMETConnector, assert_no_public_inamet_exposure

__all__ = [
    "BaseSourceConnector",
    "CanonicalObservation",
    "CHIRPSConnector",
    "ERA5LandConnector",
    "GGPENTechAgroConnector",
    "INAMETConnector",
    "NDVI_TIERS",
    "VALID_QUALITY_FLAGS",
    "VALID_SOURCES",
    "VALID_VARIABLES",
    "assert_no_public_inamet_exposure",
    "classify_ndvi_tier",
    "quantize_kz",
    "quantize_rainfall",
    "sha256_bytes",
    "sha256_text",
    "to_decimal",
]

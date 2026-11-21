"""Official INAMET 7 Climate Zones (R1-R7) and 18 Angolan Provinces metadata.

Pure Python stdlib + Decimal precision (RN-57).
Sources:
- INAMET Workshop Slide 5 (de Sousa Afonso et al., 2025)
- GGPEN Tech-Agro Slide 16 (2018-2021 average cultivated area by province)
- docs/11-arquitetura-tecnica-backend-e-dados.md §4.2
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
import unicodedata


@dataclass(frozen=True)
class ClimateZoneSpec:
    code: str
    name: str
    onset_label: str
    cessation_label: str
    onset_month_day: str
    cessation_month_day: str
    duration_days_non_leap: int


@dataclass(frozen=True)
class ProvinceSpec:
    code: str
    name: str
    default_zone_code: str
    climate_zones: tuple[str, ...]
    capital_or_hub: str
    pixel_id: str
    lat: Decimal
    lon: Decimal
    nearest_inamet_station_id: str
    ggpen_cultivated_area_ha: Decimal
    ggpen_area_precision: str  # EXACT | APPROXIMATE_SLIDE_16 | CALIBRATED_ESTIMATE
    ggpen_area_note: str
    primary_crops: tuple[str, ...]
    normal_dec_mar_rainfall_mm: Decimal
    slope_pct: Decimal
    elevation_m: Decimal
    drainage_class: str
    baseline_ndvi: Decimal


def _calc_non_leap_duration_days(onset_mm_dd: str, cessation_mm_dd: str) -> int:
    om, od = (int(x) for x in onset_mm_dd.split("-"))
    cm, cd = (int(x) for x in cessation_mm_dd.split("-"))
    start = date(2025, om, od)
    end_year = 2026 if (cm, cd) < (om, od) else 2025
    end = date(end_year, cm, cd)
    return (end - start).days + 1


INAMET_ZONES: dict[str, ClimateZoneSpec] = {
    "R1": ClimateZoneSpec(
        code="R1",
        name="R1 Northwest",
        onset_label="8/Sep",
        cessation_label="31/May",
        onset_month_day="09-08",
        cessation_month_day="05-31",
        duration_days_non_leap=_calc_non_leap_duration_days("09-08", "05-31"),
    ),
    "R2": ClimateZoneSpec(
        code="R2",
        name="R2 Northeast",
        onset_label="1/Aug",
        cessation_label="3/Jun",
        onset_month_day="08-01",
        cessation_month_day="06-03",
        duration_days_non_leap=_calc_non_leap_duration_days("08-01", "06-03"),
    ),
    "R3": ClimateZoneSpec(
        code="R3",
        name="R3 Central West",
        onset_label="9/Sep",
        cessation_label="18/May",
        onset_month_day="09-09",
        cessation_month_day="05-18",
        duration_days_non_leap=_calc_non_leap_duration_days("09-09", "05-18"),
    ),
    "R4": ClimateZoneSpec(
        code="R4",
        name="R4 Central East",
        onset_label="29/Aug",
        cessation_label="16/May",
        onset_month_day="08-29",
        cessation_month_day="05-16",
        duration_days_non_leap=_calc_non_leap_duration_days("08-29", "05-16"),
    ),
    "R5": ClimateZoneSpec(
        code="R5",
        name="R5 Southwest",
        onset_label="7/Oct",
        cessation_label="9/May",
        onset_month_day="10-07",
        cessation_month_day="05-09",
        duration_days_non_leap=_calc_non_leap_duration_days("10-07", "05-09"),
    ),
    "R6": ClimateZoneSpec(
        code="R6",
        name="R6 South Central",
        onset_label="16/Sep",
        cessation_label="13/May",
        onset_month_day="09-16",
        cessation_month_day="05-13",
        duration_days_non_leap=_calc_non_leap_duration_days("09-16", "05-13"),
    ),
    "R7": ClimateZoneSpec(
        code="R7",
        name="R7 Southeast",
        onset_label="20/Sep",
        cessation_label="12/May",
        onset_month_day="09-20",
        cessation_month_day="05-12",
        duration_days_non_leap=_calc_non_leap_duration_days("09-20", "05-12"),
    ),
}

CLIMATE_ZONES = INAMET_ZONES

ANGOLA_18_PROVINCES: tuple[ProvinceSpec, ...] = (
    # R1 Northwest (6 provinces)
    ProvinceSpec(
        code="CAB",
        name="Cabinda",
        default_zone_code="R1",
        climate_zones=("R1",),
        capital_or_hub="Cabinda",
        pixel_id="AO-CAB-01",
        lat=Decimal("-5.5500"),
        lon=Decimal("12.2000"),
        nearest_inamet_station_id="INAMET-CAB-01",
        ggpen_cultivated_area_ha=Decimal("3200.00"),
        ggpen_area_precision="CALIBRATED_ESTIMATE",
        ggpen_area_note="Cabinda omitted in Slide 16 numeric labels; calibrated forest-enclave estimate",
        primary_crops=("Mandioca", "Banana", "Feijão"),
        normal_dec_mar_rainfall_mm=Decimal("640.0"),
        slope_pct=Decimal("3.1"),
        elevation_m=Decimal("42"),
        drainage_class="MODERATE",
        baseline_ndvi=Decimal("0.64"),
    ),
    ProvinceSpec(
        code="ZAI",
        name="Zaire",
        default_zone_code="R1",
        climate_zones=("R1",),
        capital_or_hub="Mbanza Kongo",
        pixel_id="AO-ZAI-01",
        lat=Decimal("-6.2670"),
        lon=Decimal("14.2400"),
        nearest_inamet_station_id="INAMET-ZAI-01",
        ggpen_cultivated_area_ha=Decimal("9126.54"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Mandioca", "Feijão", "Milho"),
        normal_dec_mar_rainfall_mm=Decimal("690.0"),
        slope_pct=Decimal("2.8"),
        elevation_m=Decimal("510"),
        drainage_class="MODERATE",
        baseline_ndvi=Decimal("0.61"),
    ),
    ProvinceSpec(
        code="UIG",
        name="Uíge",
        default_zone_code="R1",
        climate_zones=("R1",),
        capital_or_hub="Uíge",
        pixel_id="AO-UIG-01",
        lat=Decimal("-7.6087"),
        lon=Decimal("15.0613"),
        nearest_inamet_station_id="INAMET-UIG-01",
        ggpen_cultivated_area_ha=Decimal("10287.32"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Café", "Mandioca", "Feijão"),
        normal_dec_mar_rainfall_mm=Decimal("780.0"),
        slope_pct=Decimal("4.2"),
        elevation_m=Decimal("825"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.65"),
    ),
    ProvinceSpec(
        code="BGO",
        name="Bengo",
        default_zone_code="R1",
        climate_zones=("R1",),
        capital_or_hub="Caxito",
        pixel_id="AO-BGO-01",
        lat=Decimal("-8.5785"),
        lon=Decimal("13.6643"),
        nearest_inamet_station_id="INAMET-BGO-01",
        ggpen_cultivated_area_ha=Decimal("16400.00"),
        ggpen_area_precision="APPROXIMATE_SLIDE_16",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 approximate chart bar (~16.4k ha)",
        primary_crops=("Banana", "Mandioca", "Milho"),
        normal_dec_mar_rainfall_mm=Decimal("495.0"),
        slope_pct=Decimal("1.9"),
        elevation_m=Decimal("85"),
        drainage_class="POOR_FLOODPLAIN",
        baseline_ndvi=Decimal("0.52"),
    ),
    ProvinceSpec(
        code="LUA",
        name="Luanda",
        default_zone_code="R1",
        climate_zones=("R1",),
        capital_or_hub="Luanda / Viana",
        pixel_id="AO-LUA-01",
        lat=Decimal("-8.9200"),
        lon=Decimal("13.3700"),
        nearest_inamet_station_id="INAMET-LUA-01",
        ggpen_cultivated_area_ha=Decimal("21619.61"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Hortícolas", "Milho", "Mandioca"),
        normal_dec_mar_rainfall_mm=Decimal("360.0"),
        slope_pct=Decimal("1.4"),
        elevation_m=Decimal("68"),
        drainage_class="MODERATE",
        baseline_ndvi=Decimal("0.44"),
    ),
    ProvinceSpec(
        code="CNO",
        name="Cuanza Norte",
        default_zone_code="R1",
        climate_zones=("R1",),
        capital_or_hub="Ndalatando",
        pixel_id="AO-CNO-01",
        lat=Decimal("-9.2978"),
        lon=Decimal("14.9116"),
        nearest_inamet_station_id="INAMET-CNO-01",
        ggpen_cultivated_area_ha=Decimal("15400.00"),
        ggpen_area_precision="APPROXIMATE_SLIDE_16",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 approximate chart bar (~15.4k ha)",
        primary_crops=("Café", "Mandioca", "Milho"),
        normal_dec_mar_rainfall_mm=Decimal("710.0"),
        slope_pct=Decimal("4.6"),
        elevation_m=Decimal("770"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.60"),
    ),
    # R2 Northeast (3 provinces)
    ProvinceSpec(
        code="MAL",
        name="Malanje",
        default_zone_code="R2",
        climate_zones=("R2",),
        capital_or_hub="Malanje",
        pixel_id="AO-MAL-01",
        lat=Decimal("-9.5402"),
        lon=Decimal("16.3410"),
        nearest_inamet_station_id="INAMET-MAL-01",
        ggpen_cultivated_area_ha=Decimal("57857.02"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Milho", "Mandioca", "Feijão"),
        normal_dec_mar_rainfall_mm=Decimal("760.0"),
        slope_pct=Decimal("2.5"),
        elevation_m=Decimal("1140"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.59"),
    ),
    ProvinceSpec(
        code="LNO",
        name="Lunda Norte",
        default_zone_code="R2",
        climate_zones=("R2",),
        capital_or_hub="Dundo",
        pixel_id="AO-LNO-01",
        lat=Decimal("-7.3800"),
        lon=Decimal("20.8300"),
        nearest_inamet_station_id="INAMET-LNO-01",
        ggpen_cultivated_area_ha=Decimal("12899.98"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Mandioca", "Milho", "Arroz"),
        normal_dec_mar_rainfall_mm=Decimal("820.0"),
        slope_pct=Decimal("2.1"),
        elevation_m=Decimal("730"),
        drainage_class="MODERATE",
        baseline_ndvi=Decimal("0.63"),
    ),
    ProvinceSpec(
        code="LSU",
        name="Lunda Sul",
        default_zone_code="R2",
        climate_zones=("R2",),
        capital_or_hub="Saurimo",
        pixel_id="AO-LSU-01",
        lat=Decimal("-9.6608"),
        lon=Decimal("20.3916"),
        nearest_inamet_station_id="INAMET-LSU-01",
        ggpen_cultivated_area_ha=Decimal("4199.04"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Mandioca", "Milho", "Amendoim"),
        normal_dec_mar_rainfall_mm=Decimal("805.0"),
        slope_pct=Decimal("2.3"),
        elevation_m=Decimal("1080"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.60"),
    ),
    # R3 Central West (3 provinces)
    ProvinceSpec(
        code="CSU",
        name="Cuanza Sul",
        default_zone_code="R3",
        climate_zones=("R3",),
        capital_or_hub="Sumbe / Cela",
        pixel_id="AO-CSU-01",
        lat=Decimal("-11.2061"),
        lon=Decimal("14.3600"),
        nearest_inamet_station_id="INAMET-CSU-01",
        ggpen_cultivated_area_ha=Decimal("82300.00"),
        ggpen_area_precision="APPROXIMATE_SLIDE_16",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 approximate chart bar (~82.3k ha)",
        primary_crops=("Milho", "Feijão", "Café"),
        normal_dec_mar_rainfall_mm=Decimal("610.0"),
        slope_pct=Decimal("3.8"),
        elevation_m=Decimal("1180"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.57"),
    ),
    ProvinceSpec(
        code="BGU",
        name="Benguela",
        default_zone_code="R3",
        climate_zones=("R3",),
        capital_or_hub="Benguela / Catumbela",
        pixel_id="AO-BGU-01",
        lat=Decimal("-12.5763"),
        lon=Decimal("13.4055"),
        nearest_inamet_station_id="INAMET-BGU-01",
        ggpen_cultivated_area_ha=Decimal("140076.17"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average (Produto B EXCESSO)",
        primary_crops=("Feijão", "Milho", "Hortícolas"),
        normal_dec_mar_rainfall_mm=Decimal("490.0"),
        slope_pct=Decimal("2.4"),
        elevation_m=Decimal("35"),
        drainage_class="POOR_COASTAL_BASIN",
        baseline_ndvi=Decimal("0.51"),
    ),
    ProvinceSpec(
        code="HUA",
        name="Huambo",
        default_zone_code="R3",
        climate_zones=("R3",),
        capital_or_hub="Huambo",
        pixel_id="AO-HUA-01",
        lat=Decimal("-12.7761"),
        lon=Decimal("15.7392"),
        nearest_inamet_station_id="INAMET-HUA-01",
        ggpen_cultivated_area_ha=Decimal("204782.18"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Milho", "Feijão", "Batata"),
        normal_dec_mar_rainfall_mm=Decimal("785.0"),
        slope_pct=Decimal("4.5"),
        elevation_m=Decimal("1700"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.62"),
    ),
    # R4 Central East (2 provinces)
    ProvinceSpec(
        code="BIE",
        name="Bié",
        default_zone_code="R4",
        climate_zones=("R4",),
        capital_or_hub="Kuito",
        pixel_id="AO-BIE-01",
        lat=Decimal("-12.3833"),
        lon=Decimal("16.9333"),
        nearest_inamet_station_id="INAMET-BIE-01",
        ggpen_cultivated_area_ha=Decimal("65635.21"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Milho", "Feijão", "Mandioca"),
        normal_dec_mar_rainfall_mm=Decimal("790.0"),
        slope_pct=Decimal("3.2"),
        elevation_m=Decimal("1695"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.60"),
    ),
    ProvinceSpec(
        code="MOX",
        name="Moxico",
        default_zone_code="R4",
        climate_zones=("R4",),
        capital_or_hub="Luena",
        pixel_id="AO-MOX-01",
        lat=Decimal("-11.7833"),
        lon=Decimal("19.9167"),
        nearest_inamet_station_id="INAMET-MOX-01",
        ggpen_cultivated_area_ha=Decimal("93555.50"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Mandioca", "Milho", "Arroz"),
        normal_dec_mar_rainfall_mm=Decimal("765.0"),
        slope_pct=Decimal("1.8"),
        elevation_m=Decimal("1320"),
        drainage_class="MODERATE",
        baseline_ndvi=Decimal("0.58"),
    ),
    # R5 Southwest (Namibe + Cunene Ombadja)
    ProvinceSpec(
        code="NAM",
        name="Namibe",
        default_zone_code="R5",
        climate_zones=("R5",),
        capital_or_hub="Moçâmedes",
        pixel_id="AO-NAM-01",
        lat=Decimal("-15.1961"),
        lon=Decimal("12.1522"),
        nearest_inamet_station_id="INAMET-NAM-01",
        ggpen_cultivated_area_ha=Decimal("6793.24"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Milho", "Massango", "Hortícolas"),
        normal_dec_mar_rainfall_mm=Decimal("140.0"),
        slope_pct=Decimal("2.9"),
        elevation_m=Decimal("45"),
        drainage_class="ARID_SANDY",
        baseline_ndvi=Decimal("0.29"),
    ),
    ProvinceSpec(
        code="CUN",
        name="Cunene",
        default_zone_code="R6",
        climate_zones=("R5", "R6"),
        capital_or_hub="Ondjiva (Cuanhama) / Xangongo (Ombadja)",
        pixel_id="AO-CUN-CUANHAMA-01",
        lat=Decimal("-17.0667"),
        lon=Decimal("15.7333"),
        nearest_inamet_station_id="INAMET-ONDJIVA-01",
        ggpen_cultivated_area_ha=Decimal("15362.10"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average (Produto A pilot)",
        primary_crops=("Massango", "Sorgo", "Feijão-frade"),
        normal_dec_mar_rainfall_mm=Decimal("460.0"),
        slope_pct=Decimal("1.5"),
        elevation_m=Decimal("1108"),
        drainage_class="SEMI_ARID_SANDY_LOAM",
        baseline_ndvi=Decimal("0.38"),
    ),
    # R6 South Central (Huíla + Cunene Cuanhama)
    ProvinceSpec(
        code="HUI",
        name="Huíla",
        default_zone_code="R6",
        climate_zones=("R6",),
        capital_or_hub="Matala / Lubango",
        pixel_id="AO-HUI-01",
        lat=Decimal("-14.7400"),
        lon=Decimal("15.0300"),
        nearest_inamet_station_id="INAMET-HUI-01",
        ggpen_cultivated_area_ha=Decimal("630857.41"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average (#1 province, Produto B candidate)",
        primary_crops=("Milho", "Massango", "Feijão"),
        normal_dec_mar_rainfall_mm=Decimal("655.0"),
        slope_pct=Decimal("3.4"),
        elevation_m=Decimal("1310"),
        drainage_class="WELL_DRAINED",
        baseline_ndvi=Decimal("0.55"),
    ),
    # R7 Southeast (Cuando Cubango)
    ProvinceSpec(
        code="CCU",
        name="Cuando Cubango",
        default_zone_code="R7",
        climate_zones=("R7",),
        capital_or_hub="Menongue",
        pixel_id="AO-CCU-01",
        lat=Decimal("-14.6585"),
        lon=Decimal("17.6910"),
        nearest_inamet_station_id="INAMET-CCU-01",
        ggpen_cultivated_area_ha=Decimal("56123.42"),
        ggpen_area_precision="EXACT",
        ggpen_area_note="GGPEN Tech-Agro Slide 16 exact 2018-2021 average",
        primary_crops=("Massango", "Milho", "Mandioca"),
        normal_dec_mar_rainfall_mm=Decimal("645.0"),
        slope_pct=Decimal("1.7"),
        elevation_m=Decimal("1348"),
        drainage_class="SANDY_KALAHARI",
        baseline_ndvi=Decimal("0.50"),
    ),
)

PROVINCES = ANGOLA_18_PROVINCES

# 19 Representative Pixels (18 provinces + explicit Cunene dual-municipality split)
PILOT_PIXELS: tuple[dict[str, object], ...] = (
    {
        "pixelId": "AO-CUN-OMBADJA-01",
        "province": "Cunene",
        "municipality": "Ombadja",
        "climateZoneCode": "R5",
        "hub": "Xangongo / Humbe",
        "lat": Decimal("-16.7478"),
        "lon": Decimal("14.9708"),
        "nearestInametStationId": "FRESAN-OMBADJA-01",
        "normalDecMarRainfallMm": Decimal("435.0"),
        "slopePct": Decimal("1.4"),
        "elevationM": Decimal("1092"),
        "drainageClass": "SEMI_ARID_ALLUVIAL",
        "baselineNdvi": Decimal("0.36"),
    },
    {
        "pixelId": "AO-CUN-CUANHAMA-01",
        "province": "Cunene",
        "municipality": "Cuanhama",
        "climateZoneCode": "R6",
        "hub": "Ondjiva",
        "lat": Decimal("-17.0667"),
        "lon": Decimal("15.7333"),
        "nearestInametStationId": "INAMET-ONDJIVA-01",
        "normalDecMarRainfallMm": Decimal("460.0"),
        "slopePct": Decimal("1.5"),
        "elevationM": Decimal("1108"),
        "drainageClass": "SEMI_ARID_SANDY_LOAM",
        "baselineNdvi": Decimal("0.38"),
    },
)


def _normalize_token(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.strip().lower())
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(stripped.replace("-", " ").replace("_", " ").split())


_PROVINCE_ALIASES: dict[str, str] = {
    "kwanza norte": "cuanza norte",
    "kwanza sul": "cuanza sul",
    "kuando kubango": "cuando cubango",
}

_PROVINCE_BY_NORM: dict[str, ProvinceSpec] = {
    _normalize_token(p.name): p for p in ANGOLA_18_PROVINCES
}

_MUNICIPALITY_ALIASES: dict[str, str] = {
    "ondjiva": "cuanhama",
    "kwanyama": "cuanhama",
    "xangongo": "ombadja",
    "humbe": "ombadja",
}

MUNICIPALITY_ZONE_OVERRIDES: dict[tuple[str, str], str] = {
    ("cunene", "ombadja"): "R5",
    ("cunene", "curoca"): "R5",
    ("cunene", "cahama"): "R5",
    ("cunene", "cuanhama"): "R6",
    ("cunene", "cuvelai"): "R6",
    ("cunene", "namacunde"): "R6",
}

GGPEN_PROVINCE_AREAS: dict[str, dict[str, str]] = {
    p.name: {
        "province": p.name,
        "code": p.code,
        "cultivatedAreaHa": str(p.ggpen_cultivated_area_ha),
        "precision": p.ggpen_area_precision,
        "note": p.ggpen_area_note,
        "climateZoneCode": p.default_zone_code,
    }
    for p in ANGOLA_18_PROVINCES
}


def get_province_spec(province: str) -> ProvinceSpec:
    norm_prov = _normalize_token(province)
    norm_prov = _PROVINCE_ALIASES.get(norm_prov, norm_prov)
    if norm_prov not in _PROVINCE_BY_NORM:
        raise ValueError(f"Unknown Angolan province: {province!r}")
    return _PROVINCE_BY_NORM[norm_prov]


def resolve_climate_zone(province: str, municipality: str | None = None) -> ClimateZoneSpec:
    spec = get_province_spec(province)
    norm_prov = _normalize_token(spec.name)
    if municipality is not None and municipality.strip():
        norm_muni = _normalize_token(municipality)
        norm_muni = _MUNICIPALITY_ALIASES.get(norm_muni, norm_muni)
        override = MUNICIPALITY_ZONE_OVERRIDES.get((norm_prov, norm_muni))
        if override is not None:
            return INAMET_ZONES[override]
    return INAMET_ZONES[spec.default_zone_code]


get_zone_for_location = resolve_climate_zone


def get_all_19_pixels() -> list[dict[str, object]]:
    pixels: list[dict[str, object]] = []
    for p in ANGOLA_18_PROVINCES:
        if p.code == "CUN":
            pixels.extend(dict(px) for px in PILOT_PIXELS)
        else:
            pixels.append(
                {
                    "pixelId": p.pixel_id,
                    "province": p.name,
                    "municipality": p.capital_or_hub,
                    "climateZoneCode": p.default_zone_code,
                    "hub": p.capital_or_hub,
                    "lat": p.lat,
                    "lon": p.lon,
                    "nearestInametStationId": p.nearest_inamet_station_id,
                    "normalDecMarRainfallMm": p.normal_dec_mar_rainfall_mm,
                    "slopePct": p.slope_pct,
                    "elevationM": p.elevation_m,
                    "drainageClass": p.drainage_class,
                    "baselineNdvi": p.baseline_ndvi,
                }
            )
    return pixels

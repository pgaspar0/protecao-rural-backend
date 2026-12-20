"""Cache do Icolo e Bengo a partir das séries diárias do INAMET (1991–2025): excesso de chuva e cheias.

Uso (a partir da raiz do repositório):
  python -I data/pipeline/build_icolo_bengo.py data/datasets/icolo-bengo-inamet data/datasets/culturas-agricolas

Escreve:
  data/cache/icolo_bengo_inamet_1991_2025.json   estações, épocas por janela, normais, P95 restante,
                                                  calibração e grelha de aptidão das culturas
  data/cache/manifest.json                        artefacto registado com SHA-256 (R50)
Depois deste, correr build_all.py (volta a registar o SHA-256 das caches das estações).

Mesmo formato da cache do Cuanza Sul (build_cuanza_sul.py), para a API ler as duas da mesma maneira.

Produtos (docs/PLANO-EQUIPA-BACKEND.md, Victor Kangombe): IB-MANDIOCA, IB-BANANA, IB-CITRINOS.
São culturas perenes, por isso não se segue o ciclo da planta: cobre-se um período fixo do ano.
A zona R1 tem duas chuvas com a «pequena estiagem» (Jan–Fev) a meio; o período das cheias é o pico
de Março–Abril (o mais chuvoso do ano nas duas estações: ver `flood_window_from_monthly_means`).

Regras do Anexo A:
  A.2  normal = média das épocas válidas (0,1 mm); PE = média de r(ano); σ populacional
  A.5  I = chuva ÷ normal × 100; excesso 140/160/180 → 25/50/100% (limites estritos: I > 140)
  A.7  época inválida com > 10% de dias em falta ou falha > 5 dias seguidos;
       valores < 0 ou > 300 mm/dia em quarentena (contam como falha)
  A.3  λ = 0,30 para estação INAMET com ≥ 30 épocas; 0,40 para estação virtual ou série curta

RN-57: todas as contas em Decimal (sem vírgula flutuante).
As séries diárias brutas do INAMET NÃO entram na cache (licença exclusiva do Hackathon):
só totais por época e P95 por década.
"""

from __future__ import annotations

import csv
from datetime import date, datetime, timezone
from decimal import Decimal
import json
from pathlib import Path
import sys

PIPELINE_DIR = Path(__file__).resolve().parent
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from build_cuanza_sul import (  # noqa: E402
    HUNDRED,
    LOAD,
    MAX_RATE,
    ZERO,
    dekads,
    dmean,
    dstd,
    percentile95,
    q1,
    q2,
    season_label,
    season_stats,
    sha256_file,
    sum_days,
    window_dates,
)
from geo_suitability import CropSuitabilityMap, build_suitability_grid  # noqa: E402

DATA_DIR = PIPELINE_DIR.parent
CACHE_DIR = DATA_DIR / "cache"
CACHE_FILE = "icolo_bengo_inamet_1991_2025.json"
SERIES_FILE = "icolo_e_bengo_completo.csv"
PROVINCE = "Icolo e Bengo"
CLIMATE_ZONE = "R1"
DATASET_VERSION = "inamet-icolo-bengo-v1"

STATIONS: dict[str, tuple[str, str, str, str]] = {
    # nome no ficheiro: (pixelId, nome, município, tipo)
    "QUIMINHA": ("AO-ICB-QUIMINHA", "Quiminha", "Catete", "INAMET_STATION"),
    "ZANGO": ("AO-ICB-ZANGO", "Zango", "Zango", "INAMET_STATION"),
}

# Período fixo das cheias (culturas perenes): o mesmo para os três produtos.
FLOOD_WINDOW = {"start": "03-01", "end": "04-30"}
FLOOD_WINDOW_ID = "CHEIAS_MAR_ABR"
PRODUCTS: dict[str, str] = {"IB-MANDIOCA": "Mandioca", "IB-BANANA": "Banana", "IB-CITRINOS": "Citrinos"}
SUITABILITY_CROPS = {"Mandioca": "Mandioqueira", "Banana": "Bananeira", "Citrinos": "Citricultura"}
# Caixa do Icolo e Bengo para a grelha de aptidão (graus decimais, WGS84).
GRID_BOUNDS = {"lon_min": "13.20", "lon_max": "14.40", "lat_min": "-9.60", "lat_max": "-8.70", "step": "0.05"}

# Anexo A.5, excesso: I > 140% → 25%, I > 160% → 50%, I > 180% → 100% (limites estritos).
EXCESS_TIERS = [(Decimal("140"), Decimal("25")), (Decimal("160"), Decimal("50")), (Decimal("180"), Decimal("100"))]


def excess_payout_pct(index_pct: Decimal) -> Decimal:
    for limit, pay in reversed(EXCESS_TIERS):
        if index_pct > limit:
            return pay
    return ZERO


# ---------------------------------------------------------------- leitura
def load_series(path: Path) -> dict[str, tuple[dict[date, Decimal | None], dict[str, str]]]:
    """Separa o ficheiro combinado por estação. Valor vazio fica None (falha), nunca zero (R50)."""
    out: dict[str, tuple[dict[date, Decimal | None], dict[str, str]]] = {}
    with path.open(encoding="utf-8-sig", newline="") as fh:
        for r in csv.DictReader(fh):
            name = r["Station Name"].strip().upper()
            if name not in out:
                out[name] = ({}, {"lat": r["Lat."].strip(), "lon": r["Lon."].strip(), "altitudeM": r["Alt."].strip()})
            v = r["Precipitation"].strip()
            out[name][0][date.fromisoformat(r["Date"].strip())] = None if v == "" else Decimal(v)
    return out


def flood_window_from_monthly_means(path: Path) -> list[int]:
    """Os dois meses seguidos mais chuvosos (média mensal das duas estações): justifica a janela fixa."""
    with path.open(encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))
    by_month = {int(r["Month"]): sum((Decimal(v) for k, v in r.items() if k != "Month"), ZERO) for r in rows}
    best = max(range(1, 13), key=lambda m: by_month[m] + by_month[m % 12 + 1])
    return [best, best % 12 + 1]


# ---------------------------------------------------------------- construção
def build_window(data: dict[date, Decimal | None], years: list[int], satellite: bool) -> dict:
    seasons = []
    for cy in range(years[0] - 1, years[-1] + 1):
        d0, d1 = window_dates(FLOOD_WINDOW, cy)
        if d0.year < years[0] or d1.year > years[-1]:
            continue
        tot, miss, maxrun, valid = season_stats(data, d0, d1)
        seasons.append({
            "season": season_label(cy),
            "windowStart": d0.isoformat(),
            "windowEnd": d1.isoformat(),
            "rainfallMm": str(tot) if valid else None,
            "missingPct": str(q1(miss * HUNDRED)),
            "maxGapDays": maxrun,
            "valid": valid,
        })
    valid_seasons = [s for s in seasons if s["valid"]]
    totals = [Decimal(s["rainfallMm"]) for s in valid_seasons]
    normal = q1(dmean(totals))

    # P95 da chuva que ainda pode cair depois de cada década (adiantamento, se o gestor o ligar)
    remaining_by_k: list[list[Decimal]] = []
    for s in valid_seasons:
        d0, d1 = window_dates(FLOOD_WINDOW, int(s["season"][:4]))
        total = sum_days(data, d0, d1)
        cum = ZERO
        for k, (_, a, b) in enumerate(dekads(d0, d1)):
            cum += sum_days(data, a, b)
            if len(remaining_by_k) <= k:
                remaining_by_k.append([])
            remaining_by_k[k].append(max(ZERO, total - cum))
    p95 = [str(q1(percentile95(v))) for v in remaining_by_k]
    p95[-1] = "0.0"

    r = [excess_payout_pct(t / normal * HUNDRED) for t in totals]
    pe = dmean(r) / HUNDRED
    sigma = dstd(r) / HUNDRED
    n = len(totals)
    lam = Decimal("0.40") if (satellite or n < 30) else Decimal("0.30")
    rate = (pe + lam * sigma) / (Decimal("1") - LOAD)
    worst = max(valid_seasons, key=lambda s: Decimal(s["rainfallMm"]))
    return {
        "normal": normal,
        "seasons": seasons,
        "n": n,
        "p95": p95,
        "calibration": {
            "expectedLossPct": str(q2(pe * HUNDRED)),
            "sigmaPct": str(q2(sigma * HUNDRED)),
            "activations": sum(1 for x in r if x > ZERO),
            "lambda": str(lam),
            "commercialRatePct": str(q2(rate * HUNDRED)),
            "sellable": rate <= MAX_RATE,
            "worstSeason": worst["season"],
            "worstIndexPct": str(q1(Decimal(worst["rainfallMm"]) / normal * HUNDRED)),
        },
    }


def build_station(
    name: str, data: dict[date, Decimal | None], meta: dict[str, str], crop_maps: dict[str, CropSuitabilityMap]
) -> dict:
    pixel_id, station_name, muni, kind = STATIONS[name]
    years = sorted({d.year for d in data})
    satellite = kind != "INAMET_STATION"
    w = build_window(data, years, satellite)
    windows_out = {
        FLOOD_WINDOW_ID: {
            "productCodes": sorted(PRODUCTS),
            "crops": [PRODUCTS[p] for p in sorted(PRODUCTS)],
            "direction": "EXCESSO",
            "startMonthDay": FLOOD_WINDOW["start"],
            "endMonthDay": FLOOD_WINDOW["end"],
            "normalMm": str(w["normal"]),
            "validSeasons": w["n"],
            "excludedSeasons": [s["season"] for s in w["seasons"] if not s["valid"]],
            "limitsMm": {str(limit): str(q2(w["normal"] * limit / HUNDRED)) for limit, _ in EXCESS_TIERS},
            "p95RemainingByDekad": w["p95"],
            "calibration": w["calibration"],
            "seasons": w["seasons"],
        }
    }
    suit = {crop: cmap.classify(float(meta["lon"]), float(meta["lat"])) for crop, cmap in crop_maps.items()}  # noqa: RN-57 geometria
    return {
        "pixelId": pixel_id,
        "stationName": station_name,
        "stationFile": SERIES_FILE,
        "sourceType": kind,
        "seriesFilledBySatellite": satellite,
        "province": PROVINCE,
        "municipality": muni,
        "climateZoneCode": CLIMATE_ZONE,
        "lat": meta["lat"],
        "lon": meta["lon"],
        "altitudeM": meta["altitudeM"],
        "suitability": suit,
        "windows": windows_out,
    }


def main() -> int:
    src = Path(sys.argv[1])
    crops = Path(sys.argv[2])
    series_path = src / SERIES_FILE

    peak = flood_window_from_monthly_means(src / "precipitacao_media_mensal.csv")
    assert peak == [3, 4], f"O pico das cheias mudou para os meses {peak}: rever FLOOD_WINDOW."

    crop_maps = {crop: CropSuitabilityMap(str(crops / f"{geo}.geojson")) for crop, geo in SUITABILITY_CROPS.items()}
    series = load_series(series_path)
    missing = set(STATIONS) - set(series)
    assert not missing, f"Estações em falta no ficheiro: {sorted(missing)}"

    pixels = {}
    for name in STATIONS:
        data, meta = series[name]
        pixel = build_station(name, data, meta, crop_maps)
        pixels[pixel["pixelId"]] = pixel

    grid = build_suitability_grid(
        str(crops), SUITABILITY_CROPS, GRID_BOUNDS["lon_min"], GRID_BOUNDS["lon_max"],
        GRID_BOUNDS["lat_min"], GRID_BOUNDS["lat_max"], GRID_BOUNDS["step"],
    )

    raw_sha = sha256_file(series_path)
    cache = {
        "schemaVersion": "2.0",
        "generatedAtUtc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "province": PROVINCE,
        "rules": "Anexo A: A.2 (normal = média, σ populacional), A.3 (λ), A.5 (excesso 140/160/180 estritos), A.7 (qualidade)",
        "referenceRadiusKm": 20,
        "dataSourcesProvenance": {
            "dataset": "Séries diárias de precipitação INAMET — Icolo e Bengo, 1991–2025 (Hackathon NOSSA/ITEL)",
            "license": "Uso exclusivo do Hackathon NOSSA/ITEL: as séries diárias brutas não entram nesta cache.",
            "files": {SERIES_FILE: {"sha256": raw_sha, "pixelIds": sorted(pixels)}},
            "excludedStations": {},
            "suitabilitySource": "Mapas de aptidão das culturas (Culturas_agricolas, GeoJSON EPSG:32733)",
            "windowsNote": (
                "Culturas perenes: período fixo das cheias, 1/3 a 30/4 (os dois meses mais chuvosos nas duas "
                "estações; a «pequena estiagem» de Jan–Fev fica de fora). A confirmar com o INAMET."
            ),
            "zangoNote": "Zango fica no limite com Viana: serve as lavras do oeste da província a menos de 20 km.",
        },
        "pixels": pixels,
        "suitabilityGrid": grid,
    }

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = CACHE_DIR / CACHE_FILE
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")

    manifest_path = CACHE_DIR / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["artifacts"] = [a for a in manifest.get("artifacts", []) if a.get("file") != CACHE_FILE]
    manifest["artifacts"].append({
        "datasetVersion": DATASET_VERSION,
        "file": CACHE_FILE,
        "license": "INAMET (uso exclusivo Hackathon NOSSA/ITEL) — só agregados por época e década",
        "rawFileName": SERIES_FILE,
        "rawFileSha256": sha256_file(cache_path),
        "recordCount": sum(len(w["seasons"]) for p in pixels.values() for w in p["windows"].values()),
        "sourceCode": "FONTE_COMBINADA_NACIONAL",
    })
    manifest["artifacts"].sort(key=lambda a: a["file"])
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n"
    )

    for pid, p in pixels.items():
        w = p["windows"][FLOOD_WINDOW_ID]
        c = w["calibration"]
        print(
            f"{pid:18s} normal={w['normalMm']:>6s} n={w['validSeasons']:2d} limites={w['limitsMm']} "
            f"PE={c['expectedLossPct']:>5s}% sd={c['sigmaPct']:>5s}% act={c['activations']:2d} "
            f"lam={c['lambda']} taxa={c['commercialRatePct']:>5s}% {'VENDE' if c['sellable'] else 'NAO VENDE'} "
            f"pior={c['worstSeason']} ({c['worstIndexPct']}%) apt={p['suitability']}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

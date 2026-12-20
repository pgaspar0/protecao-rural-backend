"""Cache do Cuanza Sul a partir das séries diárias do INAMET (1991–2025).

Uso (a partir da raiz do repositório):
  python -I data/pipeline/build_cuanza_sul.py <pasta Cuanza-Sul> <pasta Culturas_agricolas>

Escreve:
  data/cache/cuanza_sul_inamet_1991_2025.json   estações, épocas por janela, normais, P95 restante,
                                                 calibração e grelha de aptidão das culturas
  data/replay/<época>.csv                        décadas das épocas de demonstração (CS-MILHO)
  data/cache/manifest.json                       artefacto registado com SHA-256 (R50)
Depois deste, correr build_all.py (gera params_pilot.json a partir desta cache).

Regras do Anexo A:
  A.2  normal = média das épocas válidas (0,1 mm); PE = média de r(ano); σ populacional
  A.5  I = chuva ÷ normal × 100; seca 75/60/45 → 25/50/100% (limites estritos)
  A.7  época inválida com > 10% de dias em falta ou falha > 5 dias seguidos;
       valores < 0 ou > 300 mm/dia em quarentena (contam como falha)
  A.3  λ = 0,30 para estação INAMET com ≥ 30 épocas; 0,40 para estação virtual ou série curta

RN-57: todas as contas em Decimal (sem vírgula flutuante). A geometria da aptidão está em
geo_suitability.py, que não entra em valores monetários.

As séries diárias brutas do INAMET NÃO entram na cache (licença exclusiva do Hackathon):
só totais por época, P95 e somas por década das épocas de demonstração.
"""

from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_EVEN, Decimal
import hashlib
import json
from pathlib import Path
import sys

PIPELINE_DIR = Path(__file__).resolve().parent
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from geo_suitability import CropSuitabilityMap, build_suitability_grid  # noqa: E402

DATA_DIR = PIPELINE_DIR.parent
CACHE_DIR = DATA_DIR / "cache"
REPLAY_DIR = DATA_DIR / "replay"
CACHE_FILE = "cuanza_sul_inamet_1991_2025.json"

STATIONS: dict[str, tuple[str, str, str, str]] = {
    # ficheiro: (pixelId, nome, município, tipo)
    "Cela_EEAC.csv": ("AO-CSU-CELA-EEAC", "Cela EEAC", "Cela", "INAMET_STATION"),
    "Cela_Bambuca.csv": ("AO-CSU-CELA-BAMBUCA", "Cela Bambuca", "Cela", "INAMET_STATION"),
    "Gabela.csv": ("AO-CSU-GABELA", "Gabela", "Amboim", "INAMET_STATION"),
    "MussendeVS.csv": ("AO-CSU-MUSSENDE", "Mussende (estação virtual)", "Mussende", "INAMET_VIRTUAL_STATION"),
}
STATIONS_BY_PIXEL = {v[0]: k for k, v in STATIONS.items()}
EXCLUDED = {
    "CaculoVS.csv": (
        "Sazonalidade invertida (máximo em Agosto, mínimo em Janeiro): a latitude parece ter sido "
        "extraída sem o sinal (10° N). Excluída até o INAMET reenviar a série."
    ),
}

# Janelas por produto (a confirmar com FAO GIEWS / INAMET: tarefa 1 do plano).
WINDOWS: dict[str, dict[str, str]] = {
    "MILHO_NOV_MAR": {"product": "CS-MILHO", "crop": "Milho", "start": "11-01", "end": "03-31"},
    "BATATA_NOV_FEV": {"product": "CS-BATATA", "crop": "Batata-doce", "start": "11-01", "end": "02-28"},
    "FEIJAO1_OUT_DEZ": {"product": "CS-FEIJAO-1", "crop": "Feijão", "start": "10-01", "end": "12-31"},
    "FEIJAO2_FEV_ABR": {"product": "CS-FEIJAO-2", "crop": "Feijão", "start": "02-01", "end": "04-30"},
}
BASIS_RISK_DEMO_SEASONS = {"2013/14"}
SUITABILITY_CROPS = {"Milho": "Milho", "Batata-doce": "Batateira_doce", "Feijão": "Feijoeiro"}
# Caixa do Cuanza Sul para a grelha de aptidão (graus decimais, WGS84).
GRID_BOUNDS = {"lon_min": "13.30", "lon_max": "16.20", "lat_min": "-12.20", "lat_max": "-9.90", "step": "0.05"}

ZERO = Decimal("0")
HUNDRED = Decimal("100")
DROUGHT_TIERS = [(Decimal("75"), Decimal("25")), (Decimal("60"), Decimal("50")), (Decimal("45"), Decimal("100"))]
LOAD = Decimal("0.25")
MAX_RATE = Decimal("0.12")
DAILY_MAX_MM = Decimal("300")
MAX_MISSING_RATIO = Decimal("0.10")
MAX_GAP_DAYS = 5
NDVI_BASELINE = Decimal("0.57")


def q1(v: Decimal) -> Decimal:
    return v.quantize(Decimal("0.1"), rounding=ROUND_HALF_EVEN)


def q2(v: Decimal) -> Decimal:
    return v.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)


def dmean(values: list[Decimal]) -> Decimal:
    return sum(values, ZERO) / Decimal(len(values))


def dstd(values: list[Decimal]) -> Decimal:
    mu = dmean(values)
    var = sum(((v - mu) ** 2 for v in values), ZERO) / Decimal(len(values))
    return var.sqrt() if var > ZERO else ZERO


# ---------------------------------------------------------------- leitura
def load_station(path: Path) -> tuple[dict[date, Decimal | None], dict[str, str]]:
    data: dict[date, Decimal | None] = {}
    meta: dict[str, str] | None = None
    with path.open(encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.reader(fh))
    for r in rows[1:]:
        if len(r) < 6 or not r[5].strip():
            continue
        if meta is None:
            meta = {"lat": r[1].strip(), "lon": r[2].strip(), "altitudeM": r[4].strip()}
        d = r[5].strip()
        if "/" in d:
            dd, mm, yy = d.split("/")
            dt = date(int(yy), int(mm), int(dd))
        else:
            dt = date.fromisoformat(d)
        v = r[6].strip() if len(r) > 6 else ""
        data[dt] = None if v == "" else Decimal(v)
    assert meta is not None, f"Ficheiro sem dados: {path}"
    return data, meta


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ---------------------------------------------------------------- janelas e épocas
def md(s: str) -> tuple[int, int]:
    m, d = s.split("-")
    return int(m), int(d)


def window_dates(win: dict[str, str], camp_year: int) -> tuple[date, date]:
    """Campanha agrícola de Setembro a Agosto: Out–Dez caem no ano em que a campanha começa."""
    sm, sd = md(win["start"])
    em, ed = md(win["end"])
    start_year = camp_year if sm >= 9 else camp_year + 1
    end_year = camp_year if em >= 9 else camp_year + 1
    if (em, ed) == (2, 28) and end_year % 4 == 0:
        ed = 29
    return date(start_year, sm, sd), date(end_year, em, ed)


def season_label(camp_year: int) -> str:
    return f"{camp_year}/{str(camp_year + 1)[2:]}"


def clean(v: Decimal | None) -> Decimal | None:
    """A.7: em falta, negativo ou > 300 mm/dia conta como falha (quarentena)."""
    return None if v is None or v < ZERO or v > DAILY_MAX_MM else v


def season_stats(data: dict[date, Decimal | None], d0: date, d1: date) -> tuple[Decimal, Decimal, int, bool]:
    tot, n, miss, run, maxrun = ZERO, 0, 0, 0, 0
    d = d0
    while d <= d1:
        n += 1
        v = clean(data.get(d))
        if v is None:
            miss += 1
            run += 1
            maxrun = max(maxrun, run)
        else:
            tot += v
            run = 0
        d += timedelta(days=1)
    ratio = Decimal(miss) / Decimal(n)
    valid = ratio <= MAX_MISSING_RATIO and maxrun <= MAX_GAP_DAYS
    return q1(tot), ratio, maxrun, valid


def dekads(d0: date, d1: date) -> list[tuple[str, date, date]]:
    """Décadas do calendário (1–10, 11–20, 21–fim do mês) dentro da janela."""
    out, d = [], d0
    while d <= d1:
        if d.day <= 10:
            end, k = date(d.year, d.month, 10), 1
        elif d.day <= 20:
            end, k = date(d.year, d.month, 20), 2
        else:
            nxt = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
            end, k = nxt - timedelta(days=1), 3
        end = min(end, d1)
        out.append((f"{d.year}-{d.month:02d}-D{k}", d, end))
        d = end + timedelta(days=1)
    return out


def sum_days(data: dict[date, Decimal | None], a: date, b: date) -> Decimal:
    s, d = ZERO, a
    while d <= b:
        s += clean(data.get(d)) or ZERO
        d += timedelta(days=1)
    return s


def percentile95(values: list[Decimal]) -> Decimal:
    v = sorted(values)
    if not v:
        return ZERO
    pos = Decimal("0.95") * Decimal(len(v) - 1)
    lo = int(pos)
    hi = min(lo + 1, len(v) - 1)
    return v[lo] + (v[hi] - v[lo]) * (pos - Decimal(lo))


def payout_pct(index_pct: Decimal) -> Decimal:
    for limit, pay in reversed(DROUGHT_TIERS):
        if index_pct < limit:
            return pay
    return ZERO


# ---------------------------------------------------------------- índices da demo (SPI-3, CDD, NDVI estimado)
def trailing_90(data: dict[date, Decimal | None], end: date) -> Decimal:
    return sum_days(data, end - timedelta(days=89), end)


def spi3(data: dict[date, Decimal | None], end: date, years: list[int]) -> Decimal:
    """Anomalia padronizada da chuva dos últimos 90 dias face à mesma data nos outros anos (aproximação do SPI-3)."""
    vals = []
    for y in years:
        try:
            e = end.replace(year=y)
        except ValueError:
            e = end.replace(year=y, day=28)
        vals.append(trailing_90(data, e))
    sd = dstd(vals)
    if sd == ZERO:
        return ZERO
    return (trailing_90(data, end) - dmean(vals)) / sd


def cdd(data: dict[date, Decimal | None], end: date) -> int:
    n, d = 0, end
    while True:
        v = clean(data.get(d))
        if v is None or v >= Decimal("1"):
            return n
        n += 1
        d -= timedelta(days=1)


# ---------------------------------------------------------------- construção
def build_station(fname: str, src: Path, crop_maps: dict[str, CropSuitabilityMap]) -> tuple[dict, dict, tuple]:
    pixel_id, name, muni, kind = STATIONS[fname]
    path = src / fname
    data, meta = load_station(path)
    years = sorted({d.year for d in data})
    satellite = kind != "INAMET_STATION"

    windows_out: dict[str, dict] = {}
    for wid, win in WINDOWS.items():
        seasons = []
        for cy in range(years[0] - 1, years[-1] + 1):
            d0, d1 = window_dates(win, cy)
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
            d0, d1 = window_dates(win, int(s["season"][:4]))
            total = sum_days(data, d0, d1)
            cum = ZERO
            for k, (_, a, b) in enumerate(dekads(d0, d1)):
                cum += sum_days(data, a, b)
                if len(remaining_by_k) <= k:
                    remaining_by_k.append([])
                remaining_by_k[k].append(max(ZERO, total - cum))
        p95 = [str(q1(percentile95(v))) for v in remaining_by_k]
        p95[-1] = "0.0"

        r = [payout_pct(t / normal * HUNDRED) for t in totals]
        pe = dmean(r) / HUNDRED
        sigma = dstd(r) / HUNDRED
        n = len(totals)
        lam = Decimal("0.40") if (satellite or n < 30) else Decimal("0.30")
        rate = (pe + lam * sigma) / (Decimal("1") - LOAD)
        worst = min(valid_seasons, key=lambda s: Decimal(s["rainfallMm"]))

        windows_out[wid] = {
            "productCode": win["product"],
            "crop": win["crop"],
            "startMonthDay": win["start"],
            "endMonthDay": win["end"],
            "normalMm": str(normal),
            "validSeasons": n,
            "excludedSeasons": [s["season"] for s in seasons if not s["valid"]],
            "limitsMm": {str(limit): str(q2(normal * limit / HUNDRED)) for limit, _ in DROUGHT_TIERS},
            "p95RemainingByDekad": p95,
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
            "seasons": seasons,
        }

    suit = {crop: cmap.classify(float(meta["lon"]), float(meta["lat"])) for crop, cmap in crop_maps.items()}  # noqa: RN-57 geometria
    pixel = {
        "pixelId": pixel_id,
        "stationName": name,
        "stationFile": fname,
        "sourceType": kind,
        "seriesFilledBySatellite": satellite,
        "province": "Cuanza Sul",
        "municipality": muni,
        "climateZoneCode": "R3",
        "lat": meta["lat"],
        "lon": meta["lon"],
        "altitudeM": meta["altitudeM"],
        "suitability": suit,
        "windows": windows_out,
    }
    return pixel, {"sha256": sha256_file(path), "pixelId": pixel_id}, (data, years)


def build_demo(pixel_id: str, pixel: dict, data: dict, years: list[int], raw_sha: str) -> tuple[list, list]:
    """Épocas de demonstração do CS-MILHO: a seca mais forte e o ano mais perto da normal."""
    wmilho = pixel["windows"]["MILHO_NOV_MAR"]
    normal = Decimal(wmilho["normalMm"])
    valid = [s for s in wmilho["seasons"] if s["valid"]]
    idx = lambda s: Decimal(s["rainfallMm"]) / normal * HUNDRED  # noqa: E731
    with_event = sorted([s for s in valid if payout_pct(idx(s)) > ZERO], key=lambda s: Decimal(s["rainfallMm"]))
    no_event = sorted([s for s in valid if payout_pct(idx(s)) == ZERO], key=lambda s: abs(Decimal(s["rainfallMm"]) - normal))
    chosen = with_event[:1] + no_event[:1]
    # Terceira réplica: risco de base real. A estação de referência não paga e a estação vizinha (Cela Bambuca,
    # 18,5 km) pagaria 25%: possível perda sem pagamento, que vai ao Operador (quadrante Q2).
    chosen += [s for s in valid if s["season"] in BASIS_RISK_DEMO_SEASONS and s not in chosen]

    observations, demo_seasons = [], []
    REPLAY_DIR.mkdir(parents=True, exist_ok=True)
    for s in chosen:
        d0, d1 = window_dates(WINDOWS["MILHO_NOV_MAR"], int(s["season"][:4]))
        dks = dekads(d0, d1)
        other_years = [y for y in years if y != d1.year]
        rows, cum = [], ZERO
        for k, (key, a, b) in enumerate(dks):
            rain = sum_days(data, a, b)
            cum += rain
            expected_to_date = normal * Decimal(k + 1) / Decimal(len(dks))
            ndvi = min(Decimal("0.80"), max(Decimal("0.15"), NDVI_BASELINE * cum / expected_to_date))
            rows.append([
                s["season"], key, a.isoformat(), b.isoformat(), str(q2(rain)), str(q1(cum)),
                wmilho["p95RemainingByDekad"][k], str(q2(ndvi)), str(q2(spi3(data, b, other_years))), str(cdd(data, b)),
            ])
            observations.append({
                "datasetVersion": "inamet-cuanza-sul-v1",
                "observedDate": b.isoformat(),
                "pixelId": pixel_id,
                "qualityFlag": "VALID",
                "rawFileRef": STATIONS_BY_PIXEL[pixel_id],
                "rawFileSha256": raw_sha,
                "sourceCode": "FONTE_COMBINADA_NACIONAL",
                "unit": "mm",
                "valueDecimal": str(q2(rain)),
                "variable": "PRECIP_MM",
            })
        out = REPLAY_DIR / (s["season"].replace("/", "_") + ".csv")
        with out.open("w", encoding="utf-8", newline="") as fh:
            w = csv.writer(fh, lineterminator="\n")
            w.writerow(["season", "dekad_key", "dekad_start", "dekad_end", "rainfall_mm", "accumulated_mm",
                        "p95_remaining_mm", "ndvi", "spi_3", "cdd"])
            w.writerows(rows)
        demo_seasons.append({
            "season": s["season"],
            "rainfallMm": s["rainfallMm"],
            "indexPct": str(q2(idx(s))),
            "payoutPct": str(payout_pct(idx(s))),
            "replayFile": out.name,
        })
    return observations, demo_seasons


def main() -> int:
    src = Path(sys.argv[1])
    crops = Path(sys.argv[2])
    demo_pixel = "AO-CSU-CELA-EEAC"

    crop_maps = {crop: CropSuitabilityMap(str(crops / f"{geo}.geojson")) for crop, geo in SUITABILITY_CROPS.items()}
    pixels, provenance, demo_ctx = {}, {}, None
    for fname in STATIONS:
        pixel, prov, ctx = build_station(fname, src, crop_maps)
        pixels[pixel["pixelId"]] = pixel
        provenance[fname] = prov
        if pixel["pixelId"] == demo_pixel:
            demo_ctx = ctx

    data, years = demo_ctx
    observations, demo_seasons = build_demo(
        demo_pixel, pixels[demo_pixel], data, years, provenance[STATIONS_BY_PIXEL[demo_pixel]]["sha256"]
    )

    grid = build_suitability_grid(
        str(crops), SUITABILITY_CROPS, GRID_BOUNDS["lon_min"], GRID_BOUNDS["lon_max"],
        GRID_BOUNDS["lat_min"], GRID_BOUNDS["lat_max"], GRID_BOUNDS["step"],
    )

    cache = {
        "schemaVersion": "2.0",
        "generatedAtUtc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "province": "Cuanza Sul",
        "rules": "Anexo A: A.2 (normal = média, σ populacional), A.3 (λ), A.5 (75/60/45 estritos), A.7 (qualidade)",
        "referenceRadiusKm": 20,
        "dataSourcesProvenance": {
            "dataset": "Séries diárias de precipitação INAMET — Cuanza Sul, 1991–2025 (Hackathon NOSSA/ITEL)",
            "license": "Uso exclusivo do Hackathon NOSSA/ITEL: as séries diárias brutas não entram nesta cache.",
            "files": provenance,
            "excludedStations": EXCLUDED,
            "suitabilitySource": "Mapas de aptidão das culturas (Culturas_agricolas, GeoJSON EPSG:32733)",
            "ndviNote": (
                "O NDVI do replay é uma estimativa derivada da chuva acumulada (0,57 × chuva ÷ normal até à data), "
                "não uma observação do GGPEN. Substituir pelo NDVI do GGPEN quando existir."
            ),
            "windowsNote": "Janelas provisórias: a confirmar com o calendário agrícola FAO GIEWS / INAMET.",
        },
        "demo": {"pixelId": demo_pixel, "productCode": "CS-MILHO", "windowId": "MILHO_NOV_MAR", "seasons": demo_seasons},
        "pixels": pixels,
        "suitabilityGrid": grid,
        "observations": observations,
    }

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = CACHE_DIR / CACHE_FILE
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")

    manifest_path = CACHE_DIR / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["artifacts"] = [a for a in manifest.get("artifacts", []) if a.get("file") != CACHE_FILE]
    manifest["artifacts"].append({
        "datasetVersion": "inamet-cuanza-sul-v1",
        "file": CACHE_FILE,
        "license": "INAMET (uso exclusivo Hackathon NOSSA/ITEL) — só agregados por época e década",
        "rawFileName": ",".join(sorted(STATIONS)),
        "rawFileSha256": sha256_file(cache_path),
        "recordCount": sum(len(w["seasons"]) for p in pixels.values() for w in p["windows"].values()),
        "sourceCode": "FONTE_COMBINADA_NACIONAL",
    })
    manifest["artifacts"].sort(key=lambda a: a["file"])
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n"
    )

    for pid, p in pixels.items():
        for w in p["windows"].values():
            c = w["calibration"]
            print(
                f"{pid:22s} {w['productCode']:12s} normal={w['normalMm']:>6s} n={w['validSeasons']:2d} "
                f"PE={c['expectedLossPct']:>5s}% sd={c['sigmaPct']:>5s}% act={c['activations']:2d} "
                f"lam={c['lambda']} taxa={c['commercialRatePct']:>5s}% {'VENDE' if c['sellable'] else 'NAO VENDE'} "
                f"apt={p['suitability'][w['crop']]}"
            )
    print("demo:", json.dumps(demo_seasons, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

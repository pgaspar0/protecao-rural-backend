"""Resumo da chuva por estação INAMET (Cuanza Sul e Icolo e Bengo): total anual e média mensal.

Serve o painel do Gestor (GET /admin/stations/precipitation). Só agregados, como as outras caches: a licença do
INAMET não permite redistribuir as séries diárias, que ficam fora do git.

  python -I data/pipeline/build_station_summaries.py data/datasets/cuanza-sul-inamet data/datasets/icolo-bengo-inamet

Regras (R50, sem inventar valores):
- total anual = soma dos dias com valor; ano válido só com no máximo 10% de dias em falta (senão mm = null);
- média mensal = média dos totais desse mês nos anos válidos para esse mês (no máximo 10% de dias em falta);
- arredondamento a 1 casa com ROUND_HALF_EVEN, só no valor final.
"""
from __future__ import annotations

import calendar
import hashlib
import json
import sys
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal
from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(PIPELINE_DIR))

import build_cuanza_sul as cs  # noqa: E402
import build_icolo_bengo as ib  # noqa: E402

CACHE_DIR = PIPELINE_DIR.parent / "cache"
CACHE_FILE = "inamet_station_summaries_1991_2025.json"
DATASET_VERSION = "inamet-station-summaries-v1"
GENERATED_AT_UTC = "2026-12-20T00:00:00Z"
LICENSE = "INAMET (uso exclusivo Hackathon NOSSA/ITEL) — só agregados anuais e mensais"
MAX_MISSING = Decimal("0.10")


def q1(v: Decimal) -> str:
    return str(v.quantize(Decimal("0.1"), rounding=ROUND_HALF_EVEN))


def summarise(data: dict[date, Decimal | None]) -> tuple[list[dict], list[dict], list[int]]:
    years = sorted({d.year for d in data})
    annual = []
    for y in years:
        n_days = 366 if calendar.isleap(y) else 365
        vals = [data.get(date.fromordinal(date(y, 1, 1).toordinal() + i)) for i in range(n_days)]
        missing = sum(1 for v in vals if v is None)
        valid = Decimal(missing) / Decimal(n_days) <= MAX_MISSING
        total = sum((v for v in vals if v is not None), Decimal("0"))
        annual.append({"year": y, "mm": q1(total) if valid else None, "missingDays": missing, "valid": valid})

    monthly = []
    for m in range(1, 13):
        totals = []
        for y in years:
            n = calendar.monthrange(y, m)[1]
            vals = [data.get(date(y, m, d)) for d in range(1, n + 1)]
            missing = sum(1 for v in vals if v is None)
            if Decimal(missing) / Decimal(n) <= MAX_MISSING:
                totals.append(sum((v for v in vals if v is not None), Decimal("0")))
        mean = sum(totals, Decimal("0")) / Decimal(len(totals)) if totals else None
        monthly.append({"month": m, "mm": q1(mean) if mean is not None else None, "years": len(totals)})
    return annual, monthly, years


def station_entry(pixel_id: str, name: str, municipality: str, kind: str, meta: dict, data: dict, province: str) -> dict:
    annual, monthly, years = summarise(data)
    return {
        "pixelId": pixel_id,
        "stationName": name,
        "province": province,
        "municipality": municipality,
        "sourceType": kind,
        "lat": meta["lat"],
        "lon": meta["lon"],
        "altitudeM": meta["altitudeM"],
        "firstYear": years[0],
        "lastYear": years[-1],
        "annual": annual,
        "monthlyMean": monthly,
    }


def build(cs_dir: Path, ib_dir: Path) -> dict:
    provinces: dict[str, dict] = {}
    raw_files: dict[str, str] = {}

    stations = []
    for fname, (pixel_id, name, municipality, kind) in cs.STATIONS.items():
        path = cs_dir / fname
        data, meta = cs.load_station(path)
        raw_files[fname] = hashlib.sha256(path.read_bytes()).hexdigest()
        stations.append(station_entry(pixel_id, name, municipality, kind, meta, data, "Cuanza Sul"))
    provinces["cuanza-sul"] = {
        "province": "Cuanza Sul",
        "excluded": [{"file": k, "reason": v} for k, v in cs.EXCLUDED.items()],
        "stations": stations,
    }

    series_path = ib_dir / ib.SERIES_FILE
    raw_files[ib.SERIES_FILE] = hashlib.sha256(series_path.read_bytes()).hexdigest()
    series = ib.load_series(series_path)
    stations = []
    for key, (pixel_id, name, municipality, kind) in ib.STATIONS.items():
        data, meta = series[key]
        stations.append(station_entry(pixel_id, name, municipality, kind, meta, data, ib.PROVINCE))
    provinces["icolo-e-bengo"] = {"province": ib.PROVINCE, "excluded": [], "stations": stations}

    return {
        "schemaVersion": "1.0",
        "datasetVersion": DATASET_VERSION,
        "generatedAtUtc": GENERATED_AT_UTC,
        "license": LICENSE,
        "rules": {
            "annual": "soma dos dias com valor; null se faltarem mais de 10% dos dias do ano",
            "monthlyMean": "média dos totais do mês nos anos com no máximo 10% de dias em falta",
            "rounding": "1 casa decimal, ROUND_HALF_EVEN, só no valor final",
        },
        "rawFilesSha256": raw_files,
        "provinces": provinces,
    }


def register_in_manifest(cache_bytes: bytes, record_count: int, raw_names: list[str]) -> None:
    manifest_path = CACHE_DIR / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    arts = [a for a in manifest["artifacts"] if a["file"] != CACHE_FILE]
    arts.append(
        {
            "sourceCode": "FONTE_COMBINADA_NACIONAL",
            "datasetVersion": DATASET_VERSION,
            "file": CACHE_FILE,
            "rawFileName": ",".join(sorted(raw_names)),
            "rawFileSha256": hashlib.sha256(cache_bytes).hexdigest(),
            "license": LICENSE,
            "recordCount": record_count,
        }
    )
    manifest["artifacts"] = sorted(arts, key=lambda a: a["file"])
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    out = build(Path(sys.argv[1]), Path(sys.argv[2]))
    payload = (json.dumps(out, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    (CACHE_DIR / CACHE_FILE).write_bytes(payload)
    count = sum(len(s["annual"]) + len(s["monthlyMean"]) for p in out["provinces"].values() for s in p["stations"])
    register_in_manifest(payload, count, list(out["rawFilesSha256"]))
    print(f"{CACHE_FILE}: {count} registos")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

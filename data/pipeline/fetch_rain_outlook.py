"""Retrato versionado do modelo de chuva esperada do Cuanza Sul (API de previsão da equipa).

Uso (a partir da raiz do repositório):
  python -I data/pipeline/fetch_rain_outlook.py [URL_BASE]

URL_BASE por omissão: variável RAIN_OUTLOOK_API_URL ou http://212.85.1.223:3007

Escreve:
  data/ml/rain_outlook_cuanza_sul.json   chuva esperada por mês (mm) para cada estação de referência,
                                          com o SHA-256 de cada resposta da API e a comparação com as
                                          normais INAMET da cache do Cuanza Sul.

Origem: "Cuanza-Sul Precipitation API" (FastAPI + RandomForest treinado com 2010–2025),
desenvolvida por Water Santana para a equipa (inventário no doc 07).

Regras:
  RN-85  o modelo NUNCA decide pagamentos: este ficheiro só serve a projecção informativa
         ("chuva esperada até ao fim da época"). A API lê o retrato; não chama o modelo em
         tempo real (fronteira api/ ↔ data/ e funcionamento offline no dia da demonstração).
  RN-57  valores em Decimal (o JSON das respostas é lido com parse_float=Decimal), sem float.
  Licença INAMET: o retrato tem só totais mensais esperados pelo modelo, nunca séries diárias.

Controlo de qualidade:
  Sazonalidade: no Cuanza Sul a época das chuvas é Outubro–Abril. Uma estação cujo mês de
  máxima chuva esperada cai em Maio–Setembro fica excluída (SAZONALIDADE_INVERTIDA). É o caso
  do Calulo, cuja série de origem tem a latitude sem sinal (ver excludedStations da cache).
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import ROUND_HALF_EVEN, Decimal
import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlencode
from urllib.request import Request, urlopen

PIPELINE_DIR = Path(__file__).resolve().parent
DATA_DIR = PIPELINE_DIR.parent
CACHE_FILE = DATA_DIR / "cache" / "cuanza_sul_inamet_1991_2025.json"
OUTPUT_FILE = DATA_DIR / "ml" / "rain_outlook_cuanza_sul.json"
DEFAULT_BASE_URL = "http://212.85.1.223:3007"
TIMEOUT_S = 20

# Estação da API → pixel da cache do Cuanza Sul. O Calulo não tem pixel (excluído na cache).
STATION_TO_PIXEL: dict[str, str | None] = {
    "CELA_EEAC": "AO-CSU-CELA-EEAC",
    "CELA_BAMBUCA": "AO-CSU-CELA-BAMBUCA",
    "GABELA": "AO-CSU-GABELA",
    "Mussunde (Virtual Station)": "AO-CSU-MUSSENDE",
    "Calulo (Virtual Station)": None,
}
RAINY_SEASON_MONTHS = {10, 11, 12, 1, 2, 3, 4}
ONE_DP = Decimal("0.1")
TWO_DP = Decimal("0.01")


def sha256_hex(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def get_json(base_url: str, path: str, params: dict[str, str] | None = None) -> tuple[dict, str, str]:
    """GET com tempo limite. Devolve (json com Decimal, url, sha256 dos bytes da resposta)."""
    url = f"{base_url.rstrip('/')}{path}"
    if params:
        url = f"{url}?{urlencode(params)}"
    req = Request(url, headers={"Accept": "application/json", "User-Agent": "protecao-rural-pipeline"})
    with urlopen(req, timeout=TIMEOUT_S) as resp:  # noqa: S310 (URL configurada pela equipa)
        raw = resp.read()
    return json.loads(raw.decode("utf-8"), parse_float=Decimal), url, sha256_hex(raw)


def month_of_max(monthly: dict[str, Decimal]) -> int:
    return int(max(monthly.items(), key=lambda kv: kv[1])[0])


def window_months(start_md: str, end_md: str) -> list[int]:
    """Meses de calendário cobertos por uma janela (ex.: 11-01 a 03-31 → [11, 12, 1, 2, 3])."""
    start, end = int(start_md[:2]), int(end_md[:2])
    months = [start]
    while months[-1] != end:
        months.append(months[-1] % 12 + 1)
    return months


def build_snapshot(base_url: str) -> dict:
    health, _, _ = get_json(base_url, "/health")
    if not health.get("model_loaded"):
        raise SystemExit("O modelo da API não está carregado (/health). Nada foi escrito.")
    stations_resp, _, stations_sha = get_json(base_url, "/stations")
    api_stations = {s["name"]: s for s in stations_resp["stations"]}

    cache = json.loads(CACHE_FILE.read_text(encoding="utf-8"), parse_float=Decimal)
    cache_sha = sha256_hex(CACHE_FILE.read_bytes())
    pixels_cache = cache["pixels"]

    model_name = None
    training_period = None
    stations_out: dict[str, dict] = {}
    excluded: dict[str, dict] = {}

    for station_name, pixel_id in STATION_TO_PIXEL.items():
        if station_name not in api_stations:
            raise SystemExit(f"Estação {station_name} não existe na API. Actualizar STATION_TO_PIXEL.")
        monthly: dict[str, Decimal] = {}
        responses: dict[str, str] = {}
        for month in range(1, 13):
            body, _, sha = get_json(base_url, "/predict", {"station": station_name, "month": str(month)})
            value = Decimal(str(body["predicted_precipitation_mm"]))
            if value < 0:
                raise SystemExit(f"Valor negativo da API para {station_name}, mês {month}.")
            monthly[str(month)] = value.quantize(TWO_DP, rounding=ROUND_HALF_EVEN)
            responses[str(month)] = sha
            model_name = body.get("model", model_name)
            training_period = body.get("training_period", training_period)

        peak = month_of_max(monthly)
        entry = {
            "apiStation": station_name,
            "altitudeM": str(api_stations[station_name]["altitude_m"]),
            "monthlyExpectedMm": {m: f"{v:.2f}" for m, v in monthly.items()},
            "peakMonth": peak,
            "responseSha256ByMonth": responses,
        }

        if peak not in RAINY_SEASON_MONTHS or pixel_id is None:
            entry["reason"] = (
                "SAZONALIDADE_INVERTIDA: o mês de máxima chuva esperada "
                f"({peak}) cai fora da época das chuvas (Out–Abr). Mesma falha da série CaculoVS "
                "(latitude sem sinal). Excluída até a série e o modelo serem corrigidos."
                if peak not in RAINY_SEASON_MONTHS
                else "Sem estação de referência na cache do Cuanza Sul."
            )
            excluded[station_name] = entry
            continue

        # Comparação com as normais INAMET de cada janela (meses completos da janela).
        agreement = {}
        for window_id, win in pixels_cache[pixel_id]["windows"].items():
            months = window_months(win["startMonthDay"], win["endMonthDay"])
            model_sum = sum((monthly[str(m)] for m in months), Decimal("0")).quantize(ONE_DP, rounding=ROUND_HALF_EVEN)
            normal = Decimal(str(win["normalMm"]))
            ratio = (model_sum / normal * 100).quantize(TWO_DP, rounding=ROUND_HALF_EVEN)
            agreement[window_id] = {
                "productCode": win["productCode"],
                "modelWindowSumMm": f"{model_sum}",
                "inametNormalMm": f"{normal}",
                "modelPctOfNormal": f"{ratio}",
            }
        entry["agreementWithInametNormal"] = agreement
        stations_out[pixel_id] = entry

    return {
        "schemaVersion": "1.0",
        "kind": "RAIN_OUTLOOK",
        "generatedAtUtc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "decidesPayment": False,
        "rule": "RN-85",
        "usage": (
            "Projecção informativa da chuva até ao fim da janela: chuva medida + chuva esperada pelo modelo "
            "nos dias que faltam. Nunca entra no cálculo de pagamentos, prémios ou sinistros."
        ),
        "source": {
            "name": "Cuanza-Sul Precipitation API",
            "author": "Water Santana (equipa Protecção Rural)",
            "baseUrl": base_url,
            "model": model_name,
            "trainingPeriod": training_period,
            "modelInputs": ["estação", "mês", "altitude"],
            "limitation": (
                "O modelo não usa dados do ano em curso: dá a chuva típica de cada mês (normal aprendida), "
                "não uma previsão sazonal da anomalia."
            ),
            "stationsResponseSha256": stations_sha,
        },
        "comparedWith": {"file": CACHE_FILE.name, "sha256": cache_sha},
        "stations": stations_out,
        "excludedStations": excluded,
    }


def main(argv: list[str]) -> int:
    base_url = argv[1] if len(argv) > 1 else os.environ.get("RAIN_OUTLOOK_API_URL", DEFAULT_BASE_URL)
    snapshot = build_snapshot(base_url)
    OUTPUT_FILE.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    print(f"Escrito {OUTPUT_FILE.relative_to(DATA_DIR.parent)}: {len(snapshot['stations'])} estações, "
          f"{len(snapshot['excludedStations'])} excluídas.")
    for pixel_id, st in snapshot["stations"].items():
        ratios = ", ".join(f"{a['productCode']} {a['modelPctOfNormal']}%" for a in st["agreementWithInametNormal"].values())
        print(f"  {pixel_id}: {ratios}")
    for name, st in snapshot["excludedStations"].items():
        print(f"  EXCLUÍDA {name}: pico no mês {st['peakMonth']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))

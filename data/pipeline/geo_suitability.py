"""Aptidão das culturas a partir dos mapas oficiais (GeoJSON em EPSG:32733, UTM 33S).

Geometria pura: converte lon/lat em UTM 33S e testa ponto-em-polígono. Não entra em
contas de dinheiro, por isso usa vírgula flutuante (fora da regra RN-57 do pipeline).

Classes devolvidas: MUITO_BOA, BOA, SATISFATORIA, NAO_SATISFATORIA ou SEM_MAPA
(o ponto não cai em nenhum polígono da cultura).
"""

from __future__ import annotations

import json
import math
import os

SUITABILITY_CODES = {
    "MUITO_BOA": "M",
    "BOA": "B",
    "SATISFATORIA": "S",
    "NAO_SATISFATORIA": "N",
    "SEM_MAPA": "-",
}


def to_utm33s(lon: float, lat: float) -> tuple[float, float]:
    a = 6378137.0
    f = 1 / 298.257223563
    k0 = 0.9996
    e2 = f * (2 - f)
    ep2 = e2 / (1 - e2)
    lon0 = math.radians(15)
    phi = math.radians(lat)
    lam = math.radians(lon)
    n = a / math.sqrt(1 - e2 * math.sin(phi) ** 2)
    t = math.tan(phi) ** 2
    c = ep2 * math.cos(phi) ** 2
    aa = math.cos(phi) * (lam - lon0)
    m = a * (
        (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi
        - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * math.sin(2 * phi)
        + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * math.sin(4 * phi)
        - (35 * e2 ** 3 / 3072) * math.sin(6 * phi)
    )
    x = k0 * n * (aa + (1 - t + c) * aa ** 3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * ep2) * aa ** 5 / 120) + 500000
    y = k0 * (
        m
        + n * math.tan(phi) * (
            aa * aa / 2
            + (5 - t + 9 * c + 4 * c * c) * aa ** 4 / 24
            + (61 - 58 * t + t * t + 600 * c - 330 * ep2) * aa ** 6 / 720
        )
    ) + 10000000
    return x, y


def _in_ring(x: float, y: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def normalize_suitability(raw: str | None) -> str:
    s = (raw or "").strip().lower().replace("miuto", "muito")
    if s.startswith("muito boa"):
        return "MUITO_BOA"
    if s.startswith("boa"):
        return "BOA"
    if s.startswith("satisf"):
        return "SATISFATORIA"
    if s.startswith("nao") or s.startswith("não"):
        return "NAO_SATISFATORIA"
    return "SEM_MAPA"


class CropSuitabilityMap:
    """Um mapa de aptidão (um ficheiro GeoJSON por cultura)."""

    def __init__(self, geojson_path: str) -> None:
        with open(geojson_path, encoding="utf-8") as fh:
            data = json.load(fh)
        self.features = []
        for ft in data["features"]:
            g = ft["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            boxes = []
            for p in polys:
                xs = [c[0] for c in p[0]]
                ys = [c[1] for c in p[0]]
                boxes.append((min(xs), max(xs), min(ys), max(ys), p))
            self.features.append((normalize_suitability(ft["properties"].get("SUITABILIT")), boxes))

    def classify(self, lon: float, lat: float) -> str:
        x, y = to_utm33s(lon, lat)
        for cls, boxes in self.features:
            for x0, x1, y0, y1, p in boxes:
                if x0 <= x <= x1 and y0 <= y <= y1 and _in_ring(x, y, p[0]) and not any(
                    _in_ring(x, y, h) for h in p[1:]
                ):
                    return cls
        return "SEM_MAPA"


def build_suitability_grid(
    crops_dir: str,
    crops: dict[str, str],
    lon_min: str,
    lon_max: str,
    lat_min: str,
    lat_max: str,
    step: str,
) -> dict:
    """Grelha regular (lat de norte para sul, lon de oeste para este) com um código por célula.

    Os limites chegam como texto (ex.: "13.30") e a grelha é indexada por inteiros, para que
    a API encontre a célula de uma parcela sem ambiguidades de arredondamento.
    """
    scale = 1000
    lo0, lo1 = round(float(lon_min) * scale), round(float(lon_max) * scale)
    la0, la1 = round(float(lat_min) * scale), round(float(lat_max) * scale)
    st = round(float(step) * scale)
    cols = (lo1 - lo0) // st + 1
    rows = (la1 - la0) // st + 1
    maps = {crop: CropSuitabilityMap(os.path.join(crops_dir, geo + ".geojson")) for crop, geo in crops.items()}
    out = {}
    for crop, cmap in maps.items():
        lines = []
        for r in range(rows):
            lat = (la1 - r * st) / scale
            line = "".join(SUITABILITY_CODES[cmap.classify((lo0 + c * st) / scale, lat)] for c in range(cols))
            lines.append(line)
        out[crop] = lines
    return {
        "lonMin": lon_min,
        "latMax": lat_max,
        "stepDeg": step,
        "cols": cols,
        "rows": rows,
        "codes": {v: k for k, v in SUITABILITY_CODES.items()},
        "crops": out,
    }

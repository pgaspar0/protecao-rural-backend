import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const GeoTIFF = require('../../api/node_modules/geotiff');

const CONCURRENCY = 5;
const RETRY_DELAYS_MS = [1500, 3000, 6000, 10000, 15000];
const NODATA_CUTOFF = -100;
const GEOTIFF_HTTP_OPTS = { blockSize: 32 * 1024, cacheSize: 16 };

const remoteMetadataByUrl = new Map();
const originalFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url;
  const response = await originalFetch(input, init);
  if (url && !remoteMetadataByUrl.has(url)) {
    const contentLength = response.headers.get('content-length');
    const contentRange = response.headers.get('content-range');
    let parsedSize = contentLength;
    if (contentRange && contentRange.includes('/')) {
      const totalPart = contentRange.split('/')[1];
      if (totalPart && totalPart !== '*') {
        parsedSize = totalPart;
      }
    }
    remoteMetadataByUrl.set(url, {
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
      contentLength: parsedSize,
    });
  }
  return response;
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidValue(val) {
  return typeof val === 'number' && Number.isFinite(val) && val > NODATA_CUTOFF;
}

function findNearestNeighborValue(band, winLeft, winTop, winWidth, winHeight, col, row) {
  let bestVal = null;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) {
        continue;
      }
      const nc = col + dx;
      const nr = row + dy;
      if (nc < winLeft || nc >= winLeft + winWidth || nr < winTop || nr >= winTop + winHeight) {
        continue;
      }
      const candidate = band[(nr - winTop) * winWidth + (nc - winLeft)];
      if (isValidValue(candidate) && candidate >= 0) {
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestVal = candidate;
        }
      }
    }
  }
  return bestVal;
}

async function processDekad(item, pixels) {
  let lastError = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const tiff = await GeoTIFF.fromUrl(item.url, {}, GEOTIFF_HTTP_OPTS);
      const img = await tiff.getImage();
      const [ox, oy] = img.getOrigin();
      const [rx, ry] = img.getResolution();
      const imgWidth = img.getWidth();
      const imgHeight = img.getHeight();

      const coords = pixels.map((px) => {
        const col = Math.floor((Number(px.lon) - ox) / rx);
        const row = Math.floor((Number(px.lat) - oy) / ry);
        return { pixelId: px.pixelId, col, row };
      });

      const pixelValues = await Promise.all(
        coords.map(async (c) => {
          let val = null;
          let usedNeighbor = false;
          if (c.col >= 0 && c.col < imgWidth && c.row >= 0 && c.row < imgHeight) {
            const [band] = await img.readRasters({
              window: [c.col, c.row, c.col + 1, c.row + 1],
            });
            const rawVal = band[0];
            if (isValidValue(rawVal)) {
              val = rawVal;
            } else {
              const winLeft = Math.max(0, c.col - 1);
              const winTop = Math.max(0, c.row - 1);
              const winRight = Math.min(imgWidth, c.col + 2);
              const winBottom = Math.min(imgHeight, c.row + 2);
              const [nbBand] = await img.readRasters({
                window: [winLeft, winTop, winRight, winBottom],
              });
              const neighborVal = findNearestNeighborValue(
                nbBand,
                winLeft,
                winTop,
                winRight - winLeft,
                winBottom - winTop,
                c.col,
                c.row,
              );
              if (neighborVal !== null) {
                val = neighborVal;
                usedNeighbor = true;
              }
            }
          }
          return {
            pixelId: c.pixelId,
            valueStr: val !== null ? val.toFixed(4) : null,
            usedNeighbor,
          };
        }),
      );

      const meta = remoteMetadataByUrl.get(item.url) ?? {};
      return {
        dekad: item,
        meta: {
          filename: item.filename,
          url: item.url,
          observedDate: item.observedDate,
          etag: meta.etag ?? null,
          lastModified: meta.lastModified ?? null,
          contentLength: meta.contentLength ?? null,
        },
        pixelValues,
      };
    } catch (err) {
      lastError = err;
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
      }
    }
  }
  throw new Error(`Failed ${item.url}: ${lastError?.message ?? String(lastError)}`);
}

function loadCheckpoint(checkpointPath) {
  const map = new Map();
  if (!checkpointPath || !fs.existsSync(checkpointPath)) {
    return map;
  }
  const lines = fs.readFileSync(checkpointPath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed?.dekad?.filename && Array.isArray(parsed?.pixelValues)) {
        map.set(parsed.dekad.filename, parsed);
      }
    } catch {
      // Ignore partial trailing line from an interrupted run
    }
  }
  return map;
}

async function main() {
  const configPath = process.argv[2];
  const outputPath = process.argv[3];
  const checkpointPath = process.argv[4];
  if (!configPath || !outputPath) {
    console.error('Usage: node extract_chirps_v3_range.mjs <config.json> <output.json> [checkpoint.jsonl]');
    process.exit(1);
  }

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const pixels = config.pixels;
  const dekads = config.dekads;

  const checkpointMap = loadCheckpoint(checkpointPath);
  const results = new Array(dekads.length);
  const pendingIndices = [];

  for (let i = 0; i < dekads.length; i += 1) {
    const cached = checkpointMap.get(dekads[i].filename);
    if (cached && cached.pixelValues.length === pixels.length) {
      results[i] = cached;
    } else {
      pendingIndices.push(i);
    }
  }

  if (checkpointMap.size > 0) {
    console.error(
      `[chirps-v3] Resuming from checkpoint: ${dekads.length - pendingIndices.length}/${dekads.length} cached`,
    );
  }

  let nextPtr = 0;
  let completed = dekads.length - pendingIndices.length;
  const failures = [];

  async function worker() {
    while (true) {
      const ptr = nextPtr;
      nextPtr += 1;
      if (ptr >= pendingIndices.length) {
        return;
      }
      const current = pendingIndices[ptr];
      const item = dekads[current];
      try {
        const res = await processDekad(item, pixels);
        results[current] = res;
        if (checkpointPath) {
          fs.appendFileSync(checkpointPath, `${JSON.stringify(res)}\n`, 'utf8');
        }
      } catch (err) {
        failures.push({ url: item.url, error: err?.message ?? String(err) });
      } finally {
        completed += 1;
        if (completed % 36 === 0 || completed === dekads.length) {
          console.error(
            `[chirps-v3] ${completed}/${dekads.length} dekads processed (failures=${failures.length})`,
          );
        }
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(CONCURRENCY, pendingIndices.length); i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);

  if (failures.length > 0) {
    console.error('Failed dekads:', JSON.stringify(failures.slice(0, 10), null, 2));
    process.exit(2);
  }

  const remoteFiles = [];
  const rows = [];
  for (const res of results) {
    remoteFiles.push(res.meta);
    for (const pv of res.pixelValues) {
      rows.push({
        pixelId: pv.pixelId,
        observedDate: res.dekad.observedDate,
        season: res.dekad.season,
        dekadIndexInSeason: res.dekad.dekadIndexInSeason,
        valueStr: pv.valueStr,
        usedNeighbor: pv.usedNeighbor,
      });
    }
  }

  fs.writeFileSync(outputPath, JSON.stringify({ remoteFiles, rows }), 'utf8');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

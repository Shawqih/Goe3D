import { fromBlob, fromUrl } from 'geotiff';
import {
  createProjector,
  detectClientEpsgFromGeoKeys,
  ensureClientEpsg,
} from './clientProjRegistry.ts';
import type { CompiledTerrainDataset, DemInspectionResult } from './types.ts';

export interface LocalDemGrid {
  id: string;
  name: string;
  source: string;
  sourceCrs: string;
  targetCrs: string;
  reprojectionEngine: string;
  /** WGS84 [west, south, east, north] in decimal degrees */
  bounds: [number, number, number, number];
  width: number;
  height: number;
  minElevation: number;
  maxElevation: number;
  meanElevation: number;
  pixelScaleMeters: number;
  noDataValue: number | null;
  /** Row-major Float32 elevations: row 0 = north (bounds[3]), col 0 = west (bounds[0]) */
  heights: Float32Array;
  minZoom: number;
  maxZoom: number;
  tileCount: number;
  attribution: string;
  license: string;
  createdAt: string;
}

const DB_NAME = 'geosurvey_dem_store';
const DB_VERSION = 1;
const STORE_NAME = 'dems';

const memoryDems = new Map<string, LocalDemGrid>();
let activeDemId: string | null = null;

function generateId(prefix = 'dem'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function estimatePixelScaleMeters(bounds: [number, number, number, number], width: number, height: number): number {
  const [w, s, e, n] = bounds;
  const midLatRad = (((s + n) * 0.5) * Math.PI) / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLon = Math.max(1000, 111320 * Math.cos(midLatRad));
  const dx = (Math.abs(e - w) * metersPerDegLon) / Math.max(1, width - 1);
  const dy = (Math.abs(n - s) * metersPerDegLat) / Math.max(1, height - 1);
  return Number((((dx + dy) * 0.5)).toFixed(1));
}

function estimateVirtualTileCount(bounds: [number, number, number, number], maxZoom: number): number {
  const [w, s, e, n] = bounds;
  const lonSpan = Math.max(0.001, Math.abs(e - w));
  const latSpan = Math.max(0.001, Math.abs(n - s));
  let total = 0;
  for (let z = 0; z <= Math.min(14, Math.max(1, maxZoom)); z++) {
    const tilesX = Math.max(1, Math.ceil((lonSpan / 360) * (1 << z)));
    const tilesY = Math.max(1, Math.ceil((latSpan / 180) * (1 << z)));
    total += tilesX * tilesY;
  }
  return total;
}

export function gridToCompiledDataset(grid: LocalDemGrid): CompiledTerrainDataset {
  return {
    id: grid.id,
    name: grid.name,
    source: grid.source,
    attribution: grid.attribution,
    license: grid.license,
    sourceCrs: grid.sourceCrs,
    targetCrs: grid.targetCrs,
    reprojectionEngine: grid.reprojectionEngine,
    bounds: grid.bounds,
    minZoom: grid.minZoom,
    maxZoom: grid.maxZoom,
    tileCount: grid.tileCount,
    minElevation: grid.minElevation,
    maxElevation: grid.maxElevation,
    createdAt: grid.createdAt,
    layerUrl: `local-dem://${grid.id}`,
    isClientLocal: true,
    gridWidth: grid.width,
    gridHeight: grid.height,
  };
}

// ---------- In-Memory Live Registry ----------

export function registerLocalDemInMemory(grid: LocalDemGrid): void {
  memoryDems.set(grid.id, grid);
}

export function getLocalDemFromMemory(id: string): LocalDemGrid | null {
  return memoryDems.get(id) || null;
}

export function setActiveLocalDemId(id: string | null): void {
  activeDemId = id;
}

export function getActiveLocalDem(): LocalDemGrid | null {
  if (!activeDemId) return null;
  return memoryDems.get(activeDemId) || null;
}

export function sampleDemGridBilinear(grid: LocalDemGrid, lon: number, lat: number): number | null {
  const [west, south, east, north] = grid.bounds;
  if (lon < west || lon > east || lat < south || lat > north) return null;
  const w = grid.width;
  const h = grid.height;
  if (w < 2 || h < 2) return null;

  const fx = ((lon - west) / Math.max(1e-12, east - west)) * (w - 1);
  // row 0 = north, row h-1 = south
  const fy = ((north - lat) / Math.max(1e-12, north - south)) * (h - 1);

  const x0 = Math.max(0, Math.min(w - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(fy)));
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);

  const dx = fx - x0;
  const dy = fy - y0;

  const z00 = grid.heights[y0 * w + x0];
  const z10 = grid.heights[y0 * w + x1];
  const z01 = grid.heights[y1 * w + x0];
  const z11 = grid.heights[y1 * w + x1];

  const valid = [z00, z10, z01, z11].filter((v) => Number.isFinite(v));
  if (valid.length === 0) return null;
  const fallback = valid[0];
  const a = Number.isFinite(z00) ? z00 : fallback;
  const b = Number.isFinite(z10) ? z10 : fallback;
  const c = Number.isFinite(z01) ? z01 : fallback;
  const d = Number.isFinite(z11) ? z11 : fallback;

  const top = a * (1 - dx) + b * dx;
  const bot = c * (1 - dx) + d * dx;
  const val = top * (1 - dy) + bot * dy;
  return Number.isFinite(val) ? val : null;
}

/**
 * Samples the active imported DEM first; if outside bounds, checks other imported local DEMs.
 * Returns null if no local DEM covers (lon, lat).
 */
export function sampleRegisteredDemElevation(
  lon: number,
  lat: number
): { elevation: number; source: string; demId: string } | null {
  const active = getActiveLocalDem();
  if (active) {
    const z = sampleDemGridBilinear(active, lon, lat);
    if (z !== null) {
      return { elevation: z, source: active.name, demId: active.id };
    }
  }
  for (const grid of memoryDems.values()) {
    if (active && grid.id === active.id) continue;
    const z = sampleDemGridBilinear(grid, lon, lat);
    if (z !== null) {
      return { elevation: z, source: grid.name, demId: grid.id };
    }
  }
  return null;
}

// ---------- IndexedDB Persistence ----------

function openDemDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open DEM IndexedDB.'));
  });
}

export async function saveLocalDem(grid: LocalDemGrid): Promise<void> {
  memoryDems.set(grid.id, grid);
  try {
    const db = await openDemDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        ...grid,
        heightsBuffer: grid.heights.buffer.slice(
          grid.heights.byteOffset,
          grid.heights.byteOffset + grid.heights.byteLength
        ),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Keep grid live in memory even if device storage quota is tight
  }
}

export async function listLocalDems(): Promise<LocalDemGrid[]> {
  try {
    const db = await openDemDb();
    if (!db) return Array.from(memoryDems.values());
    const stored = await new Promise<Array<LocalDemGrid & { heightsBuffer?: ArrayBuffer }>>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      }
    );

    const out: LocalDemGrid[] = [];
    for (const row of stored) {
      const heights = row.heights instanceof Float32Array
        ? row.heights
        : row.heightsBuffer
          ? new Float32Array(row.heightsBuffer)
          : new Float32Array(0);
      if (heights.length === 0) continue;
      const grid: LocalDemGrid = {
        ...row,
        heights,
      };
      delete (grid as unknown as Record<string, unknown>).heightsBuffer;
      memoryDems.set(grid.id, grid);
      out.push(grid);
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch {
    return Array.from(memoryDems.values());
  }
}

export async function getLocalDem(id: string): Promise<LocalDemGrid | null> {
  const cached = memoryDems.get(id);
  if (cached) return cached;
  try {
    const db = await openDemDb();
    if (!db) return null;
    const row = await new Promise<(LocalDemGrid & { heightsBuffer?: ArrayBuffer }) | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }
    );
    if (!row) return null;
    const heights = row.heights instanceof Float32Array
      ? row.heights
      : row.heightsBuffer
        ? new Float32Array(row.heightsBuffer)
        : new Float32Array(0);
    if (heights.length === 0) return null;
    const grid: LocalDemGrid = { ...row, heights };
    delete (grid as unknown as Record<string, unknown>).heightsBuffer;
    memoryDems.set(grid.id, grid);
    return grid;
  } catch {
    return null;
  }
}

export async function deleteLocalDem(id: string): Promise<void> {
  memoryDems.delete(id);
  if (activeDemId === id) activeDemId = null;
  try {
    const db = await openDemDb();
    if (!db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

// ---------- Format Helpers ----------

export function isTiffMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  // II*\0 or MM\0* or BigTIFF II+\0 or MM\0+
  if (bytes[0] === 0x49 && bytes[1] === 0x49 && (bytes[2] === 42 || bytes[2] === 43) && bytes[3] === 0) {
    return true;
  }
  if (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && (bytes[3] === 42 || bytes[3] === 43)) {
    return true;
  }
  return false;
}

export function parseSrtmHgtFilename(fileName: string): { lat: number; lon: number } | null {
  const m = fileName.match(/([NS])(\d{2})([EW])(\d{3})/i);
  if (!m) return null;
  const latSign = m[1].toUpperCase() === 'S' ? -1 : 1;
  const lonSign = m[3].toUpperCase() === 'W' ? -1 : 1;
  const lat = latSign * Number(m[2]);
  const lon = lonSign * Number(m[4]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

export interface AsciiGridHeader {
  ncols: number;
  nrows: number;
  xll: number;
  yll: number;
  dx: number;
  dy: number;
  isCenter: boolean;
  noData: number | null;
  headerEndOffset: number;
  headerLineCount: number;
}

export function parseAsciiGridHeaderFromText(headText: string): AsciiGridHeader {
  const lines = headText.split(/\r?\n/);
  let ncols = 0;
  let nrows = 0;
  let xll = 0;
  let yll = 0;
  let dx = 0;
  let dy = 0;
  let hasXll = false;
  let hasYll = false;
  let isCenter = false;
  let noData: number | null = -9999;

  let offset = 0;
  let headerLineCount = 0;

  for (let i = 0; i < Math.min(lines.length, 20); i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    const newlineLen = headText[offset + rawLine.length] === '\r' ? 2 : 1;
    if (!trimmed) {
      offset += rawLine.length + newlineLen;
      headerLineCount++;
      continue;
    }
    const parts = trimmed.split(/\s+/);
    const key = parts[0].toLowerCase();
    const val = Number(parts[1]);

    if (parts.length >= 2 && Number.isFinite(val) && /^[a-z_]+$/.test(key)) {
      if (key === 'ncols') ncols = Math.round(val);
      else if (key === 'nrows') nrows = Math.round(val);
      else if (key === 'xllcorner') {
        xll = val;
        hasXll = true;
        isCenter = false;
      } else if (key === 'xllcenter') {
        xll = val;
        hasXll = true;
        isCenter = true;
      } else if (key === 'yllcorner') {
        yll = val;
        hasYll = true;
        isCenter = false;
      } else if (key === 'yllcenter') {
        yll = val;
        hasYll = true;
        isCenter = true;
      } else if (key === 'cellsize') {
        dx = val;
        dy = val;
      } else if (key === 'dx') {
        dx = val;
      } else if (key === 'dy') {
        dy = val;
      } else if (key === 'nodata_value') {
        noData = val;
      } else {
        break;
      }
      offset += rawLine.length + newlineLen;
      headerLineCount++;
    } else {
      break;
    }
  }

  if (ncols < 2 || nrows < 2 || dx <= 0 || dy <= 0 || !hasXll || !hasYll) {
    throw new Error(
      'Invalid ASCII DEM header. Expected ncols, nrows, xllcorner/xllcenter, yllcorner/yllcenter, and cellsize.'
    );
  }

  return {
    ncols,
    nrows,
    xll,
    yll,
    dx,
    dy,
    isCenter,
    noData,
    headerEndOffset: offset,
    headerLineCount,
  };
}

/**
 * Pure parser for Esri/USGS ASCII Grid text — usable in both browser & Node unit tests.
 */
export function parseAsciiGridFromText(
  text: string,
  options: { name: string; sourceCrs?: string; maxGridDim?: number }
): LocalDemGrid {
  const hdr = parseAsciiGridHeaderFromText(text.slice(0, 2048));
  const srcCrs = ensureClientEpsg(options.sourceCrs || 'EPSG:4326');
  const maxDim = Math.max(16, Math.min(768, options.maxGridDim || 512));

  const westSrc = hdr.isCenter ? hdr.xll - hdr.dx * 0.5 : hdr.xll;
  const southSrc = hdr.isCenter ? hdr.yll - hdr.dy * 0.5 : hdr.yll;
  const eastSrc = westSrc + hdr.ncols * hdr.dx;
  const northSrc = southSrc + hdr.nrows * hdr.dy;

  const toWgs = createProjector(srcCrs, 'EPSG:4326');
  const corners = [
    toWgs([westSrc, southSrc]),
    toWgs([eastSrc, southSrc]),
    toWgs([westSrc, northSrc]),
    toWgs([eastSrc, northSrc]),
  ];
  const bounds: [number, number, number, number] = [
    Math.min(...corners.map((c) => c[0])),
    Math.min(...corners.map((c) => c[1])),
    Math.max(...corners.map((c) => c[0])),
    Math.max(...corners.map((c) => c[1])),
  ];

  // Extract raw grid tokens
  const body = text.slice(hdr.headerEndOffset);
  const raw = new Float32Array(hdr.ncols * hdr.nrows);
  raw.fill(NaN);

  let idx = 0;
  const total = raw.length;
  const len = body.length;
  let i = 0;
  while (i < len && idx < total) {
    while (i < len && body.charCodeAt(i) <= 32) i++;
    if (i >= len) break;
    let end = i;
    while (end < len && body.charCodeAt(end) > 32) end++;
    const num = Number(body.slice(i, end));
    if (Number.isFinite(num) && (hdr.noData === null || Math.abs(num - hdr.noData) > 1e-4)) {
      raw[idx] = num;
    }
    idx++;
    i = end;
  }

  return resampleSourceGridToWgs84({
    raw,
    srcW: hdr.ncols,
    srcH: hdr.nrows,
    srcBounds: [westSrc, southSrc, eastSrc, northSrc],
    wgsBounds: bounds,
    sourceCrs: srcCrs,
    noDataValue: hdr.noData,
    maxDim,
    name: options.name,
    source: 'ascii-dem',
    attribution: `Local ASCII DEM (${options.name})`,
    license: 'User-Provided Local Survey Data',
    maxZoom: 14,
  });
}

function resampleSourceGridToWgs84(params: {
  raw: Float32Array;
  srcW: number;
  srcH: number;
  srcBounds: [number, number, number, number];
  wgsBounds: [number, number, number, number];
  sourceCrs: string;
  noDataValue: number | null;
  maxDim: number;
  name: string;
  source: string;
  attribution: string;
  license: string;
  maxZoom: number;
  id?: string;
}): LocalDemGrid {
  const {
    raw,
    srcW,
    srcH,
    srcBounds: [sw, ss, se, sn],
    wgsBounds: [ww, ws, we, wn],
    sourceCrs,
    noDataValue,
    maxDim,
  } = params;

  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const outW = Math.max(2, Math.round(srcW * scale));
  const outH = Math.max(2, Math.round(srcH * scale));
  const heights = new Float32Array(outW * outH);

  const fromWgs = createProjector('EPSG:4326', sourceCrs);
  const isIdentity = sourceCrs === 'EPSG:4326';

  let minElev = Infinity;
  let maxElev = -Infinity;
  let sumElev = 0;
  let countElev = 0;

  for (let row = 0; row < outH; row++) {
    const lat = wn - (row / Math.max(1, outH - 1)) * (wn - ws);
    for (let col = 0; col < outW; col++) {
      const lon = ww + (col / Math.max(1, outW - 1)) * (we - ww);

      let sx = lon;
      let sy = lat;
      if (!isIdentity) {
        const pt = fromWgs([lon, lat]);
        sx = pt[0];
        sy = pt[1];
      }

      const fx = ((sx - sw) / Math.max(1e-12, se - sw)) * (srcW - 1);
      const fy = ((sn - sy) / Math.max(1e-12, sn - ss)) * (srcH - 1);

      let z = NaN;
      if (fx >= -0.5 && fx <= srcW - 0.5 && fy >= -0.5 && fy <= srcH - 0.5) {
        const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
        const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
        const x1 = Math.min(srcW - 1, x0 + 1);
        const y1 = Math.min(srcH - 1, y0 + 1);
        const dx = Math.max(0, Math.min(1, fx - x0));
        const dy = Math.max(0, Math.min(1, fy - y0));

        const v00 = raw[y0 * srcW + x0];
        const v10 = raw[y0 * srcW + x1];
        const v01 = raw[y1 * srcW + x0];
        const v11 = raw[y1 * srcW + x1];
        const valid = [v00, v10, v01, v11].filter((v) => Number.isFinite(v));
        if (valid.length > 0) {
          const fb = valid[0];
          const a = Number.isFinite(v00) ? v00 : fb;
          const b = Number.isFinite(v10) ? v10 : fb;
          const c = Number.isFinite(v01) ? v01 : fb;
          const d = Number.isFinite(v11) ? v11 : fb;
          z = (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
        }
      }

      if (Number.isFinite(z)) {
        heights[row * outW + col] = z;
        if (z < minElev) minElev = z;
        if (z > maxElev) maxElev = z;
        sumElev += z;
        countElev++;
      } else {
        heights[row * outW + col] = NaN;
      }
    }
  }

  const meanElev = countElev > 0 ? sumElev / countElev : 0;
  if (!Number.isFinite(minElev)) minElev = 0;
  if (!Number.isFinite(maxElev)) maxElev = 0;

  // Fill remaining NaN border cells with mean elevation so Cesium heightmap tiles never crack
  for (let i = 0; i < heights.length; i++) {
    if (!Number.isFinite(heights[i])) {
      heights[i] = meanElev;
    }
  }

  return {
    id: params.id || generateId('dem'),
    name: params.name,
    source: params.source,
    sourceCrs,
    targetCrs: 'EPSG:4326',
    reprojectionEngine: 'On-Device DEM Mesh (proj4 + Heightmap)',
    bounds: params.wgsBounds,
    width: outW,
    height: outH,
    minElevation: Number(minElev.toFixed(1)),
    maxElevation: Number(maxElev.toFixed(1)),
    meanElevation: Number(meanElev.toFixed(1)),
    pixelScaleMeters: estimatePixelScaleMeters(params.wgsBounds, outW, outH),
    noDataValue,
    heights,
    minZoom: 0,
    maxZoom: params.maxZoom,
    tileCount: estimateVirtualTileCount(params.wgsBounds, params.maxZoom),
    attribution: params.attribution,
    license: params.license,
    createdAt: new Date().toISOString(),
  };
}

// ---------- File Inspection (Auto-Detects GeoTIFF / HGT / ASCII DEM) ----------

export async function inspectElevationFileLocally(
  file: File,
  sourceCrsOverride?: string
): Promise<DemInspectionResult> {
  const lower = file.name.toLowerCase();
  const magic = new Uint8Array(await file.slice(0, 8).arrayBuffer());

  if (isTiffMagicBytes(magic) || /\.(tiff?|geotiff)$/.test(lower)) {
    const tiff = await fromBlob(file);
    const image = await tiff.getImage();
    const width = image.getWidth();
    const height = image.getHeight();
    const geoKeys = image.getGeoKeys() as Record<string, unknown> | undefined;
    const detected = sourceCrsOverride
      ? { epsgCode: Number(sourceCrsOverride.replace(/^EPSG:/i, '')) || 4326, crsLabel: ensureClientEpsg(sourceCrsOverride) }
      : detectClientEpsgFromGeoKeys(geoKeys);
    const bbox = image.getBoundingBox();
    const toWgs = createProjector(detected.crsLabel, 'EPSG:4326');
    const c1 = toWgs([bbox[0], bbox[1]]);
    const c2 = toWgs([bbox[2], bbox[1]]);
    const c3 = toWgs([bbox[0], bbox[3]]);
    const c4 = toWgs([bbox[2], bbox[3]]);
    const wgs84Bounds: [number, number, number, number] = [
      Math.min(c1[0], c2[0], c3[0], c4[0]),
      Math.min(c1[1], c2[1], c3[1], c4[1]),
      Math.max(c1[0], c2[0], c3[0], c4[0]),
      Math.max(c1[1], c2[1], c3[1], c4[1]),
    ];

    const noData = image.getGDALNoData();
    const sampleW = Math.min(96, width);
    const sampleH = Math.min(96, height);
    const rasters = await image.readRasters({ width: sampleW, height: sampleH, samples: [0] });
    const band = rasters[0] as Float32Array | Int16Array | Uint16Array | Float64Array | Uint8Array;
    let minE = Infinity;
    let maxE = -Infinity;
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < band.length; i++) {
      const v = Number(band[i]);
      if (!Number.isFinite(v)) continue;
      if (noData !== null && Math.abs(v - noData) < 1e-4) continue;
      if (v < -500 || v > 9500) continue;
      if (v < minE) minE = v;
      if (v > maxE) maxE = v;
      sum += v;
      cnt++;
    }
    return {
      width,
      height,
      sourceEpsg: detected.epsgCode,
      sourceCrs: detected.crsLabel,
      wgs84Bounds,
      minElevation: Number((Number.isFinite(minE) ? minE : 0).toFixed(1)),
      maxElevation: Number((Number.isFinite(maxE) ? maxE : 0).toFixed(1)),
      meanElevation: Number((cnt > 0 ? sum / cnt : 0).toFixed(1)),
      noDataValue: noData ?? null,
      pixelScaleMeters: estimatePixelScaleMeters(wgs84Bounds, width, height),
      gdalAvailable: false,
    };
  }

  if (lower.endsWith('.hgt')) {
    const coords = parseSrtmHgtFilename(file.name);
    if (!coords) {
      throw new Error('Cannot parse coordinates from .hgt filename (expected e.g. N45E007.hgt).');
    }
    const pixels = file.size / 2;
    const dim = Math.round(Math.sqrt(pixels));
    if (dim * dim !== pixels || dim < 10) {
      throw new Error(`Unexpected SRTM HGT file size (${file.size} bytes).`);
    }
    const wgs84Bounds: [number, number, number, number] = [
      coords.lon,
      coords.lat,
      coords.lon + 1,
      coords.lat + 1,
    ];
    // Quick sparse sample of 48 rows for min/max preview
    let minE = Infinity;
    let maxE = -Infinity;
    let sum = 0;
    let cnt = 0;
    const step = Math.max(1, Math.floor(dim / 48));
    for (let r = 0; r < dim; r += step) {
      const buf = await file.slice(r * dim * 2, (r + 1) * dim * 2).arrayBuffer();
      const dv = new DataView(buf);
      for (let c = 0; c < dim; c += step) {
        const v = dv.getInt16(c * 2, false);
        if (v === -32768) continue;
        if (v < minE) minE = v;
        if (v > maxE) maxE = v;
        sum += v;
        cnt++;
      }
    }
    return {
      width: dim,
      height: dim,
      sourceEpsg: 4326,
      sourceCrs: 'EPSG:4326',
      wgs84Bounds,
      minElevation: Number((Number.isFinite(minE) ? minE : 0).toFixed(1)),
      maxElevation: Number((Number.isFinite(maxE) ? maxE : 0).toFixed(1)),
      meanElevation: Number((cnt > 0 ? sum / cnt : 0).toFixed(1)),
      noDataValue: -32768,
      pixelScaleMeters: estimatePixelScaleMeters(wgs84Bounds, dim, dim),
      gdalAvailable: false,
    };
  }

  // Esri / USGS ASCII Grid (.dem / .asc / .grd)
  const headText = await file.slice(0, 2048).text();
  const hdr = parseAsciiGridHeaderFromText(headText);
  const srcCrs = ensureClientEpsg(sourceCrsOverride || 'EPSG:4326');
  const westSrc = hdr.isCenter ? hdr.xll - hdr.dx * 0.5 : hdr.xll;
  const southSrc = hdr.isCenter ? hdr.yll - hdr.dy * 0.5 : hdr.yll;
  const eastSrc = westSrc + hdr.ncols * hdr.dx;
  const northSrc = southSrc + hdr.nrows * hdr.dy;
  const toWgs = createProjector(srcCrs, 'EPSG:4326');
  const corners = [
    toWgs([westSrc, southSrc]),
    toWgs([eastSrc, southSrc]),
    toWgs([westSrc, northSrc]),
    toWgs([eastSrc, northSrc]),
  ];
  const wgs84Bounds: [number, number, number, number] = [
    Math.min(...corners.map((c) => c[0])),
    Math.min(...corners.map((c) => c[1])),
    Math.max(...corners.map((c) => c[0])),
    Math.max(...corners.map((c) => c[1])),
  ];

  // Sample first 64 KB for instant range estimation
  const sampleText = await file.slice(hdr.headerEndOffset, Math.min(file.size, hdr.headerEndOffset + 65536)).text();
  const nums = sampleText.trim().split(/\s+/);
  let minE = Infinity;
  let maxE = -Infinity;
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < Math.min(nums.length, 4000); i++) {
    const v = Number(nums[i]);
    if (!Number.isFinite(v)) continue;
    if (hdr.noData !== null && Math.abs(v - hdr.noData) < 1e-4) continue;
    if (v < minE) minE = v;
    if (v > maxE) maxE = v;
    sum += v;
    cnt++;
  }

  return {
    width: hdr.ncols,
    height: hdr.nrows,
    sourceEpsg: Number(srcCrs.replace(/^EPSG:/i, '')) || 4326,
    sourceCrs: srcCrs,
    wgs84Bounds,
    minElevation: Number((Number.isFinite(minE) ? minE : 0).toFixed(1)),
    maxElevation: Number((Number.isFinite(maxE) ? maxE : 0).toFixed(1)),
    meanElevation: Number((cnt > 0 ? sum / cnt : 0).toFixed(1)),
    noDataValue: hdr.noData,
    pixelScaleMeters: estimatePixelScaleMeters(wgs84Bounds, hdr.ncols, hdr.nrows),
    gdalAvailable: false,
  };
}

// ---------- On-Device Elevation Compiler (GeoTIFF / .dem / .asc / .grd / .hgt) ----------

export interface CompileLocalElevationOptions {
  name?: string;
  sourceCrs?: string;
  maxZoom?: number;
  maxGridDim?: number;
  onProgress?: (pct: number, stage: string) => void;
}

export async function compileLocalElevationFile(
  file: File,
  options: CompileLocalElevationOptions = {}
): Promise<{ dataset: CompiledTerrainDataset; grid: LocalDemGrid }> {
  const lower = file.name.toLowerCase();
  const defaultName = file.name.replace(/\.(tiff?|geotiff|dem|asc|grd|hgt)$/i, '');
  const name = options.name?.trim() || defaultName || 'Local DEM';
  const maxDim = Math.max(64, Math.min(768, options.maxGridDim || 512));
  const maxZoom = Math.max(8, Math.min(14, options.maxZoom || 13));
  const magic = new Uint8Array(await file.slice(0, 8).arrayBuffer());

  let grid: LocalDemGrid;

  if (isTiffMagicBytes(magic) || /\.(tiff?|geotiff)$/.test(lower)) {
    options.onProgress?.(10, 'Opening GeoTIFF raster...');
    const tiff = await fromBlob(file);
    const image = await tiff.getImage();
    const origW = image.getWidth();
    const origH = image.getHeight();
    const geoKeys = image.getGeoKeys() as Record<string, unknown> | undefined;
    const detected = options.sourceCrs
      ? { crsLabel: ensureClientEpsg(options.sourceCrs) }
      : detectClientEpsgFromGeoKeys(geoKeys);
    const bbox = image.getBoundingBox();
    const noData = image.getGDALNoData();

    const toWgs = createProjector(detected.crsLabel, 'EPSG:4326');
    const c1 = toWgs([bbox[0], bbox[1]]);
    const c2 = toWgs([bbox[2], bbox[1]]);
    const c3 = toWgs([bbox[0], bbox[3]]);
    const c4 = toWgs([bbox[2], bbox[3]]);
    const wgsBounds: [number, number, number, number] = [
      Math.min(c1[0], c2[0], c3[0], c4[0]),
      Math.min(c1[1], c2[1], c3[1], c4[1]),
      Math.max(c1[0], c2[0], c3[0], c4[0]),
      Math.max(c1[1], c2[1], c3[1], c4[1]),
    ];

    const scale = Math.min(1, maxDim / Math.max(origW, origH));
    const readW = Math.max(2, Math.round(origW * scale));
    const readH = Math.max(2, Math.round(origH * scale));

    options.onProgress?.(35, `Reading ${readW}×${readH} elevation grid...`);
    const rasters = await image.readRasters({ width: readW, height: readH, samples: [0] });
    const band = rasters[0] as Float32Array | Int16Array | Uint16Array | Float64Array | Uint8Array | Int32Array;
    const raw = new Float32Array(readW * readH);
    for (let i = 0; i < raw.length; i++) {
      const v = Number(band[i]);
      if (!Number.isFinite(v) || (noData !== null && Math.abs(v - noData) < 1e-4) || v < -500 || v > 9500) {
        raw[i] = NaN;
      } else {
        raw[i] = v;
      }
    }

    options.onProgress?.(72, 'Reprojecting to WGS84...');
    grid = resampleSourceGridToWgs84({
      raw,
      srcW: readW,
      srcH: readH,
      srcBounds: [bbox[0], bbox[1], bbox[2], bbox[3]],
      wgsBounds,
      sourceCrs: detected.crsLabel,
      noDataValue: noData ?? null,
      maxDim,
      name,
      source: 'local-geotiff',
      attribution: `Local GeoTIFF DEM (${file.name})`,
      license: 'User-Provided Local Survey Data',
      maxZoom,
    });
  } else if (lower.endsWith('.hgt')) {
    options.onProgress?.(10, 'Parsing SRTM HGT header...');
    const coords = parseSrtmHgtFilename(file.name);
    if (!coords) {
      throw new Error('Cannot parse coordinates from .hgt filename (expected e.g. N45E007.hgt).');
    }
    const pixels = file.size / 2;
    const srcDim = Math.round(Math.sqrt(pixels));
    if (srcDim * srcDim !== pixels || srcDim < 10) {
      throw new Error(`Invalid SRTM HGT size (${file.size} bytes).`);
    }
    const outDim = Math.min(srcDim, maxDim);
    const raw = new Float32Array(outDim * outDim);
    raw.fill(NaN);

    for (let r = 0; r < outDim; r++) {
      const srcRow = Math.min(srcDim - 1, Math.round((r / (outDim - 1)) * (srcDim - 1)));
      const buf = await file.slice(srcRow * srcDim * 2, (srcRow + 1) * srcDim * 2).arrayBuffer();
      const dv = new DataView(buf);
      for (let c = 0; c < outDim; c++) {
        const srcCol = Math.min(srcDim - 1, Math.round((c / (outDim - 1)) * (srcDim - 1)));
        const val = dv.getInt16(srcCol * 2, false);
        if (val !== -32768) {
          raw[r * outDim + c] = val;
        }
      }
      if (r % 32 === 0) {
        options.onProgress?.(15 + Math.round((r / outDim) * 65), 'Decoding HGT elevation rows...');
      }
    }

    const wgsBounds: [number, number, number, number] = [
      coords.lon,
      coords.lat,
      coords.lon + 1,
      coords.lat + 1,
    ];
    grid = resampleSourceGridToWgs84({
      raw,
      srcW: outDim,
      srcH: outDim,
      srcBounds: wgsBounds,
      wgsBounds,
      sourceCrs: 'EPSG:4326',
      noDataValue: -32768,
      maxDim: outDim,
      name,
      source: 'srtm-hgt',
      attribution: `Local SRTM HGT (${file.name})`,
      license: 'User-Provided Local Survey Data',
      maxZoom,
    });
  } else {
    // Streaming Esri/USGS ASCII Grid (.dem, .asc, .grd) — safe even for >50 MB files
    options.onProgress?.(10, 'Parsing ASCII DEM header...');
    const headText = await file.slice(0, 2048).text();
    const hdr = parseAsciiGridHeaderFromText(headText);
    const srcCrs = ensureClientEpsg(options.sourceCrs || 'EPSG:4326');
    const westSrc = hdr.isCenter ? hdr.xll - hdr.dx * 0.5 : hdr.xll;
    const southSrc = hdr.isCenter ? hdr.yll - hdr.dy * 0.5 : hdr.yll;
    const eastSrc = westSrc + hdr.ncols * hdr.dx;
    const northSrc = southSrc + hdr.nrows * hdr.dy;

    const scale = Math.min(1, maxDim / Math.max(hdr.ncols, hdr.nrows));
    const outW = Math.max(2, Math.round(hdr.ncols * scale));
    const outH = Math.max(2, Math.round(hdr.nrows * scale));
    const raw = new Float32Array(outW * outH);
    raw.fill(NaN);

    const rowMap = new Int32Array(hdr.nrows);
    rowMap.fill(-1);
    for (let r = 0; r < outH; r++) {
      const sr = Math.min(hdr.nrows - 1, Math.round((r / (outH - 1)) * (hdr.nrows - 1)));
      rowMap[sr] = r;
    }

    const colIndices = new Int32Array(outW);
    for (let c = 0; c < outW; c++) {
      colIndices[c] = Math.min(hdr.ncols - 1, Math.round((c / (outW - 1)) * (hdr.ncols - 1)));
    }

    // Stream file in 4 MB chunks starting right after the header
    const CHUNK_SIZE = 4 * 1024 * 1024;
    let offset = hdr.headerEndOffset;
    let carry = '';
    let srcCellIdx = 0;
    const totalCells = hdr.ncols * hdr.nrows;

    while (offset < file.size && srcCellIdx < totalCells) {
      const end = Math.min(file.size, offset + CHUNK_SIZE);
      const chunkText = carry + (await file.slice(offset, end).text());
      const isLast = end >= file.size;

      // Split at last whitespace unless last chunk
      let processEnd = chunkText.length;
      if (!isLast) {
        let p = chunkText.length - 1;
        while (p > 0 && chunkText.charCodeAt(p) > 32) p--;
        processEnd = p;
        carry = chunkText.slice(p);
      } else {
        carry = '';
      }

      let i = 0;
      while (i < processEnd && srcCellIdx < totalCells) {
        while (i < processEnd && chunkText.charCodeAt(i) <= 32) i++;
        if (i >= processEnd) break;
        let tokEnd = i;
        while (tokEnd < processEnd && chunkText.charCodeAt(tokEnd) > 32) tokEnd++;

        const sr = Math.floor(srcCellIdx / hdr.ncols);
        const targetRow = rowMap[sr];
        if (targetRow >= 0) {
          const sc = srcCellIdx - sr * hdr.ncols;
          // Check if sc matches one of the sampled column indices (fast approximate match)
          const tc = Math.round((sc / Math.max(1, hdr.ncols - 1)) * (outW - 1));
          if (colIndices[tc] === sc) {
            const val = Number(chunkText.slice(i, tokEnd));
            if (
              Number.isFinite(val) &&
              (hdr.noData === null || Math.abs(val - hdr.noData) > 1e-4)
            ) {
              raw[targetRow * outW + tc] = val;
            }
          }
        }
        srcCellIdx++;
        i = tokEnd;
      }

      offset = end;
      const pct = 15 + Math.round((offset / Math.max(1, file.size)) * 60);
      options.onProgress?.(pct, `Streaming ASCII DEM (${Math.round((offset / file.size) * 100)}%)...`);
    }

    const toWgs = createProjector(srcCrs, 'EPSG:4326');
    const corners = [
      toWgs([westSrc, southSrc]),
      toWgs([eastSrc, southSrc]),
      toWgs([westSrc, northSrc]),
      toWgs([eastSrc, northSrc]),
    ];
    const wgsBounds: [number, number, number, number] = [
      Math.min(...corners.map((c) => c[0])),
      Math.min(...corners.map((c) => c[1])),
      Math.max(...corners.map((c) => c[0])),
      Math.max(...corners.map((c) => c[1])),
    ];

    options.onProgress?.(80, 'Building WGS84 heightmap mesh...');
    grid = resampleSourceGridToWgs84({
      raw,
      srcW: outW,
      srcH: outH,
      srcBounds: [westSrc, southSrc, eastSrc, northSrc],
      wgsBounds,
      sourceCrs: srcCrs,
      noDataValue: hdr.noData,
      maxDim: outW > outH ? outW : outH,
      name,
      source: 'local-dem',
      attribution: `Local DEM (${file.name})`,
      license: 'User-Provided Local Survey Data',
      maxZoom,
    });
  }

  options.onProgress?.(92, 'Saving offline terrain to device...');
  await saveLocalDem(grid);
  options.onProgress?.(100, 'Terrain ready');
  return { dataset: gridToCompiledDataset(grid), grid };
}

// ---------- On-Device Copernicus DEM GLO-30 (with Terrarium PNG Fallback) ----------

function buildCopernicusGlo30Url(lat: number, lon: number): string {
  const latFloor = Math.floor(lat);
  const lonFloor = Math.floor(lon);
  const ns = latFloor >= 0 ? 'N' : 'S';
  const ew = lonFloor >= 0 ? 'E' : 'W';
  const latStr = String(Math.abs(latFloor)).padStart(2, '0');
  const lonStr = String(Math.abs(lonFloor)).padStart(3, '0');
  const tileCode = `Copernicus_DSM_COG_10_${ns}${latStr}_00_${ew}${lonStr}_00_DEM`;
  return `https://copernicus-dem-30m.s3.amazonaws.com/${tileCode}/${tileCode}.tif`;
}

function lonLatToWebMercTile(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 1 << z;
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

async function fetchTerrariumGridFallback(
  name: string,
  bounds: [number, number, number, number],
  maxZoom: number,
  onProgress?: (pct: number, stage: string) => void
): Promise<LocalDemGrid> {
  const [west, south, east, north] = bounds;
  // Choose zoom so 1–9 tiles cover the requested extent cleanly
  let z = Math.min(12, Math.max(8, maxZoom - 1));
  while (z > 8) {
    const tl = lonLatToWebMercTile(west, north, z);
    const br = lonLatToWebMercTile(east, south, z);
    const count = (Math.floor(br.x) - Math.floor(tl.x) + 1) * (Math.floor(br.y) - Math.floor(tl.y) + 1);
    if (count <= 9) break;
    z--;
  }

  const tl = lonLatToWebMercTile(west, north, z);
  const br = lonLatToWebMercTile(east, south, z);
  const tx0 = Math.floor(tl.x);
  const tx1 = Math.floor(br.x);
  const ty0 = Math.floor(tl.y);
  const ty1 = Math.floor(br.y);

  const tilesX = tx1 - tx0 + 1;
  const tilesY = ty1 - ty0 + 1;
  const totalTiles = tilesX * tilesY;

  const tileImgs = new Map<string, ImageData>();
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable for Terrarium DEM decode.');

  let loaded = 0;
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${tx}/${ty}.png`;
      onProgress?.(
        20 + Math.round((loaded / Math.max(1, totalTiles)) * 55),
        `Downloading Terrarium tile ${loaded + 1}/${totalTiles}...`
      );
      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error(`Terrarium DEM tile HTTP ${resp.status}. Check internet connection.`);
      }
      const blob = await resp.blob();
      const bmp = await createImageBitmap(blob);
      ctx.clearRect(0, 0, 256, 256);
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      tileImgs.set(`${tx}_${ty}`, ctx.getImageData(0, 0, 256, 256));
      loaded++;
    }
  }

  const outW = 257;
  const outH = 257;
  const heights = new Float32Array(outW * outH);
  let minElev = Infinity;
  let maxElev = -Infinity;
  let sumElev = 0;

  for (let row = 0; row < outH; row++) {
    const lat = north - (row / (outH - 1)) * (north - south);
    for (let col = 0; col < outW; col++) {
      const lon = west + (col / (outW - 1)) * (east - west);
      const tc = lonLatToWebMercTile(lon, lat, z);
      const tx = Math.floor(tc.x);
      const ty = Math.floor(tc.y);
      const px = Math.max(0, Math.min(255, Math.floor((tc.x - tx) * 256)));
      const py = Math.max(0, Math.min(255, Math.floor((tc.y - ty) * 256)));
      const img = tileImgs.get(`${tx}_${ty}`);
      let elev = 0;
      if (img) {
        const idx = (py * 256 + px) * 4;
        elev = img.data[idx] * 256 + img.data[idx + 1] + img.data[idx + 2] / 256 - 32768;
      }
      heights[row * outW + col] = elev;
      if (elev < minElev) minElev = elev;
      if (elev > maxElev) maxElev = elev;
      sumElev += elev;
    }
  }

  return {
    id: generateId('dem'),
    name,
    source: 'aws-terrarium',
    sourceCrs: 'EPSG:3857',
    targetCrs: 'EPSG:4326',
    reprojectionEngine: 'On-Device Terrarium Mesh (AWS Open Data)',
    bounds,
    width: outW,
    height: outH,
    minElevation: Number(minElev.toFixed(1)),
    maxElevation: Number(maxElev.toFixed(1)),
    meanElevation: Number((sumElev / heights.length).toFixed(1)),
    pixelScaleMeters: estimatePixelScaleMeters(bounds, outW, outH),
    noDataValue: null,
    heights,
    minZoom: 0,
    maxZoom,
    tileCount: estimateVirtualTileCount(bounds, maxZoom),
    attribution: 'Mapzen / AWS Open Data Terrarium (SRTM, GMTED, Copernicus)',
    license: 'Open Data / Public Domain & CC-BY',
    createdAt: new Date().toISOString(),
  };
}

export interface CompileCopernicusOptions {
  name: string;
  lat: number;
  lon: number;
  spanDeg: number;
  maxZoom: number;
  onProgress?: (pct: number, stage: string) => void;
}

export async function compileCopernicusDemLocally(
  options: CompileCopernicusOptions
): Promise<{ dataset: CompiledTerrainDataset; grid: LocalDemGrid }> {
  const half = Math.max(0.02, Math.min(0.45, options.spanDeg * 0.5));
  const bounds: [number, number, number, number] = [
    options.lon - half,
    options.lat - half,
    options.lon + half,
    options.lat + half,
  ];
  const maxZoom = Math.max(9, Math.min(14, options.maxZoom || 12));
  const url = buildCopernicusGlo30Url(options.lat, options.lon);

  let grid: LocalDemGrid;
  try {
    options.onProgress?.(12, 'Connecting to Copernicus DEM GLO-30 COG...');
    const tiff = await fromUrl(url, { allowFullFile: false });
    const image = await tiff.getImage();
    const imgW = image.getWidth();
    const imgH = image.getHeight();
    const bbox = image.getBoundingBox();

    const pxWest = Math.max(0, Math.floor(((bounds[0] - bbox[0]) / (bbox[2] - bbox[0])) * imgW));
    const pxEast = Math.min(imgW, Math.ceil(((bounds[2] - bbox[0]) / (bbox[2] - bbox[0])) * imgW));
    const pxNorth = Math.max(0, Math.floor(((bbox[3] - bounds[3]) / (bbox[3] - bbox[1])) * imgH));
    const pxSouth = Math.min(imgH, Math.ceil(((bbox[3] - bounds[1]) / (bbox[3] - bbox[1])) * imgH));

    if (pxEast <= pxWest + 2 || pxSouth <= pxNorth + 2) {
      throw new Error('Requested extent outside tile window.');
    }

    const outW = Math.min(384, pxEast - pxWest);
    const outH = Math.min(384, pxSouth - pxNorth);
    options.onProgress?.(45, `Reading ${outW}×${outH} Copernicus GLO-30 window...`);
    const rasters = await image.readRasters({
      window: [pxWest, pxNorth, pxEast, pxSouth],
      width: outW,
      height: outH,
      samples: [0],
    });
    const band = rasters[0] as Float32Array | Int16Array;
    const raw = new Float32Array(outW * outH);
    for (let i = 0; i < raw.length; i++) {
      const v = Number(band[i]);
      raw[i] = Number.isFinite(v) && v > -500 && v < 9500 ? v : NaN;
    }

    const actualBounds: [number, number, number, number] = [
      bbox[0] + (pxWest / imgW) * (bbox[2] - bbox[0]),
      bbox[3] - (pxSouth / imgH) * (bbox[3] - bbox[1]),
      bbox[0] + (pxEast / imgW) * (bbox[2] - bbox[0]),
      bbox[3] - (pxNorth / imgH) * (bbox[3] - bbox[1]),
    ];

    grid = resampleSourceGridToWgs84({
      raw,
      srcW: outW,
      srcH: outH,
      srcBounds: actualBounds,
      wgsBounds: actualBounds,
      sourceCrs: 'EPSG:4326',
      noDataValue: null,
      maxDim: Math.max(outW, outH),
      name: options.name,
      source: 'copernicus-glo30',
      attribution: 'Copernicus DEM GLO-30 (ESA / Airbus, AWS Open Data)',
      license: 'Copernicus WorldDEM-30 Free License',
      maxZoom,
    });
  } catch {
    options.onProgress?.(18, 'Switching to AWS Open Data Terrarium DEM...');
    grid = await fetchTerrariumGridFallback(options.name, bounds, maxZoom, options.onProgress);
  }

  options.onProgress?.(92, 'Saving offline terrain to device...');
  await saveLocalDem(grid);
  options.onProgress?.(100, 'Terrain ready');
  return { dataset: gridToCompiledDataset(grid), grid };
}

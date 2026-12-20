import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fromArrayBuffer, fromUrl } from 'geotiff';
import { detectEpsgFromGeoKeys, reprojectCoords } from './projRegistry.ts';
import { encodeQuantizedMeshTile, type TileBounds } from './quantizedMesh.ts';

const execFileAsync = promisify(execFile);

export interface DemInspectionResult {
  width: number;
  height: number;
  sourceEpsg: number;
  sourceCrs: string;
  wgs84Bounds: [number, number, number, number]; // [west, south, east, north]
  minElevation: number;
  maxElevation: number;
  meanElevation: number;
  noDataValue: number | null;
  pixelScaleMeters: number;
  gdalAvailable: boolean;
}

export interface CompiledTerrainDataset {
  id: string;
  name: string;
  source: string;
  attribution: string;
  license: string;
  sourceCrs: string;
  targetCrs: string;
  reprojectionEngine: 'GDAL + PROJ' | 'proj4 + geotiff';
  bounds: [number, number, number, number];
  minZoom: number;
  maxZoom: number;
  tileCount: number;
  minElevation: number;
  maxElevation: number;
  createdAt: string;
  layerUrl: string;
}

export async function isGdalAvailable(): Promise<boolean> {
  try {
    await execFileAsync('which', ['gdalwarp']);
    return true;
  } catch {
    return false;
  }
}

interface RasterSampleContext {
  width: number;
  height: number;
  data: Float32Array | Float64Array | Int16Array | Uint16Array | Int32Array;
  originX: number;
  originY: number;
  resX: number;
  resY: number;
  sourceCrs: string;
  wgs84Bounds: [number, number, number, number];
  noDataValue: number | null;
  minElevation: number;
  maxElevation: number;
  meanElevation: number;
}

async function loadGeoTiffRasterContext(
  tiffSource: { type: 'buffer'; buffer: ArrayBuffer } | { type: 'url'; url: string; subWindowDeg?: TileBounds }
): Promise<RasterSampleContext> {
  const tiff =
    tiffSource.type === 'buffer'
      ? await fromArrayBuffer(tiffSource.buffer)
      : await fromUrl(tiffSource.url);

  const image = await tiff.getImage();
  const geoKeys = image.getGeoKeys() as Record<string, unknown> | undefined;
  const { crsLabel } = detectEpsgFromGeoKeys(geoKeys);
  const fullWidth = image.getWidth();
  const fullHeight = image.getHeight();
  const bbox = image.getBoundingBox(); // [minX, minY, maxX, maxY]
  const rawOrigin = image.getOrigin();
  const rawResolution = image.getResolution();
  const noDataRaw = image.getGDALNoData();
  const noDataValue = typeof noDataRaw === 'number' && Number.isFinite(noDataRaw) ? noDataRaw : null;

  let readWidth = fullWidth;
  let readHeight = fullHeight;
  let originX = rawOrigin[0];
  let originY = rawOrigin[1];
  let resX = rawResolution[0];
  let resY = rawResolution[1]; // usually negative
  let rasters: unknown;

  // For massive remote COGs (like 3601x3601 Copernicus GLO-30), optionally read a high-resolution window or downsampled overview
  if (tiffSource.type === 'url' && tiffSource.subWindowDeg && crsLabel === 'EPSG:4326') {
    const win = tiffSource.subWindowDeg;
    const x0 = Math.max(0, Math.floor((win.west - originX) / resX));
    const x1 = Math.min(fullWidth, Math.ceil((win.east - originX) / resX));
    const y0 = Math.max(0, Math.floor((win.north - originY) / resY));
    const y1 = Math.min(fullHeight, Math.ceil((win.south - originY) / resY));

    const winW = Math.max(16, x1 - x0);
    const winH = Math.max(16, y1 - y0);
    const targetW = Math.min(winW, 720);
    const targetH = Math.min(winH, 720);

    originX = originX + x0 * resX;
    originY = originY + y0 * resY;
    resX = (winW * resX) / targetW;
    resY = (winH * resY) / targetH;
    readWidth = targetW;
    readHeight = targetH;

    rasters = await image.readRasters({
      window: [x0, y0, x1, y1],
      width: targetW,
      height: targetH,
      resampleMethod: 'bilinear',
      interleave: false,
    });
  } else if (fullWidth > 1800 || fullHeight > 1800) {
    const scale = Math.max(fullWidth / 1200, fullHeight / 1200);
    const targetW = Math.round(fullWidth / scale);
    const targetH = Math.round(fullHeight / scale);
    resX = (bbox[2] - bbox[0]) / targetW;
    resY = -(bbox[3] - bbox[1]) / targetH;
    originX = bbox[0];
    originY = bbox[3];
    readWidth = targetW;
    readHeight = targetH;

    rasters = await image.readRasters({
      width: targetW,
      height: targetH,
      resampleMethod: 'bilinear',
      interleave: false,
    });
  } else {
    rasters = await image.readRasters({ interleave: false });
  }

  const band0 = (rasters as Array<Float32Array | Float64Array | Int16Array | Uint16Array | Int32Array>)[0];

  let minElev = Infinity;
  let maxElev = -Infinity;
  let sumElev = 0;
  let validCount = 0;

  for (let i = 0; i < band0.length; i++) {
    const val = band0[i];
    if (!Number.isFinite(val) || (noDataValue !== null && Math.abs(val - noDataValue) < 1e-3) || val < -11000 || val > 9000) {
      continue;
    }
    if (val < minElev) minElev = val;
    if (val > maxElev) maxElev = val;
    sumElev += val;
    validCount++;
  }

  if (validCount === 0) {
    minElev = 0;
    maxElev = 0;
  }

  // Reproject raster corner points to WGS84 (EPSG:4326)
  const cornersSrc: Array<[number, number]> = [
    [originX, originY],
    [originX + readWidth * resX, originY],
    [originX, originY + readHeight * resY],
    [originX + readWidth * resX, originY + readHeight * resY],
  ];
  const cornersWgs84 = cornersSrc.map((pt) => reprojectCoords(crsLabel, 'EPSG:4326', pt));
  const west = Math.min(...cornersWgs84.map((c) => c[0]));
  const east = Math.max(...cornersWgs84.map((c) => c[0]));
  const south = Math.min(...cornersWgs84.map((c) => c[1]));
  const north = Math.max(...cornersWgs84.map((c) => c[1]));

  return {
    width: readWidth,
    height: readHeight,
    data: band0,
    originX,
    originY,
    resX,
    resY,
    sourceCrs: crsLabel,
    wgs84Bounds: [west, south, east, north],
    noDataValue,
    minElevation: Number(minElev.toFixed(2)),
    maxElevation: Number(maxElev.toFixed(2)),
    meanElevation: validCount > 0 ? Number((sumElev / validCount).toFixed(2)) : 0,
  };
}

function sampleElevationBilinear(ctx: RasterSampleContext, lon: number, lat: number): number | null {
  const [west, south, east, north] = ctx.wgs84Bounds;
  if (lon < west || lon > east || lat < south || lat > north) {
    return null;
  }

  const [srcX, srcY] = reprojectCoords('EPSG:4326', ctx.sourceCrs, [lon, lat]);
  const fx = (srcX - ctx.originX) / ctx.resX;
  const fy = (srcY - ctx.originY) / ctx.resY;

  if (fx < 0 || fx > ctx.width - 1 || fy < 0 || fy > ctx.height - 1) {
    const cx = Math.max(0, Math.min(ctx.width - 1, Math.round(fx)));
    const cy = Math.max(0, Math.min(ctx.height - 1, Math.round(fy)));
    const val = ctx.data[cy * ctx.width + cx];
    if (!Number.isFinite(val) || (ctx.noDataValue !== null && Math.abs(val - ctx.noDataValue) < 1e-3)) {
      return null;
    }
    return val;
  }

  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(ctx.width - 1, x0 + 1);
  const y1 = Math.min(ctx.height - 1, y0 + 1);
  const wx = fx - x0;
  const wy = fy - y0;

  const isValid = (v: number) =>
    Number.isFinite(v) && (ctx.noDataValue === null || Math.abs(v - ctx.noDataValue) >= 1e-3) && v > -11000 && v < 9000;

  const v00 = ctx.data[y0 * ctx.width + x0];
  const v10 = ctx.data[y0 * ctx.width + x1];
  const v01 = ctx.data[y1 * ctx.width + x0];
  const v11 = ctx.data[y1 * ctx.width + x1];

  const validSamples = [v00, v10, v01, v11].filter(isValid);
  if (validSamples.length === 0) return null;
  const fallback = validSamples.reduce((a, b) => a + b, 0) / validSamples.length;

  const s00 = isValid(v00) ? v00 : fallback;
  const s10 = isValid(v10) ? v10 : fallback;
  const s01 = isValid(v01) ? v01 : fallback;
  const s11 = isValid(v11) ? v11 : fallback;

  return (1 - wy) * ((1 - wx) * s00 + wx * s10) + wy * ((1 - wx) * s01 + wx * s11);
}

/**
 * GeographicTilingScheme TMS tile coordinate helpers (EPSG:4326)
 * z=0 has 2 x 1 tiles; at zoom z, nx = 2^(z+1), ny = 2^z. y=0 is South (-90°).
 */
function lonLatToTileRange(bounds: [number, number, number, number], z: number) {
  const nx = 2 << z;
  const ny = 1 << z;
  const [west, south, east, north] = bounds;

  const startX = Math.max(0, Math.min(nx - 1, Math.floor(((west + 180) / 360) * nx)));
  const endX = Math.max(0, Math.min(nx - 1, Math.floor(((east - 1e-9 + 180) / 360) * nx)));
  const startY = Math.max(0, Math.min(ny - 1, Math.floor(((south + 90) / 180) * ny)));
  const endY = Math.max(0, Math.min(ny - 1, Math.floor(((north - 1e-9 + 90) / 180) * ny)));

  return { startX, startY, endX, endY, nx, ny };
}

function tileToBounds(z: number, x: number, y: number): TileBounds {
  const nx = 2 << z;
  const ny = 1 << z;
  return {
    west: -180 + (x / nx) * 360,
    east: -180 + ((x + 1) / nx) * 360,
    south: -90 + (y / ny) * 180,
    north: -90 + ((y + 1) / ny) * 180,
  };
}

export async function inspectGeoTiffBuffer(buffer: Buffer): Promise<DemInspectionResult> {
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  const ctx = await loadGeoTiffRasterContext({ type: 'buffer', buffer: ab });
  const gdalAvailable = await isGdalAvailable();
  const epsgMatch = ctx.sourceCrs.match(/EPSG:(\d+)/);
  const sourceEpsg = epsgMatch ? Number(epsgMatch[1]) : 4326;
  const approxMetersPerDeg = 111320;
  const pixelScaleMeters =
    ctx.sourceCrs === 'EPSG:4326'
      ? Math.abs(ctx.resX) * approxMetersPerDeg
      : Math.abs(ctx.resX);

  return {
    width: ctx.width,
    height: ctx.height,
    sourceEpsg,
    sourceCrs: ctx.sourceCrs,
    wgs84Bounds: ctx.wgs84Bounds,
    minElevation: ctx.minElevation,
    maxElevation: ctx.maxElevation,
    meanElevation: ctx.meanElevation,
    noDataValue: ctx.noDataValue,
    pixelScaleMeters: Number(pixelScaleMeters.toFixed(1)),
    gdalAvailable,
  };
}

export interface CompileTerrainOptions {
  datasetId: string;
  name: string;
  sourceLabel: string;
  attribution: string;
  license: string;
  outputRootDir: string;
  maxZoom?: number;
  rawTiffBuffer?: Buffer;
  copernicusTileUrl?: string;
  subWindowDeg?: TileBounds;
}

export async function compileDemToQuantizedMesh(options: CompileTerrainOptions): Promise<CompiledTerrainDataset> {
  const gdalAvailable = await isGdalAvailable();
  let reprojectionEngine: 'GDAL + PROJ' | 'proj4 + geotiff' = 'proj4 + geotiff';
  let ctx: RasterSampleContext;

  if (options.rawTiffBuffer) {
    let workingBuffer = options.rawTiffBuffer;
    const rawAb = workingBuffer.buffer.slice(
      workingBuffer.byteOffset,
      workingBuffer.byteOffset + workingBuffer.byteLength
    ) as ArrayBuffer;
    const initialCtx = await loadGeoTiffRasterContext({ type: 'buffer', buffer: rawAb });

    // If native GDAL is installed and source CRS is not EPSG:4326, run gdalwarp reprojection
    if (gdalAvailable && initialCtx.sourceCrs !== 'EPSG:4326') {
      const tmpIn = path.join(options.outputRootDir, `${options.datasetId}_src.tif`);
      const tmpOut = path.join(options.outputRootDir, `${options.datasetId}_4326.tif`);
      fs.mkdirSync(options.outputRootDir, { recursive: true });
      fs.writeFileSync(tmpIn, workingBuffer);
      try {
        await execFileAsync('gdalwarp', ['-t_srs', 'EPSG:4326', '-r', 'bilinear', '-overwrite', tmpIn, tmpOut]);
        workingBuffer = fs.readFileSync(tmpOut);
        reprojectionEngine = 'GDAL + PROJ';
      } finally {
        if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      }
      const reprojectedAb = workingBuffer.buffer.slice(
        workingBuffer.byteOffset,
        workingBuffer.byteOffset + workingBuffer.byteLength
      ) as ArrayBuffer;
      ctx = await loadGeoTiffRasterContext({ type: 'buffer', buffer: reprojectedAb });
    } else {
      ctx = initialCtx;
    }
  } else if (options.copernicusTileUrl) {
    ctx = await loadGeoTiffRasterContext({
      type: 'url',
      url: options.copernicusTileUrl,
      subWindowDeg: options.subWindowDeg,
    });
  } else {
    throw new Error('Either rawTiffBuffer or copernicusTileUrl must be provided.');
  }

  const datasetDir = path.join(options.outputRootDir, options.datasetId);
  fs.mkdirSync(datasetDir, { recursive: true });

  // Determine appropriate maxZoom from geographic span so tile generation stays crisp and fast
  const spanDeg = Math.max(
    ctx.wgs84Bounds[2] - ctx.wgs84Bounds[0],
    ctx.wgs84Bounds[3] - ctx.wgs84Bounds[1]
  );
  const autoMaxZoom = spanDeg <= 0.15 ? 13 : spanDeg <= 0.4 ? 12 : 11;
  const maxZoom = Math.min(13, Math.max(8, options.maxZoom ?? autoMaxZoom));

  const available: Array<Array<{ startX: number; startY: number; endX: number; endY: number }>> = [];
  let tileCount = 0;

  for (let z = 0; z <= maxZoom; z++) {
    const range = lonLatToTileRange(ctx.wgs84Bounds, z);
    available.push([
      {
        startX: range.startX,
        startY: range.startY,
        endX: range.endX,
        endY: range.endY,
      },
    ]);

    // Progressive LOD mesh density: coarser at low zoom, higher detail at high zoom
    const gridSize = z < 6 ? 9 : z < 10 ? 17 : 33;

    for (let x = range.startX; x <= range.endX; x++) {
      const tileZDir = path.join(datasetDir, String(z), String(x));
      fs.mkdirSync(tileZDir, { recursive: true });

      for (let y = range.startY; y <= range.endY; y++) {
        const tBounds = tileToBounds(z, x, y);
        const heights = new Float32Array(gridSize * gridSize);

        for (let row = 0; row < gridSize; row++) {
          const lat = tBounds.south + (row / (gridSize - 1)) * (tBounds.north - tBounds.south);
          for (let col = 0; col < gridSize; col++) {
            const lon = tBounds.west + (col / (gridSize - 1)) * (tBounds.east - tBounds.west);
            const sampled = sampleElevationBilinear(ctx, lon, lat);
            heights[row * gridSize + col] = sampled !== null ? sampled : ctx.meanElevation;
          }
        }

        const gzTile = encodeQuantizedMeshTile(tBounds, gridSize, heights);
        fs.writeFileSync(path.join(tileZDir, `${y}.terrain`), gzTile);
        tileCount++;
      }
    }
  }

  const layerJson = {
    tilejson: '2.1.0',
    name: options.name,
    description: `${options.sourceLabel} compiled to Cesium Quantized-Mesh 1.0`,
    version: '1.1.0',
    format: 'quantized-mesh-1.0',
    attribution: options.attribution,
    scheme: 'tms',
    projection: 'EPSG:4326',
    minzoom: 0,
    maxzoom: maxZoom,
    bounds: ctx.wgs84Bounds,
    extensions: [],
    tiles: ['{z}/{x}/{y}.terrain'],
    available,
  };

  fs.writeFileSync(path.join(datasetDir, 'layer.json'), JSON.stringify(layerJson, null, 2));

  const metadata: CompiledTerrainDataset = {
    id: options.datasetId,
    name: options.name,
    source: options.sourceLabel,
    attribution: options.attribution,
    license: options.license,
    sourceCrs: ctx.sourceCrs,
    targetCrs: 'EPSG:4326',
    reprojectionEngine,
    bounds: ctx.wgs84Bounds,
    minZoom: 0,
    maxZoom,
    tileCount,
    minElevation: ctx.minElevation,
    maxElevation: ctx.maxElevation,
    createdAt: new Date().toISOString(),
    layerUrl: `/api/terrain/local/${options.datasetId}`,
  };

  fs.writeFileSync(path.join(datasetDir, 'dataset.meta.json'), JSON.stringify(metadata, null, 2));
  return metadata;
}

export function buildCopernicusGlo30Url(latDeg: number, lonDeg: number): {
  url: string;
  tileCode: string;
} {
  const latFloor = Math.floor(latDeg);
  const lonFloor = Math.floor(lonDeg);
  const ns = latFloor >= 0 ? 'N' : 'S';
  const ew = lonFloor >= 0 ? 'E' : 'W';
  const latStr = String(Math.abs(latFloor)).padStart(2, '0');
  const lonStr = String(Math.abs(lonFloor)).padStart(3, '0');
  const tileCode = `Copernicus_DSM_COG_10_${ns}${latStr}_00_${ew}${lonStr}_00_DEM`;
  const url = `https://copernicus-dem-30m.s3.amazonaws.com/${tileCode}/${tileCode}.tif`;
  return { url, tileCode };
}

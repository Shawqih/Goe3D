import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import {
  GEODATA_DIRS,
  deleteLocalDataset,
  ensureGeodataDirs,
  listLocalDatasets,
  listTerrainDatasets,
  sanitizeId,
  saveLocalDatasetMeta,
} from './server/localStore.ts';
import {
  buildCopernicusGlo30Url,
  compileDemToQuantizedMesh,
  inspectGeoTiffBuffer,
  isGdalAvailable,
} from './server/terrainPipeline.ts';
import {
  convertGeoTiffToMapOverlay,
  parseDxfToGeoJson,
  parseGpxToGeoJson,
  parseSurveyTableToGeoJson,
} from './server/surveyFormats.ts';

ensureGeodataDirs();

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

app.use(express.json({ limit: '100mb' }));

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(GEODATA_DIRS.tmp, { recursive: true });
      cb(null, GEODATA_DIRS.tmp);
    },
    filename: (_req, file, cb) => {
      const safeExt = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
      cb(null, `upload-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`);
    },
  }),
  limits: { fileSize: 1024 * 1024 * 1024 }, // 1 GB max per map/CAD/DEM file
});

function safeUnlink(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup failure
  }
}

// Serve CesiumJS static assets locally (Workers, Assets, ThirdParty, Widgets) — 100% independent of Cesium ion
const cesiumBuildPath = path.resolve(process.cwd(), 'node_modules/cesium/Build/Cesium');
if (fs.existsSync(cesiumBuildPath)) {
  app.use('/cesium', express.static(cesiumBuildPath, { maxAge: '1d' }));
}

// Serve LibreDWG WebAssembly binary locally for offline/client-side AutoCAD DWG parsing
const libredwgWasmPath = path.resolve(process.cwd(), 'node_modules/@mlightcad/libredwg-web/wasm');
if (fs.existsSync(libredwgWasmPath)) {
  app.use(
    '/libredwg',
    express.static(libredwgWasmPath, {
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        }
      },
    })
  );
}

app.get('/api/health', async (_req, res) => {
  const gdalAvailable = await isGdalAvailable();
  res.json({
    status: 'ok',
    cesiumIndependent: true,
    gdalAvailable,
    projEngine: 'proj4',
    quantizedMeshFormat: 'quantized-mesh-1.0',
  });
});

app.get('/api/datasets', (_req, res) => {
  res.json({
    terrain: listTerrainDatasets(),
    local: listLocalDatasets(),
  });
});

app.post('/api/terrain/inspect-geotiff', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No GeoTIFF file uploaded.' });
      return;
    }
    const buf = fs.readFileSync(req.file.path);
    const info = await inspectGeoTiffBuffer(buf);
    res.json(info);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to inspect GeoTIFF.';
    res.status(400).json({ error: message });
  } finally {
    safeUnlink(req.file?.path);
  }
});

app.post('/api/terrain/process-geotiff', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No GeoTIFF file uploaded.' });
      return;
    }
    const rawName = String(req.body?.name || req.file.originalname.replace(/\.(tiff?|geotiff)$/i, ''));
    const maxZoom = Math.min(13, Math.max(8, Number(req.body?.maxZoom || 12)));
    const datasetId = `${sanitizeId(rawName)}-${Date.now().toString(36)}`;

    // Archive raw DEM locally for offline reproducibility without duplicating in RAM
    fs.copyFileSync(req.file.path, path.join(GEODATA_DIRS.dem, `${datasetId}.tif`));
    const buf = fs.readFileSync(req.file.path);

    const compiled = await compileDemToQuantizedMesh({
      datasetId,
      name: rawName,
      sourceLabel: `Local GeoTIFF (${req.file.originalname})`,
      attribution: String(req.body?.attribution || 'User DEM / Copernicus DEM'),
      license: String(req.body?.license || 'Open DEM License'),
      outputRootDir: GEODATA_DIRS.terrain,
      maxZoom,
      rawTiffBuffer: buf,
    });

    res.json(compiled);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terrain compilation failed.';
    res.status(500).json({ error: message });
  } finally {
    safeUnlink(req.file?.path);
  }
});

app.post('/api/terrain/import-copernicus', async (req, res) => {
  try {
    const lat = Number(req.body?.lat);
    const lon = Number(req.body?.lon);
    const spanDeg = Math.min(0.6, Math.max(0.08, Number(req.body?.spanDeg || 0.2)));
    const maxZoom = Math.min(13, Math.max(8, Number(req.body?.maxZoom || 12)));

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -85 || lat > 85 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Valid latitude (-85..85) and longitude (-180..180) are required.' });
      return;
    }

    const { url, tileCode } = buildCopernicusGlo30Url(lat, lon);
    const tileLatMin = Math.floor(lat);
    const tileLonMin = Math.floor(lon);
    const half = spanDeg * 0.5;

    const subWindowDeg = {
      west: Math.max(tileLonMin + 0.001, lon - half),
      east: Math.min(tileLonMin + 0.999, lon + half),
      south: Math.max(tileLatMin + 0.001, lat - half),
      north: Math.min(tileLatMin + 0.999, lat + half),
    };

    const rawName = String(req.body?.name || `Copernicus GLO-30 (${tileCode})`);
    const datasetId = `${sanitizeId(rawName)}-${Date.now().toString(36)}`;

    const compiled = await compileDemToQuantizedMesh({
      datasetId,
      name: rawName,
      sourceLabel: `Copernicus DEM GLO-30 COG (${tileCode})`,
      attribution: '© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA',
      license: 'Copernicus DEM License (Free & Open)',
      outputRootDir: GEODATA_DIRS.terrain,
      maxZoom,
      copernicusTileUrl: url,
      subWindowDeg,
    });

    res.json(compiled);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to import Copernicus DEM tile.';
    res.status(500).json({ error: message });
  }
});

// Serve locally compiled Quantized-Mesh 1.0 layer.json and .terrain tiles
app.get('/api/terrain/local/:datasetId/layer.json', (req, res) => {
  const safeId = path.basename(req.params.datasetId);
  const filePath = path.resolve(GEODATA_DIRS.terrain, safeId, 'layer.json');
  if (!filePath.startsWith(GEODATA_DIRS.terrain + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Terrain dataset not found.' });
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.sendFile(filePath);
});

app.get('/api/terrain/local/:datasetId/:z/:x/:yFile', (req, res) => {
  const safeId = path.basename(req.params.datasetId);
  const z = path.basename(req.params.z);
  const x = path.basename(req.params.x);
  const yFile = path.basename(req.params.yFile);

  if (!/^\d+$/.test(z) || !/^\d+$/.test(x) || !/^\d+\.terrain$/.test(yFile)) {
    res.status(400).json({ error: 'Invalid terrain tile path.' });
    return;
  }

  const filePath = path.resolve(GEODATA_DIRS.terrain, safeId, z, x, yFile);
  if (!filePath.startsWith(GEODATA_DIRS.terrain + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).end();
    return;
  }

  res.setHeader('Content-Type', 'application/vnd.quantized-mesh');
  res.setHeader('Content-Encoding', 'gzip');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.sendFile(filePath);
});

// Caching proxy for real global Terrarium DEM elevation tiles (offline-capable once cached)
app.get('/api/terrain/terrarium/:z/:x/:yFile', async (req, res) => {
  const z = path.basename(req.params.z);
  const x = path.basename(req.params.x);
  const yMatch = path.basename(req.params.yFile).match(/^(\d+)\.png$/);

  if (!/^\d+$/.test(z) || !/^\d+$/.test(x) || !yMatch) {
    res.status(400).end();
    return;
  }
  const y = yMatch[1];
  const cacheDir = path.resolve(GEODATA_DIRS.cacheTerrarium, z, x);
  const cachePath = path.resolve(cacheDir, `${y}.png`);

  if (!cachePath.startsWith(GEODATA_DIRS.cacheTerrarium + path.sep)) {
    res.status(400).end();
    return;
  }

  if (fs.existsSync(cachePath)) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(cachePath);
    return;
  }

  try {
    const upstreamUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
    const upstream = await fetch(upstreamUrl);
    if (!upstream.ok) {
      res.status(upstream.status).end();
      return;
    }
    const arrayBuf = await upstream.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cachePath, buf);

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.send(buf);
  } catch {
    res.status(502).end();
  }
});

// Caching proxy for open basemap tile servers (prevents browser Referer/UA blocks and adds CORS + disk cache)
const BASEMAP_TILE_UPSTREAMS: Record<string, { ext: string; mime: string; maxZ: number; minValidBytes: number; urls: (z: string, x: string, y: string) => string[] }> = {
  'osm-standard': {
    ext: 'png',
    mime: 'image/png',
    maxZ: 19,
    minValidBytes: 7000,
    urls: (z, x, y) => [
      `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
      `https://tile.openstreetmap.de/${z}/${x}/${y}.png`,
      `https://a.tile.openstreetmap.fr/osmfr/${z}/${x}/${y}.png`,
    ],
  },
  'osm-de': {
    ext: 'png',
    mime: 'image/png',
    maxZ: 18,
    minValidBytes: 1200,
    urls: (z, x, y) => [
      `https://tile.openstreetmap.de/${z}/${x}/${y}.png`,
      `https://a.tile.openstreetmap.fr/osmfr/${z}/${x}/${y}.png`,
    ],
  },
  'cyclosm': {
    ext: 'png',
    mime: 'image/png',
    maxZ: 19,
    minValidBytes: 500,
    urls: (z, x, y) => {
      const sub = ['a', 'b', 'c'][(Number(x) + Number(y)) % 3];
      return [
        `https://${sub}.tile-cyclosm.openstreetmap.fr/cyclosm/${z}/${x}/${y}.png`,
        `https://a.tile.openstreetmap.fr/osmfr/${z}/${x}/${y}.png`,
      ];
    },
  },
  'opentopomap': {
    ext: 'png',
    mime: 'image/png',
    maxZ: 17,
    minValidBytes: 500,
    urls: (z, x, y) => {
      const sub = ['a', 'b', 'c'][(Number(x) + Number(y)) % 3];
      return [
        `https://${sub}.tile.opentopomap.org/${z}/${x}/${y}.png`,
        `https://a.tile-cyclosm.openstreetmap.fr/cyclosm/${z}/${x}/${y}.png`,
      ];
    },
  },
};

const tileCacheRoot = path.resolve(GEODATA_DIRS.imagery, '.tile-cache');

app.get('/api/tiles/:source/:z/:x/:yFile', async (req, res) => {
  const source = path.basename(req.params.source);
  const cfg = BASEMAP_TILE_UPSTREAMS[source];
  if (!cfg) {
    res.status(404).end();
    return;
  }

  const z = path.basename(req.params.z);
  const x = path.basename(req.params.x);
  const yMatch = path.basename(req.params.yFile).match(/^(\d+)\.(png|jpg|jpeg)$/i);
  if (!/^\d+$/.test(z) || !/^\d+$/.test(x) || !yMatch) {
    res.status(400).end();
    return;
  }
  const zNum = Number(z);
  if (!Number.isFinite(zNum) || zNum < 0 || zNum > cfg.maxZ) {
    res.status(404).end();
    return;
  }
  const y = yMatch[1];
  const cacheDir = path.resolve(tileCacheRoot, source, z, x);
  const cachePath = path.resolve(cacheDir, `${y}.${cfg.ext}`);

  if (!cachePath.startsWith(tileCacheRoot + path.sep)) {
    res.status(400).end();
    return;
  }

  if (fs.existsSync(cachePath)) {
    res.setHeader('Content-Type', cfg.mime);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(cachePath);
    return;
  }

  const candidates = cfg.urls(z, x, y);
  for (let i = 0; i < candidates.length; i++) {
    const upstreamUrl = candidates[i];
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const upstream = await fetch(upstreamUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'GeoSurvey-CesiumEngine/1.0 (+https://geosurvey.app)',
          Accept: 'image/png,image/jpeg,image/*;q=0.9,*/*;q=0.5',
          Referer: 'https://geosurvey.app/',
        },
      });
      clearTimeout(timeout);
      if (!upstream.ok) continue;
      const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ctype.startsWith('image/')) continue;
      const buf = Buffer.from(await upstream.arrayBuffer());
      // Guard against tiny OSM "Access blocked" placeholder PNGs (~6.6 KB) on primary URL
      if (i === 0 && source === 'osm-standard' && buf.length < cfg.minValidBytes && buf.length > 6000 && buf.length < 7200) {
        continue;
      }
      if (buf.length < 100) continue;

      try {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(cachePath, buf);
      } catch {
        // Ignore disk cache write errors in read-only environments
      }

      res.setHeader('Content-Type', ctype.split(';')[0] || cfg.mime);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=604800');
      res.send(buf);
      return;
    } catch {
      // Try next fallback upstream
    }
  }

  res.status(502).end();
});

// Real OSM 3D Buildings via Overpass API with local disk caching
interface OverpassElement {
  type: string;
  id: number;
  nodes?: number[];
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

app.post('/api/osm/buildings', async (req, res) => {
  try {
    const west = Number(req.body?.west);
    const south = Number(req.body?.south);
    const east = Number(req.body?.east);
    const north = Number(req.body?.north);

    if (
      ![west, south, east, north].every(Number.isFinite) ||
      east <= west ||
      north <= south ||
      east - west > 0.08 ||
      north - south > 0.08
    ) {
      res.status(400).json({ error: 'Bounding box must be valid and <= 0.08° per axis.' });
      return;
    }

    const cacheKey = `${west.toFixed(3)}_${south.toFixed(3)}_${east.toFixed(3)}_${north.toFixed(3)}`;
    const cacheFile = path.resolve(GEODATA_DIRS.cacheOsm, `${cacheKey}.geojson`);
    if (fs.existsSync(cacheFile)) {
      res.setHeader('Content-Type', 'application/json');
      res.sendFile(cacheFile);
      return;
    }

    const query = `[out:json][timeout:25];(way["building"](${south},${west},${north},${east}););(._;>;);out body;`;
    const endpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ];

    let osmData: { elements?: OverpassElement[] } | null = null;
    let lastError = 'Overpass request failed';

    for (const endpoint of endpoints) {
      try {
        const resp = await fetch(`${endpoint}?data=${encodeURIComponent(query)}`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'GeoSurvey-CesiumEngine/1.0',
          },
        });
        if (!resp.ok) {
          lastError = `Overpass HTTP ${resp.status}`;
          continue;
        }
        const rawText = await resp.text();
        const trimmed = rawText.trim();
        if (!trimmed.startsWith('{')) {
          lastError = `Overpass returned non-JSON response (${trimmed.slice(0, 80)})`;
          continue;
        }
        osmData = JSON.parse(trimmed) as { elements?: OverpassElement[] };
        if (Array.isArray(osmData.elements)) {
          break;
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : 'Overpass network error';
      }
    }

    if (!osmData || !Array.isArray(osmData.elements)) {
      res.status(502).json({ error: lastError });
      return;
    }

    const nodeMap = new Map<number, [number, number]>();
    for (const el of osmData.elements) {
      if (el.type === 'node' && typeof el.lon === 'number' && typeof el.lat === 'number') {
        nodeMap.set(el.id, [el.lon, el.lat]);
      }
    }

    const features: Array<Record<string, unknown>> = [];
    for (const el of osmData.elements) {
      if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 4) continue;
      const ring: Array<[number, number]> = [];
      for (const nid of el.nodes) {
        const coord = nodeMap.get(nid);
        if (coord) ring.push(coord);
      }
      if (ring.length < 4) continue;
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        ring.push(first);
      }

      const tags = el.tags || {};
      const parsedHeight = parseFloat(String(tags.height || '').replace(/[^\d.-]/g, ''));
      const parsedLevels = parseFloat(String(tags['building:levels'] || '').replace(/[^\d.-]/g, ''));
      const parsedMinHeight = parseFloat(String(tags.min_height || '').replace(/[^\d.-]/g, ''));
      const parsedMinLevel = parseFloat(String(tags['building:min_level'] || '').replace(/[^\d.-]/g, ''));

      const height = Number.isFinite(parsedHeight) && parsedHeight > 0
        ? parsedHeight
        : Number.isFinite(parsedLevels) && parsedLevels > 0
          ? parsedLevels * 3.3
          : 10.5;

      const minHeight = Number.isFinite(parsedMinHeight) && parsedMinHeight >= 0
        ? parsedMinHeight
        : Number.isFinite(parsedMinLevel) && parsedMinLevel >= 0
          ? parsedMinLevel * 3.3
          : 0;

      features.push({
        type: 'Feature',
        id: `osm-way-${el.id}`,
        properties: {
          osmId: el.id,
          name: tags.name || tags['addr:housename'] || null,
          building: tags.building || 'yes',
          height: Number(height.toFixed(2)),
          minHeight: Number(minHeight.toFixed(2)),
          levels: Number.isFinite(parsedLevels) ? parsedLevels : null,
          roofShape: tags['roof:shape'] || null,
          source: 'OpenStreetMap (ODbL)',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [ring],
        },
      });
    }

    const geojson = {
      type: 'FeatureCollection',
      attribution: '© OpenStreetMap contributors (ODbL)',
      features,
    };

    fs.writeFileSync(cacheFile, JSON.stringify(geojson));
    res.json(geojson);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OSM query error';
    res.status(500).json({ error: message });
  }
});

// Upload local GeoJSON, KML, Shapefile (.zip), 3D Tiles (.zip / .glb), or Offline Imagery (.zip)
app.post('/api/datasets/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }

    const origName = req.file.originalname;
    const ext = path.extname(origName).toLowerCase();
    const baseName = String(req.body?.name || origName.replace(ext, ''));
    const attribution = String(req.body?.attribution || 'Local User Dataset');
    const license = String(req.body?.license || 'User Provided');
    const sourceCrs = String(req.body?.sourceCrs || 'auto').trim();
    const datasetId = `${sanitizeId(baseName)}-${Date.now().toString(36)}`;

    if (ext === '.dxf') {
      const text = fs.readFileSync(req.file.path, 'utf-8');
      const { geojson, usedCrs } = parseDxfToGeoJson(text, sourceCrs);
      if (geojson.features.length === 0) {
        res.status(400).json({ error: 'No valid geographic entities found in DXF for the specified CRS.' });
        return;
      }
      const outDir = path.join(GEODATA_DIRS.vectors, datasetId);
      fs.mkdirSync(outDir, { recursive: true });
      fs.copyFileSync(req.file.path, path.join(outDir, 'source.dxf'));
      fs.writeFileSync(path.join(outDir, 'data.geojson'), JSON.stringify(geojson));
      const record = {
        id: datasetId,
        category: 'vectors' as const,
        name: baseName,
        format: 'AutoCAD DXF',
        fileSizeBytes: req.file.size,
        attribution,
        license,
        url: `/api/local/vectors/${datasetId}/data.geojson`,
        sourceCrs: usedCrs,
        featureCount: geojson.features.length,
        createdAt: new Date().toISOString(),
      };
      saveLocalDatasetMeta(record);
      res.json(record);
      return;
    }

    if (ext === '.gpx') {
      const text = fs.readFileSync(req.file.path, 'utf-8');
      const geojson = parseGpxToGeoJson(text);
      if (geojson.features.length === 0) {
        res.status(400).json({ error: 'No waypoints, tracks, or routes found in GPX file.' });
        return;
      }
      const outDir = path.join(GEODATA_DIRS.vectors, datasetId);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'data.geojson'), JSON.stringify(geojson));
      const record = {
        id: datasetId,
        category: 'vectors' as const,
        name: baseName,
        format: 'GPX Track / Waypoints',
        fileSizeBytes: req.file.size,
        attribution,
        license,
        url: `/api/local/vectors/${datasetId}/data.geojson`,
        sourceCrs: 'EPSG:4326',
        featureCount: geojson.features.length,
        createdAt: new Date().toISOString(),
      };
      saveLocalDatasetMeta(record);
      res.json(record);
      return;
    }

    if (ext === '.csv' || ext === '.txt' || ext === '.xyz' || ext === '.wkt') {
      const text = fs.readFileSync(req.file.path, 'utf-8');
      const { geojson, usedCrs } = parseSurveyTableToGeoJson(text, sourceCrs);
      if (geojson.features.length === 0) {
        res.status(400).json({ error: 'No valid coordinates or WKT geometries found in file.' });
        return;
      }
      const outDir = path.join(GEODATA_DIRS.vectors, datasetId);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'data.geojson'), JSON.stringify(geojson));
      const record = {
        id: datasetId,
        category: 'vectors' as const,
        name: baseName,
        format: ext === '.wkt' ? 'WKT Geometry' : `Survey Table (${ext.slice(1).toUpperCase()})`,
        fileSizeBytes: req.file.size,
        attribution,
        license,
        url: `/api/local/vectors/${datasetId}/data.geojson`,
        sourceCrs: usedCrs,
        featureCount: geojson.features.length,
        createdAt: new Date().toISOString(),
      };
      saveLocalDatasetMeta(record);
      res.json(record);
      return;
    }

    if (ext === '.tif' || ext === '.tiff' || ext === '.geotiff') {
      const buf = fs.readFileSync(req.file.path);
      const overlay = await convertGeoTiffToMapOverlay(buf);
      const outDir = path.join(GEODATA_DIRS.imagery, datasetId);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'overlay.png'), overlay.pngBuffer);
      const record = {
        id: datasetId,
        category: 'imagery' as const,
        name: baseName,
        format: 'GeoTIFF Map Overlay',
        fileSizeBytes: req.file.size,
        attribution,
        license,
        url: `/api/local/imagery/${datasetId}/overlay.png`,
        bounds: overlay.bounds,
        sourceCrs: overlay.sourceCrs,
        createdAt: new Date().toISOString(),
      };
      saveLocalDatasetMeta(record);
      res.json(record);
      return;
    }

    if (ext === '.geojson' || ext === '.json') {
      const text = fs.readFileSync(req.file.path, 'utf-8');
      const parsed = JSON.parse(text) as Record<string, unknown>;

      if (parsed.asset && parsed.root) {
        const outDir = path.join(GEODATA_DIRS.tiles3d, datasetId);
        fs.mkdirSync(outDir, { recursive: true });
        fs.copyFileSync(req.file.path, path.join(outDir, 'tileset.json'));
        const record = {
          id: datasetId,
          category: '3dtiles' as const,
          name: baseName,
          format: '3D Tiles (tileset.json)',
          fileSizeBytes: req.file.size,
          attribution,
          license,
          url: `/api/local/3dtiles/${datasetId}/tileset.json`,
          createdAt: new Date().toISOString(),
        };
        saveLocalDatasetMeta(record);
        res.json(record);
        return;
      }

      const outDir = path.join(GEODATA_DIRS.vectors, datasetId);
      fs.mkdirSync(outDir, { recursive: true });
      fs.copyFileSync(req.file.path, path.join(outDir, 'data.geojson'));
      const count = Array.isArray((parsed as { features?: unknown[] }).features)
        ? (parsed as { features: unknown[] }).features.length
        : undefined;
      const record = {
        id: datasetId,
        category: 'vectors' as const,
        name: baseName,
        format: 'GeoJSON',
        fileSizeBytes: req.file.size,
        attribution,
        license,
        url: `/api/local/vectors/${datasetId}/data.geojson`,
        featureCount: count,
        createdAt: new Date().toISOString(),
      };
      saveLocalDatasetMeta(record);
      res.json(record);
      return;
    }

    if (ext === '.kml' || ext === '.kmz') {
      const outDir = path.join(GEODATA_DIRS.vectors, datasetId);
      fs.mkdirSync(outDir, { recursive: true });
      const fileName = `data${ext}`;
      fs.copyFileSync(req.file.path, path.join(outDir, fileName));
      const record = {
        id: datasetId,
        category: 'vectors' as const,
        name: baseName,
        format: ext === '.kmz' ? 'KMZ' : 'KML',
        fileSizeBytes: req.file.size,
        attribution,
        license,
        url: `/api/local/vectors/${datasetId}/${fileName}`,
        createdAt: new Date().toISOString(),
      };
      saveLocalDatasetMeta(record);
      res.json(record);
      return;
    }

    if (ext === '.glb' || ext === '.gltf') {
      const outDir = path.join(GEODATA_DIRS.tiles3d, datasetId);
      fs.mkdirSync(outDir, { recursive: true });
      const fileName = `model${ext}`;
      fs.copyFileSync(req.file.path, path.join(outDir, fileName));
      const record = {
        id: datasetId,
        category: '3dtiles' as const,
        name: baseName,
        format: ext.slice(1).toUpperCase(),
        fileSizeBytes: req.file.size,
        attribution,
        license,
        url: `/api/local/3dtiles/${datasetId}/${fileName}`,
        createdAt: new Date().toISOString(),
      };
      saveLocalDatasetMeta(record);
      res.json(record);
      return;
    }

    if (ext === '.zip') {
      const zipBuf = fs.readFileSync(req.file.path);
      const zip = await JSZip.loadAsync(zipBuf);
      const filenames = Object.keys(zip.files).filter((n) => !zip.files[n].dir);

      const tilesetEntry = filenames.find((n) => path.basename(n) === 'tileset.json');
      if (tilesetEntry) {
        const outDir = path.join(GEODATA_DIRS.tiles3d, datasetId);
        fs.mkdirSync(outDir, { recursive: true });
        const prefix = tilesetEntry.includes('/') ? tilesetEntry.slice(0, tilesetEntry.lastIndexOf('/') + 1) : '';
        for (const fname of filenames) {
          const rel = prefix && fname.startsWith(prefix) ? fname.slice(prefix.length) : fname;
          const dest = path.resolve(outDir, rel);
          if (!dest.startsWith(outDir + path.sep)) continue;
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          const content = await zip.files[fname].async('nodebuffer');
          fs.writeFileSync(dest, content);
        }
        const record = {
          id: datasetId,
          category: '3dtiles' as const,
          name: baseName,
          format: '3D Tiles Bundle',
          fileSizeBytes: req.file.size,
          attribution,
          license,
          url: `/api/local/3dtiles/${datasetId}/tileset.json`,
          createdAt: new Date().toISOString(),
        };
        saveLocalDatasetMeta(record);
        res.json(record);
        return;
      }

      const hasShp = filenames.some((n) => n.toLowerCase().endsWith('.shp'));
      if (hasShp) {
        const outDir = path.join(GEODATA_DIRS.vectors, datasetId);
        fs.mkdirSync(outDir, { recursive: true });
        fs.copyFileSync(req.file.path, path.join(outDir, 'shapefile.zip'));
        const record = {
          id: datasetId,
          category: 'vectors' as const,
          name: baseName,
          format: 'Shapefile (.zip)',
          fileSizeBytes: req.file.size,
          attribution,
          license,
          url: `/api/local/vectors/${datasetId}/shapefile.zip`,
          createdAt: new Date().toISOString(),
        };
        saveLocalDatasetMeta(record);
        res.json(record);
        return;
      }

      // Check for offline XYZ tile pyramid inside zip
      const tileMatch = filenames.find((n) => /\d+\/\d+\/\d+\.(png|jpg|jpeg|webp)$/i.test(n));
      if (tileMatch) {
        const outDir = path.join(GEODATA_DIRS.imagery, datasetId);
        fs.mkdirSync(outDir, { recursive: true });
        const extFound = path.extname(tileMatch).toLowerCase();
        for (const fname of filenames) {
          const m = fname.match(/(\d+\/\d+\/\d+\.(png|jpg|jpeg|webp))$/i);
          if (!m) continue;
          const dest = path.resolve(outDir, m[1]);
          if (!dest.startsWith(outDir + path.sep)) continue;
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          const content = await zip.files[fname].async('nodebuffer');
          fs.writeFileSync(dest, content);
        }
        const record = {
          id: datasetId,
          category: 'imagery' as const,
          name: baseName,
          format: `Offline XYZ Tiles (${extFound})`,
          fileSizeBytes: req.file.size,
          attribution,
          license,
          url: `/api/local/imagery/${datasetId}/{z}/{x}/{y}${extFound}`,
          createdAt: new Date().toISOString(),
        };
        saveLocalDatasetMeta(record);
        res.json(record);
        return;
      }

      res.status(400).json({ error: 'ZIP archive must contain a 3D Tileset (tileset.json), Shapefile (.shp), or XYZ imagery tiles.' });
      return;
    }

    res.status(400).json({ error: `Unsupported dataset extension: ${ext}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Dataset upload failed.';
    res.status(500).json({ error: message });
  } finally {
    safeUnlink(req.file?.path);
  }
});

// Serve locally stored vector, 3D Tiles, or offline imagery files
app.get('/api/local/:category/:id/*', (req, res) => {
  const category = req.params.category;
  const safeId = path.basename(req.params.id);
  const relPath = (req.params as Record<string, string>)[0] || '';

  const baseDir =
    category === 'vectors'
      ? GEODATA_DIRS.vectors
      : category === '3dtiles'
        ? GEODATA_DIRS.tiles3d
        : category === 'imagery'
          ? GEODATA_DIRS.imagery
          : null;

  if (!baseDir) {
    res.status(404).end();
    return;
  }

  const datasetDir = path.resolve(baseDir, safeId);
  const targetFile = path.resolve(datasetDir, relPath);
  if (!targetFile.startsWith(datasetDir + path.sep) || !fs.existsSync(targetFile)) {
    res.status(404).end();
    return;
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  if (targetFile.endsWith('.glb')) res.setHeader('Content-Type', 'model/gltf-binary');
  else if (targetFile.endsWith('.b3dm') || targetFile.endsWith('.pnts') || targetFile.endsWith('.cmpt')) {
    res.setHeader('Content-Type', 'application/octet-stream');
  } else if (targetFile.endsWith('.kml')) {
    res.setHeader('Content-Type', 'application/vnd.google-earth.kml+xml');
  } else if (targetFile.endsWith('.kmz')) {
    res.setHeader('Content-Type', 'application/vnd.google-earth.kmz');
  }

  res.sendFile(targetFile);
});

app.delete('/api/datasets/:category/:id', (req, res) => {
  const cat = req.params.category;
  if (cat !== 'terrain' && cat !== 'vectors' && cat !== '3dtiles' && cat !== 'imagery') {
    res.status(400).json({ error: 'Invalid dataset category.' });
    return;
  }
  const ok = deleteLocalDataset(cat, req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  res.json({ deleted: true });
});

// OpenStreetMap Nominatim Geocoding Proxy (No API Key)
app.get('/api/geocode', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    res.json([]);
    return;
  }
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(q)}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'GeoSurvey-CesiumEngine/1.0' },
    });
    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Geocoder error' });
      return;
    }
    const results = await resp.json();
    res.json(results);
  } catch {
    res.status(502).json({ error: 'Geocoder unreachable' });
  }
});

// Guarantee JSON error responses for all /api/* routes (including Multer LIMIT_FILE_SIZE)
app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'File exceeds maximum server upload size (1 GB).'
        : `Upload error: ${err.message}`;
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: msg });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal API error.';
  res.status(500).json({ error: message });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GeoSurvey CesiumJS Engine listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start GeoSurvey server:', err);
  process.exit(1);
});

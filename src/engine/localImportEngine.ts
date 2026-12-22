import JSZip from 'jszip';
import { fromBlob } from 'geotiff';
import {
  createProjector,
  detectClientEpsgFromGeoKeys,
  ensureClientEpsg,
} from './clientProjRegistry.ts';
import {
  registerSessionObjectUrl,
  registerSessionParsedData,
  registerSessionTileMap,
  saveClientDataset,
} from './indexedDbStore.ts';
import { parseDwgFile } from './dwgImportEngine.ts';
import { resolveCadColorHex } from './cadColors.ts';
import type { DemInspectionResult, LocalDatasetRecord } from './types.ts';

export type ImportProgressCallback = (pct: number, stage: string) => void;

interface GeoJsonFeature {
  type: 'Feature';
  properties: Record<string, string | number | boolean | null>;
  geometry: {
    type: string;
    coordinates: unknown;
  };
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

function sanitizeLocalId(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `local-${Date.now()}`
  );
}

function getFileExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function tessellateArc(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  startDeg: number,
  endDeg: number,
  segments = 24
): Array<[number, number, number]> {
  let end = endDeg;
  if (end <= startDeg) end += 360;
  const pts: Array<[number, number, number]> = [];
  const totalRad = ((end - startDeg) * Math.PI) / 180;
  const startRad = (startDeg * Math.PI) / 180;
  for (let i = 0; i <= segments; i++) {
    const angle = startRad + (i / segments) * totalRad;
    pts.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), cz]);
  }
  return pts;
}

function tessellateBulgeSegment(
  p1: [number, number, number],
  p2: [number, number, number],
  bulge: number,
  steps = 8
): Array<[number, number, number]> {
  if (Math.abs(bulge) < 1e-6) return [p2];
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [p2];

  const theta = 4 * Math.atan(bulge);
  const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const midX = (p1[0] + p2[0]) / 2;
  const midY = (p1[1] + p2[1]) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const distToCenter =
    Math.sqrt(Math.max(0, radius * radius - (chord / 2) * (chord / 2))) *
    (bulge > 0 ? 1 : -1) *
    (Math.abs(theta) > Math.PI ? -1 : 1);

  const cx = midX + nx * distToCenter;
  const cy = midY + ny * distToCenter;
  const startAngle = Math.atan2(p1[1] - cy, p1[0] - cx);
  const pts: Array<[number, number, number]> = [];

  for (let i = 1; i <= steps; i++) {
    const a = startAngle + (i / steps) * theta;
    const z = p1[2] + (i / steps) * (p2[2] - p1[2]);
    pts.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a), z]);
  }
  return pts;
}

/**
 * Stream a File line-by-line in fixed slices without splitting the whole file into an array in RAM.
 * Safely handles 100MB–500MB+ DXF / CSV / TXT / XYZ files on Android & desktop browsers.
 */
async function streamFileLines(
  file: File,
  onLine: (line: string) => void,
  onProgress?: (pct: number) => void,
  chunkSize = 6 * 1024 * 1024
): Promise<void> {
  const total = file.size || 1;
  let offset = 0;
  let carry = '';
  let lastProgressAt = 0;

  while (offset < total) {
    const end = Math.min(total, offset + chunkSize);
    const chunkText = await file.slice(offset, end).text();
    const combined = carry + chunkText;
    let start = 0;

    while (true) {
      const nl = combined.indexOf('\n', start);
      if (nl === -1) break;
      let line = combined.slice(start, nl);
      if (line.length > 0 && line.charCodeAt(line.length - 1) === 13) {
        line = line.slice(0, -1);
      }
      onLine(line);
      start = nl + 1;
    }

    carry = combined.slice(start);
    offset = end;

    const now = performance.now();
    if (onProgress && (now - lastProgressAt > 80 || offset >= total)) {
      onProgress(Math.min(100, Math.round((offset / total) * 100)));
      lastProgressAt = now;
    }
    if (offset < total) {
      await yieldToUi();
    }
  }

  if (carry.length > 0) {
    const tail = carry.endsWith('\r') ? carry.slice(0, -1) : carry;
    onLine(tail);
  }
}

/**
 * Zero-copy streaming AutoCAD DXF parser capable of handling 50MB–300MB+ CAD files offline.
 */
export async function parseDxfFileStreaming(
  file: File,
  requestedCrs: string,
  onProgress?: ImportProgressCallback
): Promise<{ geojson: GeoJsonFeatureCollection; usedCrs: string; featureCount: number }> {
  const layerStyles = new Map<string, { aci?: number; rgb?: number }>();
  const rawFeatures: Array<{
    type: 'Point' | 'LineString' | 'Polygon';
    coords: Array<[number, number, number]>;
    props: Record<string, string | number | boolean | null>;
  }> = [];

  const parseAci = (val: string): number => {
    const n = parseInt(val, 10);
    return Number.isFinite(n) ? Math.abs(n) : 256;
  };
  const parseRgb = (val: string): number | null => {
    const n = parseInt(val, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const getDxfColor = (entityAci: number | null, entityRgb: number | null, layerName: string): string => {
    const ls = layerStyles.get(layerName);
    const layerHex = ls
      ? resolveCadColorHex({ entityRgb: ls.rgb, entityAci: ls.aci, fallback: '#06B6D4' })
      : null;
    return resolveCadColorHex({
      entityRgb,
      entityAci,
      layerHex,
      fallback: '#06B6D4',
    });
  };

  let inTables = false;
  let inLayerTableRecord = false;
  let currentTableLayer = '';
  let inEntities = false;
  let waitingForSectionName = false;

  let curType = '';
  let curLayer = '0';
  let curColor: number | null = null; // null = omitted (BYLAYER unless 420 TrueColor is specified)
  let curTrueColor: number | null = null;
  let curElev = 0;
  let x1 = 0,
    y1 = 0,
    z1 = 0;
  let x2 = 0,
    y2 = 0,
    z2 = 0;
  let x3 = 0,
    y3 = 0,
    z3 = 0;
  let x4 = 0,
    y4 = 0,
    z4 = 0;
  let radius = 0;
  let startAngle = 0;
  let endAngle = 360;
  let flags = 0;
  let textVal = '';
  let lwVerts: Array<{ x: number; y: number; bulge: number }> = [];
  let polyActive = false;
  let polyClosed = false;
  let polyLayer = '0';
  let polyColor: number | null = null;
  let polyTrueColor: number | null = null;
  let polyVerts: Array<{ x: number; y: number; z: number; bulge: number }> = [];
  let splineVerts: Array<[number, number, number]> = [];
  let hasX = false;
  let maxAbsCoord = 0;

  // Higher segment counts on small files, lean segments on huge >50MB CAD drawings
  const arcSegs = file.size > 40 * 1024 * 1024 ? 16 : 28;
  const bulgeSteps = file.size > 40 * 1024 * 1024 ? 5 : 8;

  const trackCoord = (x: number, y: number) => {
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    if (ax > maxAbsCoord) maxAbsCoord = ax;
    if (ay > maxAbsCoord) maxAbsCoord = ay;
  };

  const resetEntity = (nextType: string) => {
    curType = nextType;
    curLayer = '0';
    curColor = null;
    curTrueColor = null;
    curElev = 0;
    x1 = y1 = z1 = x2 = y2 = z2 = x3 = y3 = z3 = x4 = y4 = z4 = 0;
    radius = 0;
    startAngle = 0;
    endAngle = 360;
    flags = 0;
    textVal = '';
    lwVerts = [];
    splineVerts = [];
    hasX = false;
  };

  const flushEntity = () => {
    if (!curType) return;
    const resolvedColor = getDxfColor(curColor, curTrueColor, curLayer);
    const isHuge = rawFeatures.length > 35000;
    const baseProps: Record<string, string | number | boolean | null> = isHuge
      ? { layer: curLayer, stroke: resolvedColor }
      : { entityType: curType, layer: curLayer, stroke: resolvedColor };

    if (curType === 'POINT') {
      trackCoord(x1, y1);
      rawFeatures.push({
        type: 'Point',
        coords: [[x1, y1, z1]],
        props: isHuge ? baseProps : { ...baseProps, elevation: Number(z1.toFixed(3)) },
      });
    } else if (curType === 'TEXT' || curType === 'MTEXT') {
      trackCoord(x1, y1);
      rawFeatures.push({
        type: 'Point',
        coords: [[x1, y1, z1]],
        props: {
          ...baseProps,
          label: textVal.replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim() || 'CAD',
          ...(isHuge ? {} : { elevation: Number(z1.toFixed(3)) }),
        },
      });
    } else if (curType === 'LINE') {
      if (x1 === x2 && y1 === y2 && z1 === z2) return;
      trackCoord(x1, y1);
      trackCoord(x2, y2);
      rawFeatures.push({
        type: 'LineString',
        coords: [
          [x1, y1, z1],
          [x2, y2, z2],
        ],
        props: baseProps,
      });
    } else if (curType === 'LWPOLYLINE' && lwVerts.length >= 2) {
      const closed = (flags & 1) === 1;
      const expanded: Array<[number, number, number]> = [[lwVerts[0].x, lwVerts[0].y, curElev]];
      trackCoord(lwVerts[0].x, lwVerts[0].y);
      for (let i = 0; i < lwVerts.length - 1; i++) {
        const a = lwVerts[i];
        const b = lwVerts[i + 1];
        trackCoord(b.x, b.y);
        expanded.push(
          ...tessellateBulgeSegment([a.x, a.y, curElev], [b.x, b.y, curElev], a.bulge, bulgeSteps)
        );
      }
      if (closed) {
        const last = lwVerts[lwVerts.length - 1];
        const first = lwVerts[0];
        expanded.push(
          ...tessellateBulgeSegment(
            [last.x, last.y, curElev],
            [first.x, first.y, curElev],
            last.bulge,
            bulgeSteps
          )
        );
        if (expanded.length >= 4) {
          rawFeatures.push({
            type: 'Polygon',
            coords: expanded,
            props: { ...baseProps, closed: true, elevation: Number(curElev.toFixed(3)) },
          });
        }
      } else {
        rawFeatures.push({
          type: 'LineString',
          coords: expanded,
          props: { ...baseProps, closed: false, elevation: Number(curElev.toFixed(3)) },
        });
      }
    } else if (curType === 'CIRCLE' && radius > 0) {
      trackCoord(x1, y1);
      rawFeatures.push({
        type: 'Polygon',
        coords: tessellateArc(x1, y1, z1 || curElev, radius, 0, 360, arcSegs),
        props: { ...baseProps, radius: Number(radius.toFixed(3)) },
      });
    } else if (curType === 'ARC' && radius > 0) {
      trackCoord(x1, y1);
      rawFeatures.push({
        type: 'LineString',
        coords: tessellateArc(x1, y1, z1 || curElev, radius, startAngle, endAngle, arcSegs),
        props: { ...baseProps, radius: Number(radius.toFixed(3)) },
      });
    } else if (curType === 'SPLINE' && splineVerts.length >= 2) {
      trackCoord(splineVerts[0][0], splineVerts[0][1]);
      rawFeatures.push({
        type: 'LineString',
        coords: splineVerts,
        props: baseProps,
      });
    } else if ((curType === '3DFACE' || curType === 'SOLID') && hasX) {
      trackCoord(x1, y1);
      const pts: Array<[number, number, number]> = [
        [x1, y1, z1],
        [x2, y2, z2],
        [x3, y3, z3],
      ];
      if (x4 !== 0 || y4 !== 0) pts.push([x4, y4, z4]);
      pts.push([x1, y1, z1]);
      rawFeatures.push({ type: 'Polygon', coords: pts, props: baseProps });
    }
  };

  let pendingCode: number | null = null;

  const processPair = (code: number, value: string) => {
    if (waitingForSectionName) {
      waitingForSectionName = false;
      if (code === 2) {
        inTables = value === 'TABLES';
        inEntities = value === 'ENTITIES';
        return;
      }
    }

    if (code === 0 && value === 'SECTION') {
      waitingForSectionName = true;
      return;
    }

    if (code === 0 && value === 'ENDSEC') {
      if (polyActive && polyVerts.length >= 2) {
        const pts: Array<[number, number, number]> = polyVerts.map((v) => [v.x, v.y, v.z]);
        const resolvedColor = getDxfColor(polyColor, polyTrueColor, polyLayer);
        trackCoord(pts[0][0], pts[0][1]);
        if (polyClosed && pts.length >= 3) {
          pts.push(pts[0]);
          rawFeatures.push({
            type: 'Polygon',
            coords: pts,
            props: { entityType: 'POLYLINE', layer: polyLayer, stroke: resolvedColor },
          });
        } else {
          rawFeatures.push({
            type: 'LineString',
            coords: pts,
            props: { entityType: 'POLYLINE', layer: polyLayer, stroke: resolvedColor },
          });
        }
        polyActive = false;
      }
      flushEntity();
      curType = '';
      inTables = false;
      inLayerTableRecord = false;
      currentTableLayer = '';
      inEntities = false;
      return;
    }

    if (inTables) {
      if (code === 0) {
        inLayerTableRecord = value === 'LAYER';
        currentTableLayer = '';
      } else if (inLayerTableRecord) {
        if (code === 2) {
          currentTableLayer = value;
        } else if (code === 62 && currentTableLayer) {
          const prev = layerStyles.get(currentTableLayer) || {};
          layerStyles.set(currentTableLayer, { ...prev, aci: parseAci(value) });
        } else if (code === 420 && currentTableLayer) {
          const rgb = parseRgb(value);
          if (rgb !== null) {
            const prev = layerStyles.get(currentTableLayer) || {};
            layerStyles.set(currentTableLayer, { ...prev, rgb });
          }
        }
      }
      return;
    }

    if (!inEntities) return;

    if (code === 0) {
      if (value === 'VERTEX' && polyActive) {
        polyVerts.push({ x: 0, y: 0, z: curElev, bulge: 0 });
        curType = 'VERTEX';
        return;
      }
      if (value === 'SEQEND' && polyActive) {
        if (polyVerts.length >= 2) {
          const expanded: Array<[number, number, number]> = [
            [polyVerts[0].x, polyVerts[0].y, polyVerts[0].z],
          ];
          trackCoord(polyVerts[0].x, polyVerts[0].y);
          for (let k = 0; k < polyVerts.length - 1; k++) {
            const a = polyVerts[k];
            const b = polyVerts[k + 1];
            trackCoord(b.x, b.y);
            expanded.push(
              ...tessellateBulgeSegment([a.x, a.y, a.z], [b.x, b.y, b.z], a.bulge, bulgeSteps)
            );
          }
          const resolvedColor = getDxfColor(polyColor, polyTrueColor, polyLayer);
          if (polyClosed && expanded.length >= 3) {
            const last = polyVerts[polyVerts.length - 1];
            const first = polyVerts[0];
            expanded.push(
              ...tessellateBulgeSegment(
                [last.x, last.y, last.z],
                [first.x, first.y, first.z],
                last.bulge,
                bulgeSteps
              )
            );
            rawFeatures.push({
              type: 'Polygon',
              coords: expanded,
              props: { entityType: 'POLYLINE', layer: polyLayer, stroke: resolvedColor },
            });
          } else {
            rawFeatures.push({
              type: 'LineString',
              coords: expanded,
              props: { entityType: 'POLYLINE', layer: polyLayer, stroke: resolvedColor },
            });
          }
        }
        polyActive = false;
        polyVerts = [];
        curType = '';
        return;
      }

      flushEntity();
      if (value === 'POLYLINE') {
        polyActive = true;
        polyClosed = false;
        polyLayer = '0';
        polyColor = null;
        polyTrueColor = null;
        polyVerts = [];
        resetEntity('POLYLINE');
      } else {
        resetEntity(value);
      }
      return;
    }

    if (curType === 'VERTEX' && polyActive && polyVerts.length > 0) {
      const v = polyVerts[polyVerts.length - 1];
      if (code === 10) v.x = parseFloat(value) || 0;
      else if (code === 20) v.y = parseFloat(value) || 0;
      else if (code === 30) v.z = parseFloat(value) || 0;
      else if (code === 42) v.bulge = parseFloat(value) || 0;
      return;
    }

    if (curType === 'POLYLINE' && polyActive) {
      if (code === 8) polyLayer = value;
      else if (code === 62) polyColor = parseAci(value);
      else if (code === 420) polyTrueColor = parseRgb(value);
      else if (code === 70) polyClosed = ((parseInt(value, 10) || 0) & 1) === 1;
      else if (code === 30) curElev = parseFloat(value) || 0;
      return;
    }

    if (code === 8) curLayer = value;
    else if (code === 62) curColor = parseAci(value);
    else if (code === 420) curTrueColor = parseRgb(value);
    else if (code === 38) curElev = parseFloat(value) || 0;
    else if (code === 70) flags = parseInt(value, 10) || 0;
    else if (code === 40) radius = parseFloat(value) || 0;
    else if (code === 50) startAngle = parseFloat(value) || 0;
    else if (code === 51) endAngle = parseFloat(value) || 360;
    else if (code === 1 || code === 3) textVal += value;
    else if (code === 10) {
      const num = parseFloat(value) || 0;
      hasX = true;
      if (curType === 'LWPOLYLINE') lwVerts.push({ x: num, y: 0, bulge: 0 });
      else if (curType === 'SPLINE') splineVerts.push([num, 0, 0]);
      else x1 = num;
    } else if (code === 20) {
      const num = parseFloat(value) || 0;
      if (curType === 'LWPOLYLINE' && lwVerts.length > 0) lwVerts[lwVerts.length - 1].y = num;
      else if (curType === 'SPLINE' && splineVerts.length > 0) splineVerts[splineVerts.length - 1][1] = num;
      else y1 = num;
    } else if (code === 30) {
      const num = parseFloat(value) || 0;
      if (curType === 'SPLINE' && splineVerts.length > 0) splineVerts[splineVerts.length - 1][2] = num;
      else z1 = num;
    } else if (code === 42 && curType === 'LWPOLYLINE' && lwVerts.length > 0) {
      lwVerts[lwVerts.length - 1].bulge = parseFloat(value) || 0;
    } else if (code === 11) {
      const num = parseFloat(value) || 0;
      if (curType === 'SPLINE') splineVerts.push([num, 0, 0]);
      else x2 = num;
    } else if (code === 21) {
      const num = parseFloat(value) || 0;
      if (curType === 'SPLINE' && splineVerts.length > 0) splineVerts[splineVerts.length - 1][1] = num;
      else y2 = num;
    } else if (code === 31) {
      const num = parseFloat(value) || 0;
      if (curType === 'SPLINE' && splineVerts.length > 0) splineVerts[splineVerts.length - 1][2] = num;
      else z2 = num;
    } else if (code === 12) x3 = parseFloat(value) || 0;
    else if (code === 22) y3 = parseFloat(value) || 0;
    else if (code === 32) z3 = parseFloat(value) || 0;
    else if (code === 13) x4 = parseFloat(value) || 0;
    else if (code === 23) y4 = parseFloat(value) || 0;
    else if (code === 33) z4 = parseFloat(value) || 0;
  };

  onProgress?.(0, 'DXF');
  await streamFileLines(
    file,
    (line) => {
      if (pendingCode === null) {
        const parsed = parseInt(line.trim(), 10);
        if (Number.isFinite(parsed)) {
          pendingCode = parsed;
        }
      } else {
        const code = pendingCode;
        pendingCode = null;
        processPair(code, line.trim());
      }
    },
    (pct) => onProgress?.(Math.round(pct * 0.78), 'DXF'),
    6 * 1024 * 1024
  );
  flushEntity();

  let usedCrs =
    requestedCrs && requestedCrs !== 'auto' ? ensureClientEpsg(requestedCrs) : 'EPSG:4326';
  if (!requestedCrs || requestedCrs === 'auto') {
    if (maxAbsCoord > 180) usedCrs = 'EPSG:3857';
  }

  const project = createProjector(usedCrs, 'EPSG:4326');
  const features: GeoJsonFeature[] = [];
  const totalRaw = rawFeatures.length;

  for (let i = 0; i < totalRaw; i++) {
    const rf = rawFeatures[i];
    const projected: number[][] = [];
    let valid = true;
    for (let k = 0; k < rf.coords.length; k++) {
      const [x, y, z] = rf.coords[k];
      const [lon, lat] = project([x, y]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        valid = false;
        break;
      }
      projected.push(Number.isFinite(z) && z !== 0 ? [lon, lat, z] : [lon, lat]);
    }
    if (!valid) continue;

    if (rf.type === 'Point') {
      features.push({
        type: 'Feature',
        properties: rf.props,
        geometry: { type: 'Point', coordinates: projected[0] },
      });
    } else if (rf.type === 'LineString') {
      features.push({
        type: 'Feature',
        properties: rf.props,
        geometry: { type: 'LineString', coordinates: projected },
      });
    } else {
      features.push({
        type: 'Feature',
        properties: rf.props,
        geometry: { type: 'Polygon', coordinates: [projected] },
      });
    }

    if (i > 0 && i % 20000 === 0) {
      onProgress?.(78 + Math.round((i / totalRaw) * 20), 'PROJ');
      await yieldToUi();
    }
  }

  onProgress?.(100, 'DONE');
  return {
    geojson: { type: 'FeatureCollection', features },
    usedCrs,
    featureCount: features.length,
  };
}

function parseWktGeometry(
  wkt: string,
  project: (xy: [number, number]) => [number, number]
): { type: string; coordinates: unknown } | null {
  const clean = wkt.trim();
  const ptMatch = clean.match(/^POINT\s*(?:Z)?\s*\(\s*([^)]+)\s*\)$/i);
  if (ptMatch) {
    const parts = ptMatch[1].trim().split(/\s+/).map(Number);
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      const [lon, lat] = project([parts[0], parts[1]]);
      return {
        type: 'Point',
        coordinates: Number.isFinite(parts[2]) && parts[2] !== 0 ? [lon, lat, parts[2]] : [lon, lat],
      };
    }
  }
  const lineMatch = clean.match(/^LINESTRING\s*(?:Z)?\s*\(\s*([^)]+)\s*\)$/i);
  if (lineMatch) {
    const coords = lineMatch[1].split(',').map((pair) => {
      const p = pair.trim().split(/\s+/).map(Number);
      const [lon, lat] = project([p[0], p[1]]);
      return Number.isFinite(p[2]) && p[2] !== 0 ? [lon, lat, p[2]] : [lon, lat];
    });
    if (coords.length >= 2) return { type: 'LineString', coordinates: coords };
  }
  const polyMatch = clean.match(/^POLYGON\s*(?:Z)?\s*\(\s*\(([^)]+)\)\s*\)$/i);
  if (polyMatch) {
    const ring = polyMatch[1].split(',').map((pair) => {
      const p = pair.trim().split(/\s+/).map(Number);
      const [lon, lat] = project([p[0], p[1]]);
      return Number.isFinite(p[2]) && p[2] !== 0 ? [lon, lat, p[2]] : [lon, lat];
    });
    if (ring.length >= 4) return { type: 'Polygon', coordinates: [ring] };
  }
  return null;
}

/**
 * Streaming CSV / TXT / XYZ / WKT survey table parser supporting 50MB–300MB+ point files.
 */
export async function parseSurveyTableFileStreaming(
  file: File,
  requestedCrs: string,
  onProgress?: ImportProgressCallback
): Promise<{ geojson: GeoJsonFeatureCollection; usedCrs: string; featureCount: number }> {
  let delim: string | RegExp = /\s+/;
  let headers: string[] = [];
  let wktIdx = -1;
  let xIdx = -1;
  let yIdx = -1;
  let zIdx = -1;
  let initialized = false;
  let project: (xy: [number, number]) => [number, number] = (xy) => xy;
  let usedCrs =
    requestedCrs && requestedCrs !== 'auto' ? ensureClientEpsg(requestedCrs) : 'EPSG:4326';
  let checkedAutoCrs = Boolean(requestedCrs && requestedCrs !== 'auto');

  const splitRow = (line: string) =>
    typeof delim === 'string'
      ? line.split(delim).map((s) => s.trim().replace(/^["']|["']$/g, ''))
      : line.trim().split(delim);

  const features: GeoJsonFeature[] = [];

  await streamFileLines(
    file,
    (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;

      if (!initialized) {
        delim = line.includes('\t') ? '\t' : line.includes(';') ? ';' : line.includes(',') ? ',' : /\s+/;
        const firstCols = splitRow(line);
        const looksLikeHeader = firstCols.some(
          (c) => /[a-zA-Z\u0600-\u06FF]/.test(c) && !/^(POINT|LINESTRING|POLYGON)/i.test(c)
        );
        headers = looksLikeHeader
          ? firstCols.map((h) => h.toLowerCase())
          : firstCols.map((_, idx) => (idx === 0 ? 'x' : idx === 1 ? 'y' : idx === 2 ? 'z' : `col_${idx}`));
        wktIdx = headers.findIndex((h) => ['wkt', 'geom', 'geometry'].includes(h));
        xIdx = headers.findIndex((h) =>
          ['lon', 'lng', 'longitude', 'x', 'easting', 'east', 'e'].includes(h)
        );
        yIdx = headers.findIndex((h) =>
          ['lat', 'latitude', 'y', 'northing', 'north', 'n'].includes(h)
        );
        zIdx = headers.findIndex((h) =>
          ['z', 'elev', 'elevation', 'height', 'h', 'alt', 'altitude'].includes(h)
        );
        project = createProjector(usedCrs, 'EPSG:4326');
        initialized = true;
        if (looksLikeHeader) return;
      }

      const cols = splitRow(line);

      if (!checkedAutoCrs && xIdx >= 0 && yIdx >= 0) {
        const xv = Math.abs(parseFloat(cols[xIdx]));
        const yv = Math.abs(parseFloat(cols[yIdx]));
        if (Number.isFinite(xv) && Number.isFinite(yv) && (xv > 180 || yv > 90)) {
          usedCrs = 'EPSG:3857';
          project = createProjector(usedCrs, 'EPSG:4326');
        }
        checkedAutoCrs = true;
      }

      // Avoid storing bloated property dictionaries when importing huge >35k point clouds
      const compactProps = features.length > 35000;
      const props: Record<string, string | number | boolean | null> = {};
      if (!compactProps) {
        for (let c = 0; c < headers.length; c++) {
          const raw = cols[c] ?? '';
          const num = Number(raw);
          props[headers[c]] = raw !== '' && Number.isFinite(num) ? num : raw || null;
        }
      } else if (zIdx >= 0) {
        const z = parseFloat(cols[zIdx]);
        if (Number.isFinite(z)) props.z = z;
      }

      if (wktIdx >= 0 && cols[wktIdx]) {
        const geom = parseWktGeometry(cols[wktIdx], project);
        if (geom) features.push({ type: 'Feature', properties: props, geometry: geom });
        return;
      }

      if (xIdx >= 0 && yIdx >= 0) {
        const x = parseFloat(cols[xIdx]);
        const y = parseFloat(cols[yIdx]);
        const z = zIdx >= 0 ? parseFloat(cols[zIdx]) : 0;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const [lon, lat] = project([x, y]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
          return;
        }
        features.push({
          type: 'Feature',
          properties: props,
          geometry: {
            type: 'Point',
            coordinates: Number.isFinite(z) && z !== 0 ? [lon, lat, z] : [lon, lat],
          },
        });
      }
    },
    (pct) => onProgress?.(pct, 'TABLE'),
    4 * 1024 * 1024
  );

  onProgress?.(100, 'DONE');
  return {
    geojson: { type: 'FeatureCollection', features },
    usedCrs,
    featureCount: features.length,
  };
}

/**
 * Parse GPX XML (waypoints, tracks, routes) into 3D GeoJSON offline.
 */
export function parseGpxTextToGeoJson(gpxText: string): GeoJsonFeatureCollection {
  const features: GeoJsonFeature[] = [];

  const wptRegex = /<wpt\b([^>]*)>([\s\S]*?)<\/wpt>/gi;
  let m: RegExpExecArray | null;
  while ((m = wptRegex.exec(gpxText)) !== null) {
    const attrs = m[1];
    const body = m[2];
    const lat = parseFloat((attrs.match(/lat=["']([^"']+)["']/i) || [])[1] || '');
    const lon = parseFloat((attrs.match(/lon=["']([^"']+)["']/i) || [])[1] || '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleMatch = body.match(/<ele>([^<]+)<\/ele>/i);
    const nameMatch = body.match(/<name>([^<]+)<\/name>/i);
    const ele = eleMatch ? parseFloat(eleMatch[1]) : NaN;
    features.push({
      type: 'Feature',
      properties: {
        type: 'GPX Waypoint',
        name: nameMatch ? nameMatch[1].trim() : 'Waypoint',
        elevation: Number.isFinite(ele) ? ele : 0,
      },
      geometry: {
        type: 'Point',
        coordinates: Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat],
      },
    });
  }

  const trkRegex = /<trk\b[^>]*>([\s\S]*?)<\/trk>/gi;
  while ((m = trkRegex.exec(gpxText)) !== null) {
    const trkBody = m[1];
    const trkName = (trkBody.match(/<name>([^<]+)<\/name>/i) || [])[1]?.trim() || 'GPX Track';
    const segRegex = /<trkseg\b[^>]*>([\s\S]*?)<\/trkseg>/gi;
    let sm: RegExpExecArray | null;
    while ((sm = segRegex.exec(trkBody)) !== null) {
      const pts: number[][] = [];
      const ptRegex = /<trkpt\b([^>]*)(?:\/>|>([\s\S]*?)<\/trkpt>)/gi;
      let pm: RegExpExecArray | null;
      while ((pm = ptRegex.exec(sm[1])) !== null) {
        const lat = parseFloat((pm[1].match(/lat=["']([^"']+)["']/i) || [])[1] || '');
        const lon = parseFloat((pm[1].match(/lon=["']([^"']+)["']/i) || [])[1] || '');
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const eleMatch = pm[2]?.match(/<ele>([^<]+)<\/ele>/i);
        const ele = eleMatch ? parseFloat(eleMatch[1]) : NaN;
        pts.push(Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat]);
      }
      if (pts.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { type: 'GPX Track', name: trkName, points: pts.length },
          geometry: { type: 'LineString', coordinates: pts },
        });
      }
    }
  }

  const rteRegex = /<rte\b[^>]*>([\s\S]*?)<\/rte>/gi;
  while ((m = rteRegex.exec(gpxText)) !== null) {
    const rteBody = m[1];
    const rteName = (rteBody.match(/<name>([^<]+)<\/name>/i) || [])[1]?.trim() || 'GPX Route';
    const pts: number[][] = [];
    const ptRegex = /<rtept\b([^>]*)(?:\/>|>([\s\S]*?)<\/rtept>)/gi;
    let pm: RegExpExecArray | null;
    while ((pm = ptRegex.exec(rteBody)) !== null) {
      const lat = parseFloat((pm[1].match(/lat=["']([^"']+)["']/i) || [])[1] || '');
      const lon = parseFloat((pm[1].match(/lon=["']([^"']+)["']/i) || [])[1] || '');
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const eleMatch = pm[2]?.match(/<ele>([^<]+)<\/ele>/i);
      const ele = eleMatch ? parseFloat(eleMatch[1]) : NaN;
      pts.push(Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat]);
    }
    if (pts.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { type: 'GPX Route', name: rteName, points: pts.length },
        geometry: { type: 'LineString', coordinates: pts },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

/**
 * Inspect GeoTIFF DEM directly from Blob (range-reading — works offline on 50MB–500MB+ GeoTIFFs!).
 */
export async function inspectGeoTiffBlobLocally(file: File): Promise<DemInspectionResult> {
  const tiff = await fromBlob(file);
  const image = await tiff.getImage();
  const geoKeys = image.getGeoKeys() as Record<string, unknown> | undefined;
  const { epsgCode, crsLabel } = detectClientEpsgFromGeoKeys(geoKeys);
  const origW = image.getWidth();
  const origH = image.getHeight();
  const bbox = image.getBoundingBox();
  const noDataValue = image.getGDALNoData();

  const sampleDim = 256;
  const scale = Math.max(1, origW / sampleDim, origH / sampleDim);
  const sw = Math.max(1, Math.round(origW / scale));
  const sh = Math.max(1, Math.round(origH / scale));
  const rasters = (await image.readRasters({
    width: sw,
    height: sh,
    resampleMethod: 'bilinear',
  })) as Array<Float32Array | Float64Array | Int16Array | Uint16Array | Uint8Array>;
  const band = rasters[0];

  let minE = Infinity;
  let maxE = -Infinity;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < band.length; i++) {
    const v = band[i];
    if (!Number.isFinite(v)) continue;
    if (noDataValue !== null && v === noDataValue) continue;
    if (v < minE) minE = v;
    if (v > maxE) maxE = v;
    sum += v;
    count++;
  }

  const project = createProjector(crsLabel, 'EPSG:4326');
  const corners = [
    project([bbox[0], bbox[3]]),
    project([bbox[2], bbox[3]]),
    project([bbox[0], bbox[1]]),
    project([bbox[2], bbox[1]]),
  ];
  const wgs84Bounds: [number, number, number, number] = [
    Math.min(...corners.map((c) => c[0])),
    Math.min(...corners.map((c) => c[1])),
    Math.max(...corners.map((c) => c[0])),
    Math.max(...corners.map((c) => c[1])),
  ];

  const latMid = (wgs84Bounds[1] + wgs84Bounds[3]) * 0.5;
  const spanLonMeters =
    (wgs84Bounds[2] - wgs84Bounds[0]) * 111320 * Math.max(0.1, Math.cos((latMid * Math.PI) / 180));
  const pixelScaleMeters = Number((spanLonMeters / Math.max(1, origW)).toFixed(2));

  return {
    width: origW,
    height: origH,
    sourceEpsg: epsgCode,
    sourceCrs: crsLabel,
    wgs84Bounds,
    minElevation: Number((Number.isFinite(minE) ? minE : 0).toFixed(1)),
    maxElevation: Number((Number.isFinite(maxE) ? maxE : 0).toFixed(1)),
    meanElevation: Number((count > 0 ? sum / count : 0).toFixed(1)),
    noDataValue: noDataValue ?? null,
    pixelScaleMeters,
    gdalAvailable: false,
  };
}

/**
 * Convert huge GeoTIFF (>50MB–500MB+) to a georeferenced PNG overlay directly in browser/Android
 * using `fromBlob` range reads and offscreen Canvas — zero server upload needed!
 */
export async function convertGeoTiffBlobToOverlay(
  file: File,
  maxDim = 1536
): Promise<{ blob: Blob; url: string; bounds: [number, number, number, number]; sourceCrs: string }> {
  const tiff = await fromBlob(file);
  const image = await tiff.getImage();
  const geoKeys = image.getGeoKeys() as Record<string, unknown> | undefined;
  const { crsLabel } = detectClientEpsgFromGeoKeys(geoKeys);

  const origW = image.getWidth();
  const origH = image.getHeight();
  const bbox = image.getBoundingBox();
  const scale = Math.max(1, origW / maxDim, origH / maxDim);
  const targetW = Math.max(1, Math.round(origW / scale));
  const targetH = Math.max(1, Math.round(origH / scale));

  const rasters = (await image.readRasters({
    width: targetW,
    height: targetH,
    resampleMethod: 'bilinear',
    interleave: false,
  })) as Array<Uint8Array | Uint16Array | Float32Array | Float64Array | Int16Array>;

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create offscreen canvas for GeoTIFF rendering.');

  const imgData = ctx.createImageData(targetW, targetH);
  const rgba = imgData.data;
  const bandCount = rasters.length;

  const bandStats = rasters.slice(0, Math.min(3, bandCount)).map((b) => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < b.length; i++) {
      const v = b[i];
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return {
      min: Number.isFinite(min) ? min : 0,
      max: Number.isFinite(max) && max > min ? max : 255,
    };
  });

  const isUint8 = rasters[0] instanceof Uint8Array;
  const toByte = (val: number, bIdx: number) => {
    if (isUint8) return Math.max(0, Math.min(255, Math.round(val)));
    const { min, max } = bandStats[bIdx] || bandStats[0];
    return Math.max(0, Math.min(255, Math.round(((val - min) / (max - min)) * 255)));
  };

  for (let i = 0; i < targetW * targetH; i++) {
    const p = i * 4;
    if (bandCount >= 3) {
      rgba[p] = toByte(rasters[0][i], 0);
      rgba[p + 1] = toByte(rasters[1][i], 1);
      rgba[p + 2] = toByte(rasters[2][i], 2);
      rgba[p + 3] = bandCount >= 4 ? toByte(rasters[3][i], 0) : 255;
    } else {
      const gray = toByte(rasters[0][i], 0);
      rgba[p] = gray;
      rgba[p + 1] = gray;
      rgba[p + 2] = gray;
      rgba[p + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))), 'image/png');
  });

  const project = createProjector(crsLabel, 'EPSG:4326');
  const corners = [
    project([bbox[0], bbox[3]]),
    project([bbox[2], bbox[3]]),
    project([bbox[0], bbox[1]]),
    project([bbox[2], bbox[1]]),
  ];
  const bounds: [number, number, number, number] = [
    Math.min(...corners.map((c) => c[0])),
    Math.min(...corners.map((c) => c[1])),
    Math.max(...corners.map((c) => c[0])),
    Math.max(...corners.map((c) => c[1])),
  ];

  return {
    blob,
    url: URL.createObjectURL(blob),
    bounds,
    sourceCrs: crsLabel,
  };
}

/**
 * Import ANY supported map, CAD, GIS, imagery, or 3D file 100% locally in Android APK or Browser.
 * Handles >50MB files via streaming parsers, Blob range reading, and direct ObjectURLs.
 */
export async function importDatasetLocally(
  file: File,
  options: {
    name?: string;
    attribution?: string;
    license?: string;
    sourceCrs?: string;
    onProgress?: ImportProgressCallback;
  }
): Promise<LocalDatasetRecord> {
  const origName = file.name;
  const ext = getFileExt(origName);
  const baseName = options.name?.trim() || (ext ? origName.slice(0, -ext.length) : origName);
  const attribution = options.attribution?.trim() || 'Local User Dataset';
  const license = options.license?.trim() || 'User Provided';
  const sourceCrs = (options.sourceCrs || 'auto').trim();
  const datasetId = `${sanitizeLocalId(baseName)}-${Date.now().toString(36)}`;
  const onProgress = options.onProgress;

  if (ext === '.dwg') {
    const { geojson, usedCrs, featureCount, dwgVersion } = await parseDwgFile(
      file,
      sourceCrs,
      onProgress
    );
    const serializedBlob =
      file.size <= 35 * 1024 * 1024 && featureCount <= 120000
        ? new Blob([JSON.stringify(geojson)], { type: 'application/geo+json' })
        : null;
    const url = serializedBlob ? URL.createObjectURL(serializedBlob) : `session://${datasetId}`;
    if (serializedBlob) registerSessionObjectUrl(datasetId, url);
    registerSessionParsedData(datasetId, geojson);

    const record: LocalDatasetRecord = {
      id: datasetId,
      category: 'vectors',
      name: baseName,
      format: `AutoCAD DWG (${dwgVersion})`,
      fileSizeBytes: file.size,
      attribution,
      license,
      url,
      sourceCrs: usedCrs,
      createdAt: new Date().toISOString(),
      isClientLocal: true,
      featureCount,
    };
    const saved = await saveClientDataset(record, serializedBlob);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.dxf') {
    const { geojson, usedCrs, featureCount } = await parseDxfFileStreaming(
      file,
      sourceCrs,
      onProgress
    );
    if (featureCount === 0) {
      throw new Error('No valid geographic entities found in DXF for the selected CRS.');
    }
    const serializedBlob =
      file.size <= 35 * 1024 * 1024
        ? new Blob([JSON.stringify(geojson)], { type: 'application/geo+json' })
        : null;
    const url = serializedBlob ? URL.createObjectURL(serializedBlob) : `session://${datasetId}`;
    if (serializedBlob) registerSessionObjectUrl(datasetId, url);
    registerSessionParsedData(datasetId, geojson);

    const record: LocalDatasetRecord = {
      id: datasetId,
      category: 'vectors',
      name: baseName,
      format: 'AutoCAD DXF',
      fileSizeBytes: file.size,
      attribution,
      license,
      url,
      sourceCrs: usedCrs,
      createdAt: new Date().toISOString(),
      isClientLocal: true,
      featureCount,
    };
    const saved = await saveClientDataset(record, serializedBlob);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.gpx') {
    onProgress?.(20, 'GPX');
    const text = await file.text();
    const geojson = parseGpxTextToGeoJson(text);
    if (geojson.features.length === 0) {
      throw new Error('No waypoints, tracks, or routes found in GPX file.');
    }
    const blob = new Blob([JSON.stringify(geojson)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    registerSessionObjectUrl(datasetId, url);
    registerSessionParsedData(datasetId, geojson);
    onProgress?.(100, 'DONE');

    const record: LocalDatasetRecord = {
      id: datasetId,
      category: 'vectors',
      name: baseName,
      format: 'GPX Track / Waypoints',
      fileSizeBytes: file.size,
      attribution,
      license,
      url,
      sourceCrs: 'EPSG:4326',
      createdAt: new Date().toISOString(),
      isClientLocal: true,
      featureCount: geojson.features.length,
    };
    const saved = await saveClientDataset(record, blob);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.csv' || ext === '.txt' || ext === '.xyz' || ext === '.wkt') {
    const { geojson, usedCrs, featureCount } = await parseSurveyTableFileStreaming(
      file,
      sourceCrs,
      onProgress
    );
    if (featureCount === 0) {
      throw new Error('No valid coordinates or WKT geometries found in file.');
    }
    const blob =
      featureCount <= 80000
        ? new Blob([JSON.stringify(geojson)], { type: 'application/geo+json' })
        : null;
    const url = blob ? URL.createObjectURL(blob) : `session://${datasetId}`;
    if (blob) registerSessionObjectUrl(datasetId, url);
    registerSessionParsedData(datasetId, geojson);

    const record: LocalDatasetRecord = {
      id: datasetId,
      category: 'vectors',
      name: baseName,
      format: ext === '.wkt' ? 'WKT Geometry' : `Survey Table (${ext.slice(1).toUpperCase()})`,
      fileSizeBytes: file.size,
      attribution,
      license,
      url,
      sourceCrs: usedCrs,
      createdAt: new Date().toISOString(),
      isClientLocal: true,
      featureCount,
    };
    const saved = await saveClientDataset(record, blob);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.tif' || ext === '.tiff' || ext === '.geotiff') {
    onProgress?.(15, 'GEOTIFF');
    const isSmallScreen = typeof window !== 'undefined' && window.innerWidth < 768;
    const overlay = await convertGeoTiffBlobToOverlay(file, isSmallScreen ? 1024 : 2048);
    registerSessionObjectUrl(datasetId, overlay.url);
    onProgress?.(100, 'DONE');

    const record: LocalDatasetRecord = {
      id: datasetId,
      category: 'imagery',
      name: baseName,
      format: 'GeoTIFF Map Overlay',
      fileSizeBytes: file.size,
      attribution,
      license,
      url: overlay.url,
      bounds: overlay.bounds,
      sourceCrs: overlay.sourceCrs,
      createdAt: new Date().toISOString(),
      isClientLocal: true,
    };
    const saved = await saveClientDataset(record, overlay.blob);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.geojson' || ext === '.json') {
    onProgress?.(15, 'GEOJSON');
    const text = await file.text();
    await yieldToUi();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const url = URL.createObjectURL(file);
    registerSessionObjectUrl(datasetId, url);

    if (parsed.asset && parsed.root) {
      onProgress?.(100, 'DONE');
      const record: LocalDatasetRecord = {
        id: datasetId,
        category: '3dtiles',
        name: baseName,
        format: '3D Tiles (tileset.json)',
        fileSizeBytes: file.size,
        attribution,
        license,
        url,
        createdAt: new Date().toISOString(),
        isClientLocal: true,
      };
      const saved = await saveClientDataset(record, file);
      record.sessionOnly = !saved;
      return record;
    }

    const rawFeats = Array.isArray((parsed as { features?: unknown[] }).features)
      ? ((parsed as { features: Array<{ properties?: Record<string, unknown>; geometry?: unknown }> }).features)
      : undefined;
    // Strip bloated secondary attributes on huge GeoJSONs (>40k features) to keep mobile RAM lean
    if (rawFeats && rawFeats.length > 40000) {
      onProgress?.(70, 'COMPACT');
      for (let i = 0; i < rawFeats.length; i++) {
        const p = rawFeats[i]?.properties;
        if (p && typeof p === 'object') {
          const lean: Record<string, unknown> = {};
          for (const k of ['name', 'label', 'layer', 'LAYER', 'folder', 'stroke', 'color', 'fill', 'marker-color', 'elevation']) {
            if (p[k] !== undefined) lean[k] = p[k];
          }
          rawFeats[i].properties = lean;
        }
        if (i > 0 && i % 25000 === 0) await yieldToUi();
      }
    }

    registerSessionParsedData(datasetId, parsed);
    onProgress?.(100, 'DONE');
    const count = rawFeats?.length;

    const record: LocalDatasetRecord = {
      id: datasetId,
      category: 'vectors',
      name: baseName,
      format: 'GeoJSON',
      fileSizeBytes: file.size,
      attribution,
      license,
      url,
      createdAt: new Date().toISOString(),
      isClientLocal: true,
      featureCount: count,
    };
    const saved = await saveClientDataset(record, file);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.kml' || ext === '.kmz') {
    onProgress?.(40, ext.slice(1).toUpperCase());
    const url = URL.createObjectURL(file);
    registerSessionObjectUrl(datasetId, url);
    onProgress?.(100, 'DONE');
    const record: LocalDatasetRecord = {
      id: datasetId,
      category: 'vectors',
      name: baseName,
      format: ext === '.kmz' ? 'KMZ' : 'KML',
      fileSizeBytes: file.size,
      attribution,
      license,
      url,
      createdAt: new Date().toISOString(),
      isClientLocal: true,
    };
    const saved = await saveClientDataset(record, file);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.glb' || ext === '.gltf') {
    onProgress?.(40, '3D');
    const url = URL.createObjectURL(file);
    registerSessionObjectUrl(datasetId, url);
    onProgress?.(100, 'DONE');
    const record: LocalDatasetRecord = {
      id: datasetId,
      category: '3dtiles',
      name: baseName,
      format: ext.slice(1).toUpperCase(),
      fileSizeBytes: file.size,
      attribution,
      license,
      url,
      createdAt: new Date().toISOString(),
      isClientLocal: true,
    };
    const saved = await saveClientDataset(record, file);
    record.sessionOnly = !saved;
    return record;
  }

  if (ext === '.zip') {
    onProgress?.(15, 'ZIP');
    const zip = await JSZip.loadAsync(file);
    const filenames = Object.keys(zip.files).filter((n) => !zip.files[n].dir);

    const hasShp = filenames.some((n) => n.toLowerCase().endsWith('.shp'));
    if (hasShp) {
      const url = URL.createObjectURL(file);
      registerSessionObjectUrl(datasetId, url);
      onProgress?.(100, 'DONE');
      const record: LocalDatasetRecord = {
        id: datasetId,
        category: 'vectors',
        name: baseName,
        format: 'Shapefile (.zip)',
        fileSizeBytes: file.size,
        attribution,
        license,
        url,
        createdAt: new Date().toISOString(),
        isClientLocal: true,
      };
      const saved = await saveClientDataset(record, file);
      record.sessionOnly = !saved;
      return record;
    }

    const tileMatch = filenames.find((n) => /\d+\/\d+\/\d+\.(png|jpg|jpeg|webp)$/i.test(n));
    if (tileMatch) {
      const tileMap = new Map<string, string>();
      let processed = 0;
      const matches = filenames.filter((n) => /(\d+\/\d+\/\d+\.(png|jpg|jpeg|webp))$/i.test(n));
      for (const fname of matches) {
        const m = fname.match(/(\d+\/\d+\/\d+)\.(png|jpg|jpeg|webp)$/i);
        if (!m) continue;
        const blob = await zip.files[fname].async('blob');
        tileMap.set(m[1], URL.createObjectURL(blob));
        processed++;
        if (processed % 60 === 0) {
          onProgress?.(15 + Math.round((processed / matches.length) * 80), 'TILES');
          await yieldToUi();
        }
      }
      registerSessionTileMap(datasetId, tileMap);
      onProgress?.(100, 'DONE');
      const record: LocalDatasetRecord = {
        id: datasetId,
        category: 'imagery',
        name: baseName,
        format: 'Offline XYZ Tiles (Local)',
        fileSizeBytes: file.size,
        attribution,
        license,
        url: `local-tilemap://${datasetId}/{z}/{x}/{y}`,
        createdAt: new Date().toISOString(),
        isClientLocal: true,
        sessionOnly: true,
      };
      return record;
    }

    const tilesetEntry = filenames.find((n) => n.split('/').pop() === 'tileset.json');
    if (tilesetEntry) {
      throw new Error(
        'Multi-file 3D Tiles ZIP bundles require the GeoSurvey server or a single .glb/.gltf / tileset.json file in offline Android mode.'
      );
    }

    throw new Error(
      'ZIP archive must contain a Shapefile (.shp), XYZ imagery tiles (z/x/y.png|jpg), or 3D Tiles (tileset.json).'
    );
  }

  throw new Error(`Unsupported file extension: ${ext || '(none)'}`);
}

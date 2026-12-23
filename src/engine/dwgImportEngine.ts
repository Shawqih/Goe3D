import { createProjector, ensureClientEpsg } from './clientProjRegistry.ts';
import { resolveCadColorHex } from './cadColors.ts';
import {
  describeCrsEpsg,
  detectCrsFromHeaderLines,
  inferCrsFromSamples,
  type CrsDetectionResult,
} from './crsAutoDetect.ts';

export type DwgProgressCallback = (pct: number, stage: string) => void;

export interface DwgParseOptions {
  preferredProjectedCrs?: string | null;
  hintLonLat?: [number, number] | null;
}

export interface DwgGeoJsonFeature {
  type: 'Feature';
  properties: Record<string, string | number | boolean | null>;
  geometry: {
    type: string;
    coordinates: unknown;
  };
}

export interface DwgGeoJsonCollection {
  type: 'FeatureCollection';
  features: DwgGeoJsonFeature[];
}

export interface DwgParseResult {
  geojson: DwgGeoJsonCollection;
  usedCrs: string;
  featureCount: number;
  dwgVersion: string;
  layerCount: number;
  crsDetection: CrsDetectionResult;
}

const DWG_VERSION_LABELS: Record<string, string> = {
  AC1012: 'R13',
  AC1014: 'R14',
  AC1015: 'R2000',
  AC1018: 'R2004',
  AC1021: 'R2007',
  AC1024: 'R2010',
  AC1027: 'R2013',
  AC1032: 'R2018+',
};

interface Point3 {
  x: number;
  y: number;
  z: number;
}

interface Transform2D {
  tx: number;
  ty: number;
  tz: number;
  sx: number;
  sy: number;
  sz: number;
  cos: number;
  sin: number;
  baseX: number;
  baseY: number;
  baseZ: number;
}

interface LayerStyleMeta {
  colorHex: string;
  off: boolean;
  frozen: boolean;
}

interface RawCadFeature {
  type: 'Point' | 'LineString' | 'Polygon';
  coords: Array<[number, number, number]>;
  props: Record<string, string | number | boolean | null>;
}

const IDENTITY_TRANSFORM: Transform2D = {
  tx: 0,
  ty: 0,
  tz: 0,
  sx: 1,
  sy: 1,
  sz: 1,
  cos: 1,
  sin: 0,
  baseX: 0,
  baseY: 0,
  baseZ: 0,
};

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Inspect first 6 bytes of a binary AutoCAD DWG file to verify magic header & format version.
 */
export function detectDwgHeaderVersion(buffer: ArrayBuffer): { magic: string; label: string } | null {
  if (buffer.byteLength < 6) return null;
  const bytes = new Uint8Array(buffer, 0, 6);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  if (!/^AC10\d\d$/.test(magic)) return null;
  const label = DWG_VERSION_LABELS[magic] || magic;
  return { magic, label };
}

const WIN1252_REVERSE: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85,
  0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a,
  0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92,
  0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c,
  0x017e: 0x9e, 0x0178: 0x9f,
};

function maybeFixUtf8Mojibake(str: string): string {
  // Only attempt recovery when string looks like UTF-8 decoded through Windows-1252 / Latin-1
  if (!/[\u00D8\u00D9\u00DA\u00DB\u00C2-\u00DF]/.test(str)) return str;
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x00ff) bytes[i] = code;
    else if (WIN1252_REVERSE[code] !== undefined) bytes[i] = WIN1252_REVERSE[code];
    else return str;
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded || str;
  } catch {
    return str;
  }
}

function cleanCadText(raw: string | undefined | null): string {
  if (!raw) return '';
  const stripped = raw
    .replace(/\\P/gi, ' ')
    .replace(/\\~/g, ' ')
    .replace(/\\S([^;]*);/gi, '$1')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return maybeFixUtf8Mojibake(stripped);
}

function applyPointTransform(p: Point3, stack: Transform2D[]): [number, number, number] {
  let x = p.x;
  let y = p.y;
  let z = p.z;
  for (let i = stack.length - 1; i >= 0; i--) {
    const t = stack[i];
    const lx = (x - t.baseX) * t.sx;
    const ly = (y - t.baseY) * t.sy;
    const lz = (z - t.baseZ) * t.sz;
    x = lx * t.cos - ly * t.sin + t.tx;
    y = lx * t.sin + ly * t.cos + t.ty;
    z = lz + t.tz;
  }
  return [x, y, Number.isFinite(z) ? z : 0];
}

function tessellateCircleArc(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  startRad: number,
  endRad: number,
  segments: number,
  isCCW = true
): Point3[] {
  let sweep = isCCW ? endRad - startRad : startRad - endRad;
  while (sweep <= 0) sweep += Math.PI * 2;
  if (sweep > Math.PI * 2 + 1e-6) sweep = Math.PI * 2;
  const pts: Point3[] = [];
  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const a = isCCW ? startRad + frac * sweep : startRad - frac * sweep;
    pts.push({
      x: cx + radius * Math.cos(a),
      y: cy + radius * Math.sin(a),
      z: cz,
    });
  }
  return pts;
}

function tessellateBulge(
  p1: Point3,
  p2: Point3,
  bulge: number,
  steps: number
): Point3[] {
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-6) return [p2];
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [p2];

  const theta = 4 * Math.atan(bulge);
  const sinHalf = Math.sin(Math.abs(theta) / 2);
  if (Math.abs(sinHalf) < 1e-9) return [p2];

  const radius = chord / (2 * sinHalf);
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const h =
    Math.sqrt(Math.max(0, radius * radius - (chord / 2) * (chord / 2))) *
    (bulge > 0 ? 1 : -1) *
    (Math.abs(theta) > Math.PI ? -1 : 1);

  const cx = midX + nx * h;
  const cy = midY + ny * h;
  const startAngle = Math.atan2(p1.y - cy, p1.x - cx);
  const pts: Point3[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const a = startAngle + t * theta;
    pts.push({
      x: cx + radius * Math.cos(a),
      y: cy + radius * Math.sin(a),
      z: p1.z + t * (p2.z - p1.z),
    });
  }
  return pts;
}

function tessellateEllipse(
  cx: number,
  cy: number,
  cz: number,
  majorX: number,
  majorY: number,
  axisRatio: number,
  startRad: number,
  endRad: number,
  segments: number,
  isCCW = true
): Point3[] {
  const majorLen = Math.hypot(majorX, majorY);
  if (majorLen < 1e-9) return [];
  const minorLen = majorLen * Math.max(1e-4, Math.abs(axisRatio || 1));
  const rot = Math.atan2(majorY, majorX);
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  let sweep = isCCW ? endRad - startRad : startRad - endRad;
  while (sweep <= 0) sweep += Math.PI * 2;
  if (sweep > Math.PI * 2 + 1e-6) sweep = Math.PI * 2;

  const pts: Point3[] = [];
  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    const t = isCCW ? startRad + frac * sweep : startRad - frac * sweep;
    const lx = majorLen * Math.cos(t);
    const ly = minorLen * Math.sin(t);
    pts.push({
      x: cx + lx * cosR - ly * sinR,
      y: cy + lx * sinR + ly * cosR,
      z: cz,
    });
  }
  return pts;
}

/**
 * Evaluate a B-spline curve using de Boor's algorithm when knots & control points are valid.
 */
function sampleBSpline(
  controlPoints: Point3[],
  degree: number,
  knots: number[],
  samples: number
): Point3[] {
  const n = controlPoints.length;
  if (n < 2) return controlPoints;
  const p = Math.min(Math.max(1, degree || 3), n - 1);
  if (!knots || knots.length < n + p + 1) return controlPoints;

  const tMin = knots[p];
  const tMax = knots[n];
  if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax <= tMin) {
    return controlPoints;
  }

  const out: Point3[] = [];
  for (let s = 0; s <= samples; s++) {
    let t = tMin + (s / samples) * (tMax - tMin);
    if (s === samples) t = tMax - 1e-9;

    let k = p;
    for (let j = p; j < n; j++) {
      if (t >= knots[j] && t < knots[j + 1]) {
        k = j;
        break;
      }
    }

    const d: Point3[] = [];
    for (let j = 0; j <= p; j++) {
      const cp = controlPoints[Math.max(0, Math.min(n - 1, j + k - p))];
      d.push({ x: cp.x, y: cp.y, z: cp.z });
    }

    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const denom = knots[j + 1 + k - r] - knots[j + k - p];
        const alpha = denom > 1e-12 ? (t - knots[j + k - p]) / denom : 0;
        d[j] = {
          x: (1 - alpha) * d[j - 1].x + alpha * d[j].x,
          y: (1 - alpha) * d[j - 1].y + alpha * d[j].y,
          z: (1 - alpha) * d[j - 1].z + alpha * d[j].z,
        };
      }
    }
    out.push(d[p]);
  }
  return out;
}

function asPoint3(raw: unknown, defaultZ = 0): Point3 | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { x?: unknown; y?: unknown; z?: unknown };
  const x = Number(o.x);
  const y = Number(o.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const z = o.z !== undefined ? Number(o.z) : defaultZ;
  return { x, y, z: Number.isFinite(z) ? z : defaultZ };
}

function ensureClosedRing(coords: Array<[number, number, number]>): Array<[number, number, number]> {
  if (coords.length < 3) return coords;
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (
    Math.abs(first[0] - last[0]) > 1e-9 ||
    Math.abs(first[1] - last[1]) > 1e-9 ||
    Math.abs(first[2] - last[2]) > 1e-9
  ) {
    return [...coords, [first[0], first[1], first[2]]];
  }
  return coords;
}

interface LibreDwgLike {
  dwg_read_data: (content: ArrayBuffer, fileType: number) => number | undefined;
  convert: (ptr: number) => {
    tables?: {
      LAYER?: { entries?: Array<Record<string, unknown>> };
      BLOCK_RECORD?: { entries?: Array<Record<string, unknown>> };
    };
    entities?: Array<Record<string, unknown>>;
    header?: Record<string, unknown>;
  };
  dwg_free: (ptr: number) => void;
}

let cachedLibreDwgPromise: Promise<LibreDwgLike> | null = null;
let cachedDwgFileType = 0;

async function getLibreDwgInstance(): Promise<{ instance: LibreDwgLike; dwgFileType: number }> {
  if (!cachedLibreDwgPromise) {
    cachedLibreDwgPromise = (async () => {
      const mod = await import('@mlightcad/libredwg-web');
      cachedDwgFileType = mod.Dwg_File_Type?.DWG ?? 0;

      const isNode =
        typeof process !== 'undefined' &&
        Boolean(process.versions?.node) &&
        typeof window === 'undefined';

      const wasmBasePath = isNode
        ? './node_modules/@mlightcad/libredwg-web/wasm'
        : '/libredwg';

      const instance = await mod.LibreDwg.create(wasmBasePath);
      return instance as unknown as LibreDwgLike;
    })().catch((err) => {
      // Allow retry if WASM fetch failed transiently (e.g. cold startup)
      cachedLibreDwgPromise = null;
      throw err;
    });
  }
  const instance = await cachedLibreDwgPromise;
  return { instance, dwgFileType: cachedDwgFileType };
}

/**
 * Parse a real binary AutoCAD `.dwg` file (R13–R2025 / AC1012–AC1032) into a 3D GeoJSON
 * FeatureCollection using LibreDWG WebAssembly — runs 100% offline in browser, Vite, & Android APK.
 */
export async function parseDwgBuffer(
  arrayBuffer: ArrayBuffer,
  requestedCrs: string,
  onProgress?: DwgProgressCallback,
  options?: DwgParseOptions
): Promise<DwgParseResult> {
  const headerInfo = detectDwgHeaderVersion(arrayBuffer);
  if (!headerInfo) {
    throw new Error(
      'Invalid AutoCAD DWG binary header (expected AC1012–AC1032). Verify this is a real .dwg file.'
    );
  }

  onProgress?.(8, 'WASM');
  const { instance, dwgFileType } = await getLibreDwgInstance();

  onProgress?.(22, `DWG ${headerInfo.label}`);
  let dwgPtr: number | undefined;
  let db: ReturnType<LibreDwgLike['convert']>;

  try {
    dwgPtr = instance.dwg_read_data(arrayBuffer, dwgFileType);
    if (!dwgPtr) {
      throw new Error(
        `LibreDWG could not decode DWG file (${headerInfo.magic} / ${headerInfo.label}).`
      );
    }
    onProgress?.(45, 'CONVERT');
    db = instance.convert(dwgPtr);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/memory|alloc|oob|out of bounds|aborted|rangeerror/i.test(msg)) {
      throw new Error(
        `DWG file (${(arrayBuffer.byteLength / (1024 * 1024)).toFixed(1)} MB) exceeded device WebAssembly memory limit. Export it as DXF or split into smaller zones for >200 MB drawings.`
      );
    }
    throw err;
  } finally {
    if (dwgPtr) {
      instance.dwg_free(dwgPtr);
    }
  }

  // Extract layer colors & flags
  const layerMap = new Map<string, LayerStyleMeta>();
  const layerEntries = db.tables?.LAYER?.entries || [];
  for (const entry of layerEntries) {
    const name = String(entry.name || '0');
    const colorHex = resolveCadColorHex({
      entityRgb: entry.color as number | undefined,
      entityAci: entry.colorIndex as number | undefined,
      fallback: '#06B6D4',
    });
    layerMap.set(name, {
      colorHex,
      off: Boolean(entry.off),
      frozen: Boolean(entry.frozen),
    });
  }

  // Index BLOCK_RECORD definitions for INSERT / MINSERT expansion
  const blockMap = new Map<
    string,
    { basePoint: Point3; entities: Array<Record<string, unknown>> }
  >();
  const blockEntries = db.tables?.BLOCK_RECORD?.entries || [];
  for (const blk of blockEntries) {
    const bName = String(blk.name || '');
    if (!bName || bName.startsWith('*Model_Space') || bName.startsWith('*Paper_Space')) continue;
    const base = asPoint3(blk.basePoint) || { x: 0, y: 0, z: 0 };
    const ents = Array.isArray(blk.entities) ? (blk.entities as Array<Record<string, unknown>>) : [];
    blockMap.set(bName, { basePoint: base, entities: ents });
  }

  const allEntities = Array.isArray(db.entities) ? db.entities : [];
  const modelEntities = allEntities.filter((e) => !e.isInPaperSpace);
  const sourceEntities = modelEntities.length > 0 ? modelEntities : allEntities;

  const isHuge = arrayBuffer.byteLength > 20 * 1024 * 1024 || sourceEntities.length > 25000;
  const arcSegs = isHuge ? 14 : 24;
  const bulgeSteps = isHuge ? 4 : 8;
  const splineSamples = isHuge ? 16 : 28;
  const maxFeatures = 250000;

  const rawFeatures: Array<RawCadFeature | null> = [];
  const sampleCoords: Array<[number, number]> = [];
  let maxAbsCoord = 0;

  const trackAndPush = (
    type: 'Point' | 'LineString' | 'Polygon',
    pts: Point3[],
    stack: Transform2D[],
    props: Record<string, string | number | boolean | null>
  ) => {
    if (rawFeatures.length >= maxFeatures || pts.length === 0) return;
    if (type === 'LineString' && pts.length < 2) return;
    if (type === 'Polygon' && pts.length < 3) return;

    const coords: Array<[number, number, number]> = [];
    for (let i = 0; i < pts.length; i++) {
      const [x, y, z] = applyPointTransform(pts[i], stack);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const ax = Math.abs(x);
      const ay = Math.abs(y);
      if (ax > maxAbsCoord) maxAbsCoord = ax;
      if (ay > maxAbsCoord) maxAbsCoord = ay;
      if (i === 0 && sampleCoords.length < 240) {
        sampleCoords.push([x, y]);
      }
      coords.push([x, y, z]);
    }
    const finalCoords = type === 'Polygon' ? ensureClosedRing(coords) : coords;
    rawFeatures.push({ type, coords: finalCoords, props });
  };

  const resolveColor = (
    ent: Record<string, unknown>,
    layerName: string,
    parentBlockColor: string | null = null
  ): string => {
    return resolveCadColorHex({
      entityRgb: ent.color as number | undefined,
      entityAci: ent.colorIndex as number | undefined,
      layerHex: layerMap.get(layerName)?.colorHex,
      blockHex: parentBlockColor,
      fallback: '#06B6D4',
    });
  };

  const compactPropsMode = sourceEntities.length > 50000;

  const makeProps = (
    entType: string,
    layerName: string,
    colorHex: string,
    extra?: Record<string, string | number | boolean | null>
  ): Record<string, string | number | boolean | null> => {
    if (compactPropsMode) {
      return {
        layer: layerName,
        stroke: colorHex,
        ...(extra?.label ? { label: extra.label } : {}),
      };
    }
    return {
      entityType: entType,
      layer: layerName,
      stroke: colorHex,
      dwgVersion: headerInfo.label,
      ...(extra || {}),
    };
  };

  const convertEntity = (
    ent: Record<string, unknown>,
    stack: Transform2D[],
    parentLayer: string | null,
    visitedBlocks: Set<string>,
    depth: number,
    parentBlockColor: string | null = null
  ) => {
    if (rawFeatures.length >= maxFeatures) return;
    if (ent.isVisible === false) return;

    const entType = String(ent.type || '').toUpperCase();
    const rawLayer = String(ent.layer || parentLayer || '0');
    const layerName = rawLayer === '0' && parentLayer ? parentLayer : rawLayer;
    const stroke = resolveColor(ent, layerName, parentBlockColor);

    if (entType === 'POINT') {
      const p = asPoint3(ent.position);
      if (p) {
        trackAndPush('Point', [p], stack, makeProps('POINT', layerName, stroke, { elevation: Number(p.z.toFixed(3)) }));
      }
      return;
    }

    if (entType === 'LINE') {
      const p1 = asPoint3(ent.startPoint);
      const p2 = asPoint3(ent.endPoint);
      if (p1 && p2) {
        trackAndPush('LineString', [p1, p2], stack, makeProps('LINE', layerName, stroke));
      }
      return;
    }

    if (entType === 'LWPOLYLINE') {
      const verts = Array.isArray(ent.vertices) ? (ent.vertices as Array<Record<string, unknown>>) : [];
      if (verts.length < 2) return;
      const elev = Number(ent.elevation) || 0;
      const flag = Number(ent.flag) || 0;
      const closed = (flag & 1) === 1;
      const expanded: Point3[] = [];
      const firstPt: Point3 = { x: Number(verts[0].x) || 0, y: Number(verts[0].y) || 0, z: elev };
      expanded.push(firstPt);
      for (let i = 0; i < verts.length - 1; i++) {
        const a = verts[i];
        const b = verts[i + 1];
        const p1: Point3 = { x: Number(a.x) || 0, y: Number(a.y) || 0, z: elev };
        const p2: Point3 = { x: Number(b.x) || 0, y: Number(b.y) || 0, z: elev };
        const bulge = Number(a.bulge) || 0;
        expanded.push(...tessellateBulge(p1, p2, bulge, bulgeSteps));
      }
      if (closed) {
        const last = verts[verts.length - 1];
        const pLast: Point3 = { x: Number(last.x) || 0, y: Number(last.y) || 0, z: elev };
        expanded.push(...tessellateBulge(pLast, firstPt, Number(last.bulge) || 0, bulgeSteps));
        trackAndPush(
          'Polygon',
          expanded,
          stack,
          makeProps('LWPOLYLINE', layerName, stroke, { closed: true, elevation: Number(elev.toFixed(3)) })
        );
      } else {
        trackAndPush(
          'LineString',
          expanded,
          stack,
          makeProps('LWPOLYLINE', layerName, stroke, { closed: false, elevation: Number(elev.toFixed(3)) })
        );
      }
      return;
    }

    if (entType === 'POLYLINE2D') {
      const verts = Array.isArray(ent.vertices) ? (ent.vertices as Array<Record<string, unknown>>) : [];
      if (verts.length < 2) return;
      const elev = Number(ent.elevation) || 0;
      const flag = Number(ent.flag) || 0;
      const closed = (flag & 1) === 1;
      const getZ = (v: Record<string, unknown>) =>
        v.z !== undefined && Number.isFinite(Number(v.z)) && Number(v.z) !== 0 ? Number(v.z) : elev;

      const expanded: Point3[] = [{ x: Number(verts[0].x) || 0, y: Number(verts[0].y) || 0, z: getZ(verts[0]) }];
      for (let i = 0; i < verts.length - 1; i++) {
        const p1: Point3 = { x: Number(verts[i].x) || 0, y: Number(verts[i].y) || 0, z: getZ(verts[i]) };
        const p2: Point3 = { x: Number(verts[i + 1].x) || 0, y: Number(verts[i + 1].y) || 0, z: getZ(verts[i + 1]) };
        expanded.push(...tessellateBulge(p1, p2, Number(verts[i].bulge) || 0, bulgeSteps));
      }
      if (closed) {
        const last = verts[verts.length - 1];
        const pLast: Point3 = { x: Number(last.x) || 0, y: Number(last.y) || 0, z: getZ(last) };
        expanded.push(...tessellateBulge(pLast, expanded[0], Number(last.bulge) || 0, bulgeSteps));
        trackAndPush('Polygon', expanded, stack, makeProps('POLYLINE2D', layerName, stroke, { closed: true }));
      } else {
        trackAndPush('LineString', expanded, stack, makeProps('POLYLINE2D', layerName, stroke, { closed: false }));
      }
      return;
    }

    if (entType === 'POLYLINE3D') {
      const verts = Array.isArray(ent.vertices) ? (ent.vertices as Array<Record<string, unknown>>) : [];
      const pts: Point3[] = [];
      for (const v of verts) {
        const p = asPoint3(v);
        if (p) pts.push(p);
      }
      if (pts.length < 2) return;
      const closed = ((Number(ent.flag) || 0) & 1) === 1;
      if (closed && pts.length >= 3) {
        trackAndPush('Polygon', pts, stack, makeProps('POLYLINE3D', layerName, stroke, { closed: true }));
      } else {
        trackAndPush('LineString', pts, stack, makeProps('POLYLINE3D', layerName, stroke, { closed: false }));
      }
      return;
    }

    if (entType === 'CIRCLE') {
      const center = asPoint3(ent.center);
      const radius = Number(ent.radius);
      if (center && Number.isFinite(radius) && radius > 0) {
        const pts = tessellateCircleArc(center.x, center.y, center.z, radius, 0, Math.PI * 2, arcSegs, true);
        trackAndPush('Polygon', pts, stack, makeProps('CIRCLE', layerName, stroke, { radius: Number(radius.toFixed(3)) }));
      }
      return;
    }

    if (entType === 'ARC') {
      const center = asPoint3(ent.center);
      const radius = Number(ent.radius);
      const startAngle = Number(ent.startAngle) || 0;
      const endAngle = Number(ent.endAngle) || Math.PI * 2;
      if (center && Number.isFinite(radius) && radius > 0) {
        const pts = tessellateCircleArc(center.x, center.y, center.z, radius, startAngle, endAngle, arcSegs, true);
        trackAndPush('LineString', pts, stack, makeProps('ARC', layerName, stroke, { radius: Number(radius.toFixed(3)) }));
      }
      return;
    }

    if (entType === 'ELLIPSE') {
      const center = asPoint3(ent.center);
      const major = asPoint3(ent.majorAxisEndPoint);
      const ratio = Number(ent.axisRatio) || 1;
      const startA = Number(ent.startAngle) || 0;
      const endA = ent.endAngle !== undefined ? Number(ent.endAngle) : Math.PI * 2;
      if (center && major) {
        const full = Math.abs(endA - startA) >= Math.PI * 2 - 1e-3;
        const pts = tessellateEllipse(center.x, center.y, center.z, major.x, major.y, ratio, startA, endA, arcSegs, true);
        if (pts.length >= 2) {
          trackAndPush(full ? 'Polygon' : 'LineString', pts, stack, makeProps('ELLIPSE', layerName, stroke));
        }
      }
      return;
    }

    if (entType === 'SPLINE') {
      const fitRaw = Array.isArray(ent.fitPoints) ? ent.fitPoints : [];
      const ctrlRaw = Array.isArray(ent.controlPoints) ? ent.controlPoints : [];
      const fitPts = fitRaw.map((p) => asPoint3(p)).filter((p): p is Point3 => p !== null);
      const ctrlPts = ctrlRaw.map((p) => asPoint3(p)).filter((p): p is Point3 => p !== null);
      const knots = Array.isArray(ent.knots) ? (ent.knots as number[]) : [];
      const degree = Number(ent.degree) || 3;

      let pts: Point3[] = [];
      if (ctrlPts.length >= 2 && knots.length >= ctrlPts.length + Math.min(degree, ctrlPts.length - 1) + 1) {
        pts = sampleBSpline(ctrlPts, degree, knots, splineSamples);
      } else if (fitPts.length >= 2) {
        pts = fitPts;
      } else {
        pts = ctrlPts;
      }
      if (pts.length >= 2) {
        const closed = ((Number(ent.flag) || 0) & 1) === 1;
        trackAndPush(closed && pts.length >= 3 ? 'Polygon' : 'LineString', pts, stack, makeProps('SPLINE', layerName, stroke));
      }
      return;
    }

    if (entType === '3DFACE' || entType === 'SOLID' || entType === 'TRACE') {
      const c1 = asPoint3(ent.corner1);
      const c2 = asPoint3(ent.corner2);
      const c3 = asPoint3(ent.corner3);
      const c4 = asPoint3(ent.corner4);
      if (!c1 || !c2 || !c3) return;
      // AutoCAD SOLID/TRACE order is 1 -> 2 -> 4 -> 3 to avoid self-intersecting bowtie quads
      const pts: Point3[] =
        (entType === 'SOLID' || entType === 'TRACE') && c4
          ? [c1, c2, c4, c3]
          : c4
            ? [c1, c2, c3, c4]
            : [c1, c2, c3];
      trackAndPush('Polygon', pts, stack, makeProps(entType, layerName, stroke));
      return;
    }

    if (entType === 'HATCH') {
      const paths = Array.isArray(ent.boundaryPaths)
        ? (ent.boundaryPaths as Array<Record<string, unknown>>)
        : [];
      for (const path of paths) {
        if (Array.isArray(path.vertices) && path.vertices.length >= 3) {
          const vs = path.vertices as Array<Record<string, unknown>>;
          const pts: Point3[] = [{ x: Number(vs[0].x) || 0, y: Number(vs[0].y) || 0, z: 0 }];
          for (let i = 0; i < vs.length - 1; i++) {
            const p1: Point3 = { x: Number(vs[i].x) || 0, y: Number(vs[i].y) || 0, z: 0 };
            const p2: Point3 = { x: Number(vs[i + 1].x) || 0, y: Number(vs[i + 1].y) || 0, z: 0 };
            pts.push(...tessellateBulge(p1, p2, Number(vs[i].bulge) || 0, bulgeSteps));
          }
          if (path.isClosed !== false) {
            const last = vs[vs.length - 1];
            pts.push(
              ...tessellateBulge(
                { x: Number(last.x) || 0, y: Number(last.y) || 0, z: 0 },
                pts[0],
                Number(last.bulge) || 0,
                bulgeSteps
              )
            );
          }
          if (pts.length >= 3) {
            trackAndPush('Polygon', pts, stack, makeProps('HATCH', layerName, stroke));
          }
        } else if (Array.isArray(path.edges) && path.edges.length > 0) {
          const loopPts: Point3[] = [];
          for (const edge of path.edges as Array<Record<string, unknown>>) {
            const et = Number(edge.type);
            if (et === 1) {
              const s = asPoint3(edge.start);
              const e = asPoint3(edge.end);
              if (s) loopPts.push(s);
              if (e) loopPts.push(e);
            } else if (et === 2) {
              const c = asPoint3(edge.center);
              const r = Number(edge.radius);
              if (c && r > 0) {
                loopPts.push(
                  ...tessellateCircleArc(
                    c.x,
                    c.y,
                    0,
                    r,
                    Number(edge.startAngle) || 0,
                    Number(edge.endAngle) || Math.PI * 2,
                    Math.max(8, Math.round(arcSegs / 2)),
                    edge.isCCW !== false
                  )
                );
              }
            } else if (et === 3) {
              const c = asPoint3(edge.center);
              const endV = asPoint3(edge.end);
              const ratio = Number(edge.lengthOfMinorAxis) || 1;
              if (c && endV) {
                loopPts.push(
                  ...tessellateEllipse(
                    c.x,
                    c.y,
                    0,
                    endV.x,
                    endV.y,
                    ratio,
                    Number(edge.startAngle) || 0,
                    Number(edge.endAngle) || Math.PI * 2,
                    Math.max(8, Math.round(arcSegs / 2)),
                    edge.isCCW !== false
                  )
                );
              }
            } else if (et === 4 && Array.isArray(edge.controlPoints)) {
              for (const cp of edge.controlPoints) {
                const p = asPoint3(cp);
                if (p) loopPts.push(p);
              }
            }
          }
          if (loopPts.length >= 3) {
            trackAndPush('Polygon', loopPts, stack, makeProps('HATCH', layerName, stroke));
          }
        }
      }
      return;
    }

    if (entType === 'TEXT' || entType === 'ATTRIB' || entType === 'ATTDEF') {
      const p = asPoint3(ent.startPoint, Number(ent.elevation) || 0) || asPoint3(ent.endPoint, Number(ent.elevation) || 0);
      const label = cleanCadText(String(ent.text || ''));
      if (p && label) {
        trackAndPush('Point', [p], stack, makeProps(entType, layerName, stroke, { label, elevation: Number(p.z.toFixed(3)) }));
      }
      return;
    }

    if (entType === 'MTEXT') {
      const p = asPoint3(ent.insertionPoint);
      const label = cleanCadText(String(ent.text || ''));
      if (p && label) {
        trackAndPush('Point', [p], stack, makeProps('MTEXT', layerName, stroke, { label, elevation: Number(p.z.toFixed(3)) }));
      }
      return;
    }

    if (entType === 'LEADER' || entType === 'MLINE') {
      const rawVerts = Array.isArray(ent.vertices) ? ent.vertices : [];
      const pts = rawVerts
        .map((v) => asPoint3(v) || asPoint3((v as Record<string, unknown>)?.position))
        .filter((p): p is Point3 => p !== null);
      if (pts.length >= 2) {
        trackAndPush('LineString', pts, stack, makeProps(entType, layerName, stroke));
      }
      return;
    }

    if (entType === 'INSERT' && depth < 6) {
      const blockName = String(ent.name || '');
      const blk = blockMap.get(blockName);
      const ins = asPoint3(ent.insertionPoint) || { x: 0, y: 0, z: 0 };
      const sx = Number.isFinite(Number(ent.xScale)) && Number(ent.xScale) !== 0 ? Number(ent.xScale) : 1;
      const sy = Number.isFinite(Number(ent.yScale)) && Number(ent.yScale) !== 0 ? Number(ent.yScale) : 1;
      const sz = Number.isFinite(Number(ent.zScale)) && Number(ent.zScale) !== 0 ? Number(ent.zScale) : 1;
      const rot = Number(ent.rotation) || 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);

      // Process attached block attributes
      if (Array.isArray(ent.attribs)) {
        for (const attr of ent.attribs as Array<Record<string, unknown>>) {
          const ap = asPoint3(attr.startPoint, Number(attr.elevation) || 0);
          const aLabel = cleanCadText(String(attr.text || ''));
          if (ap && aLabel) {
            trackAndPush('Point', [ap], stack, makeProps('ATTRIB', layerName, stroke, { label: aLabel, block: blockName }));
          }
        }
      }

      if (!blk || blk.entities.length === 0 || visitedBlocks.has(blockName)) return;

      const cols = Math.max(1, Math.min(25, Math.trunc(Number(ent.columnCount) || 1)));
      const rows = Math.max(1, Math.min(25, Math.trunc(Number(ent.rowCount) || 1)));
      const colSp = Number(ent.columnSpacing) || 0;
      const rowSp = Number(ent.rowSpacing) || 0;

      const nextVisited = new Set(visitedBlocks);
      nextVisited.add(blockName);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const dxLocal = c * colSp;
          const dyLocal = r * rowSp;
          const tx = ins.x + dxLocal * cos - dyLocal * sin;
          const ty = ins.y + dxLocal * sin + dyLocal * cos;
          const nextTransform: Transform2D = {
            tx,
            ty,
            tz: ins.z,
            sx,
            sy,
            sz,
            cos,
            sin,
            baseX: blk.basePoint.x,
            baseY: blk.basePoint.y,
            baseZ: blk.basePoint.z,
          };
          const nextStack = [...stack, nextTransform];
          for (const child of blk.entities) {
            convertEntity(child, nextStack, layerName, nextVisited, depth + 1, stroke);
            if (rawFeatures.length >= maxFeatures) return;
          }
        }
      }
    }
  };

  for (let i = 0; i < sourceEntities.length; i++) {
    convertEntity(sourceEntities[i], [IDENTITY_TRANSFORM], null, new Set(), 0);
    if (i > 0 && i % 8000 === 0) {
      onProgress?.(45 + Math.round((i / sourceEntities.length) * 30), 'GEOM');
      await yieldToUi();
    }
    if (rawFeatures.length >= maxFeatures) break;
  }

  if (rawFeatures.length === 0) {
    throw new Error(
      `No supported geometric entities found in DWG (${headerInfo.magic} / ${headerInfo.label}).`
    );
  }

  let crsDetection: CrsDetectionResult;
  if (requestedCrs && requestedCrs !== 'auto') {
    const manualEpsg = ensureClientEpsg(requestedCrs);
    crsDetection = {
      epsg: manualEpsg,
      label: describeCrsEpsg(manualEpsg),
      method: 'manual',
      confidence: 'high',
    };
  } else {
    const headerHints: string[] = [];
    if (db.header && typeof db.header === 'object') {
      for (const [k, v] of Object.entries(db.header)) {
        if (typeof v === 'string' && v.trim() && /crs|epsg|proj|coord|zone|datum|utm/i.test(k + ' ' + v)) {
          headerHints.push(`${k}: ${v}`);
        }
      }
      const extMin = asPoint3((db.header as Record<string, unknown>).EXTMIN);
      const extMax = asPoint3((db.header as Record<string, unknown>).EXTMAX);
      if (extMin) sampleCoords.push([extMin.x, extMin.y]);
      if (extMax) sampleCoords.push([extMax.x, extMax.y]);
    }
    const fromHeader = detectCrsFromHeaderLines(headerHints, 'dwg-header');
    crsDetection =
      fromHeader ||
      inferCrsFromSamples(sampleCoords, {
        method: 'auto-heuristic',
        preferredProjectedCrs: options?.preferredProjectedCrs,
        hintLonLat: options?.hintLonLat,
      });
  }

  const usedCrs = crsDetection.epsg;
  const project = createProjector(usedCrs, 'EPSG:4326');
  const features: DwgGeoJsonFeature[] = [];
  const totalRaw = rawFeatures.length;

  for (let i = 0; i < totalRaw; i++) {
    const rf = rawFeatures[i];
    // Free reference immediately so GC can reclaim CAD geometry while building projected GeoJSON
    rawFeatures[i] = null;
    if (!rf) continue;
    const projected: number[][] = [];
    let valid = true;
    for (let k = 0; k < rf.coords.length; k++) {
      const [x, y, z] = rf.coords[k];
      const [lon, lat] = project([x, y]);
      if (
        !Number.isFinite(lon) ||
        !Number.isFinite(lat) ||
        lon < -180 ||
        lon > 180 ||
        lat < -90 ||
        lat > 90
      ) {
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

    if (i > 0 && i % 16000 === 0) {
      onProgress?.(75 + Math.round((i / totalRaw) * 23), 'PROJ');
      await yieldToUi();
    }
  }

  if (features.length === 0) {
    throw new Error(
      `DWG parsed (${totalRaw} CAD entities, ${headerInfo.label}) but coordinates fall outside WGS84 bounds using ${usedCrs}. Select the drawing's exact UTM / local EPSG CRS and retry.`
    );
  }

  onProgress?.(100, 'DONE');
  return {
    geojson: { type: 'FeatureCollection', features },
    usedCrs,
    featureCount: features.length,
    dwgVersion: headerInfo.label,
    layerCount: layerMap.size,
    crsDetection,
  };
}

/**
 * Browser / Android File wrapper around `parseDwgBuffer`.
 */
export async function parseDwgFile(
  file: File,
  requestedCrs: string,
  onProgress?: DwgProgressCallback,
  options?: DwgParseOptions
): Promise<DwgParseResult> {
  if (file.size > 220 * 1024 * 1024) {
    throw new Error(
      `DWG file (${(file.size / (1024 * 1024)).toFixed(0)} MB) exceeds mobile WebAssembly binary limit (~220 MB). Save as ASCII .dxf for unlimited streaming import (>200 MB–1 GB).`
    );
  }
  onProgress?.(4, 'READ');
  const buffer = await file.arrayBuffer();
  return parseDwgBuffer(buffer, requestedCrs, onProgress, options);
}

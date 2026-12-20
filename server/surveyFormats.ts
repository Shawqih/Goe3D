import zlib from 'node:zlib';
import { fromArrayBuffer } from 'geotiff';
import { detectEpsgFromGeoKeys, ensureEpsgRegistered, reprojectCoords } from './projRegistry.ts';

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

interface DxfPair {
  code: number;
  value: string;
}

const ACI_COLORS: Record<number, string> = {
  1: '#EF4444',
  2: '#FACC15',
  3: '#22C55E',
  4: '#06B6D4',
  5: '#3B82F6',
  6: '#D946EF',
  7: '#F8FAFC',
  8: '#94A3B8',
  9: '#CBD5E1',
};

function tokenizeDxf(text: string): DxfPair[] {
  const pairs: DxfPair[] = [];
  const len = text.length;
  let pos = 0;
  let pendingCode: number | null = null;

  while (pos < len) {
    let nl = text.indexOf('\n', pos);
    if (nl === -1) nl = len;
    let end = nl;
    if (end > pos && text.charCodeAt(end - 1) === 13) end--;
    const line = text.slice(pos, end).trim();
    pos = nl + 1;

    if (pendingCode === null) {
      const code = parseInt(line, 10);
      if (Number.isFinite(code)) pendingCode = code;
    } else {
      pairs.push({ code: pendingCode, value: line });
      pendingCode = null;
    }
  }
  return pairs;
}

function projectPoint(x: number, y: number, z: number, sourceCrs: string): number[] {
  const [lon, lat] = reprojectCoords(sourceCrs, 'EPSG:4326', [x, y]);
  return Number.isFinite(z) && z !== 0 ? [lon, lat, z] : [lon, lat];
}

function tessellateArc(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  startDeg: number,
  endDeg: number,
  segments = 32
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
  steps = 10
): Array<[number, number, number]> {
  if (Math.abs(bulge) < 1e-6) return [p2];
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [p2];

  const theta = 4 * Math.atan(bulge);
  const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const sagitta = (bulge * chord) / 2;
  const midX = (p1[0] + p2[0]) / 2;
  const midY = (p1[1] + p2[1]) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const distToCenter = Math.sqrt(Math.max(0, radius * radius - (chord / 2) * (chord / 2))) * (bulge > 0 ? 1 : -1) * (Math.abs(theta) > Math.PI ? -1 : 1);
  void sagitta;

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
 * Parse ASCII AutoCAD DXF files (POINT, LINE, LWPOLYLINE, POLYLINE/VERTEX, CIRCLE, ARC,
 * 3DFACE, SOLID, SPLINE, TEXT, MTEXT) and reproject coordinates to EPSG:4326 GeoJSON.
 */
export function parseDxfToGeoJson(
  dxfText: string,
  requestedCrs: string
): {
  geojson: GeoJsonFeatureCollection;
  entityCount: number;
  layers: string[];
  usedCrs: string;
} {
  const pairs = tokenizeDxf(dxfText);
  const layerColors = new Map<string, number>();

  // First pass: collect LAYER table colors and raw coordinates to validate CRS if auto
  let inTables = false;
  let currentTableLayer = '';
  let inEntities = false;
  const rawFeatures: Array<{
    type: 'Point' | 'LineString' | 'Polygon';
    coords: Array<[number, number, number]>;
    props: Record<string, string | number | boolean | null>;
  }> = [];

  // Temporary entity state
  let curType = '';
  let curLayer = '0';
  let curColor = 7;
  let curElev = 0;
  let x1 = 0;
  let y1 = 0;
  let z1 = 0;
  let x2 = 0;
  let y2 = 0;
  let z2 = 0;
  let x3 = 0;
  let y3 = 0;
  let z3 = 0;
  let x4 = 0;
  let y4 = 0;
  let z4 = 0;
  let radius = 0;
  let startAngle = 0;
  let endAngle = 360;
  let flags = 0;
  let textVal = '';
  let lwVerts: Array<{ x: number; y: number; bulge: number }> = [];
  let polyActive = false;
  let polyClosed = false;
  let polyLayer = '0';
  let polyColor = 7;
  let polyVerts: Array<{ x: number; y: number; z: number; bulge: number }> = [];
  let splineVerts: Array<[number, number, number]> = [];
  let hasX = false;

  const resetEntity = (nextType: string) => {
    curType = nextType;
    curLayer = '0';
    curColor = 7;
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
    const resolvedColor = ACI_COLORS[curColor] || ACI_COLORS[layerColors.get(curLayer) || 7] || '#06B6D4';
    const baseProps: Record<string, string | number | boolean | null> = {
      entityType: curType,
      layer: curLayer,
      stroke: resolvedColor,
    };

    if (curType === 'POINT') {
      rawFeatures.push({
        type: 'Point',
        coords: [[x1, y1, z1]],
        props: { ...baseProps, elevation: Number(z1.toFixed(3)) },
      });
    } else if (curType === 'TEXT' || curType === 'MTEXT') {
      rawFeatures.push({
        type: 'Point',
        coords: [[x1, y1, z1]],
        props: {
          ...baseProps,
          label: textVal.replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '').trim() || 'CAD Annotation',
          elevation: Number(z1.toFixed(3)),
        },
      });
    } else if (curType === 'LINE') {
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
      for (let i = 0; i < lwVerts.length - 1; i++) {
        const a = lwVerts[i];
        const b = lwVerts[i + 1];
        expanded.push(
          ...tessellateBulgeSegment([a.x, a.y, curElev], [b.x, b.y, curElev], a.bulge)
        );
      }
      if (closed) {
        const last = lwVerts[lwVerts.length - 1];
        const first = lwVerts[0];
        expanded.push(
          ...tessellateBulgeSegment([last.x, last.y, curElev], [first.x, first.y, curElev], last.bulge)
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
      const ring = tessellateArc(x1, y1, z1 || curElev, radius, 0, 360, 36);
      rawFeatures.push({
        type: 'Polygon',
        coords: ring,
        props: { ...baseProps, radius: Number(radius.toFixed(3)) },
      });
    } else if (curType === 'ARC' && radius > 0) {
      const arcPts = tessellateArc(x1, y1, z1 || curElev, radius, startAngle, endAngle, 28);
      rawFeatures.push({
        type: 'LineString',
        coords: arcPts,
        props: { ...baseProps, radius: Number(radius.toFixed(3)) },
      });
    } else if (curType === 'SPLINE' && splineVerts.length >= 2) {
      rawFeatures.push({
        type: 'LineString',
        coords: splineVerts,
        props: baseProps,
      });
    } else if ((curType === '3DFACE' || curType === 'SOLID') && hasX) {
      const pts: Array<[number, number, number]> = [
        [x1, y1, z1],
        [x2, y2, z2],
        [x3, y3, z3],
      ];
      if (x4 !== 0 || y4 !== 0) {
        pts.push([x4, y4, z4]);
      }
      pts.push([x1, y1, z1]);
      rawFeatures.push({
        type: 'Polygon',
        coords: pts,
        props: baseProps,
      });
    }
  };

  for (let i = 0; i < pairs.length; i++) {
    const { code, value } = pairs[i];

    if (code === 0 && value === 'SECTION') {
      const next = pairs[i + 1];
      if (next && next.code === 2) {
        inTables = next.value === 'TABLES';
        inEntities = next.value === 'ENTITIES';
        i++;
      }
      continue;
    }

    if (code === 0 && value === 'ENDSEC') {
      if (polyActive && polyVerts.length >= 2) {
        const pts: Array<[number, number, number]> = polyVerts.map((v) => [v.x, v.y, v.z]);
        if (polyClosed && pts.length >= 3) {
          pts.push(pts[0]);
          rawFeatures.push({ type: 'Polygon', coords: pts, props: { entityType: 'POLYLINE', layer: polyLayer } });
        } else {
          rawFeatures.push({ type: 'LineString', coords: pts, props: { entityType: 'POLYLINE', layer: polyLayer } });
        }
        polyActive = false;
      }
      flushEntity();
      curType = '';
      inTables = false;
      inEntities = false;
      continue;
    }

    if (inTables) {
      if (code === 0 && value === 'LAYER') {
        currentTableLayer = '';
      } else if (code === 2) {
        currentTableLayer = value;
      } else if (code === 62 && currentTableLayer) {
        layerColors.set(currentTableLayer, Math.abs(parseInt(value, 10) || 7));
      }
      continue;
    }

    if (!inEntities) continue;

    if (code === 0) {
      if (value === 'VERTEX' && polyActive) {
        polyVerts.push({ x: 0, y: 0, z: curElev, bulge: 0 });
        curType = 'VERTEX';
        continue;
      }
      if (value === 'SEQEND' && polyActive) {
        if (polyVerts.length >= 2) {
          const expanded: Array<[number, number, number]> = [[polyVerts[0].x, polyVerts[0].y, polyVerts[0].z]];
          for (let k = 0; k < polyVerts.length - 1; k++) {
            const a = polyVerts[k];
            const b = polyVerts[k + 1];
            expanded.push(...tessellateBulgeSegment([a.x, a.y, a.z], [b.x, b.y, b.z], a.bulge));
          }
          const resolvedColor = ACI_COLORS[polyColor] || ACI_COLORS[layerColors.get(polyLayer) || 7] || '#06B6D4';
          if (polyClosed && expanded.length >= 3) {
            const last = polyVerts[polyVerts.length - 1];
            const first = polyVerts[0];
            expanded.push(...tessellateBulgeSegment([last.x, last.y, last.z], [first.x, first.y, first.z], last.bulge));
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
        continue;
      }

      flushEntity();
      if (value === 'POLYLINE') {
        polyActive = true;
        polyClosed = false;
        polyLayer = '0';
        polyColor = 7;
        polyVerts = [];
        resetEntity('POLYLINE');
      } else {
        resetEntity(value);
      }
      continue;
    }

    if (curType === 'VERTEX' && polyActive && polyVerts.length > 0) {
      const v = polyVerts[polyVerts.length - 1];
      if (code === 10) v.x = parseFloat(value) || 0;
      else if (code === 20) v.y = parseFloat(value) || 0;
      else if (code === 30) v.z = parseFloat(value) || 0;
      else if (code === 42) v.bulge = parseFloat(value) || 0;
      continue;
    }

    if (curType === 'POLYLINE' && polyActive) {
      if (code === 8) polyLayer = value;
      else if (code === 62) polyColor = Math.abs(parseInt(value, 10) || 7);
      else if (code === 70) polyClosed = ((parseInt(value, 10) || 0) & 1) === 1;
      else if (code === 30) curElev = parseFloat(value) || 0;
      continue;
    }

    // Common entity codes
    if (code === 8) curLayer = value;
    else if (code === 62) curColor = Math.abs(parseInt(value, 10) || 7);
    else if (code === 38) curElev = parseFloat(value) || 0;
    else if (code === 70) flags = parseInt(value, 10) || 0;
    else if (code === 40) radius = parseFloat(value) || 0;
    else if (code === 50) startAngle = parseFloat(value) || 0;
    else if (code === 51) endAngle = parseFloat(value) || 0;
    else if (code === 1 || code === 3) textVal += value;
    else if (code === 10) {
      const num = parseFloat(value) || 0;
      hasX = true;
      if (curType === 'LWPOLYLINE') {
        lwVerts.push({ x: num, y: 0, bulge: 0 });
      } else if (curType === 'SPLINE') {
        splineVerts.push([num, 0, 0]);
      } else {
        x1 = num;
      }
    } else if (code === 20) {
      const num = parseFloat(value) || 0;
      if (curType === 'LWPOLYLINE' && lwVerts.length > 0) {
        lwVerts[lwVerts.length - 1].y = num;
      } else if (curType === 'SPLINE' && splineVerts.length > 0) {
        splineVerts[splineVerts.length - 1][1] = num;
      } else {
        y1 = num;
      }
    } else if (code === 30) {
      const num = parseFloat(value) || 0;
      if (curType === 'SPLINE' && splineVerts.length > 0) {
        splineVerts[splineVerts.length - 1][2] = num;
      } else {
        z1 = num;
      }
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
  }

  // Resolve CRS: if 'auto', inspect coordinate range
  let usedCrs = requestedCrs && requestedCrs !== 'auto' ? ensureEpsgRegistered(requestedCrs) : 'EPSG:4326';
  if (!requestedCrs || requestedCrs === 'auto') {
    let maxAbs = 0;
    for (const f of rawFeatures) {
      for (const [cx, cy] of f.coords) {
        maxAbs = Math.max(maxAbs, Math.abs(cx), Math.abs(cy));
      }
    }
    if (maxAbs > 180) {
      // Projected metric coordinates detected without explicit CRS; assume Web Mercator as safe default unless user specified UTM
      usedCrs = 'EPSG:3857';
    }
  }

  const layersSet = new Set<string>();
  const features: GeoJsonFeature[] = [];

  for (const rf of rawFeatures) {
    if (typeof rf.props.layer === 'string') layersSet.add(rf.props.layer);
    const projected = rf.coords.map(([x, y, z]) => projectPoint(x, y, z, usedCrs));

    // Skip invalid coordinates outside WGS84 geographic range
    const valid = projected.every(
      (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] >= -180 && p[0] <= 180 && p[1] >= -90 && p[1] <= 90
    );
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
  }

  return {
    geojson: { type: 'FeatureCollection', features },
    entityCount: features.length,
    layers: Array.from(layersSet),
    usedCrs,
  };
}

/**
 * Parse GPX XML (waypoints, tracks, routes) into 3D GeoJSON FeatureCollection.
 */
export function parseGpxToGeoJson(gpxText: string): GeoJsonFeatureCollection {
  const features: GeoJsonFeature[] = [];

  // Waypoints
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
    const descMatch = body.match(/<desc>([^<]+)<\/desc>/i);
    const ele = eleMatch ? parseFloat(eleMatch[1]) : 0;

    features.push({
      type: 'Feature',
      properties: {
        type: 'GPX Waypoint',
        name: nameMatch ? nameMatch[1].trim() : 'Waypoint',
        description: descMatch ? descMatch[1].trim() : null,
        elevation: Number.isFinite(ele) ? ele : 0,
      },
      geometry: {
        type: 'Point',
        coordinates: Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat],
      },
    });
  }

  // Track segments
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

  // Routes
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

function parseWktGeometry(wkt: string, sourceCrs: string): { type: string; coordinates: unknown } | null {
  const clean = wkt.trim();
  const ptMatch = clean.match(/^POINT\s*(?:Z)?\s*\(\s*([^)]+)\s*\)$/i);
  if (ptMatch) {
    const parts = ptMatch[1].trim().split(/\s+/).map(Number);
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return { type: 'Point', coordinates: projectPoint(parts[0], parts[1], parts[2] || 0, sourceCrs) };
    }
  }
  const lineMatch = clean.match(/^LINESTRING\s*(?:Z)?\s*\(\s*([^)]+)\s*\)$/i);
  if (lineMatch) {
    const coords = lineMatch[1].split(',').map((pair) => {
      const p = pair.trim().split(/\s+/).map(Number);
      return projectPoint(p[0], p[1], p[2] || 0, sourceCrs);
    });
    if (coords.length >= 2) return { type: 'LineString', coordinates: coords };
  }
  const polyMatch = clean.match(/^POLYGON\s*(?:Z)?\s*\(\s*\(([^)]+)\)\s*\)$/i);
  if (polyMatch) {
    const ring = polyMatch[1].split(',').map((pair) => {
      const p = pair.trim().split(/\s+/).map(Number);
      return projectPoint(p[0], p[1], p[2] || 0, sourceCrs);
    });
    if (ring.length >= 4) return { type: 'Polygon', coordinates: [ring] };
  }
  return null;
}

/**
 * Parse surveying CSV / TXT / XYZ / WKT point & geometry tables with CRS reprojection.
 */
export function parseSurveyTableToGeoJson(
  text: string,
  requestedCrs: string
): { geojson: GeoJsonFeatureCollection; usedCrs: string } {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    return { geojson: { type: 'FeatureCollection', features: [] }, usedCrs: 'EPSG:4326' };
  }

  const first = lines[0];
  const delim = first.includes('\t') ? '\t' : first.includes(';') ? ';' : first.includes(',') ? ',' : /\s+/;
  const splitRow = (line: string) =>
    typeof delim === 'string'
      ? line.split(delim).map((s) => s.trim().replace(/^["']|["']$/g, ''))
      : line.trim().split(delim);

  const firstCols = splitRow(first);
  const looksLikeHeader = firstCols.some((c) => /[a-zA-Z\u0600-\u06FF]/.test(c) && !/^(POINT|LINESTRING|POLYGON)/i.test(c));
  const headers = looksLikeHeader
    ? firstCols.map((h) => h.toLowerCase())
    : firstCols.map((_, idx) => (idx === 0 ? 'x' : idx === 1 ? 'y' : idx === 2 ? 'z' : `col_${idx}`));
  const startRow = looksLikeHeader ? 1 : 0;

  const wktIdx = headers.findIndex((h) => ['wkt', 'geom', 'geometry'].includes(h));
  const xIdx = headers.findIndex((h) => ['lon', 'lng', 'longitude', 'x', 'easting', 'east', 'e'].includes(h));
  const yIdx = headers.findIndex((h) => ['lat', 'latitude', 'y', 'northing', 'north', 'n'].includes(h));
  const zIdx = headers.findIndex((h) => ['z', 'elev', 'elevation', 'height', 'h', 'alt', 'altitude'].includes(h));

  let usedCrs = requestedCrs && requestedCrs !== 'auto' ? ensureEpsgRegistered(requestedCrs) : 'EPSG:4326';
  if ((!requestedCrs || requestedCrs === 'auto') && xIdx >= 0 && yIdx >= 0) {
    for (let r = startRow; r < Math.min(lines.length, startRow + 10); r++) {
      const cols = splitRow(lines[r]);
      const xv = Math.abs(parseFloat(cols[xIdx]));
      const yv = Math.abs(parseFloat(cols[yIdx]));
      if (xv > 180 || yv > 90) {
        usedCrs = 'EPSG:3857';
        break;
      }
    }
  }

  const features: GeoJsonFeature[] = [];
  for (let r = startRow; r < lines.length; r++) {
    const cols = splitRow(lines[r]);
    const props: Record<string, string | number | boolean | null> = {};
    for (let c = 0; c < headers.length; c++) {
      const raw = cols[c] ?? '';
      const num = Number(raw);
      props[headers[c]] = raw !== '' && Number.isFinite(num) ? num : raw || null;
    }

    if (wktIdx >= 0 && cols[wktIdx]) {
      const geom = parseWktGeometry(cols[wktIdx], usedCrs);
      if (geom) {
        features.push({ type: 'Feature', properties: props, geometry: geom });
      }
      continue;
    }

    if (xIdx >= 0 && yIdx >= 0) {
      const x = parseFloat(cols[xIdx]);
      const y = parseFloat(cols[yIdx]);
      const z = zIdx >= 0 ? parseFloat(cols[zIdx]) : 0;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const pt = projectPoint(x, y, Number.isFinite(z) ? z : 0, usedCrs);
      if (pt[0] < -180 || pt[0] > 180 || pt[1] < -90 || pt[1] > 90) continue;
      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'Point', coordinates: pt },
      });
    }
  }

  return { geojson: { type: 'FeatureCollection', features }, usedCrs };
}

// Pure-Node PNG encoder for georeferenced GeoTIFF map overlays
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // Filter type 0
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function convertGeoTiffToMapOverlay(tiffBuffer: Buffer): Promise<{
  pngBuffer: Buffer;
  bounds: [number, number, number, number];
  sourceCrs: string;
  width: number;
  height: number;
}> {
  const ab = tiffBuffer.buffer.slice(tiffBuffer.byteOffset, tiffBuffer.byteOffset + tiffBuffer.byteLength) as ArrayBuffer;
  const tiff = await fromArrayBuffer(ab);
  const image = await tiff.getImage();
  const geoKeys = image.getGeoKeys() as Record<string, unknown> | undefined;
  const { crsLabel } = detectEpsgFromGeoKeys(geoKeys);

  const origW = image.getWidth();
  const origH = image.getHeight();
  const bbox = image.getBoundingBox();
  const maxDim = 2048;
  const scale = Math.max(1, origW / maxDim, origH / maxDim);
  const targetW = Math.max(1, Math.round(origW / scale));
  const targetH = Math.max(1, Math.round(origH / scale));

  const rasters = (await image.readRasters({
    width: targetW,
    height: targetH,
    resampleMethod: 'bilinear',
    interleave: false,
  })) as Array<Uint8Array | Uint16Array | Float32Array | Float64Array | Int16Array>;

  const rgba = new Uint8Array(targetW * targetH * 4);
  const bandCount = rasters.length;

  // Compute min/max for 16-bit/float bands if needed
  const bandStats = rasters.slice(0, Math.min(3, bandCount)).map((b) => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < b.length; i++) {
      const v = b[i];
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return { min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) && max > min ? max : 255 };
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

  const cornersSrc: Array<[number, number]> = [
    [bbox[0], bbox[3]],
    [bbox[2], bbox[3]],
    [bbox[0], bbox[1]],
    [bbox[2], bbox[1]],
  ];
  const cornersWgs84 = cornersSrc.map((c) => reprojectCoords(crsLabel, 'EPSG:4326', c));
  const bounds: [number, number, number, number] = [
    Math.min(...cornersWgs84.map((c) => c[0])),
    Math.min(...cornersWgs84.map((c) => c[1])),
    Math.max(...cornersWgs84.map((c) => c[0])),
    Math.max(...cornersWgs84.map((c) => c[1])),
  ];

  return {
    pngBuffer: encodeRgbaPng(targetW, targetH, rgba),
    bounds,
    sourceCrs: crsLabel,
    width: targetW,
    height: targetH,
  };
}

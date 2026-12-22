import {
  Cartesian3,
  Cartographic,
  Ellipsoid,
  EllipsoidGeodesic,
  Math as CesiumMath,
  Transforms,
} from 'cesium';
import { createProjector, ensureClientEpsg } from './clientProjRegistry.ts';
import type { DrawnCoord, DrawnFeature } from './types.ts';

export interface MultiFormatCoordinates {
  lat: number;
  lon: number;
  elevation: number;
  dd: string;
  dms: string;
  ddm: string;
  utmZone: string;
  utmEpsg: string;
  utmEasting: number;
  utmNorthing: number;
  utmFormatted: string;
  mgrs: string;
  mercatorX: number;
  mercatorY: number;
  mercatorFormatted: string;
  ecefX: number;
  ecefY: number;
  ecefZ: number;
  ecefFormatted: string;
  regionalCrs?: string;
  regionalEasting?: number;
  regionalNorthing?: number;
  regionalFormatted?: string;
}

export interface RegionalCrsPreset {
  code: string;
  labelEn: string;
  labelAr: string;
}

export const REGIONAL_CRS_PRESETS: RegionalCrsPreset[] = [
  { code: 'auto-utm', labelEn: 'Auto WGS84 UTM', labelAr: 'UTM تلقائي (WGS84)' },
  { code: 'EPSG:22992', labelEn: 'Egypt Red Belt (EPSG:22992)', labelAr: 'مصر - الحزام الأحمر (22992)' },
  { code: 'EPSG:22993', labelEn: 'Egypt Purple Belt (EPSG:22993)', labelAr: 'مصر - الحزام البنفسجي (22993)' },
  { code: 'EPSG:22994', labelEn: 'Egypt Extended Purple (EPSG:22994)', labelAr: 'مصر - الحزام الممتد (22994)' },
  { code: 'EPSG:3997', labelEn: 'Dubai DLTM (EPSG:3997)', labelAr: 'دبي - DLTM (3997)' },
  { code: 'EPSG:20437', labelEn: 'Saudi Ain el Abd 37N (20437)', labelAr: 'السعودية - عين العبد 37N (20437)' },
  { code: 'EPSG:20438', labelEn: 'Saudi Ain el Abd 38N (20438)', labelAr: 'السعودية - عين العبد 38N (20438)' },
  { code: 'EPSG:20439', labelEn: 'Saudi Ain el Abd 39N (20439)', labelAr: 'السعودية - عين العبد 39N (20439)' },
  { code: 'EPSG:28191', labelEn: 'Palestine Grid (EPSG:28191)', labelAr: 'شبكة فلسطين (28191)' },
  { code: 'EPSG:26191', labelEn: 'Morocco Nord (EPSG:26191)', labelAr: 'المغرب - الشمال (26191)' },
  { code: 'EPSG:2056', labelEn: 'Swiss LV95 (EPSG:2056)', labelAr: 'سويسرا - LV95 (2056)' },
  { code: 'EPSG:2154', labelEn: 'France Lambert-93 (2154)', labelAr: 'فرنسا - Lambert-93 (2154)' },
  { code: 'EPSG:27700', labelEn: 'British Grid OSGB36 (27700)', labelAr: 'بريطانيا - OSGB36 (27700)' },
];

const LAT_BANDS = 'CDEFGHJKLMNPQRSTUVWX';
const SET_ORIGIN_COLUMN_LETTERS = 'AJSAJS';
const SET_ORIGIN_ROW_LETTERS = 'AFAFAF';

function formatDmsComponent(deg: number, isLat: boolean): string {
  const hemi = isLat ? (deg >= 0 ? 'N' : 'S') : deg >= 0 ? 'E' : 'W';
  const abs = Math.abs(deg);
  let d = Math.floor(abs);
  const remMin = (abs - d) * 60;
  let m = Math.floor(remMin);
  let s = (remMin - m) * 60;
  if (s >= 59.995) {
    s = 0;
    m += 1;
  }
  if (m >= 60) {
    m = 0;
    d += 1;
  }
  return `${String(d).padStart(isLat ? 2 : 3, '0')}° ${String(m).padStart(2, '0')}' ${s.toFixed(2).padStart(5, '0')}" ${hemi}`;
}

function formatDdmComponent(deg: number, isLat: boolean): string {
  const hemi = isLat ? (deg >= 0 ? 'N' : 'S') : deg >= 0 ? 'E' : 'W';
  const abs = Math.abs(deg);
  let d = Math.floor(abs);
  let m = (abs - d) * 60;
  if (m >= 59.99995) {
    m = 0;
    d += 1;
  }
  return `${String(d).padStart(isLat ? 2 : 3, '0')}° ${m.toFixed(4).padStart(7, '0')}' ${hemi}`;
}

function getUtmZoneNumber(lat: number, lon: number): number {
  let zone = Math.floor((lon + 180) / 6) + 1;
  if (zone > 60) zone = 60;
  if (zone < 1) zone = 1;
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) return 32;
  if (lat >= 72 && lat < 84) {
    if (lon >= 0 && lon < 9) return 31;
    if (lon >= 9 && lon < 21) return 33;
    if (lon >= 21 && lon < 33) return 35;
    if (lon >= 33 && lon < 42) return 37;
  }
  return zone;
}

function getUtmLatBand(lat: number): string {
  if (lat < -80 || lat > 84) return 'Z';
  const idx = Math.floor((lat + 80) / 8);
  return LAT_BANDS[Math.max(0, Math.min(LAT_BANDS.length - 1, idx))];
}

function encodeMgrs(zone: number, latBand: string, easting: number, northing: number): string {
  if (latBand === 'Z' || !Number.isFinite(easting) || !Number.isFinite(northing)) {
    return 'Polar / UPS';
  }
  const setNumber = ((zone - 1) % 6) + 1;
  const colOriginCode = SET_ORIGIN_COLUMN_LETTERS.charCodeAt(setNumber - 1);
  const rowOriginCode = SET_ORIGIN_ROW_LETTERS.charCodeAt(setNumber - 1);

  const e100k = Math.floor(easting / 100000);
  const n100k = Math.floor(northing / 100000) % 20;

  let colCode = colOriginCode + e100k - 1;
  const aCode = 'A'.charCodeAt(0);
  const iCode = 'I'.charCodeAt(0);
  const oCode = 'O'.charCodeAt(0);
  const zCode = 'Z'.charCodeAt(0);

  if (colOriginCode <= iCode && colCode >= iCode) colCode++;
  if (colOriginCode <= oCode && colCode >= oCode) colCode++;
  if (colCode > zCode) {
    colCode = colCode - zCode + aCode - 1;
    if (colCode === iCode || colCode === oCode) colCode++;
  }

  let rowCode = rowOriginCode;
  for (let step = 0; step < n100k; step++) {
    rowCode++;
    if (rowCode === iCode) rowCode++;
    if (rowCode === oCode) rowCode++;
    if (rowCode > 'V'.charCodeAt(0)) rowCode = aCode;
  }

  const eRem = String(Math.floor(easting % 100000)).padStart(5, '0');
  const nRem = String(Math.floor(northing % 100000)).padStart(5, '0');
  return `${zone}${latBand} ${String.fromCharCode(colCode)}${String.fromCharCode(rowCode)} ${eRem} ${nRem}`;
}

/**
 * Convert WGS84 (lat, lon, elevation) into DD, DMS, DDM, UTM, MGRS, Web Mercator, ECEF, and optional regional CRS.
 */
export function convertToMultiFormatCoords(
  lat: number,
  lon: number,
  elevation = 0,
  regionalCrs = 'auto-utm'
): MultiFormatCoordinates {
  const safeLat = Math.max(-89.999999, Math.min(89.999999, lat));
  const safeLon = ((((lon + 180) % 360) + 360) % 360) - 180;
  const safeElev = Number.isFinite(elevation) ? elevation : 0;

  const dd = `${safeLat.toFixed(6)}°, ${safeLon.toFixed(6)}°`;
  const dms = `${formatDmsComponent(safeLat, true)}  ${formatDmsComponent(safeLon, false)}`;
  const ddm = `${formatDdmComponent(safeLat, true)}  ${formatDdmComponent(safeLon, false)}`;

  // UTM
  const zone = getUtmZoneNumber(safeLat, safeLon);
  const latBand = getUtmLatBand(safeLat);
  const isNorth = safeLat >= 0;
  const utmEpsg = ensureClientEpsg(isNorth ? 32600 + zone : 32700 + zone);
  const toUtm = createProjector('EPSG:4326', utmEpsg);
  const [utmE, utmN] = toUtm([safeLon, safeLat]);
  const mgrs = encodeMgrs(zone, latBand, utmE, utmN);

  // Web Mercator (EPSG:3857)
  const clampedLatMerc = Math.max(-85.05112878, Math.min(85.05112878, safeLat));
  const R = 6378137.0;
  const mercX = R * ((safeLon * Math.PI) / 180);
  const mercY = R * Math.log(Math.tan(Math.PI / 4 + ((clampedLatMerc * Math.PI) / 180) / 2));

  // ECEF Geocentric (EPSG:4978)
  const ecef = Cartesian3.fromDegrees(safeLon, safeLat, safeElev, Ellipsoid.WGS84);

  const result: MultiFormatCoordinates = {
    lat: safeLat,
    lon: safeLon,
    elevation: Number(safeElev.toFixed(2)),
    dd,
    dms,
    ddm,
    utmZone: `${zone}${isNorth ? 'N' : 'S'} (${latBand})`,
    utmEpsg,
    utmEasting: Number(utmE.toFixed(2)),
    utmNorthing: Number(utmN.toFixed(2)),
    utmFormatted: `${zone}${isNorth ? 'N' : 'S'}  E ${utmE.toFixed(2)} m  N ${utmN.toFixed(2)} m`,
    mgrs,
    mercatorX: Number(mercX.toFixed(2)),
    mercatorY: Number(mercY.toFixed(2)),
    mercatorFormatted: `X ${mercX.toFixed(2)} m  Y ${mercY.toFixed(2)} m`,
    ecefX: Number(ecef.x.toFixed(2)),
    ecefY: Number(ecef.y.toFixed(2)),
    ecefZ: Number(ecef.z.toFixed(2)),
    ecefFormatted: `X ${ecef.x.toFixed(1)}  Y ${ecef.y.toFixed(1)}  Z ${ecef.z.toFixed(1)} m`,
  };

  if (regionalCrs && regionalCrs !== 'auto-utm') {
    try {
      const code = ensureClientEpsg(regionalCrs);
      const projFn = createProjector('EPSG:4326', code);
      const [rx, ry] = projFn([safeLon, safeLat]);
      if (Number.isFinite(rx) && Number.isFinite(ry)) {
        result.regionalCrs = code;
        result.regionalEasting = Number(rx.toFixed(2));
        result.regionalNorthing = Number(ry.toFixed(2));
        result.regionalFormatted = `E ${rx.toFixed(2)} m  N ${ry.toFixed(2)} m`;
      }
    } catch {
      // Ignore invalid custom CRS
    }
  }

  return result;
}

/**
 * Pure WGS84 geodesic length & local ENU polygon area calculator for DrawnFeature records.
 */
export function computeDrawnFeatureMetrics(
  type: DrawnFeature['type'],
  coords: DrawnCoord[]
): { lengthMeters?: number; areaSqMeters?: number } {
  if (type === 'point' || coords.length < 2) {
    return {};
  }

  const cartos = coords.map((c) => Cartographic.fromDegrees(c.lon, c.lat, c.elev || 0));
  if (type === 'line') {
    let total = 0;
    for (let i = 0; i < cartos.length - 1; i++) {
      const g = new EllipsoidGeodesic(cartos[i], cartos[i + 1], Ellipsoid.WGS84);
      const dz = (coords[i + 1].elev || 0) - (coords[i].elev || 0);
      total += Math.sqrt(g.surfaceDistance * g.surfaceDistance + dz * dz);
    }
    return { lengthMeters: Number(total.toFixed(2)) };
  }

  if (type === 'polygon' && coords.length >= 3) {
    let perimeter = 0;
    for (let i = 0; i < cartos.length; i++) {
      const g = new EllipsoidGeodesic(cartos[i], cartos[(i + 1) % cartos.length], Ellipsoid.WGS84);
      perimeter += g.surfaceDistance;
    }

    const avgLon = cartos.reduce((s, c) => s + c.longitude, 0) / cartos.length;
    const avgLat = cartos.reduce((s, c) => s + c.latitude, 0) / cartos.length;
    const origin = Cartesian3.fromRadians(avgLon, avgLat, 0, Ellipsoid.WGS84);
    const enu = Transforms.eastNorthUpToFixedFrame(origin);
    const east = new Cartesian3(enu[0], enu[1], enu[2]);
    const north = new Cartesian3(enu[4], enu[5], enu[6]);

    const pts2d: Array<[number, number]> = coords.map((c) => {
      const p = Cartesian3.fromDegrees(c.lon, c.lat, 0, Ellipsoid.WGS84);
      const diff = Cartesian3.subtract(p, origin, new Cartesian3());
      return [Cartesian3.dot(diff, east), Cartesian3.dot(diff, north)];
    });

    let area2 = 0;
    for (let i = 0; i < pts2d.length; i++) {
      const [x1, y1] = pts2d[i];
      const [x2, y2] = pts2d[(i + 1) % pts2d.length];
      area2 += x1 * y2 - x2 * y1;
    }

    return {
      lengthMeters: Number(perimeter.toFixed(2)),
      areaSqMeters: Number((Math.abs(area2) * 0.5).toFixed(2)),
    };
  }

  return {};
}

export function exportDrawnFeaturesToGeoJson(features: DrawnFeature[]): string {
  const fc = {
    type: 'FeatureCollection',
    name: 'GeoSurvey_Drawn_Features',
    crs: { type: 'name', properties: { name: 'EPSG:4326' } },
    features: features.map((f) => {
      const metrics = computeDrawnFeatureMetrics(f.type, f.coords);
      const baseProps: Record<string, string | number | null> = {
        id: f.id,
        name: f.name,
        layer: f.layer,
        stroke: f.color,
        notes: f.notes || null,
        lengthMeters: metrics.lengthMeters ?? null,
        areaSqMeters: metrics.areaSqMeters ?? null,
        updatedAt: f.updatedAt,
      };
      if (f.type === 'point' && f.coords.length >= 1) {
        const c = f.coords[0];
        return {
          type: 'Feature',
          properties: baseProps,
          geometry: { type: 'Point', coordinates: [c.lon, c.lat, c.elev] },
        };
      }
      if (f.type === 'line') {
        return {
          type: 'Feature',
          properties: baseProps,
          geometry: { type: 'LineString', coordinates: f.coords.map((c) => [c.lon, c.lat, c.elev]) },
        };
      }
      const ring = f.coords.map((c) => [c.lon, c.lat, c.elev]);
      if (ring.length >= 3) {
        ring.push([...ring[0]]);
      }
      return {
        type: 'Feature',
        properties: baseProps,
        geometry: { type: 'Polygon', coordinates: [ring] },
      };
    }),
  };
  return JSON.stringify(fc, null, 2);
}

export function exportDrawnFeaturesToCsv(features: DrawnFeature[], regionalCrs = 'auto-utm'): string {
  const rows: string[] = [
    'feature_name,type,layer,vertex_index,lat_dd,lon_dd,elevation_m,utm_zone,utm_easting_m,utm_northing_m,mgrs,length_m,area_m2',
  ];
  for (const f of features) {
    const metrics = computeDrawnFeatureMetrics(f.type, f.coords);
    f.coords.forEach((c, idx) => {
      const m = convertToMultiFormatCoords(c.lat, c.lon, c.elev, regionalCrs);
      const safeName = `"${f.name.replace(/"/g, '""')}"`;
      const safeLayer = `"${f.layer.replace(/"/g, '""')}"`;
      rows.push(
        [
          safeName,
          f.type,
          safeLayer,
          idx + 1,
          c.lat.toFixed(7),
          c.lon.toFixed(7),
          c.elev.toFixed(2),
          m.utmZone.replace(/\s+/g, '_'),
          m.utmEasting.toFixed(2),
          m.utmNorthing.toFixed(2),
          `"${m.mgrs}"`,
          metrics.lengthMeters?.toFixed(2) ?? '',
          metrics.areaSqMeters?.toFixed(2) ?? '',
        ].join(',')
      );
    });
  }
  return rows.join('\r\n');
}

function hexToAciColor(hex: string): number {
  const map: Record<string, number> = {
    '#EF4444': 1,
    '#FACC15': 2,
    '#F59E0B': 30,
    '#22C55E': 3,
    '#06B6D4': 4,
    '#3B82F6': 5,
    '#A855F7': 6,
    '#F8FAFC': 7,
  };
  return map[hex.toUpperCase()] ?? 4;
}

/**
 * Exports drawn surveying points, polylines, and polygons to AutoCAD R12/2000-compatible ASCII DXF
 * in the selected CRS (or WGS84 decimal degrees if auto-utm).
 */
export function exportDrawnFeaturesToDxf(features: DrawnFeature[], targetCrs = 'EPSG:4326'): string {
  const useUtm = targetCrs === 'auto-utm' && features.length > 0 && features[0].coords.length > 0;
  let projEpsg = 'EPSG:4326';
  if (useUtm) {
    const c0 = features[0].coords[0];
    const z = getUtmZoneNumber(c0.lat, c0.lon);
    projEpsg = ensureClientEpsg(c0.lat >= 0 ? 32600 + z : 32700 + z);
  } else if (targetCrs && targetCrs !== 'auto-utm') {
    projEpsg = ensureClientEpsg(targetCrs);
  }
  const project = createProjector('EPSG:4326', projEpsg);

  const lines: string[] = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', projEpsg === 'EPSG:4326' ? '0' : '6',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];

  for (const f of features) {
    const layer = (f.layer || 'GEOSURVEY').replace(/[^A-Za-z0-9_-]/g, '_');
    const color = hexToAciColor(f.color);

    if (f.type === 'point' && f.coords.length >= 1) {
      const c = f.coords[0];
      const [x, y] = project([c.lon, c.lat]);
      lines.push(
        '0', 'POINT', '8', layer, '62', String(color),
        '10', x.toFixed(4), '20', y.toFixed(4), '30', (c.elev || 0).toFixed(3),
        '0', 'TEXT', '8', layer, '62', String(color),
        '10', x.toFixed(4), '20', y.toFixed(4), '30', (c.elev || 0).toFixed(3),
        '40', projEpsg === 'EPSG:4326' ? '0.0001' : '2.0',
        '1', f.name.replace(/[\r\n]/g, ' ')
      );
    } else if ((f.type === 'line' && f.coords.length >= 2) || (f.type === 'polygon' && f.coords.length >= 3)) {
      lines.push(
        '0', 'POLYLINE', '8', layer, '62', String(color),
        '66', '1',
        '70', f.type === 'polygon' ? '9' : '8',
        '10', '0', '20', '0', '30', '0'
      );
      for (const c of f.coords) {
        const [x, y] = project([c.lon, c.lat]);
        lines.push(
          '0', 'VERTEX', '8', layer, '70', '32',
          '10', x.toFixed(4), '20', y.toFixed(4), '30', (c.elev || 0).toFixed(3)
        );
      }
      lines.push('0', 'SEQEND');
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\r\n');
}

export function triggerTextDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } catch {
    // Fallback handled by caller toast link/share button
  }
  setTimeout(() => {
    try {
      if (a.parentNode) a.parentNode.removeChild(a);
    } catch {
      // ignore
    }
  }, 2000);
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

export function formatLength(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(3)} km` : `${meters.toFixed(1)} m`;
}

export function formatArea(sqMeters: number): string {
  if (sqMeters >= 1_000_000) return `${(sqMeters / 1_000_000).toFixed(3)} km²`;
  if (sqMeters >= 10_000) return `${(sqMeters / 10_000).toFixed(2)} ha`;
  return `${sqMeters.toFixed(1)} m²`;
}

export function makeMidpointCoord(a: DrawnCoord, b: DrawnCoord): DrawnCoord {
  const midLat = (a.lat + b.lat) * 0.5;
  let dLon = b.lon - a.lon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  const midLon = a.lon + dLon * 0.5;
  const midElev = ((a.elev || 0) + (b.elev || 0)) * 0.5;
  return {
    lat: Number(midLat.toFixed(7)),
    lon: Number(midLon.toFixed(7)),
    elev: Number(midElev.toFixed(2)),
  };
}

export function cartesianToDrawnCoord(cartesian: Cartesian3, fallbackElev = 0): DrawnCoord {
  const carto = Cartographic.fromCartesian(cartesian, Ellipsoid.WGS84);
  return {
    lat: Number(CesiumMath.toDegrees(carto.latitude).toFixed(7)),
    lon: Number(CesiumMath.toDegrees(carto.longitude).toFixed(7)),
    elev: Number((Number.isFinite(carto.height) ? carto.height : fallbackElev).toFixed(2)),
  };
}

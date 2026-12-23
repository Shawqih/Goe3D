import { ensureClientEpsg, isRegisteredCrs, registerCustomProjDef } from './clientProjRegistry.ts';

export type CrsDetectionMethod =
  | 'prj-wkt'
  | 'geojson-crs'
  | 'geotiff-geokey'
  | 'header-comment'
  | 'dxf-header'
  | 'dwg-header'
  | 'auto-heuristic'
  | 'manual';

export type CrsConfidence = 'high' | 'medium' | 'low';

export interface CrsDetectionResult {
  epsg: string;
  label: string;
  method: CrsDetectionMethod;
  confidence: CrsConfidence;
  note?: string;
}

const KNOWN_LABELS: Record<string, string> = {
  'EPSG:4326': 'WGS84 Geographic',
  'EPSG:3857': 'Web Mercator',
  'EPSG:4258': 'ETRS89 Geographic',
  'EPSG:4269': 'NAD83 Geographic',
  'EPSG:22991': 'Egypt Purple Belt',
  'EPSG:22992': 'Egypt Red Belt',
  'EPSG:22993': 'Egypt Extended Purple Belt',
  'EPSG:22994': 'Egypt Blue Belt',
  'EPSG:3997': 'Dubai DLTM',
  'EPSG:2932': 'Qatar QND95',
  'EPSG:28191': 'Palestine 1923 Grid',
  'EPSG:26191': 'Morocco Merchich Nord',
  'EPSG:20436': 'Ain el Abd UTM 36N',
  'EPSG:20437': 'Ain el Abd UTM 37N',
  'EPSG:20438': 'Ain el Abd UTM 38N',
  'EPSG:20439': 'Ain el Abd UTM 39N',
  'EPSG:27700': 'British National Grid',
  'EPSG:2154': 'France Lambert-93',
  'EPSG:2056': 'Swiss LV95',
  'EPSG:3440': 'Oman UTM 40N',
};

export function describeCrsEpsg(epsg: string): string {
  const upper = epsg.toUpperCase();
  if (KNOWN_LABELS[upper]) return KNOWN_LABELS[upper];
  const m = upper.match(/^EPSG:(\d+)$/);
  if (m) {
    const code = Number(m[1]);
    if (code >= 32601 && code <= 32660) return `WGS84 UTM Zone ${code - 32600}N`;
    if (code >= 32701 && code <= 32760) return `WGS84 UTM Zone ${code - 32700}S`;
    if (code >= 25828 && code <= 25838) return `ETRS89 UTM Zone ${code - 25800}N`;
  }
  return upper;
}

export function formatCrsBadge(det: CrsDetectionResult): string {
  const methodTag =
    det.method === 'prj-wkt'
      ? 'PRJ'
      : det.method === 'geojson-crs'
        ? 'GEOJSON'
        : det.method === 'geotiff-geokey'
          ? 'GEOKEY'
          : det.method === 'header-comment'
            ? 'HEADER'
            : det.method === 'dxf-header'
              ? 'DXF'
              : det.method === 'dwg-header'
                ? 'DWG'
                : det.method === 'auto-heuristic'
                  ? 'AUTO'
                  : 'MANUAL';
  return `${det.epsg} (${methodTag})`;
}

/**
 * Parse an explicit EPSG identifier from strings like:
 * - "EPSG:32638"
 * - "urn:ogc:def:crs:EPSG::32637"
 * - "urn:ogc:def:crs:OGC:1.3:CRS84"
 * - "# CRS: EPSG 3997"
 */
export function extractEpsgFromText(text: string): string | null {
  if (!text) return null;
  if (/urn:ogc:def:crs:OGC:[^:\s]*:CRS84/i.test(text) || /\bCRS84\b/i.test(text)) {
    return 'EPSG:4326';
  }
  const urn = text.match(/urn:ogc:def:crs:EPSG:[^:\s]*:(\d{4,6})/i);
  if (urn) {
    return ensureClientEpsg(Number(urn[1]));
  }
  const epsgMatch = text.match(/\bEPSG\s*[:=\-\s]\s*(\d{4,6})\b/i);
  if (epsgMatch) {
    return ensureClientEpsg(Number(epsgMatch[1]));
  }
  const utmMatch = text.match(/\bUTM\s*(?:ZONE\s*)?(\d{1,2})\s*([NS])\b/i);
  if (utmMatch) {
    const zone = Number(utmMatch[1]);
    if (zone >= 1 && zone <= 60) {
      const code = utmMatch[2].toUpperCase() === 'S' ? 32700 + zone : 32600 + zone;
      return ensureClientEpsg(code);
    }
  }
  return null;
}

function getWktParam(wkt: string, names: string[]): number | null {
  for (const name of names) {
    const re = new RegExp(`PARAMETER\\s*\\[\\s*"${name}"\\s*,\\s*([-+]?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)`, 'i');
    const m = wkt.match(re);
    if (m) {
      const v = Number(m[1]);
      if (Number.isFinite(v)) return v;
    }
  }
  return null;
}

function buildDynamicProj4FromWkt(wkt: string): string | null {
  const projMatch = wkt.match(/PROJECTION\s*\[\s*"([^"]+)"/i);
  if (!projMatch) {
    if (/^GEOGCS\s*\[/i.test(wkt.trim())) {
      return '+proj=longlat +datum=WGS84 +no_defs +type=crs';
    }
    return null;
  }
  const projName = projMatch[1].toLowerCase();
  const isFoot = /UNIT\s*\[\s*"(?:Foot|US_Foot|Foot_US|Survey_Foot)/i.test(wkt);
  const unitToken = isFoot ? '+units=us-ft' : '+units=m';

  let ellpsToken = '+datum=WGS84';
  const spheroid = wkt.match(/SPHEROID\s*\[\s*"[^"]*"\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (spheroid) {
    const a = Number(spheroid[1]);
    const rf = Number(spheroid[2]);
    if (Number.isFinite(a) && Number.isFinite(rf) && rf > 100) {
      if (Math.abs(a - 6378137) < 1 && Math.abs(rf - 298.257223563) < 0.001) {
        ellpsToken = '+datum=WGS84';
      } else if (Math.abs(a - 6378137) < 1 && Math.abs(rf - 298.257222101) < 0.001) {
        ellpsToken = '+ellps=GRS80';
      } else {
        ellpsToken = `+a=${a} +rf=${rf}`;
      }
    }
  }

  if (projName.includes('transverse_mercator')) {
    const lat0 = getWktParam(wkt, ['latitude_of_origin', 'Latitude_Of_Origin']) ?? 0;
    const lon0 = getWktParam(wkt, ['central_meridian', 'Central_Meridian']) ?? 0;
    const k0 = getWktParam(wkt, ['scale_factor', 'Scale_Factor']) ?? 1;
    const x0 = getWktParam(wkt, ['false_easting', 'False_Easting']) ?? 0;
    const y0 = getWktParam(wkt, ['false_northing', 'False_Northing']) ?? 0;
    return `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=${k0} +x_0=${x0} +y_0=${y0} ${ellpsToken} ${unitToken} +no_defs +type=crs`;
  }

  if (projName.includes('mercator_auxiliary_sphere') || projName.includes('popular_visualisation')) {
    return '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs';
  }

  if (projName.includes('lambert_conformal_conic')) {
    const lat0 = getWktParam(wkt, ['latitude_of_origin', 'Latitude_Of_Origin']) ?? 0;
    const lon0 = getWktParam(wkt, ['central_meridian', 'Central_Meridian']) ?? 0;
    const lat1 = getWktParam(wkt, ['standard_parallel_1', 'Standard_Parallel_1']) ?? lat0;
    const lat2 = getWktParam(wkt, ['standard_parallel_2', 'Standard_Parallel_2']) ?? lat1;
    const x0 = getWktParam(wkt, ['false_easting', 'False_Easting']) ?? 0;
    const y0 = getWktParam(wkt, ['false_northing', 'False_Northing']) ?? 0;
    return `+proj=lcc +lat_1=${lat1} +lat_2=${lat2} +lat_0=${lat0} +lon_0=${lon0} +x_0=${x0} +y_0=${y0} ${ellpsToken} ${unitToken} +no_defs +type=crs`;
  }

  return null;
}

/**
 * Automatically detect and register CRS from an ESRI/OGC Shapefile `.prj` WKT string.
 */
export function detectCrsFromPrjWkt(wkt: string): CrsDetectionResult | null {
  const clean = (wkt || '').trim();
  if (!clean) return null;

  // 1. Explicit outer PROJCS/GEOGCS AUTHORITY["EPSG", "..."]
  const topAuthMatches = [...clean.matchAll(/AUTHORITY\s*\[\s*"EPSG"\s*,\s*"?(\d{4,6})"?\s*\]/gi)];
  if (topAuthMatches.length > 0) {
    const lastCode = Number(topAuthMatches[topAuthMatches.length - 1][1]);
    if (Number.isFinite(lastCode)) {
      const epsg = ensureClientEpsg(lastCode);
      if (isRegisteredCrs(epsg) || lastCode === 4326 || lastCode === 3857) {
        return {
          epsg,
          label: describeCrsEpsg(epsg),
          method: 'prj-wkt',
          confidence: 'high',
        };
      }
    }
  }

  // 2. Named regional & standard projections
  const upper = clean.toUpperCase();
  if (upper.includes('WEB_MERCATOR') || upper.includes('AUXILIARY_SPHERE') || upper.includes('PSEUDO_MERCATOR') || upper.includes('3857')) {
    return { epsg: 'EPSG:3857', label: 'Web Mercator', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('DLTM') || upper.includes('DUBAI_LOCAL_TRANSVERSE')) {
    return { epsg: 'EPSG:3997', label: 'Dubai DLTM', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('QND_1995') || upper.includes('QATAR')) {
    return { epsg: 'EPSG:2932', label: 'Qatar QND95', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('EGYPT_RED_BELT') || upper.includes('RED_BELT')) {
    return { epsg: 'EPSG:22992', label: 'Egypt Red Belt', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('EGYPT_PURPLE_BELT') && upper.includes('EXTENDED')) {
    return { epsg: 'EPSG:22993', label: 'Egypt Extended Purple Belt', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('EGYPT_PURPLE_BELT')) {
    return { epsg: 'EPSG:22991', label: 'Egypt Purple Belt', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('EGYPT_BLUE_BELT')) {
    return { epsg: 'EPSG:22994', label: 'Egypt Blue Belt', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('PALESTINE_1923') || upper.includes('PALESTINE_GRID')) {
    return { epsg: 'EPSG:28191', label: 'Palestine 1923 Grid', method: 'prj-wkt', confidence: 'high' };
  }
  if (upper.includes('AIN_EL_ABD') && upper.includes('UTM')) {
    const zMatch = upper.match(/ZONE[_\s]*(\d{2})/);
    if (zMatch) {
      const z = Number(zMatch[1]);
      if (z >= 36 && z <= 39) {
        const epsg = `EPSG:204${z}`;
        return { epsg, label: describeCrsEpsg(epsg), method: 'prj-wkt', confidence: 'high' };
      }
    }
  }
  if (upper.includes('ETRS_1989_UTM') || upper.includes('ETRS89_UTM')) {
    const zMatch = upper.match(/ZONE[_\s]*(\d{1,2})N?/);
    if (zMatch) {
      const epsg = ensureClientEpsg(25800 + Number(zMatch[1]));
      return { epsg, label: describeCrsEpsg(epsg), method: 'prj-wkt', confidence: 'high' };
    }
  }
  if (upper.includes('UTM_ZONE_')) {
    const zMatch = upper.match(/UTM_ZONE_(\d{1,2})([NS])/);
    if (zMatch) {
      const zone = Number(zMatch[1]);
      if (zone >= 1 && zone <= 60) {
        const code = zMatch[2] === 'S' ? 32700 + zone : 32600 + zone;
        const epsg = ensureClientEpsg(code);
        return { epsg, label: describeCrsEpsg(epsg), method: 'prj-wkt', confidence: 'high' };
      }
    }
  }

  // 3. Geographic WGS84 without PROJCS
  if (upper.startsWith('GEOGCS[') && (upper.includes('WGS_1984') || upper.includes('WGS 84') || upper.includes('D_WGS_1984'))) {
    return { epsg: 'EPSG:4326', label: 'WGS84 Geographic', method: 'prj-wkt', confidence: 'high' };
  }

  // 4. Dynamic PROJ4 synthesis from WKT parameters (handles custom municipal grids!)
  const dynamicDef = buildDynamicProj4FromWkt(clean);
  if (dynamicDef) {
    const nameMatch = clean.match(/(?:PROJCS|GEOGCS)\s*\[\s*"([^"]+)"/i);
    const shortName = (nameMatch?.[1] || 'CUSTOM_PRJ').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32);
    const key = registerCustomProjDef(`PRJ:${shortName}`, dynamicDef);
    return {
      epsg: key,
      label: nameMatch?.[1] || 'Custom PRJ Projection',
      method: 'prj-wkt',
      confidence: 'high',
    };
  }

  return null;
}

/**
 * Extract CRS metadata from a GeoJSON header slice or parsed object.
 */
export function detectCrsFromGeoJson(input: string | Record<string, unknown>): CrsDetectionResult | null {
  let rawName = '';
  if (typeof input === 'string') {
    const head = input.slice(0, 4096);
    const crsMatch = head.match(/"crs"\s*:\s*\{[\s\S]{0,240}?"name"\s*:\s*"([^"]+)"/i);
    if (crsMatch) rawName = crsMatch[1];
  } else if (input && typeof input === 'object') {
    const crs = input.crs as { properties?: { name?: unknown } } | undefined;
    if (typeof crs?.properties?.name === 'string') {
      rawName = crs.properties.name;
    }
  }
  if (!rawName) return null;
  const epsg = extractEpsgFromText(rawName);
  if (!epsg) return null;
  return {
    epsg,
    label: describeCrsEpsg(epsg),
    method: 'geojson-crs',
    confidence: 'high',
  };
}

/**
 * Extract explicit CRS hint from CSV/TXT/XYZ/WKT/DXF header lines or comments.
 */
export function detectCrsFromHeaderLines(lines: string[], method: CrsDetectionMethod = 'header-comment'): CrsDetectionResult | null {
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const epsg = extractEpsgFromText(line);
    if (epsg) {
      return {
        epsg,
        label: describeCrsEpsg(epsg),
        method,
        confidence: 'high',
      };
    }
    const upper = line.toUpperCase();
    if (upper.includes('DLTM') || upper.includes('DUBAI')) {
      return { epsg: 'EPSG:3997', label: 'Dubai DLTM', method, confidence: 'high' };
    }
    if (upper.includes('RED BELT') || upper.includes('RED_BELT')) {
      return { epsg: 'EPSG:22992', label: 'Egypt Red Belt', method, confidence: 'high' };
    }
    if (upper.includes('QND95') || upper.includes('QND_1995')) {
      return { epsg: 'EPSG:2932', label: 'Qatar QND95', method, confidence: 'high' };
    }
    if (upper.includes('WEB MERCATOR') || upper.includes('PSEUDO MERCATOR')) {
      return { epsg: 'EPSG:3857', label: 'Web Mercator', method, confidence: 'high' };
    }
    if (upper.includes('WGS84') || upper.includes('WGS 84') || upper.includes('WGS_84')) {
      // Only treat WGS84 as explicit 4326 if not paired with UTM (already matched above)
      if (!upper.includes('UTM')) {
        return { epsg: 'EPSG:4326', label: 'WGS84 Geographic', method, confidence: 'high' };
      }
    }
  }
  return null;
}

/**
 * Compute UTM EPSG code for a given WGS84 lon/lat pair (used as smart view hint when CRS is ambiguous).
 */
export function utmEpsgFromLonLat(lon: number, lat: number): string {
  const zone = Math.max(1, Math.min(60, Math.floor((lon + 180) / 6) + 1));
  return ensureClientEpsg(lat >= 0 ? 32600 + zone : 32700 + zone);
}

/**
 * Infer the most likely CRS from sampled coordinate pairs when no explicit CRS tag exists.
 * Distinguishes WGS84 degrees, Web Mercator meters, and UTM/projected meters smartly.
 */
export function inferCrsFromSamples(
  samples: Array<[number, number]>,
  options?: {
    method?: CrsDetectionMethod;
    preferredProjectedCrs?: string | null;
    hintLonLat?: [number, number] | null;
  }
): CrsDetectionResult {
  const method = options?.method || 'auto-heuristic';
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  let validCount = 0;

  for (let i = 0; i < samples.length; i++) {
    const [x, y] = samples[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    validCount++;
  }

  if (validCount === 0) {
    return { epsg: 'EPSG:4326', label: 'WGS84 Geographic', method, confidence: 'low' };
  }

  const maxAbsX = Math.max(Math.abs(minX), Math.abs(maxX));
  const maxAbsY = Math.max(Math.abs(minY), Math.abs(maxY));

  // 1. Geographic degrees (WGS84)
  if (maxAbsX <= 180 && maxAbsY <= 90) {
    return {
      epsg: 'EPSG:4326',
      label: 'WGS84 Geographic',
      method,
      confidence: 'high',
    };
  }

  // 2. Classic UTM / Transverse Mercator meters range (Easting 100k–900k, Northing 0–10M)
  const looksLikeUtm =
    minX >= 100000 && maxX <= 920000 && minY >= 10000 && maxY <= 10000000;

  if (looksLikeUtm) {
    // Use explicit regional CRS preference or current camera view UTM zone if available
    if (options?.preferredProjectedCrs && options.preferredProjectedCrs !== 'auto-utm' && options.preferredProjectedCrs !== 'EPSG:4326' && options.preferredProjectedCrs !== 'EPSG:3857') {
      const epsg = ensureClientEpsg(options.preferredProjectedCrs);
      return {
        epsg,
        label: describeCrsEpsg(epsg),
        method,
        confidence: 'medium',
        note: 'Inferred projected UTM/local grid using active regional CRS',
      };
    }
    if (options?.hintLonLat) {
      const [lon, lat] = options.hintLonLat;
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        const epsg = utmEpsgFromLonLat(lon, lat);
        return {
          epsg,
          label: describeCrsEpsg(epsg),
          method,
          confidence: 'medium',
          note: `Inferred ${epsg} from current map location`,
        };
      }
    }
  }

  // 3. Web Mercator meters (|x| up to ~20M, |y| up to ~20M)
  if (maxAbsX <= 20037509 && maxAbsY <= 20048967) {
    return {
      epsg: 'EPSG:3857',
      label: 'Web Mercator',
      method,
      confidence: looksLikeUtm ? 'low' : 'medium',
      note: looksLikeUtm
        ? 'UTM-range coordinates detected without PRJ/zone header — verify zone if offset'
        : undefined,
    };
  }

  return {
    epsg: 'EPSG:4326',
    label: 'Local / Unprojected',
    method,
    confidence: 'low',
    note: 'Coordinates outside standard WGS84/Web Mercator extents — specify EPSG manually',
  };
}

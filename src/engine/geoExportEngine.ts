import JSZip from 'jszip';
import { hexToRgbInt, nearestAciFromHex, normalizeCssColorHex } from './cadColors.ts';
import { createProjector, ensureClientEpsg } from './clientProjRegistry.ts';
import {
  computeDrawnFeatureMetrics,
  convertToMultiFormatCoords,
} from './coordinateFormats.ts';
import type { DrawnFeature, ExportFormatId } from './types.ts';

export type ExportProgressCallback = (pct: number, stage: string) => void;

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface ExportDeliveryResult {
  filename: string;
  mimeType: string;
  format: ExportFormatId;
  featureCount: number;
  sizeBytes: number;
  url: string;
  blob: Blob;
  textContent?: string;
  isNativeShareSupported: boolean;
  isAndroidNative: boolean;
  triggeredAutoDownload: boolean;
  savedLocation?: string;
}

export interface ExportSaveOutcome {
  ok: boolean;
  method: 'android-native' | 'file-picker' | 'browser-download' | 'data-uri' | 'cancelled' | 'error';
  location?: string;
  error?: string;
}

interface GeoSurveyNativeBridgeApi {
  isAvailable?: () => boolean;
  beginFileSave?: (filename: string, mimeType: string) => string;
  appendFileChunk?: (token: string, base64Chunk: string) => boolean;
  commitFileSave?: (token: string, shareInstead: boolean) => string;
  abortFileSave?: (token: string) => void;
  copyText?: (text: string) => boolean;
}

function getAndroidNativeBridge(): GeoSurveyNativeBridgeApi | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { GeoSurveyNativeBridge?: GeoSurveyNativeBridgeApi })
    .GeoSurveyNativeBridge;
  if (
    candidate &&
    typeof candidate.beginFileSave === 'function' &&
    typeof candidate.appendFileChunk === 'function' &&
    typeof candidate.commitFileSave === 'function'
  ) {
    return candidate;
  }
  return null;
}

export function isAndroidNativeExportAvailable(): boolean {
  return getAndroidNativeBridge() !== null;
}

export interface ExportFeature {
  name: string;
  layer: string;
  color?: string;
  notes?: string;
  type: 'point' | 'line' | 'polygon';
  /** Each coord is [lon, lat, elev] in WGS84 EPSG:4326 */
  coords: Array<[number, number, number]>;
  properties?: Record<string, string | number | boolean | null>;
}

export interface RawExportGeoJson {
  type: 'FeatureCollection';
  features: Array<{
    properties?: Record<string, unknown> | null;
    geometry?: { type: string; coordinates: unknown } | null;
  }>;
}

const WGS84_PRJ =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

function getUtmZone(lat: number, lon: number): number {
  let zone = Math.floor((lon + 180) / 6) + 1;
  if (zone > 60) zone = 60;
  if (zone < 1) zone = 1;
  return zone;
}

function resolveTargetEpsg(features: ExportFeature[], requestedCrs = 'auto-utm'): string {
  if (requestedCrs && requestedCrs !== 'auto-utm') {
    return ensureClientEpsg(requestedCrs);
  }
  const first = features.find((f) => f.coords.length > 0)?.coords[0];
  if (!first) return 'EPSG:4326';
  const [lon, lat] = first;
  const zone = getUtmZone(lat, lon);
  return ensureClientEpsg(lat >= 0 ? 32600 + zone : 32700 + zone);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hexToKmlColor(hex = '#06B6D4', alphaHex = 'ff'): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 6) {
    const r = clean.slice(0, 2);
    const g = clean.slice(2, 4);
    const b = clean.slice(4, 6);
    return `${alphaHex}${b}${g}${r}`.toLowerCase();
  }
  return `${alphaHex}d4b606`;
}

function hexToAciColor(hex = '#06B6D4'): number {
  return nearestAciFromHex(hex, 4);
}

function safeLayerName(name: string): string {
  return (name || 'GEOSURVEY').replace(/[^A-Za-z0-9_\u0600-\u06FF-]/g, '_').slice(0, 60) || 'LAYER_0';
}

function safeDxfLayerName(name: string): string {
  const cleaned = (name || 'GEOSURVEY').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
  return cleaned || 'LAYER_0';
}

export function drawnFeaturesToExportFeatures(features: DrawnFeature[]): ExportFeature[] {
  return features
    .filter((f) => f.coords.length > 0)
    .map((f) => {
      const metrics = computeDrawnFeatureMetrics(f.type, f.coords);
      return {
        name: f.name,
        layer: f.layer || 'GEOSURVEY',
        color: f.color || '#06B6D4',
        notes: f.notes,
        type: f.type,
        coords: f.coords.map((c) => [c.lon, c.lat, c.elev || 0]),
        properties: {
          id: f.id,
          name: f.name,
          layer: f.layer,
          notes: f.notes || '',
          length_m: metrics.lengthMeters ?? null,
          area_m2: metrics.areaSqMeters ?? null,
        },
      };
    });
}

export function geoJsonToExportFeatures(fc: RawExportGeoJson): ExportFeature[] {
  const out: ExportFeature[] = [];
  const list = Array.isArray(fc?.features) ? fc.features : [];
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const g = f?.geometry;
    if (!g) continue;
    const rawProps = (f.properties || {}) as Record<string, unknown>;
    const cleanProps: Record<string, string | number | boolean | null> = {};
    for (const [k, v] of Object.entries(rawProps)) {
      if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        cleanProps[k] = v;
      }
    }
    const name = String(rawProps.name || rawProps.label || rawProps.title || rawProps.Name || `F-${i + 1}`);
    const layer = String(
      rawProps.layer || rawProps.LAYER || rawProps.folder || rawProps.category || rawProps.type || 'DEFAULT'
    );
    const color = typeof rawProps.stroke === 'string' ? rawProps.stroke : '#06B6D4';
    const notes = typeof rawProps.notes === 'string' ? rawProps.notes : undefined;

    const toTriplet = (pt: unknown): [number, number, number] | null => {
      if (!Array.isArray(pt) || pt.length < 2) return null;
      const lon = Number(pt[0]);
      const lat = Number(pt[1]);
      const z = pt.length >= 3 && Number.isFinite(Number(pt[2])) ? Number(pt[2]) : 0;
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
      return [lon, lat, z];
    };

    if (g.type === 'Point') {
      const c = toTriplet(g.coordinates);
      if (c) out.push({ name, layer, color, notes, type: 'point', coords: [c], properties: cleanProps });
    } else if (g.type === 'MultiPoint' && Array.isArray(g.coordinates)) {
      for (const item of g.coordinates) {
        const c = toTriplet(item);
        if (c) out.push({ name, layer, color, notes, type: 'point', coords: [c], properties: cleanProps });
      }
    } else if (g.type === 'LineString' && Array.isArray(g.coordinates)) {
      const coords = g.coordinates.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
      if (coords.length >= 2) {
        out.push({ name, layer, color, notes, type: 'line', coords, properties: cleanProps });
      }
    } else if (g.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
      for (const line of g.coordinates) {
        if (!Array.isArray(line)) continue;
        const coords = line.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
        if (coords.length >= 2) {
          out.push({ name, layer, color, notes, type: 'line', coords, properties: cleanProps });
        }
      }
    } else if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
      const ring = Array.isArray(g.coordinates[0]) ? g.coordinates[0] : [];
      const coords = ring.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
      if (coords.length >= 3) {
        out.push({ name, layer, color, notes, type: 'polygon', coords, properties: cleanProps });
      }
    } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      for (const poly of g.coordinates) {
        const ring = Array.isArray(poly) && Array.isArray(poly[0]) ? poly[0] : [];
        const coords = ring.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
        if (coords.length >= 3) {
          out.push({ name, layer, color, notes, type: 'polygon', coords, properties: cleanProps });
        }
      }
    }
  }
  return out;
}

/**
 * Non-blocking chunked GeoJSON -> ExportFeature extractor for huge datasets (100k–500k+ features).
 * Skips deep cloning of secondary properties on massive datasets to cut mobile RAM usage.
 */
export async function geoJsonToExportFeaturesAsync(
  fc: RawExportGeoJson,
  onProgress?: ExportProgressCallback
): Promise<ExportFeature[]> {
  const out: ExportFeature[] = [];
  const list = Array.isArray(fc?.features) ? fc.features : [];
  const compactMode = list.length > 35000;

  const toTriplet = (pt: unknown): [number, number, number] | null => {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    const z = pt.length >= 3 && Number.isFinite(Number(pt[2])) ? Number(pt[2]) : 0;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    return [lon, lat, z];
  };

  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const g = f?.geometry;
    if (!g) continue;
    const rawProps = (f.properties || {}) as Record<string, unknown>;
    let cleanProps: Record<string, string | number | boolean | null> | undefined;
    if (!compactMode) {
      cleanProps = {};
      for (const [k, v] of Object.entries(rawProps)) {
        if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          cleanProps[k] = v;
        }
      }
    }

    const name = String(rawProps.name || rawProps.label || rawProps.title || rawProps.Name || `F-${i + 1}`);
    const layer = String(
      rawProps.layer || rawProps.LAYER || rawProps.folder || rawProps.category || rawProps.type || 'DEFAULT'
    );
    const color = typeof rawProps.stroke === 'string' ? rawProps.stroke : '#06B6D4';
    const notes = typeof rawProps.notes === 'string' ? rawProps.notes : undefined;

    if (g.type === 'Point') {
      const c = toTriplet(g.coordinates);
      if (c) out.push({ name, layer, color, notes, type: 'point', coords: [c], properties: cleanProps });
    } else if (g.type === 'MultiPoint' && Array.isArray(g.coordinates)) {
      for (const item of g.coordinates) {
        const c = toTriplet(item);
        if (c) out.push({ name, layer, color, notes, type: 'point', coords: [c], properties: cleanProps });
      }
    } else if (g.type === 'LineString' && Array.isArray(g.coordinates)) {
      const coords = g.coordinates.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
      if (coords.length >= 2) {
        out.push({ name, layer, color, notes, type: 'line', coords, properties: cleanProps });
      }
    } else if (g.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
      for (const line of g.coordinates) {
        if (!Array.isArray(line)) continue;
        const coords = line.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
        if (coords.length >= 2) {
          out.push({ name, layer, color, notes, type: 'line', coords, properties: cleanProps });
        }
      }
    } else if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
      const ring = Array.isArray(g.coordinates[0]) ? g.coordinates[0] : [];
      const coords = ring.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
      if (coords.length >= 3) {
        out.push({ name, layer, color, notes, type: 'polygon', coords, properties: cleanProps });
      }
    } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      for (const poly of g.coordinates) {
        const ring = Array.isArray(poly) && Array.isArray(poly[0]) ? poly[0] : [];
        const coords = ring.map(toTriplet).filter(Boolean) as Array<[number, number, number]>;
        if (coords.length >= 3) {
          out.push({ name, layer, color, notes, type: 'polygon', coords, properties: cleanProps });
        }
      }
    }

    if (i > 0 && i % 10000 === 0) {
      onProgress?.(Math.round((i / list.length) * 30), 'PREP');
      await yieldToUi();
    }
  }
  return out;
}

// ---------- Text / XML / CAD Exporters ----------

export function exportFeaturesToGeoJson(features: ExportFeature[], title = 'GeoSurvey_Export'): string {
  const fc = {
    type: 'FeatureCollection',
    name: title,
    crs: { type: 'name', properties: { name: 'EPSG:4326' } },
    features: features.map((f) => {
      const baseProps: Record<string, string | number | boolean | null> = {
        ...(f.properties || {}),
        name: f.name,
        layer: f.layer,
        stroke: f.color || '#06B6D4',
        notes: f.notes || null,
      };
      if (f.type === 'point') {
        return {
          type: 'Feature',
          properties: baseProps,
          geometry: { type: 'Point', coordinates: f.coords[0] },
        };
      }
      if (f.type === 'line') {
        return {
          type: 'Feature',
          properties: baseProps,
          geometry: { type: 'LineString', coordinates: f.coords },
        };
      }
      const ring = f.coords.map((c) => [...c] as [number, number, number]);
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
        ring.push([...first]);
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

export function exportFeaturesToDxf(features: ExportFeature[], targetCrs = 'auto-utm'): string {
  const projEpsg = resolveTargetEpsg(features, targetCrs);
  const project = createProjector('EPSG:4326', projEpsg);
  const isDeg = projEpsg === 'EPSG:4326';

  const layerStyleMap = new Map<string, { aci: number; rgb: number | null }>();
  for (const f of features) {
    const lyr = safeDxfLayerName(f.layer);
    if (!layerStyleMap.has(lyr)) {
      layerStyleMap.set(lyr, {
        aci: hexToAciColor(f.color),
        rgb: hexToRgbInt(f.color),
      });
    }
  }

  const lines: string[] = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', isDeg ? '0' : '6',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'LAYER', '70', String(Math.max(1, layerStyleMap.size)),
  ];

  if (layerStyleMap.size === 0) {
    lines.push('0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS');
  } else {
    for (const [lyr, st] of layerStyleMap.entries()) {
      lines.push('0', 'LAYER', '2', lyr, '70', '0', '62', String(st.aci));
      if (st.rgb !== null) lines.push('420', String(st.rgb));
      lines.push('6', 'CONTINUOUS');
    }
  }

  lines.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');

  for (const f of features) {
    const layer = safeDxfLayerName(f.layer);
    const normHex = normalizeCssColorHex(f.color) || '#06B6D4';
    const color = hexToAciColor(normHex);
    const trueColor = hexToRgbInt(normHex);
    if (f.type === 'point' && f.coords.length >= 1) {
      const [lon, lat, z] = f.coords[0];
      const [x, y] = project([lon, lat]);
      lines.push('0', 'POINT', '8', layer, '62', String(color));
      if (trueColor !== null) lines.push('420', String(trueColor));
      lines.push(
        '10', x.toFixed(4), '20', y.toFixed(4), '30', (z || 0).toFixed(3),
        '0', 'TEXT', '8', layer, '62', String(color)
      );
      if (trueColor !== null) lines.push('420', String(trueColor));
      lines.push(
        '10', x.toFixed(4), '20', y.toFixed(4), '30', (z || 0).toFixed(3),
        '40', isDeg ? '0.0001' : '2.0',
        '1', f.name.replace(/[\r\n]/g, ' ')
      );
    } else if (f.coords.length >= 2) {
      const isPoly = f.type === 'polygon' && f.coords.length >= 3;
      lines.push('0', 'POLYLINE', '8', layer, '62', String(color));
      if (trueColor !== null) lines.push('420', String(trueColor));
      lines.push(
        '66', '1',
        '70', isPoly ? '9' : '8',
        '10', '0', '20', '0', '30', '0'
      );
      for (const [lon, lat, z] of f.coords) {
        const [x, y] = project([lon, lat]);
        lines.push(
          '0', 'VERTEX', '8', layer, '70', '32',
          '10', x.toFixed(4), '20', y.toFixed(4), '30', (z || 0).toFixed(3)
        );
      }
      lines.push('0', 'SEQEND');
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\r\n');
}

export function exportFeaturesToKml(features: ExportFeature[], docTitle = 'GeoSurvey Export'): string {
  const byLayer = new Map<string, ExportFeature[]>();
  for (const f of features) {
    const lyr = f.layer || 'DEFAULT';
    const arr = byLayer.get(lyr) || [];
    arr.push(f);
    byLayer.set(lyr, arr);
  }

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '<Document>',
    `<name>${escapeXml(docTitle)}</name>`,
  ];

  for (const [layerName, items] of byLayer.entries()) {
    lines.push('<Folder>', `<name>${escapeXml(layerName)}</name>`);
    for (const f of items) {
      const kmlStroke = hexToKmlColor(f.color || '#06B6D4', 'ff');
      const kmlFill = hexToKmlColor(f.color || '#06B6D4', '55');
      lines.push('<Placemark>', `<name>${escapeXml(f.name)}</name>`);
      if (f.notes) {
        lines.push(`<description>${escapeXml(f.notes)}</description>`);
      }
      lines.push(
        '<Style>',
        `<IconStyle><color>${kmlStroke}</color></IconStyle>`,
        `<LineStyle><color>${kmlStroke}</color><width>2.5</width></LineStyle>`,
        `<PolyStyle><color>${kmlFill}</color></PolyStyle>`,
        '</Style>'
      );
      if (f.properties && Object.keys(f.properties).length > 0) {
        lines.push('<ExtendedData>');
        for (const [k, v] of Object.entries(f.properties)) {
          if (v === null || v === undefined) continue;
          lines.push(
            `<Data name="${escapeXml(k)}"><value>${escapeXml(String(v))}</value></Data>`
          );
        }
        lines.push('</ExtendedData>');
      }
      if (f.type === 'point') {
        const [lon, lat, z] = f.coords[0];
        lines.push(
          '<Point><altitudeMode>clampToGround</altitudeMode>',
          `<coordinates>${lon.toFixed(7)},${lat.toFixed(7)},${(z || 0).toFixed(2)}</coordinates>`,
          '</Point>'
        );
      } else if (f.type === 'line') {
        const coordStr = f.coords.map(([lon, lat, z]) => `${lon.toFixed(7)},${lat.toFixed(7)},${(z || 0).toFixed(2)}`).join(' ');
        lines.push(
          '<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>',
          `<coordinates>${coordStr}</coordinates>`,
          '</LineString>'
        );
      } else {
        const ring = [...f.coords];
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first);
        const coordStr = ring.map(([lon, lat, z]) => `${lon.toFixed(7)},${lat.toFixed(7)},${(z || 0).toFixed(2)}`).join(' ');
        lines.push(
          '<Polygon><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>',
          '<outerBoundaryIs><LinearRing>',
          `<coordinates>${coordStr}</coordinates>`,
          '</LinearRing></outerBoundaryIs></Polygon>'
        );
      }
      lines.push('</Placemark>');
    }
    lines.push('</Folder>');
  }

  lines.push('</Document>', '</kml>');
  return lines.join('\n');
}

/**
 * Chunked async GeoJSON Blob builder that avoids giant single-string allocations.
 * Uses compact serialization automatically when >2,500 features (cuts size ~45% and RAM ~65%).
 */
export async function exportFeaturesToGeoJsonBlob(
  features: ExportFeature[],
  title = 'GeoSurvey_Export',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const pretty = features.length <= 2500;
  const parts: BlobPart[] = [
    `{"type":"FeatureCollection","name":${JSON.stringify(title)},"crs":{"type":"name","properties":{"name":"EPSG:4326"}},"features":[`,
  ];
  const CHUNK = 2000;
  let batch: string[] = [];

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const baseProps: Record<string, string | number | boolean | null> = {
      ...(f.properties || {}),
      name: f.name,
      layer: f.layer,
      stroke: f.color || '#06B6D4',
      notes: f.notes || null,
    };
    let geometry: { type: string; coordinates: unknown };
    if (f.type === 'point') {
      geometry = { type: 'Point', coordinates: f.coords[0] };
    } else if (f.type === 'line') {
      geometry = { type: 'LineString', coordinates: f.coords };
    } else {
      const ring = f.coords.map((c) => [...c] as [number, number, number]);
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
        ring.push([...first]);
      }
      geometry = { type: 'Polygon', coordinates: [ring] };
    }
    const objStr = JSON.stringify({ type: 'Feature', properties: baseProps, geometry }, null, pretty ? 2 : 0);
    batch.push(i === 0 ? objStr : `,${objStr}`);

    if (batch.length >= CHUNK) {
      parts.push(batch.join(''));
      batch = [];
      onProgress?.(Math.round(((i + 1) / features.length) * 95), 'GEOJSON');
      await yieldToUi();
    }
  }
  if (batch.length > 0) parts.push(batch.join(''));
  parts.push(']}');
  onProgress?.(100, 'DONE');
  return new Blob(parts, { type: 'application/geo+json;charset=utf-8' });
}

export async function exportFeaturesToDxfBlob(
  features: ExportFeature[],
  targetCrs = 'auto-utm',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const projEpsg = resolveTargetEpsg(features, targetCrs);
  const project = createProjector('EPSG:4326', projEpsg);
  const isDeg = projEpsg === 'EPSG:4326';

  const layerStyleMap = new Map<string, { aci: number; rgb: number | null }>();
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const lyr = safeDxfLayerName(f.layer);
    if (!layerStyleMap.has(lyr)) {
      layerStyleMap.set(lyr, {
        aci: hexToAciColor(f.color),
        rgb: hexToRgbInt(f.color),
      });
    }
  }

  const headerLines: string[] = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', isDeg ? '0' : '6',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'LAYER', '70', String(Math.max(1, layerStyleMap.size)),
  ];
  if (layerStyleMap.size === 0) {
    headerLines.push('0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS');
  } else {
    for (const [lyr, st] of layerStyleMap.entries()) {
      headerLines.push('0', 'LAYER', '2', lyr, '70', '0', '62', String(st.aci));
      if (st.rgb !== null) headerLines.push('420', String(st.rgb));
      headerLines.push('6', 'CONTINUOUS');
    }
  }
  headerLines.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');

  const parts: BlobPart[] = [headerLines.join('\r\n') + '\r\n'];
  const layerStyleCache = new Map<string, { layer: string; color: number; trueColor: number | null }>();
  let chunkLines: string[] = [];
  const CHUNK = 2500;

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const normHex = normalizeCssColorHex(f.color) || '#06B6D4';
    const cacheKey = `${f.layer}\u0000${normHex}`;
    let st = layerStyleCache.get(cacheKey);
    if (!st) {
      st = {
        layer: safeDxfLayerName(f.layer),
        color: hexToAciColor(normHex),
        trueColor: hexToRgbInt(normHex),
      };
      layerStyleCache.set(cacheKey, st);
    }

    if (f.type === 'point' && f.coords.length >= 1) {
      const [lon, lat, z] = f.coords[0];
      const [x, y] = project([lon, lat]);
      chunkLines.push('0', 'POINT', '8', st.layer, '62', String(st.color));
      if (st.trueColor !== null) chunkLines.push('420', String(st.trueColor));
      chunkLines.push(
        '10', x.toFixed(4), '20', y.toFixed(4), '30', (z || 0).toFixed(3),
        '0', 'TEXT', '8', st.layer, '62', String(st.color)
      );
      if (st.trueColor !== null) chunkLines.push('420', String(st.trueColor));
      chunkLines.push(
        '10', x.toFixed(4), '20', y.toFixed(4), '30', (z || 0).toFixed(3),
        '40', isDeg ? '0.0001' : '2.0',
        '1', f.name.replace(/[\r\n]/g, ' ')
      );
    } else if (f.coords.length >= 2) {
      const isPoly = f.type === 'polygon' && f.coords.length >= 3;
      chunkLines.push('0', 'POLYLINE', '8', st.layer, '62', String(st.color));
      if (st.trueColor !== null) chunkLines.push('420', String(st.trueColor));
      chunkLines.push('66', '1', '70', isPoly ? '9' : '8', '10', '0', '20', '0', '30', '0');
      for (let k = 0; k < f.coords.length; k++) {
        const [lon, lat, z] = f.coords[k];
        const [x, y] = project([lon, lat]);
        chunkLines.push(
          '0', 'VERTEX', '8', st.layer, '70', '32',
          '10', x.toFixed(4), '20', y.toFixed(4), '30', (z || 0).toFixed(3)
        );
      }
      chunkLines.push('0', 'SEQEND');
    }

    if (i > 0 && i % CHUNK === 0) {
      parts.push(chunkLines.join('\r\n') + '\r\n');
      chunkLines = [];
      onProgress?.(Math.round((i / features.length) * 95), 'DXF');
      await yieldToUi();
    }
  }
  if (chunkLines.length > 0) parts.push(chunkLines.join('\r\n') + '\r\n');
  parts.push('0\r\nENDSEC\r\n0\r\nEOF');
  onProgress?.(100, 'DONE');
  return new Blob(parts, { type: 'application/dxf' });
}

export async function exportFeaturesToKmlBlob(
  features: ExportFeature[],
  docTitle = 'GeoSurvey Export',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const byLayer = new Map<string, ExportFeature[]>();
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const lyr = f.layer || 'DEFAULT';
    let arr = byLayer.get(lyr);
    if (!arr) {
      arr = [];
      byLayer.set(lyr, arr);
    }
    arr.push(f);
  }

  const parts: BlobPart[] = [
    `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n<name>${escapeXml(docTitle)}</name>\n`,
  ];
  let processed = 0;
  let batch: string[] = [];
  const CHUNK = 2000;

  for (const [layerName, items] of byLayer.entries()) {
    batch.push(`<Folder>\n<name>${escapeXml(layerName)}</name>\n`);
    for (let idx = 0; idx < items.length; idx++) {
      const f = items[idx];
      const kmlStroke = hexToKmlColor(f.color || '#06B6D4', 'ff');
      const kmlFill = hexToKmlColor(f.color || '#06B6D4', '55');
      let pm = `<Placemark><name>${escapeXml(f.name)}</name>`;
      if (f.notes) pm += `<description>${escapeXml(f.notes)}</description>`;
      pm += `<Style><IconStyle><color>${kmlStroke}</color></IconStyle><LineStyle><color>${kmlStroke}</color><width>2.5</width></LineStyle><PolyStyle><color>${kmlFill}</color></PolyStyle></Style>`;
      if (f.properties && Object.keys(f.properties).length > 0) {
        pm += '<ExtendedData>';
        for (const [k, v] of Object.entries(f.properties)) {
          if (v === null || v === undefined) continue;
          pm += `<Data name="${escapeXml(k)}"><value>${escapeXml(String(v))}</value></Data>`;
        }
        pm += '</ExtendedData>';
      }
      if (f.type === 'point') {
        const [lon, lat, z] = f.coords[0];
        pm += `<Point><altitudeMode>clampToGround</altitudeMode><coordinates>${lon.toFixed(7)},${lat.toFixed(7)},${(z || 0).toFixed(2)}</coordinates></Point>`;
      } else if (f.type === 'line') {
        const coordStr = f.coords.map(([lon, lat, z]) => `${lon.toFixed(7)},${lat.toFixed(7)},${(z || 0).toFixed(2)}`).join(' ');
        pm += `<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>${coordStr}</coordinates></LineString>`;
      } else {
        const ring = [...f.coords];
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first);
        const coordStr = ring.map(([lon, lat, z]) => `${lon.toFixed(7)},${lat.toFixed(7)},${(z || 0).toFixed(2)}`).join(' ');
        pm += `<Polygon><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${coordStr}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
      }
      pm += '</Placemark>\n';
      batch.push(pm);
      processed++;

      if (batch.length >= CHUNK) {
        parts.push(batch.join(''));
        batch = [];
        onProgress?.(Math.round((processed / Math.max(1, features.length)) * 90), 'KML');
        await yieldToUi();
      }
    }
    batch.push('</Folder>\n');
  }
  if (batch.length > 0) parts.push(batch.join(''));
  parts.push('</Document>\n</kml>');
  onProgress?.(100, 'DONE');
  return new Blob(parts, { type: 'application/vnd.google-earth.kml+xml;charset=utf-8' });
}

/**
 * Package KML inside a compressed KMZ archive (`doc.kml`) supporting Arabic UTF-8 names,
 * ground clamping, layer folders, CAD TrueColors, and adaptive compression for huge exports.
 */
export async function exportFeaturesToKmz(
  features: ExportFeature[],
  docTitle = 'GeoSurvey Export',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const kmlBlob = await exportFeaturesToKmlBlob(features, docTitle, (pct, st) =>
    onProgress?.(Math.round(pct * 0.6), st)
  );
  const zip = new JSZip();
  zip.file('doc.kml', kmlBlob);
  const useStore = features.length > 100000;
  const level = features.length > 25000 ? 1 : 6;
  const blob = await zip.generateAsync(
    {
      type: 'blob',
      mimeType: 'application/vnd.google-earth.kmz',
      compression: useStore ? 'STORE' : 'DEFLATE',
      compressionOptions: useStore ? undefined : { level },
    },
    (meta) => onProgress?.(60 + Math.round(meta.percent * 0.4), 'KMZ')
  );
  onProgress?.(100, 'DONE');
  return blob;
}

export async function exportFeaturesToGpxBlob(
  features: ExportFeature[],
  docTitle = 'GeoSurvey Export',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const parts: BlobPart[] = [
    `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="GeoSurvey" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${escapeXml(docTitle)}</name><time>${new Date().toISOString()}</time></metadata>\n`,
  ];
  let batch: string[] = [];
  const CHUNK = 2500;

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    if (f.type === 'point') {
      const [lon, lat, z] = f.coords[0];
      batch.push(
        `<wpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><ele>${(z || 0).toFixed(2)}</ele><name>${escapeXml(f.name)}</name><type>${escapeXml(f.layer)}</type>${f.notes ? `<desc>${escapeXml(f.notes)}</desc>` : ''}</wpt>\n`
      );
    } else {
      const pts = [...f.coords];
      if (f.type === 'polygon' && pts.length >= 3) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) pts.push(first);
      }
      const trkPts = pts
        .map(([lon, lat, z]) => `<trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><ele>${(z || 0).toFixed(2)}</ele></trkpt>`)
        .join('');
      batch.push(`<trk><name>${escapeXml(f.name)}</name><type>${escapeXml(f.layer)}</type><trkseg>${trkPts}</trkseg></trk>\n`);
    }

    if (batch.length >= CHUNK) {
      parts.push(batch.join(''));
      batch = [];
      onProgress?.(Math.round((i / features.length) * 95), 'GPX');
      await yieldToUi();
    }
  }
  if (batch.length > 0) parts.push(batch.join(''));
  parts.push('</gpx>');
  onProgress?.(100, 'DONE');
  return new Blob(parts, { type: 'application/gpx+xml;charset=utf-8' });
}

export async function exportFeaturesToWktCsvBlob(
  features: ExportFeature[],
  targetCrs = 'EPSG:4326',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const projEpsg = targetCrs === 'EPSG:4326' ? 'EPSG:4326' : resolveTargetEpsg(features, targetCrs);
  const project = createProjector('EPSG:4326', projEpsg);
  const prec = projEpsg === 'EPSG:4326' ? 7 : 3;
  const fmt = (c: [number, number, number]) => {
    const [x, y] = project([c[0], c[1]]);
    return `${x.toFixed(prec)} ${y.toFixed(prec)} ${(c[2] || 0).toFixed(2)}`;
  };

  const parts: BlobPart[] = ['\uFEFFwkt,name,layer,type,crs,notes\r\n'];
  let batch: string[] = [];
  const CHUNK = 3000;

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    let wkt = '';
    if (f.type === 'point') {
      wkt = `POINT Z (${fmt(f.coords[0])})`;
    } else if (f.type === 'line') {
      wkt = `LINESTRING Z (${f.coords.map(fmt).join(', ')})`;
    } else {
      const ring = [...f.coords];
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first);
      wkt = `POLYGON Z ((${ring.map(fmt).join(', ')}))`;
    }
    batch.push(
      `"${wkt}","${f.name.replace(/"/g, '""')}","${f.layer.replace(/"/g, '""')}",${f.type},${projEpsg},"${(f.notes || '').replace(/"/g, '""')}"\r\n`
    );

    if (batch.length >= CHUNK) {
      parts.push(batch.join(''));
      batch = [];
      onProgress?.(Math.round((i / features.length) * 95), 'WKT');
      await yieldToUi();
    }
  }
  if (batch.length > 0) parts.push(batch.join(''));
  onProgress?.(100, 'DONE');
  return new Blob(parts, { type: 'text/csv;charset=utf-8' });
}

export async function exportFeaturesToSurveyCsvBlob(
  features: ExportFeature[],
  regionalCrs = 'auto-utm',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const parts: BlobPart[] = [
    '\uFEFFfeature_name,type,layer,vertex_index,lat_dd,lon_dd,dms,elevation_m,utm_zone,utm_easting_m,utm_northing_m,mgrs,regional_crs,regional_easting_m,regional_northing_m,notes\r\n',
  ];
  let batch: string[] = [];
  const CHUNK = 1500;

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const safeName = f.name.replace(/"/g, '""');
    const safeLayer = f.layer.replace(/"/g, '""');
    const safeNotes = (f.notes || '').replace(/"/g, '""');
    for (let idx = 0; idx < f.coords.length; idx++) {
      const [lon, lat, elev] = f.coords[idx];
      const m = convertToMultiFormatCoords(lat, lon, elev || 0, regionalCrs);
      batch.push(
        `"${safeName}",${f.type},"${safeLayer}",${idx + 1},${lat.toFixed(7)},${lon.toFixed(7)},"${m.dms}",${(elev || 0).toFixed(2)},${m.utmZone.replace(/\s+/g, '_')},${m.utmEasting.toFixed(2)},${m.utmNorthing.toFixed(2)},"${m.mgrs}",${m.regionalCrs || ''},${m.regionalEasting?.toFixed(2) ?? ''},${m.regionalNorthing?.toFixed(2) ?? ''},"${safeNotes}"\r\n`
      );
    }

    if (batch.length >= CHUNK) {
      parts.push(batch.join(''));
      batch = [];
      onProgress?.(Math.round((i / features.length) * 95), 'CSV');
      await yieldToUi();
    }
  }
  if (batch.length > 0) parts.push(batch.join(''));
  onProgress?.(100, 'DONE');
  return new Blob(parts, { type: 'text/csv;charset=utf-8' });
}

export async function exportFeaturesToPnezdBlob(
  features: ExportFeature[],
  targetCrs = 'auto-utm',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const projEpsg = resolveTargetEpsg(features, targetCrs);
  const project = createProjector('EPSG:4326', projEpsg);
  const parts: BlobPart[] = [];
  let batch: string[] = [];
  let ptNum = 1;
  const CHUNK = 3000;

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const cleanName = f.name.replace(/[,\r\n]/g, ' ');
    const lyr = safeLayerName(f.layer);
    for (let idx = 0; idx < f.coords.length; idx++) {
      const [lon, lat, z] = f.coords[idx];
      const [easting, northing] = project([lon, lat]);
      const desc = f.type === 'point' ? `${lyr}_${cleanName}` : `${lyr}_${cleanName}_V${idx + 1}`;
      batch.push(`${ptNum},${northing.toFixed(3)},${easting.toFixed(3)},${(z || 0).toFixed(3)},${desc}\r\n`);
      ptNum++;
    }

    if (batch.length >= CHUNK) {
      parts.push(batch.join(''));
      batch = [];
      onProgress?.(Math.round((i / features.length) * 95), 'PNEZD');
      await yieldToUi();
    }
  }
  if (batch.length > 0) parts.push(batch.join(''));
  onProgress?.(100, 'DONE');
  return new Blob(parts, { type: 'text/plain;charset=utf-8' });
}

export function exportFeaturesToGpx(features: ExportFeature[], docTitle = 'GeoSurvey Export'): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="GeoSurvey" xmlns="http://www.topografix.com/GPX/1/1">`,
    `<metadata><name>${escapeXml(docTitle)}</name><time>${new Date().toISOString()}</time></metadata>`,
  ];

  for (const f of features) {
    if (f.type === 'point') {
      const [lon, lat, z] = f.coords[0];
      lines.push(
        `<wpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}">`,
        `<ele>${(z || 0).toFixed(2)}</ele>`,
        `<name>${escapeXml(f.name)}</name>`,
        `<type>${escapeXml(f.layer)}</type>`,
        f.notes ? `<desc>${escapeXml(f.notes)}</desc>` : '',
        '</wpt>'
      );
    } else {
      const pts = [...f.coords];
      if (f.type === 'polygon' && pts.length >= 3) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) pts.push(first);
      }
      lines.push(
        '<trk>',
        `<name>${escapeXml(f.name)}</name>`,
        `<type>${escapeXml(f.layer)}</type>`,
        '<trkseg>',
        ...pts.map(
          ([lon, lat, z]) =>
            `<trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><ele>${(z || 0).toFixed(2)}</ele></trkpt>`
        ),
        '</trkseg>',
        '</trk>'
      );
    }
  }

  lines.push('</gpx>');
  return lines.filter(Boolean).join('\n');
}

export function exportFeaturesToWktCsv(features: ExportFeature[], targetCrs = 'EPSG:4326'): string {
  const projEpsg = targetCrs === 'EPSG:4326' ? 'EPSG:4326' : resolveTargetEpsg(features, targetCrs);
  const project = createProjector('EPSG:4326', projEpsg);
  const rows: string[] = [`wkt,name,layer,type,crs,notes`];

  for (const f of features) {
    const fmt = (c: [number, number, number]) => {
      const [x, y] = project([c[0], c[1]]);
      const prec = projEpsg === 'EPSG:4326' ? 7 : 3;
      return `${x.toFixed(prec)} ${y.toFixed(prec)} ${(c[2] || 0).toFixed(2)}`;
    };

    let wkt = '';
    if (f.type === 'point') {
      wkt = `POINT Z (${fmt(f.coords[0])})`;
    } else if (f.type === 'line') {
      wkt = `LINESTRING Z (${f.coords.map(fmt).join(', ')})`;
    } else {
      const ring = [...f.coords];
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first && last && (first[0] !== last[0] || first[1] !== last[1])) ring.push(first);
      wkt = `POLYGON Z ((${ring.map(fmt).join(', ')}))`;
    }

    rows.push(
      [
        `"${wkt}"`,
        `"${f.name.replace(/"/g, '""')}"`,
        `"${f.layer.replace(/"/g, '""')}"`,
        f.type,
        projEpsg,
        `"${(f.notes || '').replace(/"/g, '""')}"`,
      ].join(',')
    );
  }
  return '\uFEFF' + rows.join('\r\n');
}

export function exportFeaturesToSurveyCsv(features: ExportFeature[], regionalCrs = 'auto-utm'): string {
  const rows: string[] = [
    'feature_name,type,layer,vertex_index,lat_dd,lon_dd,dms,elevation_m,utm_zone,utm_easting_m,utm_northing_m,mgrs,regional_crs,regional_easting_m,regional_northing_m,notes',
  ];
  for (const f of features) {
    f.coords.forEach(([lon, lat, elev], idx) => {
      const m = convertToMultiFormatCoords(lat, lon, elev || 0, regionalCrs);
      rows.push(
        [
          `"${f.name.replace(/"/g, '""')}"`,
          f.type,
          `"${f.layer.replace(/"/g, '""')}"`,
          idx + 1,
          lat.toFixed(7),
          lon.toFixed(7),
          `"${m.dms}"`,
          (elev || 0).toFixed(2),
          m.utmZone.replace(/\s+/g, '_'),
          m.utmEasting.toFixed(2),
          m.utmNorthing.toFixed(2),
          `"${m.mgrs}"`,
          m.regionalCrs || '',
          m.regionalEasting?.toFixed(2) ?? '',
          m.regionalNorthing?.toFixed(2) ?? '',
          `"${(f.notes || '').replace(/"/g, '""')}"`,
        ].join(',')
      );
    });
  }
  return '\uFEFF' + rows.join('\r\n');
}

/**
 * Universal Total Station / Trimble / Leica PNEZD engineering text file:
 * PointNumber, Northing, Easting, Elevation, Description (in UTM or selected regional CRS).
 */
export function exportFeaturesToPnezd(features: ExportFeature[], targetCrs = 'auto-utm'): string {
  const projEpsg = resolveTargetEpsg(features, targetCrs);
  const project = createProjector('EPSG:4326', projEpsg);
  const lines: string[] = [];
  let ptNum = 1;
  for (const f of features) {
    f.coords.forEach(([lon, lat, z], idx) => {
      const [easting, northing] = project([lon, lat]);
      const desc =
        f.type === 'point'
          ? `${safeLayerName(f.layer)}_${f.name.replace(/[,\r\n]/g, ' ')}`
          : `${safeLayerName(f.layer)}_${f.name.replace(/[,\r\n]/g, ' ')}_V${idx + 1}`;
      lines.push(
        `${ptNum},${northing.toFixed(3)},${easting.toFixed(3)},${(z || 0).toFixed(3)},${desc}`
      );
      ptNum++;
    });
  }
  return lines.join('\r\n');
}

// ---------- Real Binary Esri Shapefile (.zip: .shp + .shx + .dbf + .prj) ----------

function writeShpHeader(
  view: DataView,
  byteLength: number,
  shapeType: number,
  bbox: [number, number, number, number]
): void {
  view.setInt32(0, 9994, false); // Big-endian file code
  view.setInt32(24, byteLength / 2, false); // File length in 16-bit words
  view.setInt32(28, 1000, true); // Version little-endian
  view.setInt32(32, shapeType, true);
  view.setFloat64(36, bbox[0], true); // Xmin
  view.setFloat64(44, bbox[1], true); // Ymin
  view.setFloat64(52, bbox[2], true); // Xmax
  view.setFloat64(60, bbox[3], true); // Ymax
}

async function buildDbfBufferAsync(items: ExportFeature[]): Promise<Uint8Array> {
  const numRecords = items.length;
  const fields: Array<{ name: string; len: number }> = [
    { name: 'NAME', len: 48 },
    { name: 'LAYER', len: 32 },
    { name: 'ELEV_M', len: 12 },
  ];
  const recordLen = 1 + fields.reduce((s, f) => s + f.len, 0);
  const headerLen = 32 + fields.length * 32 + 1;
  const totalLen = headerLen + numRecords * recordLen + 1;
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);
  const enc = new TextEncoder();

  buf[0] = 3; // dBase III
  const now = new Date();
  buf[1] = now.getFullYear() - 1900;
  buf[2] = now.getMonth() + 1;
  buf[3] = now.getDate();
  view.setUint32(4, numRecords, true);
  view.setUint16(8, headerLen, true);
  view.setUint16(10, recordLen, true);

  let off = 32;
  for (const field of fields) {
    const nb = enc.encode(field.name);
    buf.set(nb.slice(0, 10), off);
    buf[off + 11] = 'C'.charCodeAt(0);
    buf[off + 16] = field.len;
    off += 32;
  }
  buf[off] = 0x0d;
  off++;

  const writeStr = (str: string, maxLen: number) => {
    let used = 0;
    for (const ch of str || '') {
      const chBytes = enc.encode(ch);
      if (used + chBytes.length > maxLen) break;
      buf.set(chBytes, off + used);
      used += chBytes.length;
    }
    for (let p = used; p < maxLen; p++) buf[off + p] = 0x20;
    off += maxLen;
  };

  for (let i = 0; i < numRecords; i++) {
    const f = items[i];
    buf[off] = 0x20;
    off++;
    writeStr(f.name, 48);
    writeStr(f.layer, 32);
    writeStr((f.coords[0]?.[2] ?? 0).toFixed(2), 12);
    if (i > 0 && i % 15000 === 0) await yieldToUi();
  }
  buf[off] = 0x1a;
  return buf;
}

/**
 * Single-allocation binary Shapefile builder (no per-record Uint8Array churn) supporting >200k records smoothly.
 */
async function buildShpLayerFilesAsync(
  items: ExportFeature[],
  shapeType: 1 | 3 | 5
): Promise<{ shp: Uint8Array; shx: Uint8Array; dbf: Uint8Array }> {
  const bbox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  let totalRecordBytes = 0;

  // Pass 1: compute exact byte length so we allocate ONE contiguous .shp buffer
  const closedFlags: boolean[] = shapeType === 5 ? new Array(items.length).fill(false) : [];
  for (let i = 0; i < items.length; i++) {
    const f = items[i];
    if (shapeType === 1) {
      totalRecordBytes += 8 + 20;
    } else {
      let nPts = f.coords.length;
      if (shapeType === 5) {
        const first = f.coords[0];
        const last = f.coords[nPts - 1];
        if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
          nPts++;
          closedFlags[i] = true;
        }
      }
      totalRecordBytes += 8 + (48 + nPts * 16);
    }
  }

  const shpLen = 100 + totalRecordBytes;
  const shxLen = 100 + items.length * 8;
  const shp = new Uint8Array(shpLen);
  const shx = new Uint8Array(shxLen);
  const shpView = new DataView(shp.buffer);
  const shxView = new DataView(shx.buffer);

  let shpOff = 100;
  let shxOff = 100;

  for (let i = 0; i < items.length; i++) {
    const f = items[i];
    if (shapeType === 1) {
      const lon = f.coords[0][0];
      const lat = f.coords[0][1];
      if (lon < bbox[0]) bbox[0] = lon;
      if (lat < bbox[1]) bbox[1] = lat;
      if (lon > bbox[2]) bbox[2] = lon;
      if (lat > bbox[3]) bbox[3] = lat;
      shpView.setInt32(shpOff, i + 1, false);
      shpView.setInt32(shpOff + 4, 10, false); // 20 / 2 words
      shpView.setInt32(shpOff + 8, 1, true);
      shpView.setFloat64(shpOff + 12, lon, true);
      shpView.setFloat64(shpOff + 20, lat, true);
      shxView.setInt32(shxOff, shpOff / 2, false);
      shxView.setInt32(shxOff + 4, 10, false);
      shpOff += 28;
      shxOff += 8;
    } else {
      const extraClose = shapeType === 5 && closedFlags[i];
      const nPts = f.coords.length + (extraClose ? 1 : 0);
      const byteSize = 48 + nPts * 16;
      let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
      for (let k = 0; k < f.coords.length; k++) {
        const x = f.coords[k][0];
        const y = f.coords[k][1];
        if (x < xmin) xmin = x;
        if (y < ymin) ymin = y;
        if (x > xmax) xmax = x;
        if (y > ymax) ymax = y;
      }
      if (xmin < bbox[0]) bbox[0] = xmin;
      if (ymin < bbox[1]) bbox[1] = ymin;
      if (xmax > bbox[2]) bbox[2] = xmax;
      if (ymax > bbox[3]) bbox[3] = ymax;

      shpView.setInt32(shpOff, i + 1, false);
      shpView.setInt32(shpOff + 4, byteSize / 2, false);
      shpView.setInt32(shpOff + 8, shapeType, true);
      shpView.setFloat64(shpOff + 12, xmin, true);
      shpView.setFloat64(shpOff + 20, ymin, true);
      shpView.setFloat64(shpOff + 28, xmax, true);
      shpView.setFloat64(shpOff + 36, ymax, true);
      shpView.setInt32(shpOff + 44, 1, true);
      shpView.setInt32(shpOff + 48, nPts, true);
      shpView.setInt32(shpOff + 52, 0, true);
      let po = shpOff + 56;
      for (let k = 0; k < f.coords.length; k++) {
        shpView.setFloat64(po, f.coords[k][0], true);
        shpView.setFloat64(po + 8, f.coords[k][1], true);
        po += 16;
      }
      if (extraClose) {
        shpView.setFloat64(po, f.coords[0][0], true);
        shpView.setFloat64(po + 8, f.coords[0][1], true);
      }
      shxView.setInt32(shxOff, shpOff / 2, false);
      shxView.setInt32(shxOff + 4, byteSize / 2, false);
      shpOff += 8 + byteSize;
      shxOff += 8;
    }

    if (i > 0 && i % 15000 === 0) await yieldToUi();
  }

  if (!Number.isFinite(bbox[0])) {
    bbox[0] = bbox[1] = bbox[2] = bbox[3] = 0;
  }

  writeShpHeader(shpView, shpLen, shapeType, bbox);
  writeShpHeader(shxView, shxLen, shapeType, bbox);

  return { shp, shx, dbf: await buildDbfBufferAsync(items) };
}

export async function exportFeaturesToShapefileZip(
  features: ExportFeature[],
  baseName = 'geosurvey_export',
  onProgress?: ExportProgressCallback
): Promise<Blob> {
  const zip = new JSZip();
  const safeBase = safeLayerName(baseName);
  const points = features.filter((f) => f.type === 'point' && f.coords.length >= 1);
  const lines = features.filter((f) => f.type === 'line' && f.coords.length >= 2);
  const polys = features.filter((f) => f.type === 'polygon' && f.coords.length >= 3);

  const addGroup = async (suffix: string, items: ExportFeature[], shapeType: 1 | 3 | 5, pct: number) => {
    if (items.length === 0) return;
    onProgress?.(pct, 'SHP');
    const { shp, shx, dbf } = await buildShpLayerFilesAsync(items, shapeType);
    const stem = `${safeBase}_${suffix}`;
    zip.file(`${stem}.shp`, shp);
    zip.file(`${stem}.shx`, shx);
    zip.file(`${stem}.dbf`, dbf);
    zip.file(`${stem}.prj`, WGS84_PRJ);
    zip.file(`${stem}.cpg`, 'UTF-8');
  };

  await addGroup('points', points, 1, 15);
  await addGroup('lines', lines, 3, 35);
  await addGroup('polygons', polys, 5, 55);

  const useStore = features.length > 100000;
  const level = features.length > 25000 ? 1 : 6;
  const blob = await zip.generateAsync(
    {
      type: 'blob',
      compression: useStore ? 'STORE' : 'DEFLATE',
      compressionOptions: useStore ? undefined : { level },
    },
    (meta) => onProgress?.(60 + Math.round(meta.percent * 0.4), 'ZIP')
  );
  onProgress?.(100, 'DONE');
  return blob;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function transferBlobToAndroidBridge(
  bridge: GeoSurveyNativeBridgeApi,
  blob: Blob,
  filename: string,
  mimeType: string,
  shareInstead: boolean
): Promise<{ ok: boolean; path?: string; error?: string }> {
  const token = bridge.beginFileSave!(filename, mimeType);
  if (!token) {
    return { ok: false, error: 'Failed to open Android export buffer.' };
  }
  try {
    // 192 KB raw chunks (multiple of 3 bytes so Base64 has zero internal padding!)
    const CHUNK_SIZE = 192 * 1024;
    const total = blob.size;
    let chunkIdx = 0;
    for (let offset = 0; offset < total; offset += CHUNK_SIZE) {
      const part = blob.slice(offset, Math.min(offset + CHUNK_SIZE, total));
      const buf = new Uint8Array(await part.arrayBuffer());
      const b64 = bytesToBase64(buf);
      const ok = bridge.appendFileChunk!(token, b64);
      if (!ok) {
        bridge.abortFileSave?.(token);
        return { ok: false, error: 'Failed to stream export chunk to Android storage.' };
      }
      chunkIdx++;
      if (chunkIdx % 4 === 0) await yieldToUi();
    }
    const rawResp = bridge.commitFileSave!(token, shareInstead);
    try {
      const parsed = JSON.parse(rawResp) as { ok?: boolean; path?: string; error?: string };
      return { ok: Boolean(parsed.ok), path: parsed.path, error: parsed.error };
    } catch {
      return { ok: true, path: filename };
    }
  } catch (err) {
    bridge.abortFileSave?.(token);
    return { ok: false, error: err instanceof Error ? err.message : 'Android export bridge error.' };
  }
}

export async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  // 1. Modern Clipboard API
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to native bridge / execCommand
    }
  }
  // 2. Android WebView Native ClipboardManager
  const bridge = getAndroidNativeBridge();
  if (bridge && typeof bridge.copyText === 'function') {
    try {
      if (bridge.copyText(text)) return true;
    } catch {
      // Fall through to textarea copy
    }
  }
  // 3. Legacy textarea fallback (works in restricted WebViews & iframes)
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

export async function shareExportedFile(
  result: ExportDeliveryResult
): Promise<'shared' | 'unsupported' | 'cancelled'> {
  const bridge = getAndroidNativeBridge();
  if (bridge) {
    const res = await transferBlobToAndroidBridge(bridge, result.blob, result.filename, result.mimeType, true);
    return res.ok ? 'shared' : 'unsupported';
  }
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof File !== 'function') {
    return 'unsupported';
  }
  try {
    const file = new File([result.blob], result.filename, { type: result.mimeType });
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return 'unsupported';
    }
    await navigator.share({
      title: result.filename,
      files: [file],
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
    return 'unsupported';
  }
}

export function triggerBlobDownloadSafe(blob: Blob, filename: string): { url: string; triggered: boolean } {
  const url = URL.createObjectURL(blob);
  let triggered = false;
  if (typeof document !== 'undefined') {
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      triggered = true;
      setTimeout(() => {
        try {
          if (a.parentNode) a.parentNode.removeChild(a);
        } catch {
          // ignore
        }
      }, 3000);
    } catch {
      triggered = false;
    }
  }
  // Keep Blob URL alive long enough for Android/mobile Chrome download managers & manual retry button
  setTimeout(() => URL.revokeObjectURL(url), 180000);
  return { url, triggered };
}

function triggerDataUriDownloadFallback(blob: Blob, filename: string, mimeType: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || blob.size > 1.8 * 1024 * 1024) {
      resolve(false);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const resultStr = typeof reader.result === 'string' ? reader.result : '';
        if (!resultStr) {
          resolve(false);
          return;
        }
        const a = document.createElement('a');
        a.href = resultStr.startsWith('data:') ? resultStr : `data:${mimeType};base64,${resultStr}`;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try {
            if (a.parentNode) a.parentNode.removeChild(a);
          } catch {
            // ignore
          }
        }, 2500);
        resolve(true);
      } catch {
        resolve(false);
      }
    };
    reader.onerror = () => resolve(false);
    reader.readAsDataURL(blob);
  });
}

export async function saveExportedFile(result: ExportDeliveryResult): Promise<ExportSaveOutcome> {
  // 1. Capacitor Android APK native MediaStore.Downloads bridge
  const bridge = getAndroidNativeBridge();
  if (bridge) {
    const res = await transferBlobToAndroidBridge(bridge, result.blob, result.filename, result.mimeType, false);
    if (res.ok) {
      return {
        ok: true,
        method: 'android-native',
        location: res.path || `Downloads/GeoSurvey/${result.filename}`,
      };
    }
    return { ok: false, method: 'error', error: res.error || 'Android native save failed.' };
  }

  // 2. Desktop File System Access API (Save As dialog — gives confirmed save outside cross-origin iframes)
  if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
    const isCrossOriginFrame = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();
    if (!isCrossOriginFrame) {
      try {
        const extMatch = result.filename.match(/(\.[a-z0-9]+)$/i);
        const ext = extMatch ? extMatch[1].toLowerCase() : '.txt';
        const picker = (window as unknown as {
          showSaveFilePicker: (opts: {
            suggestedName: string;
            types?: Array<{ description: string; accept: Record<string, string[]> }>;
          }) => Promise<{
            createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
          }>;
        }).showSaveFilePicker;
        const cleanMime = result.mimeType.split(';')[0].trim() || 'application/octet-stream';
        const handle = await picker({
          suggestedName: result.filename,
          types: [{ description: result.format.toUpperCase(), accept: { [cleanMime]: [ext] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(result.blob);
        await writable.close();
        return { ok: true, method: 'file-picker', location: result.filename };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return { ok: false, method: 'cancelled' };
        }
        // Any other error (SecurityError/NotAllowedError) falls through to Blob download
      }
    }
  }

  // 3. Fresh synchronous Blob URL download inside user click gesture
  const { triggered } = triggerBlobDownloadSafe(result.blob, result.filename);
  if (triggered) {
    return { ok: true, method: 'browser-download', location: result.filename };
  }

  // 4. Data URI fallback for small files when Blob URL download throws
  const dataOk = await triggerDataUriDownloadFallback(result.blob, result.filename, result.mimeType);
  if (dataOk) {
    return { ok: true, method: 'data-uri', location: result.filename };
  }

  return { ok: false, method: 'error', error: 'Browser blocked direct download. Use Share or Copy.' };
}

export async function downloadExportedFeatures(
  features: ExportFeature[],
  format: ExportFormatId,
  baseName: string,
  regionalCrs = 'auto-utm',
  onProgress?: ExportProgressCallback
): Promise<ExportDeliveryResult | null> {
  if (features.length === 0) return null;
  const stem = safeLayerName(baseName);
  const stamp = new Date().toISOString().slice(0, 10);
  const prefix = `${stem}-${stamp}`;

  let filename = `${prefix}.geojson`;
  let mimeType = 'application/geo+json;charset=utf-8';
  let textContent: string | undefined;
  let blob: Blob;

  if (format === 'geojson') {
    filename = `${prefix}.geojson`;
    mimeType = 'application/geo+json;charset=utf-8';
    blob = await exportFeaturesToGeoJsonBlob(features, baseName, onProgress);
  } else if (format === 'dxf') {
    filename = `${prefix}.dxf`;
    mimeType = 'application/dxf';
    blob = await exportFeaturesToDxfBlob(features, regionalCrs, onProgress);
  } else if (format === 'kml') {
    filename = `${prefix}.kml`;
    mimeType = 'application/vnd.google-earth.kml+xml;charset=utf-8';
    blob = await exportFeaturesToKmlBlob(features, baseName, onProgress);
  } else if (format === 'kmz') {
    filename = `${prefix}.kmz`;
    mimeType = 'application/vnd.google-earth.kmz';
    blob = await exportFeaturesToKmz(features, baseName, onProgress);
  } else if (format === 'gpx') {
    filename = `${prefix}.gpx`;
    mimeType = 'application/gpx+xml;charset=utf-8';
    blob = await exportFeaturesToGpxBlob(features, baseName, onProgress);
  } else if (format === 'wkt') {
    filename = `${prefix}.wkt.csv`;
    mimeType = 'text/csv;charset=utf-8';
    blob = await exportFeaturesToWktCsvBlob(features, regionalCrs, onProgress);
  } else if (format === 'csv') {
    filename = `${prefix}.csv`;
    mimeType = 'text/csv;charset=utf-8';
    blob = await exportFeaturesToSurveyCsvBlob(features, regionalCrs, onProgress);
  } else if (format === 'pnezd') {
    filename = `${prefix}.pnezd.txt`;
    mimeType = 'text/plain;charset=utf-8';
    blob = await exportFeaturesToPnezdBlob(features, regionalCrs, onProgress);
  } else {
    filename = `${prefix}-shp.zip`;
    mimeType = 'application/zip';
    blob = await exportFeaturesToShapefileZip(features, baseName, onProgress);
  }

  // Only materialize copyable preview text for small text exports (<= 500 KB) so huge exports never spike RAM
  if (
    format !== 'kmz' &&
    format !== 'shapefile' &&
    blob.size <= 500000
  ) {
    try {
      textContent = await blob.text();
    } catch {
      textContent = undefined;
    }
  }

  const androidNative = isAndroidNativeExportAvailable();
  let url = '';
  let triggered = false;
  let savedLocation: string | undefined;

  if (androidNative) {
    const bridge = getAndroidNativeBridge()!;
    const nativeRes = await transferBlobToAndroidBridge(bridge, blob, filename, mimeType, false);
    if (nativeRes.ok) {
      triggered = true;
      savedLocation = nativeRes.path || `Downloads/GeoSurvey/${filename}`;
    }
    url = URL.createObjectURL(blob);
    setTimeout(() => URL.revokeObjectURL(url), 180000);
  } else {
    const dl = triggerBlobDownloadSafe(blob, filename);
    url = dl.url;
    triggered = dl.triggered;
  }

  const canFileShare =
    androidNative ||
    (typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof File === 'function' &&
      (typeof navigator.canShare !== 'function' ||
        (() => {
          try {
            return navigator.canShare({ files: [new File([blob], filename, { type: mimeType })] });
          } catch {
            return false;
          }
        })()));

  return {
    filename,
    mimeType,
    format,
    featureCount: features.length,
    sizeBytes: blob.size,
    url,
    blob,
    textContent: textContent && textContent.length <= 500000 ? textContent : undefined,
    isNativeShareSupported: Boolean(canFileShare),
    isAndroidNative: androidNative,
    triggeredAutoDownload: triggered,
    savedLocation,
  };
}

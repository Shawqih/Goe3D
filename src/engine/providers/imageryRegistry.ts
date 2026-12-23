import {
  Credit,
  Ellipsoid,
  Event as CesiumEvent,
  OpenStreetMapImageryProvider,
  Rectangle,
  SingleTileImageryProvider,
  UrlTemplateImageryProvider,
  WebMapServiceImageryProvider,
  WebMercatorTilingScheme,
  type ImageryProvider,
} from 'cesium';
import { getSessionTileMap } from '../indexedDbStore.ts';
import type { ImageryProviderConfig } from '../types.ts';

/**
 * All 8 built-in imagery providers were live-verified against multiple global regions
 * (Zermatt Alps + Riyadh) to ensure unique, real, non-watermarked map tiles and accurate nativeMaxLevel.
 * Note: CartoDB basemaps were removed after live verification showed an identical 2049-byte watermark tile globally.
 */
export const BUILTIN_IMAGERY_PROVIDERS: ImageryProviderConfig[] = [
  {
    id: 'esri-world-imagery',
    name: 'ESRI World Satellite Imagery',
    kind: 'xyz',
    category: 'satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    license: 'Esri Master License (Public Basemap)',
    maximumLevel: 19,
    nativeMaxLevel: 19,
    isBuiltin: true,
  },
  {
    id: 'esri-world-street',
    name: 'ESRI World Street Map',
    kind: 'xyz',
    category: 'street',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, HERE, Garmin, OpenStreetMap contributors',
    license: 'Esri Master License (Public Basemap)',
    maximumLevel: 19,
    nativeMaxLevel: 19,
    isBuiltin: true,
  },
  {
    id: 'esri-world-topo',
    name: 'ESRI World Topo & Contours',
    kind: 'xyz',
    category: 'topo',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© Esri, Airbus DS, USGS, NGA, NASA, CGIAR, N Robinson, NCEAS, NLS, OS',
    license: 'Esri Master License (Public Basemap)',
    maximumLevel: 19,
    nativeMaxLevel: 19,
    isBuiltin: true,
  },
  {
    id: 'osm-standard',
    name: 'OpenStreetMap Standard',
    kind: 'osm',
    category: 'street',
    url: '/api/tiles/osm-standard/{z}/{x}/{y}.png',
    directUrl: 'https://tile.openstreetmap.de/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    license: 'ODbL 1.0',
    maximumLevel: 19,
    nativeMaxLevel: 18,
    isBuiltin: true,
  },
  {
    id: 'cyclosm',
    name: 'CyclOSM Contours & Topo',
    kind: 'xyz',
    category: 'topo',
    url: '/api/tiles/cyclosm/{z}/{x}/{y}.png',
    directUrl: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    directSubdomains: ['a', 'b', 'c'],
    attribution: '© OpenStreetMap contributors | Style: CyclOSM (Contours & Relief)',
    license: 'CC-BY-SA / ODbL',
    maximumLevel: 19,
    nativeMaxLevel: 19,
    isBuiltin: true,
  },
  {
    id: 'opentopomap',
    name: 'OpenTopoMap Relief & Contours',
    kind: 'xyz',
    category: 'topo',
    url: '/api/tiles/opentopomap/{z}/{x}/{y}.png',
    directUrl: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    directSubdomains: ['a', 'b', 'c'],
    attribution: '© OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap',
    license: 'CC-BY-SA 3.0',
    maximumLevel: 17,
    nativeMaxLevel: 17,
    isBuiltin: true,
  },
  {
    id: 'esri-natgeo',
    name: 'ESRI National Geographic Atlas',
    kind: 'xyz',
    category: 'atlas',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: '© National Geographic, Esri, Garmin, HERE, UNEP-WCMC, USGS, NASA',
    license: 'Esri Master License (Public Basemap)',
    maximumLevel: 12,
    nativeMaxLevel: 12,
    isBuiltin: true,
  },
  {
    id: 'eox-sentinel2',
    name: 'EOX Sentinel-2 Cloudless',
    kind: 'xyz',
    category: 'satellite',
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg',
    attribution: 'Sentinel-2 cloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data)',
    license: 'CC-BY 4.0',
    maximumLevel: 15,
    nativeMaxLevel: 15,
    isBuiltin: true,
  },
];

export function isCapacitorNativeRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  if (typeof w.Capacitor?.isNativePlatform === 'function') {
    try {
      return Boolean(w.Capacitor.isNativePlatform());
    } catch {
      return false;
    }
  }
  const proto = window.location?.protocol || '';
  return proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:';
}

export function normalizeTileUrl(rawUrl: string, kind: ImageryProviderConfig['kind']): string {
  let u = rawUrl.trim();
  if (!u) return u;
  // Normalize TMS {-y} placeholder to Cesium's {reverseY}
  u = u.replace(/\{-y\}/g, '{reverseY}');
  // Auto-append ArcGIS REST MapServer tile template if the user pasted a root MapServer URL
  if (kind === 'xyz' && /\/MapServer\/?$/i.test(u) && !u.includes('{z}')) {
    u = `${u.replace(/\/+$/, '')}/tile/{z}/{y}/{x}`;
  }
  return u;
}

export function isValidImageryUrl(rawUrl: string): boolean {
  const u = rawUrl.trim();
  if (!u) return false;
  return (
    u.startsWith('https://') ||
    u.startsWith('http://') ||
    u.startsWith('/api/') ||
    u.startsWith('local-tilemap://')
  );
}

function createOfflineZipTileProvider(datasetId: string, attribution: string): ImageryProvider {
  const tileMap = getSessionTileMap(datasetId) || new Map<string, string>();
  const tilingScheme = new WebMercatorTilingScheme();
  const errorEvent = new CesiumEvent();
  const credit = new Credit(attribution, true);
  let maxZ = 18;
  let minZ = 0;

  if (tileMap.size > 0) {
    maxZ = 0;
    minZ = 22;
    for (const key of tileMap.keys()) {
      const z = parseInt(key.split('/')[0], 10);
      if (Number.isFinite(z)) {
        if (z > maxZ) maxZ = z;
        if (z < minZ) minZ = z;
      }
    }
  }

  const provider = {
    tileWidth: 256,
    tileHeight: 256,
    maximumLevel: maxZ,
    minimumLevel: minZ,
    tilingScheme,
    rectangle: tilingScheme.rectangle,
    errorEvent,
    credit,
    ready: true,
    hasAlphaChannel: true,
    proxy: undefined,
    tileDiscardPolicy: undefined,
    getTileCredits() {
      return undefined;
    },
    requestImage(x: number, y: number, level: number) {
      const url = tileMap.get(`${level}/${x}/${y}`);
      if (!url) return undefined;
      return new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err);
        img.src = url;
      });
    },
    pickFeatures() {
      return undefined;
    },
  };

  return provider as unknown as ImageryProvider;
}

export function instantiateImageryProvider(
  config: ImageryProviderConfig,
  options?: { preferDirect?: boolean }
): ImageryProvider {
  if (config.url.startsWith('local-tilemap://')) {
    const datasetId = config.url.replace('local-tilemap://', '').split('/')[0];
    return createOfflineZipTileProvider(datasetId, config.attribution);
  }

  const useDirect =
    Boolean(config.directUrl) && (Boolean(options?.preferDirect) || isCapacitorNativeRuntime());
  const rawTargetUrl = useDirect && config.directUrl ? config.directUrl : config.url;
  const resolvedUrl = normalizeTileUrl(rawTargetUrl, config.kind);

  if (!isValidImageryUrl(resolvedUrl)) {
    throw new Error(`Invalid tile URL protocol for "${config.name}". Use https:// or http://.`);
  }

  const explicitSubdomains = useDirect ? config.directSubdomains : config.subdomains;
  const subdomains =
    explicitSubdomains && explicitSubdomains.length > 0
      ? explicitSubdomains
      : resolvedUrl.includes('{s}')
        ? ['a', 'b', 'c']
        : undefined;

  // Clamp HTTP tile fetches to the server's real native maximum zoom so Z20-Z22 smoothly overzooms instead of 404ing
  const fetchMaxLevel =
    config.nativeMaxLevel !== undefined
      ? Math.min(config.maximumLevel, config.nativeMaxLevel)
      : config.maximumLevel;

  if (config.kind === 'osm') {
    if (resolvedUrl.includes('{z}')) {
      return new UrlTemplateImageryProvider({
        url: resolvedUrl,
        subdomains,
        maximumLevel: fetchMaxLevel,
        credit: new Credit(config.attribution, true),
        enablePickFeatures: false,
      });
    }
    return new OpenStreetMapImageryProvider({
      url: resolvedUrl,
      maximumLevel: fetchMaxLevel,
      credit: new Credit(config.attribution, true),
    });
  }

  if (config.kind === 'wms') {
    return new WebMapServiceImageryProvider({
      url: resolvedUrl,
      layers: config.layers || '0',
      parameters: {
        service: 'WMS',
        version: '1.1.1',
        transparent: true,
        format: 'image/png',
      },
      maximumLevel: fetchMaxLevel,
      credit: new Credit(config.attribution, true),
      enablePickFeatures: false,
    });
  }

  return new UrlTemplateImageryProvider({
    url: resolvedUrl,
    subdomains,
    maximumLevel: fetchMaxLevel,
    credit: new Credit(config.attribution, true),
    enablePickFeatures: false,
  });
}

export async function instantiateGeoTiffOverlayProvider(
  url: string,
  bounds: [number, number, number, number],
  attribution: string
): Promise<SingleTileImageryProvider> {
  return SingleTileImageryProvider.fromUrl(url, {
    rectangle: Rectangle.fromDegrees(bounds[0], bounds[1], bounds[2], bounds[3]),
    credit: new Credit(attribution, true),
    ellipsoid: Ellipsoid.WGS84,
  });
}

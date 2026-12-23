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

export const BUILTIN_IMAGERY_PROVIDERS: ImageryProviderConfig[] = [
  {
    id: 'esri-world-imagery',
    name: 'ESRI World Satellite Imagery',
    kind: 'xyz',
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
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    attribution: '© OpenStreetMap contributors',
    license: 'ODbL 1.0',
    maximumLevel: 19,
    nativeMaxLevel: 19,
    isBuiltin: true,
  },
  {
    id: 'opentopomap',
    name: 'OpenTopoMap Contours',
    kind: 'xyz',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    attribution: '© OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap',
    license: 'CC-BY-SA 3.0',
    maximumLevel: 17,
    nativeMaxLevel: 17,
    isBuiltin: true,
  },
  {
    id: 'carto-voyager',
    name: 'CartoDB Voyager Streets',
    kind: 'xyz',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c', 'd'],
    attribution: '© OpenStreetMap contributors © CARTO',
    license: 'CC-BY 3.0 / ODbL',
    maximumLevel: 19,
    nativeMaxLevel: 19,
    isBuiltin: true,
  },
  {
    id: 'eox-sentinel2',
    name: 'EOX Sentinel-2 Cloudless',
    kind: 'xyz',
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg',
    attribution: 'Sentinel-2 cloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data)',
    license: 'CC-BY 4.0',
    maximumLevel: 15,
    nativeMaxLevel: 15,
    isBuiltin: true,
  },
];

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

export function instantiateImageryProvider(config: ImageryProviderConfig): ImageryProvider {
  if (config.url.startsWith('local-tilemap://')) {
    const datasetId = config.url.replace('local-tilemap://', '').split('/')[0];
    return createOfflineZipTileProvider(datasetId, config.attribution);
  }

  // Clamp HTTP tile fetches to the server's real native maximum zoom so Z20-Z22 smoothly overzooms instead of 404ing
  const fetchMaxLevel =
    config.nativeMaxLevel !== undefined
      ? Math.min(config.maximumLevel, config.nativeMaxLevel)
      : config.maximumLevel;

  if (config.kind === 'osm') {
    if (config.url.includes('{z}')) {
      return new UrlTemplateImageryProvider({
        url: config.url,
        subdomains: config.subdomains,
        maximumLevel: fetchMaxLevel,
        credit: new Credit(config.attribution, true),
        enablePickFeatures: false,
      });
    }
    return new OpenStreetMapImageryProvider({
      url: config.url,
      maximumLevel: fetchMaxLevel,
      credit: new Credit(config.attribution, true),
    });
  }

  if (config.kind === 'wms') {
    return new WebMapServiceImageryProvider({
      url: config.url,
      layers: config.layers || '0',
      parameters: {
        transparent: true,
        format: 'image/png',
      },
      credit: new Credit(config.attribution, true),
      enablePickFeatures: false,
    });
  }

  return new UrlTemplateImageryProvider({
    url: config.url,
    subdomains: config.subdomains,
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

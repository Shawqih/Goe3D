import {
  CesiumTerrainProvider,
  Credit,
  Ellipsoid,
  EllipsoidTerrainProvider,
  type TerrainProvider,
} from 'cesium';
import type { TerrainProviderConfig } from '../types.ts';
import { TerrariumTerrainProvider } from './terrariumTerrainProvider.ts';
import { LocalDemTerrainProvider } from './localDemTerrainProvider.ts';
import { getLocalDemFromMemory } from '../localDemEngine.ts';

export const BUILTIN_TERRAIN_PROVIDERS: TerrainProviderConfig[] = [
  {
    id: 'terrarium-global',
    name: 'Global Real DEM (AWS Terrarium)',
    kind: 'terrarium',
    url: '/api/terrain/terrarium',
    attribution: 'Mapzen / AWS Open Data Terrarium (SRTM, GMTED, Copernicus)',
    license: 'Open Data / Public Domain & CC-BY',
    maxZoom: 14,
    sourceCrs: 'EPSG:3857',
    isBuiltin: true,
  },
  {
    id: 'wgs84-ellipsoid',
    name: 'WGS84 Ellipsoid (Zero Elevation)',
    kind: 'ellipsoid',
    attribution: 'WGS84 Reference Ellipsoid',
    license: 'Public Domain',
    sourceCrs: 'EPSG:4978',
    isBuiltin: true,
  },
];

export async function instantiateTerrainProvider(config: TerrainProviderConfig): Promise<TerrainProvider> {
  if (config.kind === 'ellipsoid') {
    return new EllipsoidTerrainProvider({ ellipsoid: Ellipsoid.WGS84 });
  }

  if (config.kind === 'local-dem') {
    return new LocalDemTerrainProvider({
      demId: config.id,
      grid: getLocalDemFromMemory(config.id),
      creditText: config.attribution,
    });
  }

  if (config.kind === 'terrarium') {
    return new TerrariumTerrainProvider({
      baseUrl: config.url || '/api/terrain/terrarium',
      creditText: config.attribution,
    });
  }

  if (!config.url) {
    throw new Error(`Quantized-mesh terrain provider "${config.name}" requires a valid layer URL.`);
  }

  return CesiumTerrainProvider.fromUrl(config.url, {
    requestVertexNormals: false,
    requestWaterMask: false,
    credit: new Credit(config.attribution, true),
  });
}

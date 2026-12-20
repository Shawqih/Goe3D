import {
  Cartesian3,
  Cesium3DTileset,
  Color,
  CustomDataSource,
  HeightReference,
  Matrix4,
  PolygonHierarchy,
  Transforms,
  sampleTerrainMostDetailed,
  Cartographic,
  type Viewer,
} from 'cesium';
import { checkBackendAvailable, safeFetchJson } from '../apiClient.ts';

interface OsmBuildingFeature {
  id?: string;
  properties?: {
    osmId?: number;
    name?: string | null;
    building?: string;
    height?: number;
    minHeight?: number;
    levels?: number | null;
    roofShape?: string | null;
    source?: string;
  };
  geometry?: {
    type: string;
    coordinates: number[][][];
  };
}

interface OverpassElement {
  type: string;
  id: number;
  nodes?: number[];
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

export interface OsmBuildingsResult {
  dataSource: CustomDataSource;
  buildingCount: number;
  attribution: string;
}

function getBuildingColor(buildingType: string | undefined): Color {
  switch (buildingType) {
    case 'commercial':
    case 'office':
    case 'retail':
      return Color.fromCssColorString('#38BDF8').withAlpha(0.88);
    case 'industrial':
    case 'warehouse':
      return Color.fromCssColorString('#94A3B8').withAlpha(0.88);
    case 'apartments':
    case 'residential':
    case 'house':
      return Color.fromCssColorString('#CBD5E1').withAlpha(0.9);
    case 'public':
    case 'civic':
    case 'university':
    case 'hospital':
      return Color.fromCssColorString('#22D3EE').withAlpha(0.9);
    default:
      return Color.fromCssColorString('#E2E8F0').withAlpha(0.88);
  }
}

async function fetchOsmBuildingsDirectly(bounds: {
  west: number;
  south: number;
  east: number;
  north: number;
}): Promise<{ attribution: string; features: OsmBuildingFeature[] }> {
  const { west, south, east, north } = bounds;
  const query = `[out:json][timeout:25];(way["building"](${south},${west},${north},${east}););(._;>;);out body;`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  let elements: OverpassElement[] | null = null;
  let lastError = 'Overpass API unavailable';

  for (const endpoint of endpoints) {
    const res = await safeFetchJson<{ elements?: OverpassElement[] }>(
      `${endpoint}?data=${encodeURIComponent(query)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (res.ok && res.isJson && Array.isArray(res.data?.elements)) {
      elements = res.data!.elements!;
      break;
    }
    if (res.error) lastError = res.error;
  }

  if (!elements) {
    throw new Error(lastError);
  }

  const nodeMap = new Map<number, [number, number]>();
  for (const el of elements) {
    if (el.type === 'node' && typeof el.lon === 'number' && typeof el.lat === 'number') {
      nodeMap.set(el.id, [el.lon, el.lat]);
    }
  }

  const features: OsmBuildingFeature[] = [];
  for (const el of elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 4) continue;
    const ring: number[][] = [];
    for (const nid of el.nodes) {
      const coord = nodeMap.get(nid);
      if (coord) ring.push(coord);
    }
    if (ring.length < 4) continue;
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first);

    const tags = el.tags || {};
    const parsedHeight = parseFloat(String(tags.height || '').replace(/[^\d.-]/g, ''));
    const parsedLevels = parseFloat(String(tags['building:levels'] || '').replace(/[^\d.-]/g, ''));
    const parsedMinHeight = parseFloat(String(tags.min_height || '').replace(/[^\d.-]/g, ''));
    const parsedMinLevel = parseFloat(String(tags['building:min_level'] || '').replace(/[^\d.-]/g, ''));

    const height =
      Number.isFinite(parsedHeight) && parsedHeight > 0
        ? parsedHeight
        : Number.isFinite(parsedLevels) && parsedLevels > 0
          ? parsedLevels * 3.3
          : 10.5;
    const minHeight =
      Number.isFinite(parsedMinHeight) && parsedMinHeight >= 0
        ? parsedMinHeight
        : Number.isFinite(parsedMinLevel) && parsedMinLevel >= 0
          ? parsedMinLevel * 3.3
          : 0;

    features.push({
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
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }

  return { attribution: '© OpenStreetMap contributors (ODbL)', features };
}

/**
 * Fetch genuine OpenStreetMap building footprints & height attributes around the current camera view.
 * Uses /api/osm/buildings when backend is available, otherwise queries public Overpass API directly (Android APK).
 */
export async function loadOsmBuildingsInExtent(
  viewer: Viewer,
  bounds: { west: number; south: number; east: number; north: number }
): Promise<OsmBuildingsResult> {
  let geojson: { attribution?: string; features?: OsmBuildingFeature[] };
  const hasBackend = await checkBackendAvailable();

  if (hasBackend) {
    const res = await safeFetchJson<{ attribution?: string; features?: OsmBuildingFeature[] }>(
      '/api/osm/buildings',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bounds),
      }
    );
    if (res.ok && res.isJson && res.data) {
      geojson = res.data;
    } else if (res.isHtmlFallback) {
      geojson = await fetchOsmBuildingsDirectly(bounds);
    } else {
      throw new Error(res.error || `OSM buildings fetch failed (${res.status})`);
    }
  } else {
    geojson = await fetchOsmBuildingsDirectly(bounds);
  }

  const features = geojson.features || [];
  const dataSource = new CustomDataSource('OSM 3D Buildings');

  const centroids: Cartographic[] = [];
  const validFeatures: OsmBuildingFeature[] = [];

  for (const feat of features) {
    const ring = feat.geometry?.coordinates?.[0];
    if (!ring || ring.length < 4) continue;
    let sumLon = 0;
    let sumLat = 0;
    for (const pt of ring) {
      sumLon += pt[0];
      sumLat += pt[1];
    }
    centroids.push(Cartographic.fromDegrees(sumLon / ring.length, sumLat / ring.length));
    validFeatures.push(feat);
  }

  let sampledCentroids = centroids;
  try {
    if (centroids.length > 0 && viewer.terrainProvider) {
      sampledCentroids = await sampleTerrainMostDetailed(viewer.terrainProvider, centroids);
    }
  } catch {
    // Fallback to globe surface if terrain provider does not support detailed sampling
  }

  for (let i = 0; i < validFeatures.length; i++) {
    const feat = validFeatures[i];
    const ring = feat.geometry!.coordinates[0];
    const props = feat.properties || {};
    const flatCoords: number[] = [];
    for (const pt of ring) {
      flatCoords.push(pt[0], pt[1]);
    }

    const baseGround = sampledCentroids[i]?.height ?? 0;
    const minH = Number.isFinite(props.minHeight) ? (props.minHeight as number) : 0;
    const height = Number.isFinite(props.height) ? (props.height as number) : 10.5;
    const fillColor = getBuildingColor(props.building);

    const entity = dataSource.entities.add({
      id: feat.id || `osm-bld-${i}`,
      name: props.name || `OSM Building #${props.osmId ?? i}`,
      polygon: {
        hierarchy: new PolygonHierarchy(Cartesian3.fromDegreesArray(flatCoords)),
        height: baseGround + minH,
        extrudedHeight: baseGround + Math.max(height, minH + 2.5),
        material: fillColor,
        outline: true,
        outlineColor: Color.fromCssColorString('#0F172A').withAlpha(0.6),
        closeTop: true,
        closeBottom: true,
      },
    });

    entity.description = undefined;
    (entity as unknown as { customProperties: Record<string, unknown> }).customProperties = {
      osmId: props.osmId ?? null,
      name: props.name ?? 'Unnamed Structure',
      buildingType: props.building ?? 'yes',
      heightMeters: height,
      minHeightMeters: minH,
      levels: props.levels ?? 'Unspecified',
      roofShape: props.roofShape ?? 'flat',
      groundElevMeters: Number(baseGround.toFixed(2)),
      source: 'OpenStreetMap (ODbL)',
    };
  }

  return {
    dataSource,
    buildingCount: validFeatures.length,
    attribution: geojson.attribution || '© OpenStreetMap contributors (ODbL)',
  };
}

/**
 * Load a local 3D Tileset (tileset.json) or standalone glTF/GLB model into the Cesium scene.
 */
export async function loadLocal3DDataset(
  viewer: Viewer,
  url: string,
  format: string
): Promise<{ kind: 'tileset'; tileset: Cesium3DTileset } | { kind: 'model'; entityId: string }> {
  if (format === 'GLB' || format === 'GLTF' || url.endsWith('.glb') || url.endsWith('.gltf')) {
    const center = viewer.camera.positionCartographic;
    const pos = Cartesian3.fromRadians(center.longitude, center.latitude, 0);
    const modelMatrix = Transforms.eastNorthUpToFixedFrame(pos);
    const entity = viewer.entities.add({
      name: url.split('/').pop() || 'Local 3D Model',
      position: pos,
      orientation: undefined,
      model: {
        uri: url,
        heightReference: HeightReference.CLAMP_TO_GROUND,
        minimumPixelSize: 64,
        maximumScale: 20000,
      },
    });
    void Matrix4.clone(modelMatrix);
    await viewer.flyTo(entity, { duration: 1.0 });
    return { kind: 'model', entityId: entity.id };
  }

  const tileset = await Cesium3DTileset.fromUrl(url, {
    maximumScreenSpaceError: 16,
  });
  viewer.scene.primitives.add(tileset);
  await viewer.flyTo(tileset, { duration: 1.2 });
  return { kind: 'tileset', tileset };
}

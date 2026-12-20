import {
  Cartesian2,
  Color,
  GeoJsonDataSource,
  HeightReference,
  KmlDataSource,
  type DataSource,
  type Viewer,
} from 'cesium';
import shp from 'shpjs';

export interface LoadedVectorResult {
  dataSource: DataSource;
  featureCount: number;
}

export async function loadVectorDataset(
  viewer: Viewer,
  url: string,
  format: string,
  name: string
): Promise<LoadedVectorResult> {
  const lower = url.toLowerCase();
  if (format === 'KML' || format === 'KMZ' || lower.endsWith('.kml') || lower.endsWith('.kmz')) {
    const ds = await KmlDataSource.load(url, {
      camera: viewer.scene.camera,
      canvas: viewer.scene.canvas,
      clampToGround: true,
    });
    ds.name = name;
    await viewer.dataSources.add(ds);
    await viewer.flyTo(ds, { duration: 1.1 });
    return { dataSource: ds, featureCount: ds.entities.values.length };
  }

  let geojsonData: unknown;
  if (format.includes('Shapefile') || lower.endsWith('.zip')) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to fetch Shapefile archive (${resp.status})`);
    const arrayBuffer = await resp.arrayBuffer();
    const parsed = await shp(arrayBuffer);
    geojsonData = Array.isArray(parsed) ? parsed[0] : parsed;
  } else {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to fetch GeoJSON (${resp.status})`);
    geojsonData = await resp.json();
  }

  const ds = await GeoJsonDataSource.load(geojsonData as string | object, {
    stroke: Color.fromCssColorString('#06B6D4'),
    fill: Color.fromCssColorString('#06B6D4').withAlpha(0.28),
    strokeWidth: 2.5,
    markerColor: Color.fromCssColorString('#F59E0B'),
    markerSymbol: 'circle',
    markerSize: 22,
    clampToGround: true,
  });
  ds.name = name;

  const now = viewer.clock.currentTime;
  for (const entity of ds.entities.values) {
    if (entity.properties) {
      const props: Record<string, string | number | boolean | null> = {};
      for (const key of entity.properties.propertyNames) {
        const val = entity.properties[key]?.getValue(now);
        if (val !== undefined && typeof val !== 'object') {
          props[key] = val;
        }
      }
      (entity as unknown as { customProperties: Record<string, unknown> }).customProperties = props;

      // Apply per-entity CAD/DXF stroke color & text label if provided
      const strokeHex = typeof props.stroke === 'string' ? props.stroke : null;
      if (strokeHex) {
        const color = Color.fromCssColorString(strokeHex);
        if (entity.polyline) {
          entity.polyline.material = color as unknown as typeof entity.polyline.material;
        }
        if (entity.polygon) {
          entity.polygon.material = color.withAlpha(0.22) as unknown as typeof entity.polygon.material;
          entity.polygon.outlineColor = color as unknown as typeof entity.polygon.outlineColor;
        }
        if (entity.point) {
          entity.point.color = color as unknown as typeof entity.point.color;
        }
      }

      const textLabel = typeof props.label === 'string' ? props.label : null;
      if (textLabel && entity.position) {
        entity.label = {
          text: textLabel,
          font: '500 12px "Plus Jakarta Sans", sans-serif',
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.8),
          pixelOffset: new Cartesian2(0, -14),
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        } as unknown as typeof entity.label;
      }
    }
  }

  await viewer.dataSources.add(ds);
  await viewer.flyTo(ds, { duration: 1.1 });
  return { dataSource: ds, featureCount: ds.entities.values.length };
}

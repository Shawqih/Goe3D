import {
  ArcType,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  ColorMaterialProperty,
  ConstantProperty,
  Ellipsoid,
  GeoJsonDataSource,
  HeightReference,
  KmlDataSource,
  Material,
  Math as CesiumMath,
  PointPrimitiveCollection,
  PolylineCollection,
  Rectangle,
  type DataSource,
  type Entity,
  type Viewer,
} from 'cesium';
import shp from 'shpjs';
import type { RawExportGeoJson } from '../geoExportEngine.ts';
import {
  consumeSessionParsedData,
  getClientDatasetBlob,
  getSessionObjectUrl,
} from '../indexedDbStore.ts';
import { sampleRegisteredDemElevation } from '../localDemEngine.ts';
import type { LayerSubItem } from '../types.ts';

export interface LoadedVectorHandle {
  kind: 'datasource' | 'primitives';
  dataSource?: DataSource;
  pointCollection?: PointPrimitiveCollection;
  polylineCollection?: PolylineCollection;
  bounds?: [number, number, number, number];
  featureCount: number;
  subLayers: LayerSubItem[];
  setVisible: (visible: boolean) => void;
  setOpacity: (opacity: number) => void;
  setSubLayerVisible: (subLayerName: string, visible: boolean) => void;
  setAllSubLayersVisible: (visible: boolean) => void;
  setClampToGround: (clamped: boolean) => void;
  extractExportGeoJson: () => RawExportGeoJson;
  flyTo: (viewer: Viewer) => void;
  remove: (viewer: Viewer) => void;
}

interface RawGeoJsonFeature {
  properties?: Record<string, unknown> | null;
  geometry?: {
    type: string;
    coordinates: unknown;
  } | null;
}

interface RawGeoJsonCollection {
  type?: string;
  features?: RawGeoJsonFeature[];
}

function updateBounds(
  bounds: [number, number, number, number],
  lon: number,
  lat: number
): void {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
  if (lon < bounds[0]) bounds[0] = lon;
  if (lat < bounds[1]) bounds[1] = lat;
  if (lon > bounds[2]) bounds[2] = lon;
  if (lat > bounds[3]) bounds[3] = lat;
}

function resolveFeatureSubLayer(
  props: Record<string, unknown> | null | undefined,
  geomType: string
): string {
  if (props) {
    const candidate =
      props.layer ??
      props.LAYER ??
      props.Layer ??
      props.folder ??
      props.Folder ??
      props.category ??
      props.class ??
      props.type;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  if (geomType === 'Point' || geomType === 'MultiPoint') return 'Points';
  if (geomType === 'LineString' || geomType === 'MultiLineString') return 'Lines';
  if (geomType === 'Polygon' || geomType === 'MultiPolygon') return 'Polygons';
  return 'Default';
}

function resolveKmlEntitySubLayer(entity: Entity, rootName: string): string {
  const parts: string[] = [];
  let p = entity.parent;
  let guard = 0;
  while (p && guard < 12) {
    const pName = (p.name || '').trim();
    if (pName && pName !== rootName) {
      parts.unshift(pName);
    }
    p = p.parent;
    guard++;
  }
  if (parts.length > 0) {
    return parts.join(' / ');
  }
  if (entity.point || entity.billboard) return 'Points / Placemarks';
  if (entity.polyline) return 'Lines / Paths';
  if (entity.polygon) return 'Polygons / Areas';
  return 'Default';
}

function hasRenderableGeometry(entity: Entity): boolean {
  return Boolean(
    entity.point ||
      entity.billboard ||
      entity.label ||
      entity.polyline ||
      entity.polygon ||
      entity.model ||
      entity.ellipse ||
      entity.rectangle
  );
}

interface EntityOriginalState {
  subLayer: string;
  basePointColor?: Color;
  basePolylineColor?: Color;
  basePolygonColor?: Color;
  basePolygonOutlineColor?: Color;
  baseBillboardColor?: Color;
  baseLabelColor?: Color;
  origHeightRefPoint?: HeightReference;
  origHeightRefBillboard?: HeightReference;
  origHeightRefLabel?: HeightReference;
  origPolylineClamp?: boolean;
  origPolyPerPosHeight?: boolean;
  origPolyHeight?: unknown;
  origPolyExtruded?: unknown;
  isBorderHelper?: boolean;
}

function extractColorFromMaterial(mat: unknown, now: unknown): Color | undefined {
  if (!mat) return undefined;
  const anyMat = mat as { color?: { getValue?: (t: unknown) => Color } };
  if (anyMat.color && typeof anyMat.color.getValue === 'function') {
    const c = anyMat.color.getValue(now);
    if (c instanceof Color) return c.clone();
  }
  if (mat instanceof Color) return mat.clone();
  return undefined;
}

function resolveGroundElev(viewer: Viewer, lon: number, lat: number, rawZ: number): number {
  const localHit = sampleRegisteredDemElevation(lon, lat);
  if (localHit) return localHit.elevation;
  const h = viewer.scene.globe.getHeight(Cartographic.fromDegrees(lon, lat));
  if (Number.isFinite(h)) return h!;
  return Number.isFinite(rawZ) ? rawZ : 0;
}

/**
 * High-performance WebGL primitive renderer for huge GeoJSON / DXF / CSV datasets (>12,000 features).
 * Supports per-layer show/hide, opacity slider, ground-clamping onto active DEM, and filtered export!
 */
function mountHugeGeoJsonAsPrimitives(
  viewer: Viewer,
  geojson: RawGeoJsonCollection
): LoadedVectorHandle {
  const features = Array.isArray(geojson.features) ? geojson.features : [];
  const points = new PointPrimitiveCollection();
  const polylines = new PolylineCollection();
  const defaultPointColor = Color.fromCssColorString('#F59E0B');
  const defaultLineColor = Color.fromCssColorString('#06B6D4');
  const bounds: [number, number, number, number] = [180, 90, -180, -90];
  let count = 0;
  let currentOpacity = 1.0;
  let isMasterVisible = true;
  const hiddenSubLayers = new Set<string>();

  const subLayerMeta = new Map<string, { count: number; color: string }>();
  const pointRecords: Array<{ prim: ReturnType<PointPrimitiveCollection['add']>; subLayer: string; baseColor: Color }> = [];
  const lineRecords: Array<{ prim: ReturnType<PolylineCollection['add']>; subLayer: string; baseColor: Color }> = [];

  const parseStrokeHex = (props: Record<string, unknown> | null | undefined, fallback: string): string => {
    const stroke = props?.stroke;
    return typeof stroke === 'string' && stroke.trim() ? stroke.trim() : fallback;
  };

  const toColor = (hex: string, fallback: Color): Color => {
    try {
      return Color.fromCssColorString(hex);
    } catch {
      return fallback.clone();
    }
  };

  const trackSub = (name: string, hex: string) => {
    const cur = subLayerMeta.get(name);
    if (cur) cur.count++;
    else subLayerMeta.set(name, { count: 1, color: hex });
  };

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const geom = f?.geometry;
    if (!geom) continue;
    const type = geom.type;
    const subLayer = resolveFeatureSubLayer(f.properties, type);

    if (type === 'Point') {
      const c = geom.coordinates as number[];
      if (!Array.isArray(c) || c.length < 2) continue;
      updateBounds(bounds, c[0], c[1]);
      const hex = parseStrokeHex(f.properties, '#F59E0B');
      const col = toColor(hex, defaultPointColor);
      const elev = resolveGroundElev(viewer, c[0], c[1], Number(c[2]) || 0);
      const prim = points.add({
        position: Cartesian3.fromDegrees(c[0], c[1], elev + 0.5),
        pixelSize: 4,
        color: col,
        disableDepthTestDistance: 50000,
      });
      pointRecords.push({ prim, subLayer, baseColor: col });
      trackSub(subLayer, hex);
      count++;
    } else if (type === 'LineString') {
      const coords = geom.coordinates as number[][];
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const flat: number[] = [];
      for (let k = 0; k < coords.length; k++) {
        const pt = coords[k];
        if (!Array.isArray(pt) || pt.length < 2) continue;
        updateBounds(bounds, pt[0], pt[1]);
        const elev = resolveGroundElev(viewer, pt[0], pt[1], Number(pt[2]) || 0);
        flat.push(pt[0], pt[1], elev + 0.8);
      }
      if (flat.length >= 6) {
        const hex = parseStrokeHex(f.properties, '#06B6D4');
        const col = toColor(hex, defaultLineColor);
        const prim = polylines.add({
          positions: Cartesian3.fromDegreesArrayHeights(flat),
          width: 1.5,
          material: Material.fromType('Color', { color: col.clone() }),
        });
        lineRecords.push({ prim, subLayer, baseColor: col });
        trackSub(subLayer, hex);
        count++;
      }
    } else if (type === 'Polygon') {
      const rings = geom.coordinates as number[][][];
      const ring = rings?.[0];
      if (!Array.isArray(ring) || ring.length < 3) continue;
      const flat: number[] = [];
      for (let k = 0; k < ring.length; k++) {
        const pt = ring[k];
        if (!Array.isArray(pt) || pt.length < 2) continue;
        updateBounds(bounds, pt[0], pt[1]);
        const elev = resolveGroundElev(viewer, pt[0], pt[1], Number(pt[2]) || 0);
        flat.push(pt[0], pt[1], elev + 0.8);
      }
      if (flat.length >= 9) {
        const hex = parseStrokeHex(f.properties, '#06B6D4');
        const col = toColor(hex, defaultLineColor);
        const prim = polylines.add({
          positions: Cartesian3.fromDegreesArrayHeights(flat),
          width: 1.5,
          material: Material.fromType('Color', { color: col.clone() }),
        });
        lineRecords.push({ prim, subLayer, baseColor: col });
        trackSub(subLayer, hex);
        count++;
      }
    }
  }

  viewer.scene.primitives.add(points);
  viewer.scene.primitives.add(polylines);

  const subLayers: LayerSubItem[] = Array.from(subLayerMeta.entries())
    .map(([name, m]) => ({ name, count: m.count, color: m.color, visible: true }))
    .sort((a, b) => b.count - a.count);

  const applyVisibility = () => {
    points.show = isMasterVisible;
    polylines.show = isMasterVisible;
    for (const r of pointRecords) r.prim.show = isMasterVisible && !hiddenSubLayers.has(r.subLayer);
    for (const r of lineRecords) r.prim.show = isMasterVisible && !hiddenSubLayers.has(r.subLayer);
  };

  const hasValidBounds = bounds[0] <= bounds[2] && bounds[1] <= bounds[3];
  const pad = hasValidBounds && bounds[0] === bounds[2] ? 0.004 : 0.001;
  const paddedBounds: [number, number, number, number] | undefined = hasValidBounds
    ? [bounds[0] - pad, bounds[1] - pad, bounds[2] + pad, bounds[3] + pad]
    : undefined;

  if (paddedBounds) {
    viewer.camera.flyTo({
      destination: Rectangle.fromDegrees(
        paddedBounds[0],
        paddedBounds[1],
        paddedBounds[2],
        paddedBounds[3]
      ),
      duration: 1.1,
    });
  }

  return {
    kind: 'primitives',
    pointCollection: points,
    polylineCollection: polylines,
    bounds: paddedBounds,
    featureCount: count,
    subLayers,
    setVisible(visible: boolean) {
      isMasterVisible = visible;
      applyVisibility();
    },
    setOpacity(opacity: number) {
      currentOpacity = Math.max(0, Math.min(1, opacity));
      for (const r of pointRecords) {
        r.prim.color = r.baseColor.withAlpha(r.baseColor.alpha * currentOpacity);
      }
      for (const r of lineRecords) {
        if (r.prim.material?.uniforms) {
          r.prim.material.uniforms.color = r.baseColor.withAlpha(r.baseColor.alpha * currentOpacity);
        }
      }
    },
    setSubLayerVisible(subLayerName: string, visible: boolean) {
      if (visible) hiddenSubLayers.delete(subLayerName);
      else hiddenSubLayers.add(subLayerName);
      applyVisibility();
    },
    setAllSubLayersVisible(visible: boolean) {
      if (visible) hiddenSubLayers.clear();
      else subLayers.forEach((s) => hiddenSubLayers.add(s.name));
      applyVisibility();
    },
    setClampToGround(_clamped: boolean) {
      // Massive primitive clouds are pre-clamped onto active DEM elevation on mount
    },
    extractExportGeoJson(): RawExportGeoJson {
      return {
        type: 'FeatureCollection',
        features: features.filter((f) => {
          const sl = resolveFeatureSubLayer(f.properties, f.geometry?.type || '');
          return !hiddenSubLayers.has(sl);
        }),
      };
    },
    flyTo(v: Viewer) {
      if (paddedBounds) {
        v.camera.flyTo({
          destination: Rectangle.fromDegrees(
            paddedBounds[0],
            paddedBounds[1],
            paddedBounds[2],
            paddedBounds[3]
          ),
          duration: 1.0,
        });
      }
    },
    remove(v: Viewer) {
      v.scene.primitives.remove(points);
      v.scene.primitives.remove(polylines);
    },
  };
}

/**
 * Wraps a CesiumJS DataSource (KML, KMZ, GeoJSON, DXF, Shapefile, GPX, CSV) with:
 * - Guaranteed ground-clamping (fixes floating KML/DXF features!)
 * - Automatic sub-layer grouping & show/hide control (DXF layers, KML folders, GIS categories)
 * - Live opacity/transparency slider preserving original per-entity colors
 * - Filtered GeoJSON extraction for multi-format export
 */
function buildDataSourceHandle(
  viewer: Viewer,
  ds: DataSource,
  isKml: boolean,
  sourceGeoJson?: RawGeoJsonCollection
): LoadedVectorHandle {
  const now = viewer.clock.currentTime;
  const states = new Map<string, EntityOriginalState>();
  const subLayerMeta = new Map<string, { count: number; color?: string }>();
  const hiddenSubLayers = new Set<string>();
  const borderEntities: Entity[] = [];
  let isMasterVisible = true;
  let currentOpacity = 1.0;

  // Snapshot existing entities first so helper polygon borders don't mutate during iteration
  const entitiesSnapshot = [...ds.entities.values];

  for (const entity of entitiesSnapshot) {
    if (!hasRenderableGeometry(entity)) continue;

    // Resolve custom properties for clicking/inspecting
    let props: Record<string, string | number | boolean | null> = {};
    if (entity.properties) {
      for (const key of entity.properties.propertyNames) {
        const val = entity.properties[key]?.getValue(now);
        if (val !== undefined && typeof val !== 'object') {
          props[key] = val;
        }
      }
      (entity as unknown as { customProperties: Record<string, unknown> }).customProperties = props;
    }

    const geomHint = entity.point || entity.billboard
      ? 'Point'
      : entity.polyline
        ? 'LineString'
        : entity.polygon
          ? 'Polygon'
          : 'Other';
    const subLayer = isKml
      ? resolveKmlEntitySubLayer(entity, ds.name)
      : resolveFeatureSubLayer(props, geomHint);

    // Apply DXF/GeoJSON per-feature stroke colors if provided
    const strokeHex = typeof props.stroke === 'string' ? props.stroke : undefined;
    if (strokeHex) {
      try {
        const color = Color.fromCssColorString(strokeHex);
        if (entity.polyline) entity.polyline.material = new ColorMaterialProperty(color);
        if (entity.polygon) {
          entity.polygon.material = new ColorMaterialProperty(color.withAlpha(0.26));
          entity.polygon.outlineColor = new ConstantProperty(color);
        }
        if (entity.point) entity.point.color = new ConstantProperty(color);
      } catch {
        // ignore invalid hex
      }
    }

    const orig: EntityOriginalState = { subLayer };

    // Record base colors & clamp strictly to ground so NOTHING floats above the DEM
    if (entity.point) {
      orig.basePointColor = (entity.point.color?.getValue(now) as Color | undefined)?.clone() || Color.fromCssColorString('#F59E0B');
      orig.origHeightRefPoint = (entity.point.heightReference?.getValue(now) as HeightReference | undefined) ?? HeightReference.NONE;
      entity.point.heightReference = new ConstantProperty(HeightReference.CLAMP_TO_GROUND);
      entity.point.disableDepthTestDistance = new ConstantProperty(Number.POSITIVE_INFINITY);
    }

    if (entity.billboard) {
      orig.baseBillboardColor = (entity.billboard.color?.getValue(now) as Color | undefined)?.clone() || Color.WHITE.clone();
      orig.origHeightRefBillboard = (entity.billboard.heightReference?.getValue(now) as HeightReference | undefined) ?? HeightReference.NONE;
      entity.billboard.heightReference = new ConstantProperty(HeightReference.CLAMP_TO_GROUND);
      entity.billboard.disableDepthTestDistance = new ConstantProperty(Number.POSITIVE_INFINITY);
    }

    if (entity.label) {
      orig.baseLabelColor = (entity.label.fillColor?.getValue(now) as Color | undefined)?.clone() || Color.WHITE.clone();
      orig.origHeightRefLabel = (entity.label.heightReference?.getValue(now) as HeightReference | undefined) ?? HeightReference.NONE;
      entity.label.heightReference = new ConstantProperty(HeightReference.CLAMP_TO_GROUND);
      entity.label.disableDepthTestDistance = new ConstantProperty(Number.POSITIVE_INFINITY);
    }

    if (entity.polyline) {
      orig.basePolylineColor = extractColorFromMaterial(entity.polyline.material, now) || Color.fromCssColorString('#06B6D4');
      orig.origPolylineClamp = Boolean(entity.polyline.clampToGround?.getValue(now));
      entity.polyline.clampToGround = new ConstantProperty(true);
      entity.polyline.arcType = new ConstantProperty(ArcType.GEODESIC);
    }

    if (entity.polygon) {
      orig.basePolygonColor = extractColorFromMaterial(entity.polygon.material, now) || Color.fromCssColorString('#06B6D4').withAlpha(0.28);
      orig.basePolygonOutlineColor = (entity.polygon.outlineColor?.getValue(now) as Color | undefined)?.clone() || Color.fromCssColorString('#06B6D4');
      orig.origPolyPerPosHeight = Boolean(entity.polygon.perPositionHeight?.getValue(now));
      orig.origPolyHeight = entity.polygon.height;
      orig.origPolyExtruded = entity.polygon.extrudedHeight;

      // Crucial fix for floating KML/DXF polygons: clear explicit altitude/perPositionHeight so Cesium drapes on DEM
      entity.polygon.perPositionHeight = new ConstantProperty(false);
      entity.polygon.height = undefined;
      entity.polygon.extrudedHeight = undefined;

      // Clamped polygons in CesiumJS omit outlines, so create a matching clamped border polyline
      const hierarchy = entity.polygon.hierarchy?.getValue(now) as { positions?: Cartesian3[] } | undefined;
      if (hierarchy?.positions && hierarchy.positions.length >= 3 && entitiesSnapshot.length <= 2500) {
        const closedPositions = [...hierarchy.positions, hierarchy.positions[0]];
        const borderColor = orig.basePolygonOutlineColor.clone();
        const borderEnt = ds.entities.add({
          id: `${entity.id}__clamped_border`,
          name: entity.name,
          polyline: {
            positions: closedPositions,
            width: 2,
            material: new ColorMaterialProperty(borderColor),
            clampToGround: true,
          },
        });
        borderEntities.push(borderEnt);
        states.set(borderEnt.id, {
          subLayer,
          basePolylineColor: borderColor,
          isBorderHelper: true,
        });
      }
    }

    if (entity.model) {
      entity.model.heightReference = new ConstantProperty(HeightReference.CLAMP_TO_GROUND);
    }

    // Add DXF/GeoJSON labels cleanly when count is reasonable
    if (!isKml && entitiesSnapshot.length <= 2500 && typeof props.label === 'string' && entity.position && !entity.label) {
      const labelColor = Color.WHITE.clone();
      entity.label = {
        text: props.label,
        font: '500 12px "Plus Jakarta Sans", sans-serif',
        fillColor: labelColor,
        showBackground: true,
        backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.8),
        pixelOffset: new Cartesian2(0, -14),
        heightReference: HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      } as unknown as typeof entity.label;
      orig.baseLabelColor = labelColor;
    }

    states.set(entity.id, orig);

    const swatchColor =
      strokeHex ||
      orig.basePolylineColor?.toCssHexString() ||
      orig.basePointColor?.toCssHexString() ||
      orig.basePolygonOutlineColor?.toCssHexString() ||
      '#06B6D4';

    const meta = subLayerMeta.get(subLayer);
    if (meta) meta.count++;
    else subLayerMeta.set(subLayer, { count: 1, color: swatchColor });
  }

  const subLayers: LayerSubItem[] = Array.from(subLayerMeta.entries())
    .map(([name, m]) => ({ name, count: m.count, color: m.color, visible: true }))
    .sort((a, b) => b.count - a.count);

  const applyVisibility = () => {
    ds.show = isMasterVisible;
    for (const ent of ds.entities.values) {
      const st = states.get(ent.id);
      if (!st) continue;
      ent.show = isMasterVisible && !hiddenSubLayers.has(st.subLayer);
    }
  };

  const applyOpacity = (opacity: number) => {
    currentOpacity = Math.max(0, Math.min(1, opacity));
    for (const ent of ds.entities.values) {
      const st = states.get(ent.id);
      if (!st) continue;
      if (ent.point && st.basePointColor) {
        ent.point.color = new ConstantProperty(st.basePointColor.withAlpha(st.basePointColor.alpha * currentOpacity));
      }
      if (ent.billboard && st.baseBillboardColor) {
        ent.billboard.color = new ConstantProperty(st.baseBillboardColor.withAlpha(st.baseBillboardColor.alpha * currentOpacity));
      }
      if (ent.label && st.baseLabelColor) {
        ent.label.fillColor = new ConstantProperty(st.baseLabelColor.withAlpha(st.baseLabelColor.alpha * currentOpacity));
      }
      if (ent.polyline && st.basePolylineColor) {
        ent.polyline.material = new ColorMaterialProperty(
          st.basePolylineColor.withAlpha(st.basePolylineColor.alpha * currentOpacity)
        );
      }
      if (ent.polygon && st.basePolygonColor) {
        ent.polygon.material = new ColorMaterialProperty(
          st.basePolygonColor.withAlpha(st.basePolygonColor.alpha * currentOpacity)
        );
        if (st.basePolygonOutlineColor) {
          ent.polygon.outlineColor = new ConstantProperty(
            st.basePolygonOutlineColor.withAlpha(st.basePolygonOutlineColor.alpha * currentOpacity)
          );
        }
      }
    }
  };

  const applyClamp = (clamped: boolean) => {
    for (const ent of ds.entities.values) {
      const st = states.get(ent.id);
      if (!st || st.isBorderHelper) continue;
      if (ent.point) {
        ent.point.heightReference = new ConstantProperty(
          clamped ? HeightReference.CLAMP_TO_GROUND : (st.origHeightRefPoint ?? HeightReference.NONE)
        );
      }
      if (ent.billboard) {
        ent.billboard.heightReference = new ConstantProperty(
          clamped ? HeightReference.CLAMP_TO_GROUND : (st.origHeightRefBillboard ?? HeightReference.NONE)
        );
      }
      if (ent.label) {
        ent.label.heightReference = new ConstantProperty(
          clamped ? HeightReference.CLAMP_TO_GROUND : (st.origHeightRefLabel ?? HeightReference.NONE)
        );
      }
      if (ent.polyline) {
        ent.polyline.clampToGround = new ConstantProperty(clamped ? true : Boolean(st.origPolylineClamp));
      }
      if (ent.polygon) {
        if (clamped) {
          ent.polygon.perPositionHeight = new ConstantProperty(false);
          ent.polygon.height = undefined;
          ent.polygon.extrudedHeight = undefined;
        } else {
          ent.polygon.perPositionHeight = new ConstantProperty(Boolean(st.origPolyPerPosHeight));
          if (st.origPolyHeight) ent.polygon.height = st.origPolyHeight as typeof ent.polygon.height;
          if (st.origPolyExtruded) ent.polygon.extrudedHeight = st.origPolyExtruded as typeof ent.polygon.extrudedHeight;
        }
      }
    }
    for (const b of borderEntities) {
      const st = states.get(b.id);
      if (st && b.polyline) {
        b.polyline.clampToGround = new ConstantProperty(clamped);
      }
    }
  };

  const extractExportGeoJson = (): RawExportGeoJson => {
    if (sourceGeoJson?.features) {
      return {
        type: 'FeatureCollection',
        features: sourceGeoJson.features.filter((f) => {
          const sl = resolveFeatureSubLayer(f.properties, f.geometry?.type || '');
          return !hiddenSubLayers.has(sl);
        }),
      };
    }

    // Extract live CesiumJS entities (ideal for KML/KMZ exports into DXF/Shapefile/GeoJSON/GPX!)
    const out: RawExportGeoJson['features'] = [];
    const tNow = viewer.clock.currentTime;
    const toLonLatZ = (c: Cartesian3): [number, number, number] => {
      const carto = Cartographic.fromCartesian(c, Ellipsoid.WGS84);
      return [
        Number(CesiumMath.toDegrees(carto.longitude).toFixed(7)),
        Number(CesiumMath.toDegrees(carto.latitude).toFixed(7)),
        Number((carto.height || 0).toFixed(2)),
      ];
    };

    for (const ent of ds.entities.values) {
      const st = states.get(ent.id);
      if (!st || st.isBorderHelper || hiddenSubLayers.has(st.subLayer)) continue;
      const baseProps: Record<string, unknown> = {
        ...((ent as unknown as { customProperties?: Record<string, unknown> }).customProperties || {}),
        name: ent.name || ent.id,
        layer: st.subLayer,
        stroke:
          st.basePolylineColor?.toCssHexString() ||
          st.basePointColor?.toCssHexString() ||
          st.basePolygonOutlineColor?.toCssHexString() ||
          '#06B6D4',
      };

      if (ent.polygon) {
        const hier = ent.polygon.hierarchy?.getValue(tNow) as { positions?: Cartesian3[] } | undefined;
        if (hier?.positions && hier.positions.length >= 3) {
          const ring = hier.positions.map(toLonLatZ);
          if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
            ring.push([...ring[0]]);
          }
          out.push({ properties: baseProps, geometry: { type: 'Polygon', coordinates: [ring] } });
          continue;
        }
      }
      if (ent.polyline) {
        const pts = ent.polyline.positions?.getValue(tNow) as Cartesian3[] | undefined;
        if (pts && pts.length >= 2) {
          out.push({ properties: baseProps, geometry: { type: 'LineString', coordinates: pts.map(toLonLatZ) } });
          continue;
        }
      }
      if ((ent.point || ent.billboard) && ent.position) {
        const pos = ent.position.getValue(tNow) as Cartesian3 | undefined;
        if (pos) {
          out.push({ properties: baseProps, geometry: { type: 'Point', coordinates: toLonLatZ(pos) } });
        }
      }
    }
    return { type: 'FeatureCollection', features: out };
  };

  return {
    kind: 'datasource',
    dataSource: ds,
    featureCount: entitiesSnapshot.filter((e) => hasRenderableGeometry(e)).length,
    subLayers,
    setVisible(visible: boolean) {
      isMasterVisible = visible;
      applyVisibility();
    },
    setOpacity: applyOpacity,
    setSubLayerVisible(subLayerName: string, visible: boolean) {
      if (visible) hiddenSubLayers.delete(subLayerName);
      else hiddenSubLayers.add(subLayerName);
      applyVisibility();
    },
    setAllSubLayersVisible(visible: boolean) {
      if (visible) hiddenSubLayers.clear();
      else subLayers.forEach((s) => hiddenSubLayers.add(s.name));
      applyVisibility();
    },
    setClampToGround: applyClamp,
    extractExportGeoJson,
    flyTo(v: Viewer) {
      v.flyTo(ds);
    },
    remove(v: Viewer) {
      v.dataSources.remove(ds, true);
    },
  };
}

export async function loadVectorDataset(
  viewer: Viewer,
  url: string,
  format: string,
  name: string,
  datasetId?: string
): Promise<LoadedVectorHandle> {
  // Resolve live Blob URL or IndexedDB Blob for offline/reloaded client-local datasets
  let resolvedUrl = url;
  if (datasetId) {
    const liveUrl = getSessionObjectUrl(datasetId);
    if (liveUrl) {
      resolvedUrl = liveUrl;
    } else if (url.startsWith('blob:') || url.startsWith('session://')) {
      const storedBlob = await getClientDatasetBlob(datasetId);
      if (storedBlob) {
        resolvedUrl = URL.createObjectURL(storedBlob);
      }
    }
  }

  const lower = resolvedUrl.toLowerCase();
  if (format === 'KML' || format === 'KMZ' || lower.endsWith('.kml') || lower.endsWith('.kmz')) {
    const ds = await KmlDataSource.load(resolvedUrl, {
      camera: viewer.scene.camera,
      canvas: viewer.scene.canvas,
      clampToGround: true,
    });
    ds.name = name;
    await viewer.dataSources.add(ds);
    const handle = buildDataSourceHandle(viewer, ds, true);
    await viewer.flyTo(ds, { duration: 1.1 });
    return handle;
  }

  let geojsonData: unknown = datasetId ? consumeSessionParsedData(datasetId) : undefined;

  if (!geojsonData) {
    if (format.includes('Shapefile') || lower.endsWith('.zip')) {
      const resp = await fetch(resolvedUrl);
      if (!resp.ok) throw new Error(`Failed to fetch Shapefile archive (${resp.status})`);
      const arrayBuffer = await resp.arrayBuffer();
      const parsed = await shp(arrayBuffer);
      geojsonData = Array.isArray(parsed) ? parsed[0] : parsed;
    } else {
      const resp = await fetch(resolvedUrl);
      if (!resp.ok) throw new Error(`Failed to fetch vector dataset (${resp.status})`);
      const text = await resp.text();
      if (text.trimStart().startsWith('<')) {
        throw new Error('Server returned HTML instead of GeoJSON data.');
      }
      geojsonData = JSON.parse(text);
    }
  }

  const fc = geojsonData as RawGeoJsonCollection;
  const rawCount = Array.isArray(fc?.features) ? fc.features.length : 0;

  // Automatically switch to ultra-fast WebGL PointPrimitiveCollection / PolylineCollection for massive datasets
  if (rawCount > 12000) {
    return mountHugeGeoJsonAsPrimitives(viewer, fc);
  }

  const ds = await GeoJsonDataSource.load(geojsonData as string | object, {
    stroke: Color.fromCssColorString('#06B6D4'),
    fill: Color.fromCssColorString('#06B6D4').withAlpha(0.28),
    strokeWidth: 2.5,
    markerColor: Color.fromCssColorString('#F59E0B'),
    markerSymbol: 'circle',
    markerSize: rawCount > 2500 ? 12 : 22,
    clampToGround: true,
  });
  ds.name = name;

  await viewer.dataSources.add(ds);
  const handle = buildDataSourceHandle(viewer, ds, false, fc);
  await viewer.flyTo(ds, { duration: 1.1 });
  return handle;
}

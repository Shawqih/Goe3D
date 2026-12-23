import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  CustomDataSource,
  Ellipsoid,
  EllipsoidGeodesic,
  HeightReference,
  HeadingPitchRange,
  Ion,
  JulianDate,
  Math as CesiumMath,
  PolygonHierarchy,
  Rectangle,
  SceneMode,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Viewer,
  WebMercatorProjection,
  defined,
  type Entity,
  type ImageryLayer,
} from 'cesium';
import { Check, Pencil, Trash2, Undo2, X } from 'lucide-react';
import {
  cartesianToDrawnCoord,
  computeDrawnFeatureMetrics,
  makeMidpointCoord,
} from '../engine/coordinateFormats.ts';
import { instantiateImageryProvider } from '../engine/providers/imageryRegistry.ts';
import { instantiateTerrainProvider } from '../engine/providers/terrainRegistry.ts';
import { sampleRegisteredDemElevation } from '../engine/localDemEngine.ts';
import {
  computeAreaSurvey,
  computeCutFillVolume,
  computeDistanceSurvey,
  generateGeodesicCircleCoords,
  generateRectangleCoords,
  probeLocationTerrain,
  sampleElevationProfile,
} from '../engine/surveyAnalysis.ts';
import type {
  CoordinatePointInfo,
  CutFillResult,
  DrawnCoord,
  DrawnFeature,
  ElevationProfilePoint,
  ElevationProfileResult,
  ImageryProviderConfig,
  LiveTelemetry,
  MeasurementResult,
  ProbeResult,
  ProjectionMode,
  SelectedFeatureInfo,
  SurveyToolMode,
  TerrainProviderConfig,
} from '../engine/types.ts';
import type { Translations } from '../i18n/translations.ts';

// Explicitly clear Cesium ion token so CesiumJS operates 100% independently
Ion.defaultAccessToken = '';

interface CesiumViewportProps {
  t: Translations;
  projectionMode: ProjectionMode;
  activeImagery: ImageryProviderConfig;
  activeTerrain: TerrainProviderConfig;
  shadowsEnabled: boolean;
  sunHourUtc: number;
  terrainExaggeration: number;
  surveyTool: SurveyToolMode;
  clearSurveySignal: number;
  hoveredProfilePoint: ElevationProfilePoint | null;
  drawnFeatures: DrawnFeature[];
  selectedDrawnId: string | null;
  selectedVertexIndex: number | null;
  drawColor: string;
  coordinatePoint: CoordinatePointInfo | null;
  onViewerReady: (viewer: Viewer) => void;
  onTelemetryChange: (telemetry: LiveTelemetry) => void;
  onProbeResult: (result: ProbeResult | null) => void;
  onMeasurementResult: (result: MeasurementResult | null) => void;
  onProfileResult: (result: ElevationProfileResult | null) => void;
  onFeatureSelected: (feature: SelectedFeatureInfo | null) => void;
  onCoordinatePicked: (coord: CoordinatePointInfo | null) => void;
  onDrawnFeatureCreate: (type: DrawnFeature['type'], coords: DrawnCoord[]) => void;
  onDrawnFeatureUpdate: (id: string, coords: DrawnCoord[]) => void;
  onDrawnFeatureSelect: (id: string | null, vertexIndex?: number | null) => void;
  onDrawnFeatureDelete: (id: string) => void;
  onStartEditMode?: (id: string) => void;
  onFinishEditMode: () => void;
  onCutFillResult?: (result: CutFillResult | null, polygonCoords: DrawnCoord[]) => void;
  onError: (message: string) => void;
}

function createCesiumViewerWithFallback(container: HTMLElement): Viewer {
  const baseOptions = {
    baseLayer: false as const,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: false,
    creditContainer: document.createElement('div'),
    mapProjection: new WebMercatorProjection(Ellipsoid.WGS84),
    shadows: false,
    shouldAnimate: false,
    showRenderLoopErrors: false,
    msaaSamples: 1,
  };

  try {
    return new Viewer(container, {
      ...baseOptions,
      contextOptions: {
        requestWebgl1: false,
        allowTextureFilterAnisotropic: true,
        webgl: {
          alpha: false,
          stencil: true,
          antialias: true,
          powerPreference: 'default',
          failIfMajorPerformanceCaveat: false,
        },
      },
    });
  } catch {
    // Fallback to WebGL 1 if WebGL 2 is restricted or unavailable
    container.innerHTML = '';
    return new Viewer(container, {
      ...baseOptions,
      contextOptions: {
        requestWebgl1: true,
        allowTextureFilterAnisotropic: false,
        webgl: {
          alpha: false,
          stencil: true,
          antialias: false,
          powerPreference: 'default',
          failIfMajorPerformanceCaveat: false,
        },
      },
    });
  }
}

export function CesiumViewport({
  t,
  projectionMode,
  activeImagery,
  activeTerrain,
  shadowsEnabled,
  sunHourUtc,
  terrainExaggeration,
  surveyTool,
  clearSurveySignal,
  hoveredProfilePoint,
  drawnFeatures,
  selectedDrawnId,
  selectedVertexIndex,
  drawColor,
  coordinatePoint,
  onViewerReady,
  onTelemetryChange,
  onProbeResult,
  onMeasurementResult,
  onProfileResult,
  onFeatureSelected,
  onCoordinatePicked,
  onDrawnFeatureCreate,
  onDrawnFeatureUpdate,
  onDrawnFeatureSelect,
  onDrawnFeatureDelete,
  onStartEditMode,
  onFinishEditMode,
  onCutFillResult,
  onError,
}: CesiumViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const baseImageryLayerRef = useRef<ImageryLayer | null>(null);
  const activeBasemapKeyRef = useRef<string>('');
  const fadingBasemapRef = useRef<ImageryLayer | null>(null);
  const basemapFadeRafRef = useRef<number | null>(null);
  const basemapWaitCleanupRef = useRef<(() => void) | null>(null);
  const morphCompleteUnsubRef = useRef<(() => void) | null>(null);
  const surveyDsRef = useRef<CustomDataSource | null>(null);
  const drawDsRef = useRef<CustomDataSource | null>(null);
  const draftDsRef = useRef<CustomDataSource | null>(null);
  const coordPinDsRef = useRef<CustomDataSource | null>(null);
  const hoverMarkerRef = useRef<Entity | null>(null);

  const surveyPointsRef = useRef<Cartesian3[]>([]);
  const draftCoordsRef = useRef<DrawnCoord[]>([]);
  const hoverDraftCartesianRef = useRef<Cartesian3 | null>(null);
  const dragStateRef = useRef<{
    featureId: string;
    vertexIndex: number;
    liveCoords: DrawnCoord[];
  } | null>(null);

  const surveyToolRef = useRef<SurveyToolMode>(surveyTool);
  const drawnFeaturesRef = useRef<DrawnFeature[]>(drawnFeatures);
  const selectedDrawnIdRef = useRef<string | null>(selectedDrawnId);
  const selectedVertexIndexRef = useRef<number | null>(selectedVertexIndex);
  const drawColorRef = useRef<string>(drawColor);

  const callbacksRef = useRef({
    onTelemetryChange,
    onProbeResult,
    onMeasurementResult,
    onProfileResult,
    onFeatureSelected,
    onCoordinatePicked,
    onDrawnFeatureCreate,
    onDrawnFeatureUpdate,
    onDrawnFeatureSelect,
    onDrawnFeatureDelete,
    onCutFillResult,
  });
  callbacksRef.current = {
    onTelemetryChange,
    onProbeResult,
    onMeasurementResult,
    onProfileResult,
    onFeatureSelected,
    onCoordinatePicked,
    onDrawnFeatureCreate,
    onDrawnFeatureUpdate,
    onDrawnFeatureSelect,
    onDrawnFeatureDelete,
    onCutFillResult,
  };

  surveyToolRef.current = surveyTool;
  drawnFeaturesRef.current = drawnFeatures;
  selectedDrawnIdRef.current = selectedDrawnId;
  selectedVertexIndexRef.current = selectedVertexIndex;
  drawColorRef.current = drawColor;

  const [webglLost, setWebglLost] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [draftCount, setDraftCount] = useState(0);

  const redrawDraftGraphics = useCallback(() => {
    const ds = draftDsRef.current;
    if (!ds) return;
    ds.entities.removeAll();

    const coords = draftCoordsRef.current;
    const tool = surveyToolRef.current;
    if (coords.length === 0) return;

    const color =
      tool === 'cut-fill'
        ? Color.fromCssColorString('#F59E0B')
        : Color.fromCssColorString(drawColorRef.current || '#06B6D4');
    const positions = coords.map((c) => Cartesian3.fromDegrees(c.lon, c.lat, c.elev || 0));
    const hoverPos = hoverDraftCartesianRef.current;

    if (tool === 'draw-circle' && coords.length === 1 && hoverPos) {
      const center = coords[0];
      const hoverCarto = Cartographic.fromCartesian(hoverPos, Ellipsoid.WGS84);
      const centerCarto = Cartographic.fromDegrees(center.lon, center.lat);
      const g = new EllipsoidGeodesic(centerCarto, hoverCarto, Ellipsoid.WGS84);
      const radiusM = Math.max(0.5, g.surfaceDistance);
      const ring = generateGeodesicCircleCoords(center, radiusM, 40);
      const ringPos = ring.map((c) => Cartesian3.fromDegrees(c.lon, c.lat, c.elev || 0));
      ds.entities.add({
        polygon: { hierarchy: new PolygonHierarchy(ringPos), material: color.withAlpha(0.22) },
      });
      ds.entities.add({
        polyline: { positions: [...ringPos, ringPos[0]], width: 3, material: color, clampToGround: true },
      });
      ds.entities.add({
        polyline: { positions: [positions[0], hoverPos], width: 2, material: Color.WHITE, clampToGround: true },
      });
      ds.entities.add({
        position: hoverPos,
        label: {
          text: `R = ${radiusM >= 1000 ? `${(radiusM / 1000).toFixed(2)} km` : `${radiusM.toFixed(1)} m`}`,
          font: '600 11px "IBM Plex Mono", monospace',
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.88),
          pixelOffset: new Cartesian2(0, -18),
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      return;
    }

    if (tool === 'draw-rect' && coords.length === 1 && hoverPos) {
      const hoverCoord = cartesianToDrawnCoord(hoverPos, coords[0].elev || 0);
      const ring = generateRectangleCoords(coords[0], hoverCoord);
      const ringPos = ring.map((c) => Cartesian3.fromDegrees(c.lon, c.lat, c.elev || 0));
      ds.entities.add({
        polygon: { hierarchy: new PolygonHierarchy(ringPos), material: color.withAlpha(0.22) },
      });
      ds.entities.add({
        polyline: { positions: [...ringPos, ringPos[0]], width: 3, material: color, clampToGround: true },
      });
      return;
    }

    for (let i = 0; i < positions.length; i++) {
      ds.entities.add({
        position: positions[i],
        point: {
          pixelSize: 9,
          color,
          outlineColor: Color.WHITE,
          outlineWidth: 2,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `${i + 1}`,
          font: '600 10px "IBM Plex Mono", monospace',
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.85),
          pixelOffset: new Cartesian2(0, -16),
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    const previewPositions =
      hoverPos && (tool === 'draw-line' || tool === 'draw-polygon' || tool === 'cut-fill')
        ? [...positions, hoverPos]
        : positions;

    const isClosedTool = tool === 'draw-polygon' || tool === 'cut-fill';

    if (previewPositions.length >= 2) {
      const linePts =
        isClosedTool && previewPositions.length >= 3
          ? [...previewPositions, previewPositions[0]]
          : previewPositions;
      ds.entities.add({
        polyline: {
          positions: linePts,
          width: 3,
          material: color,
          clampToGround: true,
        },
      });
    }

    if (isClosedTool && previewPositions.length >= 3) {
      ds.entities.add({
        polygon: {
          hierarchy: new PolygonHierarchy(previewPositions),
          material: color.withAlpha(0.24),
        },
      });
    }
  }, []);

  const redrawDrawnFeatures = useCallback(
    (featuresOverride?: DrawnFeature[], selectedIdOverride?: string | null, selectedVertOverride?: number | null) => {
      const ds = drawDsRef.current;
      if (!ds) return;
      ds.entities.removeAll();

      const list = featuresOverride ?? drawnFeaturesRef.current;
      const selId = selectedIdOverride !== undefined ? selectedIdOverride : selectedDrawnIdRef.current;
      const selVert =
        selectedVertOverride !== undefined ? selectedVertOverride : selectedVertexIndexRef.current;
      const isEditMode = surveyToolRef.current === 'edit';

      for (const f of list) {
        if (!f.visible || f.coords.length === 0) continue;
        const isSelected = selId === f.id;
        const baseColor = Color.fromCssColorString(f.color || '#06B6D4');
        const activeColor = isSelected ? Color.fromCssColorString('#F59E0B') : baseColor;
        const positions = f.coords.map((c) => Cartesian3.fromDegrees(c.lon, c.lat, c.elev || 0));

        const attachMeta = (entity: Entity) => {
          const metrics = computeDrawnFeatureMetrics(f.type, f.coords);
          const customProps: Record<string, string | number | boolean | null> = {
            type: f.type,
            layer: f.layer,
            vertices: f.coords.length,
            ...(metrics.lengthMeters !== undefined ? { length_m: metrics.lengthMeters } : {}),
            ...(metrics.areaSqMeters !== undefined ? { area_m2: metrics.areaSqMeters } : {}),
            ...(f.notes ? { notes: f.notes } : {}),
          };
          (
            entity as Entity & {
              drawnFeatureId?: string;
              customProperties?: Record<string, string | number | boolean | null>;
            }
          ).drawnFeatureId = f.id;
          (
            entity as Entity & {
              customProperties?: Record<string, string | number | boolean | null>;
            }
          ).customProperties = customProps;
        };

        if (f.type === 'point') {
          const ent = ds.entities.add({
            id: `drawn-${f.id}`,
            name: f.name,
            position: positions[0],
            point: {
              pixelSize: isSelected ? 13 : 10,
              color: activeColor,
              outlineColor: Color.fromCssColorString('#090C10'),
              outlineWidth: 2.5,
              heightReference: HeightReference.CLAMP_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
            label: {
              text: f.name,
              font: '600 11px "Plus Jakarta Sans", sans-serif',
              fillColor: Color.WHITE,
              showBackground: true,
              backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.84),
              pixelOffset: new Cartesian2(0, -18),
              heightReference: HeightReference.CLAMP_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          });
          attachMeta(ent);
        } else if (f.type === 'line' && positions.length >= 2) {
          const ent = ds.entities.add({
            id: `drawn-${f.id}`,
            name: f.name,
            polyline: {
              positions,
              width: isSelected ? 4.5 : 3,
              material: activeColor,
              clampToGround: true,
            },
          });
          attachMeta(ent);
        } else if (f.type === 'polygon' && positions.length >= 3) {
          const ent = ds.entities.add({
            id: `drawn-${f.id}`,
            name: f.name,
            polygon: {
              hierarchy: new PolygonHierarchy(positions),
              material: activeColor.withAlpha(isSelected ? 0.34 : 0.24),
            },
          });
          attachMeta(ent);

          const borderEnt = ds.entities.add({
            id: `drawn-border-${f.id}`,
            name: f.name,
            polyline: {
              positions: [...positions, positions[0]],
              width: isSelected ? 3.5 : 2.5,
              material: activeColor,
              clampToGround: true,
            },
          });
          attachMeta(borderEnt);

          // Centroid label
          const avgLon = f.coords.reduce((s, c) => s + c.lon, 0) / f.coords.length;
          const avgLat = f.coords.reduce((s, c) => s + c.lat, 0) / f.coords.length;
          const lblEnt = ds.entities.add({
            id: `drawn-label-${f.id}`,
            name: f.name,
            position: Cartesian3.fromDegrees(avgLon, avgLat, 0),
            label: {
              text: f.name,
              font: '600 11px "Plus Jakarta Sans", sans-serif',
              fillColor: Color.WHITE,
              showBackground: true,
              backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.75),
              heightReference: HeightReference.CLAMP_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          });
          attachMeta(lblEnt);
        }

        // Render interactive vertex & midpoint handles when selected in edit mode
        if (isEditMode && isSelected) {
          for (let i = 0; i < f.coords.length; i++) {
            const c = f.coords[i];
            const isVertSelected = selVert === i;
            const handleEnt = ds.entities.add({
              id: `handle-${f.id}-${i}`,
              position: Cartesian3.fromDegrees(c.lon, c.lat, c.elev || 0),
              point: {
                pixelSize: isVertSelected ? 15 : 12,
                color: isVertSelected ? Color.fromCssColorString('#EF4444') : Color.WHITE,
                outlineColor: Color.fromCssColorString('#F59E0B'),
                outlineWidth: 3,
                heightReference: HeightReference.CLAMP_TO_GROUND,
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
              },
              label: {
                text: `V${i + 1}`,
                font: '600 9px "IBM Plex Mono", monospace',
                fillColor: Color.fromCssColorString('#090C10'),
                showBackground: true,
                backgroundColor: Color.fromCssColorString('#F59E0B'),
                pixelOffset: new Cartesian2(0, -18),
                heightReference: HeightReference.CLAMP_TO_GROUND,
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
              },
            });
            (
              handleEnt as Entity & {
                drawnHandle?: { featureId: string; vertexIndex: number };
              }
            ).drawnHandle = { featureId: f.id, vertexIndex: i };
          }

          // Midpoint "+" insert handles for lines & polygons
          if (f.type === 'line' || f.type === 'polygon') {
            const segCount = f.type === 'polygon' ? f.coords.length : f.coords.length - 1;
            for (let i = 0; i < segCount; i++) {
              const a = f.coords[i];
              const b = f.coords[(i + 1) % f.coords.length];
              const mid = makeMidpointCoord(a, b);
              const midEnt = ds.entities.add({
                id: `mid-${f.id}-${i}`,
                position: Cartesian3.fromDegrees(mid.lon, mid.lat, mid.elev || 0),
                point: {
                  pixelSize: 10,
                  color: Color.fromCssColorString('#06B6D4').withAlpha(0.85),
                  outlineColor: Color.WHITE,
                  outlineWidth: 1.5,
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                },
                label: {
                  text: '+',
                  font: '700 11px "IBM Plex Mono", monospace',
                  fillColor: Color.WHITE,
                  pixelOffset: new Cartesian2(0, -1),
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                },
              });
              (
                midEnt as Entity & {
                  drawnMidpoint?: { featureId: string; insertAfter: number; coord: DrawnCoord };
                }
              ).drawnMidpoint = { featureId: f.id, insertAfter: i, coord: mid };
            }
          }
        }
      }
    },
    []
  );

  const commitDraft = useCallback(() => {
    const tool = surveyToolRef.current;
    const coords = draftCoordsRef.current;
    if (tool === 'draw-line' && coords.length >= 2) {
      callbacksRef.current.onDrawnFeatureCreate('line', coords);
      draftCoordsRef.current = [];
      hoverDraftCartesianRef.current = null;
      setDraftCount(0);
      redrawDraftGraphics();
    } else if (tool === 'draw-polygon' && coords.length >= 3) {
      callbacksRef.current.onDrawnFeatureCreate('polygon', coords);
      draftCoordsRef.current = [];
      hoverDraftCartesianRef.current = null;
      setDraftCount(0);
      redrawDraftGraphics();
    } else if (tool === 'cut-fill' && coords.length >= 3) {
      const polyCoords = [...coords];
      const viewer = viewerRef.current;
      if (viewer && !viewer.isDestroyed()) {
        computeCutFillVolume(viewer, polyCoords, null, 18)
          .then((res) => {
            callbacksRef.current.onCutFillResult?.(res, polyCoords);
          })
          .catch(() => {
            callbacksRef.current.onCutFillResult?.(null, polyCoords);
          });
      }
      // Keep visual polygon outlined in amber inside surveyDs? Better save as Cut/Fill polygon or keep draft visible until cleared.
      callbacksRef.current.onDrawnFeatureCreate('polygon', polyCoords);
      draftCoordsRef.current = [];
      hoverDraftCartesianRef.current = null;
      setDraftCount(0);
      redrawDraftGraphics();
    }
  }, [redrawDraftGraphics]);

  const undoDraftVertex = useCallback(() => {
    if (draftCoordsRef.current.length === 0) return;
    draftCoordsRef.current = draftCoordsRef.current.slice(0, -1);
    setDraftCount(draftCoordsRef.current.length);
    redrawDraftGraphics();
  }, [redrawDraftGraphics]);

  const cancelDraft = useCallback(() => {
    draftCoordsRef.current = [];
    hoverDraftCartesianRef.current = null;
    setDraftCount(0);
    redrawDraftGraphics();
  }, [redrawDraftGraphics]);

  // Keyboard shortcuts (Enter finishes drawing, Backspace removes last vertex, Escape cancels)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (
        surveyToolRef.current === 'draw-line' ||
        surveyToolRef.current === 'draw-polygon' ||
        surveyToolRef.current === 'cut-fill' ||
        surveyToolRef.current === 'draw-circle' ||
        surveyToolRef.current === 'draw-rect'
      ) {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft();
        } else if (e.key === 'Backspace' || e.key === 'z' || e.key === 'Z') {
          if (draftCoordsRef.current.length > 0) {
            e.preventDefault();
            undoDraftVertex();
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelDraft();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelDraft, commitDraft, undoDraftVertex]);

  // Initialize independent CesiumJS Viewer once with WebGL fallback & safe error handling
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let viewer: Viewer;
    try {
      viewer = createCesiumViewerWithFallback(container);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to initialize WebGL context for CesiumJS.';
      setInitError(msg);
      onError(msg);
      return;
    }

    setInitError(null);
    viewer.scene.globe.depthTestAgainstTerrain = true;
    viewer.scene.globe.enableLighting = false;
    viewer.scene.globe.maximumScreenSpaceError = 1.5;
    viewer.scene.globe.tileCacheSize = 250;
    viewer.scene.globe.baseColor = Color.fromCssColorString('#0B111A');
    viewer.scene.backgroundColor = Color.fromCssColorString('#06080C');
    // Allow deep close-up inspection down to Z20–Z22 (~1.5m above terrain) with smooth gesture inertia
    const ctrl = viewer.scene.screenSpaceCameraController;
    ctrl.minimumZoomDistance = 1.5;
    ctrl.inertiaSpin = 0.88;
    ctrl.inertiaTranslate = 0.88;
    ctrl.inertiaZoom = 0.8;

    // Initial view: Swiss Alps (Matterhorn / Zermatt corridor)
    viewer.camera.setView({
      destination: Cartesian3.fromDegrees(7.7491, 46.0207, 14500),
      orientation: {
        heading: CesiumMath.toRadians(205),
        pitch: CesiumMath.toRadians(-32),
        roll: 0,
      },
    });

    const surveyDs = new CustomDataSource('GeoSurvey Measurements');
    const drawDs = new CustomDataSource('GeoSurvey Drawings');
    const draftDs = new CustomDataSource('GeoSurvey Draft');
    const coordPinDs = new CustomDataSource('GeoSurvey Coordinate Pin');
    viewer.dataSources.add(surveyDs);
    viewer.dataSources.add(drawDs);
    viewer.dataSources.add(draftDs);
    viewer.dataSources.add(coordPinDs);
    surveyDsRef.current = surveyDs;
    drawDsRef.current = drawDs;
    draftDsRef.current = draftDs;
    coordPinDsRef.current = coordPinDs;

    viewerRef.current = viewer;
    onViewerReady(viewer);

    // Apply initial imagery & terrain immediately on mount
    try {
      const initialImg = instantiateImageryProvider(activeImagery);
      initialImg.errorEvent.addEventListener((err) => {
        if (err && err.timesRetried < 2) {
          err.retry = true;
        }
      });
      viewer.imageryLayers.removeAll(true);
      baseImageryLayerRef.current = viewer.imageryLayers.addImageryProvider(initialImg, 0);
      activeBasemapKeyRef.current = `${activeImagery.id}|${activeImagery.url}|${activeImagery.maximumLevel}|${activeImagery.nativeMaxLevel ?? ''}`;
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load initial imagery provider.');
    }

    instantiateTerrainProvider(activeTerrain)
      .then((provider) => {
        if (!viewer.isDestroyed()) {
          viewer.terrainProvider = provider;
        }
      })
      .catch((err) => {
        onError(err instanceof Error ? err.message : 'Failed to load initial terrain provider.');
      });

    // WebGL context loss/restore resilience
    const canvas = viewer.scene.canvas;
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const handleContextRestored = () => {
      setWebglLost(false);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    const handler = new ScreenSpaceEventHandler(canvas);
    let lastMoveTs = 0;

    const emitTelemetry = (cursorLat: number | null, cursorLon: number | null, cursorElev: number | null) => {
      if (viewer.isDestroyed() || viewer.scene.mode === SceneMode.MORPHING) return;
      const camPos = viewer.camera.positionCartographic;
      const camAlt = camPos?.height || 1;
      const latRad = camPos?.latitude || 0;
      const frustum = viewer.camera.frustum as { fovy?: number };
      const fovy = frustum?.fovy ?? CesiumMath.toRadians(60);
      const canvasH = Math.max(1, viewer.scene.canvas.clientHeight || viewer.scene.canvas.height || 720);
      const groundMetersPerPx = (2 * Math.max(1, camAlt) * Math.tan(fovy * 0.5)) / canvasH;
      const mercatorScale = Math.max(1, 156543.03392 * Math.max(0.08, Math.cos(latRad)));
      const rawZoom = Math.log2(mercatorScale / Math.max(0.005, groundMetersPerPx));
      const zoomLevel = Number(Math.max(0, Math.min(22.5, Number.isFinite(rawZoom) ? rawZoom : 0)).toFixed(1));

      const modeName =
        viewer.scene.mode === 2
          ? 'EPSG:4326 (2D)'
          : viewer.scene.mode === 1
            ? 'EPSG:4326 (2.5D)'
            : 'WGS84 / EPSG:4978';

      callbacksRef.current.onTelemetryChange({
        cursorLat,
        cursorLon,
        cursorElev,
        camAlt: Number((camPos?.height || 0).toFixed(1)),
        camHeadingDeg: Number(((CesiumMath.toDegrees(viewer.camera.heading) + 360) % 360).toFixed(1)),
        camPitchDeg: Number(CesiumMath.toDegrees(viewer.camera.pitch).toFixed(1)),
        projectionLabel: modeName,
        zoomLevel,
      });
    };

    const pickGlobeCartesian = (screenPos: Cartesian2): Cartesian3 | undefined => {
      const ray = viewer.camera.getPickRay(screenPos);
      const pos = ray ? viewer.scene.globe.pick(ray, viewer.scene) : undefined;
      if (defined(pos)) return pos;
      // Fallback to ellipsoid pick in 2D / high altitude when terrain tile isn't ready
      return viewer.camera.pickEllipsoid(screenPos, Ellipsoid.WGS84);
    };

    const getReliableElevation = (carto: Cartographic): number => {
      const localHit = sampleRegisteredDemElevation(
        CesiumMath.toDegrees(carto.longitude),
        CesiumMath.toDegrees(carto.latitude)
      );
      if (localHit) {
        return Number(localHit.elevation.toFixed(2));
      }
      const h = viewer.scene.globe.getHeight(carto);
      if (Number.isFinite(h)) return Number((h as number).toFixed(2));
      return Number.isFinite(carto.height) ? Number(carto.height.toFixed(2)) : 0;
    };

    // Disable default double-click zoom while drawing so users can finish polylines/polygons cleanly
    const defaultDblClick = viewer.screenSpaceEventHandler.getInputAction(
      ScreenSpaceEventType.LEFT_DOUBLE_CLICK
    );
    viewer.screenSpaceEventHandler.setInputAction((e: { position: Cartesian2 }) => {
      const tool = surveyToolRef.current;
      if (tool === 'draw-line' || tool === 'draw-polygon' || tool === 'cut-fill') {
        commitDraft();
        return;
      }
      if (typeof defaultDblClick === 'function') {
        (defaultDblClick as (arg: { position: Cartesian2 }) => void)(e);
      }
    }, ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

    // Drag start for vertex handles in Edit mode
    handler.setInputAction((down: { position: Cartesian2 }) => {
      if (surveyToolRef.current !== 'edit') return;
      const picked = viewer.scene.pick(down.position);
      if (defined(picked) && picked.id) {
        const ent = picked.id as Entity & {
          drawnHandle?: { featureId: string; vertexIndex: number };
        };
        if (ent.drawnHandle) {
          const feat = drawnFeaturesRef.current.find((f) => f.id === ent.drawnHandle!.featureId);
          if (!feat) return;
          dragStateRef.current = {
            featureId: feat.id,
            vertexIndex: ent.drawnHandle.vertexIndex,
            liveCoords: feat.coords.map((c) => ({ ...c })),
          };
          callbacksRef.current.onDrawnFeatureSelect(feat.id, ent.drawnHandle.vertexIndex);
          viewer.scene.screenSpaceCameraController.enableRotate = false;
          viewer.scene.screenSpaceCameraController.enableTranslate = false;
          viewer.scene.screenSpaceCameraController.enableTilt = false;
        }
      }
    }, ScreenSpaceEventType.LEFT_DOWN);

    // Mouse / touch move: vertex dragging, draft rubber-band preview, and telemetry
    handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
      if (dragStateRef.current) {
        const pos = pickGlobeCartesian(movement.endPosition);
        if (defined(pos)) {
          const carto = Cartographic.fromCartesian(pos, Ellipsoid.WGS84);
          const elev = getReliableElevation(carto);
          const next = [...dragStateRef.current.liveCoords];
          next[dragStateRef.current.vertexIndex] = {
            lat: Number(CesiumMath.toDegrees(carto.latitude).toFixed(7)),
            lon: Number(CesiumMath.toDegrees(carto.longitude).toFixed(7)),
            elev,
          };
          dragStateRef.current.liveCoords = next;
          const patched = drawnFeaturesRef.current.map((f) =>
            f.id === dragStateRef.current!.featureId ? { ...f, coords: next } : f
          );
          redrawDrawnFeatures(patched, dragStateRef.current.featureId, dragStateRef.current.vertexIndex);
        }
        return;
      }

      const tool = surveyToolRef.current;
      if (
        (tool === 'draw-line' ||
          tool === 'draw-polygon' ||
          tool === 'cut-fill' ||
          tool === 'draw-circle' ||
          tool === 'draw-rect') &&
        draftCoordsRef.current.length > 0
      ) {
        const pos = pickGlobeCartesian(movement.endPosition);
        if (defined(pos)) {
          hoverDraftCartesianRef.current = pos;
          redrawDraftGraphics();
        }
      }

      const now = performance.now();
      if (now - lastMoveTs < 45) return;
      lastMoveTs = now;

      const pickedPos = pickGlobeCartesian(movement.endPosition);
      if (defined(pickedPos)) {
        const carto = Cartographic.fromCartesian(pickedPos, Ellipsoid.WGS84);
        emitTelemetry(
          CesiumMath.toDegrees(carto.latitude),
          CesiumMath.toDegrees(carto.longitude),
          getReliableElevation(carto)
        );
      } else {
        emitTelemetry(null, null, null);
      }
    }, ScreenSpaceEventType.MOUSE_MOVE);

    // Drag end: commit moved vertex with updated elevation & metrics
    handler.setInputAction(() => {
      if (!dragStateRef.current) return;
      const finished = dragStateRef.current;
      dragStateRef.current = null;
      viewer.scene.screenSpaceCameraController.enableRotate = true;
      viewer.scene.screenSpaceCameraController.enableTranslate = true;
      viewer.scene.screenSpaceCameraController.enableTilt = true;
      callbacksRef.current.onDrawnFeatureUpdate(finished.featureId, finished.liveCoords);
    }, ScreenSpaceEventType.LEFT_UP);

    const removeCamListener = viewer.camera.changed.addEventListener(() => {
      emitTelemetry(null, null, null);
    });

    const redrawSurveyGraphics = () => {
      const ds = surveyDsRef.current;
      if (!ds) return;
      ds.entities.removeAll();
      hoverMarkerRef.current = null;

      const pts = surveyPointsRef.current;
      const tool = surveyToolRef.current;

      for (let i = 0; i < pts.length; i++) {
        ds.entities.add({
          position: pts[i],
          point: {
            pixelSize: 9,
            color: Color.fromCssColorString('#06B6D4'),
            outlineColor: Color.fromCssColorString('#090C10'),
            outlineWidth: 2,
            heightReference: HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: `P${i + 1}`,
            font: '600 11px "IBM Plex Mono", monospace',
            fillColor: Color.WHITE,
            showBackground: true,
            backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.85),
            pixelOffset: new Cartesian2(0, -18),
            heightReference: HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }

      if (pts.length >= 2) {
        const linePts = tool === 'area' && pts.length >= 3 ? [...pts, pts[0]] : pts;
        ds.entities.add({
          polyline: {
            positions: linePts,
            width: 3,
            material: Color.fromCssColorString(tool === 'profile' ? '#F59E0B' : '#06B6D4'),
            clampToGround: true,
          },
        });
      }

      if (tool === 'area' && pts.length >= 3) {
        ds.entities.add({
          polygon: {
            hierarchy: new PolygonHierarchy(pts),
            material: Color.fromCssColorString('#06B6D4').withAlpha(0.22),
          },
        });
      }
    };

    handler.setInputAction(async (click: { position: Cartesian2 }) => {
      const tool = surveyToolRef.current;

      // DELETE MODE: tap any drawn point, line, polygon, border, or label to delete immediately
      if (tool === 'delete') {
        const picked = viewer.scene.pick(click.position);
        if (defined(picked) && picked.id) {
          const ent = picked.id as Entity & { drawnFeatureId?: string };
          if (ent.drawnFeatureId) {
            callbacksRef.current.onDrawnFeatureDelete(ent.drawnFeatureId);
            return;
          }
        }
        return;
      }

      // EDIT MODE: select vertex, insert midpoint, or select drawn feature
      if (tool === 'edit') {
        const picked = viewer.scene.pick(click.position);
        if (defined(picked) && picked.id) {
          const ent = picked.id as Entity & {
            drawnHandle?: { featureId: string; vertexIndex: number };
            drawnMidpoint?: { featureId: string; insertAfter: number; coord: DrawnCoord };
            drawnFeatureId?: string;
          };
          if (ent.drawnHandle) {
            callbacksRef.current.onDrawnFeatureSelect(ent.drawnHandle.featureId, ent.drawnHandle.vertexIndex);
            const feat = drawnFeaturesRef.current.find((f) => f.id === ent.drawnHandle!.featureId);
            const c = feat?.coords[ent.drawnHandle.vertexIndex];
            if (c) {
              callbacksRef.current.onCoordinatePicked({
                lat: c.lat,
                lon: c.lon,
                elevation: c.elev,
                label: `${feat!.name} — V${ent.drawnHandle.vertexIndex + 1}`,
              });
            }
            return;
          }
          if (ent.drawnMidpoint) {
            const { featureId, insertAfter, coord } = ent.drawnMidpoint;
            const feat = drawnFeaturesRef.current.find((f) => f.id === featureId);
            if (feat) {
              const nextCoords = [...feat.coords];
              nextCoords.splice(insertAfter + 1, 0, coord);
              callbacksRef.current.onDrawnFeatureUpdate(featureId, nextCoords);
              callbacksRef.current.onDrawnFeatureSelect(featureId, insertAfter + 1);
            }
            return;
          }
          if (ent.drawnFeatureId) {
            callbacksRef.current.onDrawnFeatureSelect(ent.drawnFeatureId, null);
            return;
          }
        }
        callbacksRef.current.onDrawnFeatureSelect(null, null);
        return;
      }

      // INSPECT MODE: show feature attributes AND multi-format coordinates for drawn points/clicked globe
      if (tool === 'none') {
        const picked = viewer.scene.pick(click.position);
        if (defined(picked) && picked.id) {
          const ent = picked.id as Entity & {
            drawnFeatureId?: string;
            customProperties?: Record<string, string | number | boolean | null>;
          };
          if (ent.drawnFeatureId) {
            const feat = drawnFeaturesRef.current.find((f) => f.id === ent.drawnFeatureId);
            callbacksRef.current.onDrawnFeatureSelect(ent.drawnFeatureId, feat?.type === 'point' ? 0 : null);
            if (feat && feat.type === 'point' && feat.coords[0]) {
              callbacksRef.current.onCoordinatePicked({
                lat: feat.coords[0].lat,
                lon: feat.coords[0].lon,
                elevation: feat.coords[0].elev,
                label: feat.name,
              });
            }
          } else {
            callbacksRef.current.onDrawnFeatureSelect(null, null);
          }
          if (ent.customProperties) {
            callbacksRef.current.onFeatureSelected({
              title: ent.name || 'Surveyed Feature',
              properties: ent.customProperties,
            });
            return;
          }
        }
        callbacksRef.current.onDrawnFeatureSelect(null, null);
        callbacksRef.current.onFeatureSelected(null);
        return;
      }

      const cartesian = pickGlobeCartesian(click.position);
      if (!defined(cartesian)) return;

      // COORDINATES MODE: sample exact elevation + slope/aspect & display all formats
      if (tool === 'coords') {
        const res = await probeLocationTerrain(viewer, cartesian);
        callbacksRef.current.onCoordinatePicked({
          lat: res.lat,
          lon: res.lon,
          elevation: res.elevation,
          slopeDeg: res.slopeDeg,
          aspectDeg: res.aspectDeg,
          elevationSource: res.elevationSource,
        });
        return;
      }

      // DRAW POINT: single click saves point & displays multi-format coordinates
      if (tool === 'draw-point') {
        const probe = await probeLocationTerrain(viewer, cartesian);
        const coord: DrawnCoord = {
          lat: Number(probe.lat.toFixed(7)),
          lon: Number(probe.lon.toFixed(7)),
          elev: probe.elevation,
        };
        callbacksRef.current.onDrawnFeatureCreate('point', [coord]);
        callbacksRef.current.onCoordinatePicked({
          lat: coord.lat,
          lon: coord.lon,
          elevation: coord.elev,
          slopeDeg: probe.slopeDeg,
          aspectDeg: probe.aspectDeg,
          elevationSource: probe.elevationSource,
        });
        return;
      }

      // DRAW CIRCLE: 2 taps (center, then radius)
      if (tool === 'draw-circle') {
        const cCarto = Cartographic.fromCartesian(cartesian, Ellipsoid.WGS84);
        const coord = cartesianToDrawnCoord(cartesian, getReliableElevation(cCarto));
        if (draftCoordsRef.current.length === 0) {
          draftCoordsRef.current = [coord];
          setDraftCount(1);
          redrawDraftGraphics();
        } else {
          const center = draftCoordsRef.current[0];
          const g = new EllipsoidGeodesic(
            Cartographic.fromDegrees(center.lon, center.lat),
            Cartographic.fromDegrees(coord.lon, coord.lat),
            Ellipsoid.WGS84
          );
          const ring = generateGeodesicCircleCoords(center, Math.max(0.5, g.surfaceDistance), 40);
          callbacksRef.current.onDrawnFeatureCreate('polygon', ring);
          draftCoordsRef.current = [];
          hoverDraftCartesianRef.current = null;
          setDraftCount(0);
          redrawDraftGraphics();
        }
        return;
      }

      // DRAW RECTANGLE: 2 taps (opposite corners)
      if (tool === 'draw-rect') {
        const cCarto = Cartographic.fromCartesian(cartesian, Ellipsoid.WGS84);
        const coord = cartesianToDrawnCoord(cartesian, getReliableElevation(cCarto));
        if (draftCoordsRef.current.length === 0) {
          draftCoordsRef.current = [coord];
          setDraftCount(1);
          redrawDraftGraphics();
        } else {
          const ring = generateRectangleCoords(draftCoordsRef.current[0], coord);
          callbacksRef.current.onDrawnFeatureCreate('polygon', ring);
          draftCoordsRef.current = [];
          hoverDraftCartesianRef.current = null;
          setDraftCount(0);
          redrawDraftGraphics();
        }
        return;
      }

      // DRAW LINE / POLYGON / CUT-FILL: append vertices to active draft
      if (tool === 'draw-line' || tool === 'draw-polygon' || tool === 'cut-fill') {
        const coord = cartesianToDrawnCoord(
          cartesian,
          getReliableElevation(Cartographic.fromCartesian(cartesian, Ellipsoid.WGS84))
        );
        draftCoordsRef.current = [...draftCoordsRef.current, coord];
        setDraftCount(draftCoordsRef.current.length);
        redrawDraftGraphics();
        return;
      }

      // PROBE: run existing terrain analysis AND show multi-format coordinates
      if (tool === 'probe') {
        surveyPointsRef.current = [cartesian];
        redrawSurveyGraphics();
        const res = await probeLocationTerrain(viewer, cartesian);
        callbacksRef.current.onProbeResult(res);
        callbacksRef.current.onCoordinatePicked({
          lat: res.lat,
          lon: res.lon,
          elevation: res.elevation,
          slopeDeg: res.slopeDeg,
          aspectDeg: res.aspectDeg,
          elevationSource: res.elevationSource,
        });
        return;
      }

      surveyPointsRef.current = [...surveyPointsRef.current, cartesian];
      redrawSurveyGraphics();

      if (tool === 'distance' && surveyPointsRef.current.length >= 2) {
        const res = await computeDistanceSurvey(viewer, surveyPointsRef.current);
        callbacksRef.current.onMeasurementResult(res);
      } else if (tool === 'area' && surveyPointsRef.current.length >= 3) {
        const res = await computeAreaSurvey(viewer, surveyPointsRef.current);
        callbacksRef.current.onMeasurementResult(res);
      } else if (tool === 'profile' && surveyPointsRef.current.length >= 2) {
        const res = await sampleElevationProfile(viewer, surveyPointsRef.current, 56);
        callbacksRef.current.onProfileResult(res);
      }
    }, ScreenSpaceEventType.LEFT_CLICK);

    emitTelemetry(null, null, null);

    return () => {
      if (basemapFadeRafRef.current !== null) {
        cancelAnimationFrame(basemapFadeRafRef.current);
        basemapFadeRafRef.current = null;
      }
      if (basemapWaitCleanupRef.current) {
        basemapWaitCleanupRef.current();
        basemapWaitCleanupRef.current = null;
      }
      if (morphCompleteUnsubRef.current) {
        morphCompleteUnsubRef.current();
        morphCompleteUnsubRef.current = null;
      }
      removeCamListener();
      handler.destroy();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      if (!viewer.isDestroyed()) {
        viewer.destroy();
      }
      viewerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-render saved drawn features whenever features, selection, or tool changes
  useEffect(() => {
    redrawDrawnFeatures(drawnFeatures, selectedDrawnId, selectedVertexIndex);
  }, [drawnFeatures, selectedDrawnId, selectedVertexIndex, surveyTool, redrawDrawnFeatures]);

  // Render active coordinate pin marker on the globe
  useEffect(() => {
    const ds = coordPinDsRef.current;
    if (!ds) return;
    ds.entities.removeAll();
    if (!coordinatePoint) return;

    ds.entities.add({
      position: Cartesian3.fromDegrees(
        coordinatePoint.lon,
        coordinatePoint.lat,
        coordinatePoint.elevation || 0
      ),
      point: {
        pixelSize: 12,
        color: Color.fromCssColorString('#22D3EE'),
        outlineColor: Color.WHITE,
        outlineWidth: 2.5,
        heightReference: HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: `${coordinatePoint.lat.toFixed(5)}°, ${coordinatePoint.lon.toFixed(5)}°`,
        font: '600 10px "IBM Plex Mono", monospace',
        fillColor: Color.fromCssColorString('#E0F2FE'),
        showBackground: true,
        backgroundColor: Color.fromCssColorString('#090C10').withAlpha(0.88),
        pixelOffset: new Cartesian2(0, -20),
        heightReference: HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
  }, [coordinatePoint]);

  // Switch Imagery Basemap smoothly at index 0: waits until tiles begin loading (no black flash),
  // automatically falls back to direct HTTPS URL if /api/tiles proxy fails, and preserves draped GeoTIFF overlays.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const nextKey = `${activeImagery.id}|${activeImagery.url}|${activeImagery.maximumLevel}|${activeImagery.nativeMaxLevel ?? ''}`;
    if (activeBasemapKeyRef.current === nextKey && baseImageryLayerRef.current) {
      return;
    }

    const cleanupPending = () => {
      if (basemapFadeRafRef.current !== null) {
        cancelAnimationFrame(basemapFadeRafRef.current);
        basemapFadeRafRef.current = null;
      }
      if (basemapWaitCleanupRef.current) {
        basemapWaitCleanupRef.current();
        basemapWaitCleanupRef.current = null;
      }
    };

    cleanupPending();

    let cancelled = false;
    const prevBase =
      baseImageryLayerRef.current && viewer.imageryLayers.contains(baseImageryLayerRef.current)
        ? baseImageryLayerRef.current
        : null;

    if (fadingBasemapRef.current && viewer.imageryLayers.contains(fadingBasemapRef.current)) {
      if (fadingBasemapRef.current !== prevBase) {
        viewer.imageryLayers.remove(fadingBasemapRef.current, true);
      }
      fadingBasemapRef.current = null;
    }

    const mountLayer = (preferDirect: boolean) => {
      if (cancelled || viewer.isDestroyed()) return;

      let provider;
      try {
        provider = instantiateImageryProvider(activeImagery, { preferDirect });
      } catch (err) {
        onError(err instanceof Error ? err.message : 'Failed to load imagery provider.');
        return;
      }

      let errorCount = 0;
      let triedDirectFallback = preferDirect;
      let fadeStarted = false;
      let progressUnsub: (() => void) | null = null;
      let fallbackTimer: number | null = null;

      const insertIdx = prevBase && viewer.imageryLayers.contains(prevBase) ? 1 : 0;
      const nextLayer = viewer.imageryLayers.addImageryProvider(provider, insertIdx);
      nextLayer.alpha = prevBase ? 0.01 : 1.0;
      baseImageryLayerRef.current = nextLayer;
      activeBasemapKeyRef.current = nextKey;
      if (prevBase) {
        fadingBasemapRef.current = prevBase;
      }

      const startCrossfade = () => {
        if (fadeStarted || cancelled || viewer.isDestroyed() || baseImageryLayerRef.current !== nextLayer) {
          return;
        }
        fadeStarted = true;
        if (progressUnsub) {
          progressUnsub();
          progressUnsub = null;
        }
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (!prevBase || !viewer.imageryLayers.contains(prevBase)) {
          nextLayer.alpha = 1.0;
          if (viewer.imageryLayers.contains(nextLayer)) {
            viewer.imageryLayers.lowerToBottom(nextLayer);
          }
          return;
        }

        const startTs = performance.now();
        const durationMs = 340;
        const tick = (now: number) => {
          if (cancelled || viewer.isDestroyed() || baseImageryLayerRef.current !== nextLayer) {
            basemapFadeRafRef.current = null;
            return;
          }
          const tNorm = Math.min(1, (now - startTs) / durationMs);
          nextLayer.alpha = tNorm;
          if (tNorm < 1) {
            basemapFadeRafRef.current = requestAnimationFrame(tick);
          } else {
            basemapFadeRafRef.current = null;
            if (prevBase && viewer.imageryLayers.contains(prevBase)) {
              viewer.imageryLayers.remove(prevBase, true);
            }
            if (fadingBasemapRef.current === prevBase) {
              fadingBasemapRef.current = null;
            }
            if (viewer.imageryLayers.contains(nextLayer)) {
              viewer.imageryLayers.lowerToBottom(nextLayer);
            }
          }
        };
        basemapFadeRafRef.current = requestAnimationFrame(tick);
      };

      const errUnsub = provider.errorEvent.addEventListener((err) => {
        if (cancelled || viewer.isDestroyed()) return;
        if (err && err.timesRetried < 1 && !triedDirectFallback && activeImagery.directUrl) {
          // Immediately skip slow retries if proxy route itself is failing (e.g. static deploy)
          errorCount += 1;
        } else if (err && err.timesRetried < 2) {
          err.retry = true;
          return;
        } else {
          errorCount += 1;
        }

        if (errorCount >= 3 && !fadeStarted) {
          if (!triedDirectFallback && activeImagery.directUrl) {
            triedDirectFallback = true;
            if (progressUnsub) {
              progressUnsub();
              progressUnsub = null;
            }
            if (fallbackTimer !== null) {
              window.clearTimeout(fallbackTimer);
              fallbackTimer = null;
            }
            errUnsub();
            if (viewer.imageryLayers.contains(nextLayer)) {
              viewer.imageryLayers.remove(nextLayer, true);
            }
            mountLayer(true);
            return;
          }

          if (errorCount >= 4) {
            // Keep previous working basemap visible so screen never blanks out
            if (progressUnsub) {
              progressUnsub();
              progressUnsub = null;
            }
            if (fallbackTimer !== null) {
              window.clearTimeout(fallbackTimer);
              fallbackTimer = null;
            }
            if (prevBase && viewer.imageryLayers.contains(prevBase)) {
              if (viewer.imageryLayers.contains(nextLayer)) {
                viewer.imageryLayers.remove(nextLayer, true);
              }
              baseImageryLayerRef.current = prevBase;
              fadingBasemapRef.current = null;
            }
            onError(`Map source unavailable: ${activeImagery.name}`);
          }
        }
      });

      if (prevBase) {
        let initialQueue = -1;
        progressUnsub = viewer.scene.globe.tileLoadProgressEvent.addEventListener((remaining) => {
          if (initialQueue < 0 && remaining > 0) {
            initialQueue = remaining;
            return;
          }
          if (remaining === 0 || (initialQueue > 0 && remaining < initialQueue)) {
            startCrossfade();
          }
        });
        // Safety cap so fast-fail or cached providers always complete crossfade smoothly
        fallbackTimer = window.setTimeout(() => {
          if (errorCount < 3) {
            startCrossfade();
          }
        }, 1400);
      } else {
        nextLayer.alpha = 1.0;
      }

      basemapWaitCleanupRef.current = () => {
        errUnsub();
        if (progressUnsub) {
          progressUnsub();
          progressUnsub = null;
        }
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
      };
    };

    mountLayer(false);

    return () => {
      cancelled = true;
      cleanupPending();
    };
  }, [activeImagery, onError]);

  // Switch Terrain Provider dynamically (Ellipsoid, Terrarium DEM, or Local Quantized-Mesh 1.0)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    let cancelled = false;
    instantiateTerrainProvider(activeTerrain)
      .then((provider) => {
        if (!cancelled && viewerRef.current && !viewerRef.current.isDestroyed()) {
          viewerRef.current.terrainProvider = provider;
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onError(err instanceof Error ? err.message : 'Failed to load terrain provider.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTerrain, onError]);

  // Smooth, exact target-preserving 3D / 2.5D (Columbus View) / 2D transitions
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    const targetSceneMode =
      projectionMode === '3D'
        ? SceneMode.SCENE3D
        : projectionMode === '2D'
          ? SceneMode.SCENE2D
          : SceneMode.COLUMBUS_VIEW;

    if (morphCompleteUnsubRef.current) {
      morphCompleteUnsubRef.current();
      morphCompleteUnsubRef.current = null;
    }

    // Cancel any running camera flight or in-progress morph so rapid taps never snap or stall
    viewer.camera.cancelFlight();
    if (viewer.scene.mode === SceneMode.MORPHING) {
      viewer.scene.completeMorph();
    }

    if (viewer.scene.mode === targetSceneMode) return;

    // Capture exact ground target under viewport center, distance, heading, and pitch
    const canvas = viewer.scene.canvas;
    const widthPx = Math.max(1, canvas.clientWidth || canvas.width || 390);
    const heightPx = Math.max(1, canvas.clientHeight || canvas.height || 700);
    const aspect = widthPx / heightPx;
    const centerPx = new Cartesian2(widthPx * 0.5, heightPx * 0.5);

    const prevMode = viewer.scene.mode;
    const was2D = prevMode === SceneMode.SCENE2D;
    const prevHeading = was2D ? 0 : viewer.camera.heading;
    const prevPitch = viewer.camera.pitch;

    let focusLon = 7.7491;
    let focusLat = 46.0207;
    let focusElev = 0;
    let focusRange = 14500;

    // Extract accurate view rectangle span in 2D before morphing (orthographic frustum height)
    const camCarto = viewer.camera.positionCartographic;
    if (camCarto) {
      focusLon = CesiumMath.toDegrees(camCarto.longitude);
      focusLat = CesiumMath.toDegrees(camCarto.latitude);
      if (Number.isFinite(camCarto.height) && camCarto.height > 10) {
        focusRange = camCarto.height;
      }
    }

    if (prevMode === SceneMode.SCENE3D || prevMode === SceneMode.COLUMBUS_VIEW) {
      const ray = viewer.camera.getPickRay(centerPx);
      let centerCartesian = ray ? viewer.scene.globe.pick(ray, viewer.scene) : undefined;
      if (!defined(centerCartesian)) {
        centerCartesian = viewer.camera.pickEllipsoid(centerPx, Ellipsoid.WGS84);
      }
      if (defined(centerCartesian)) {
        const cCarto = Cartographic.fromCartesian(centerCartesian, Ellipsoid.WGS84);
        focusLon = CesiumMath.toDegrees(cCarto.longitude);
        focusLat = CesiumMath.toDegrees(cCarto.latitude);
        focusElev = Number.isFinite(cCarto.height) ? Math.max(-500, Math.min(9000, cCarto.height)) : 0;
        if (prevMode === SceneMode.SCENE3D) {
          const dist = Cartesian3.distance(viewer.camera.positionWC, centerCartesian);
          if (Number.isFinite(dist) && dist > 15 && dist < 3e7) {
            focusRange = dist;
          }
        } else {
          // Columbus View camera position is in projected flat coords; derive range cleanly from altitude & pitch
          const sinP = Math.max(0.2, Math.abs(Math.sin(prevPitch)));
          const alt = Math.max(50, (camCarto?.height || 14500) - focusElev);
          focusRange = Math.max(80, Math.min(3e7, alt / sinP));
        }
      }
    } else if (prevMode === SceneMode.SCENE2D) {
      const rect = viewer.camera.computeViewRectangle(Ellipsoid.WGS84);
      if (rect) {
        focusLon = CesiumMath.toDegrees((rect.west + rect.east) * 0.5);
        focusLat = CesiumMath.toDegrees((rect.south + rect.north) * 0.5);
        const spanLatMeters = Math.max(40, Math.abs(rect.north - rect.south) * 6378137);
        focusRange = Math.max(100, Math.min(3e7, spanLatMeters * 0.9));
      }
    }

    // Clamp latitude safely for WebMercatorProjection (2D / Columbus View avoid pole singularities)
    focusLat = Math.max(-82, Math.min(82, Number.isFinite(focusLat) ? focusLat : 46.0207));
    focusLon = Number.isFinite(focusLon) ? focusLon : 7.7491;
    focusRange = Math.max(80, Math.min(2.4e7, Number.isFinite(focusRange) ? focusRange : 14500));

    const desiredPitch =
      targetSceneMode === SceneMode.SCENE2D
        ? CesiumMath.toRadians(-90)
        : targetSceneMode === SceneMode.COLUMBUS_VIEW
          ? CesiumMath.toRadians(
              was2D ? -44 : Math.max(-68, Math.min(-24, CesiumMath.toDegrees(prevPitch)))
            )
          : CesiumMath.toRadians(
              was2D ? -38 : Math.max(-82, Math.min(-20, CesiumMath.toDegrees(prevPitch)))
            );

    const desiredHeading = targetSceneMode === SceneMode.SCENE2D ? 0 : prevHeading;

    const applyModeControls = (mode: SceneMode) => {
      const ctrl = viewer.scene.screenSpaceCameraController;
      if (mode === SceneMode.SCENE2D) {
        viewer.scene.globe.depthTestAgainstTerrain = false;
        ctrl.enableTilt = false;
        ctrl.enableLook = false;
      } else if (mode === SceneMode.COLUMBUS_VIEW) {
        viewer.scene.globe.depthTestAgainstTerrain = false;
        ctrl.enableTilt = true;
        ctrl.enableLook = true;
      } else {
        viewer.scene.globe.depthTestAgainstTerrain = true;
        ctrl.enableTilt = true;
        ctrl.enableLook = true;
      }
    };

    const removeListener = viewer.scene.morphComplete.addEventListener(() => {
      removeListener();
      morphCompleteUnsubRef.current = null;
      if (viewer.isDestroyed()) return;

      applyModeControls(targetSceneMode);

      if (targetSceneMode === SceneMode.SCENE2D) {
        // Compute exact bounding rectangle preserving the current viewport footprint
        const fovy = (viewer.camera.frustum as { fovy?: number })?.fovy ?? CesiumMath.toRadians(60);
        const halfVertMeters = Math.max(50, focusRange * Math.tan(fovy * 0.5));
        const halfHorizMeters = Math.max(50, halfVertMeters * aspect);
        const dLat = Math.min(75, halfVertMeters / 111320);
        const dLon = Math.min(170, halfHorizMeters / (111320 * Math.max(0.15, Math.cos(CesiumMath.toRadians(focusLat)))));
        viewer.camera.flyTo({
          destination: Rectangle.fromDegrees(
            Math.max(-180, focusLon - dLon),
            Math.max(-84, focusLat - dLat),
            Math.min(180, focusLon + dLon),
            Math.min(84, focusLat + dLat)
          ),
          orientation: {
            heading: 0,
            pitch: CesiumMath.toRadians(-90),
            roll: 0,
          },
          duration: 0.28,
        });
      } else if (targetSceneMode === SceneMode.COLUMBUS_VIEW) {
        // CesiumJS flyToBoundingSphere ignores heading/pitch in COLUMBUS_VIEW, forcing straight-down view.
        // Compute exact ENU offset position so 2.5D opens at a true ergonomic oblique tilt centered on target!
        const horiz = focusRange * Math.cos(desiredPitch);
        const vert = focusRange * Math.abs(Math.sin(desiredPitch));
        const eastOffset = -horiz * Math.sin(desiredHeading);
        const northOffset = -horiz * Math.cos(desiredHeading);
        const camLat = Math.max(-84, Math.min(84, focusLat + northOffset / 111320));
        const camLon =
          focusLon +
          eastOffset / (111320 * Math.max(0.15, Math.cos(CesiumMath.toRadians(focusLat))));
        const camHeight = Math.max(40, focusElev + vert);
        viewer.camera.flyTo({
          destination: Cartesian3.fromDegrees(camLon, camLat, camHeight),
          orientation: {
            heading: desiredHeading,
            pitch: desiredPitch,
            roll: 0,
          },
          duration: 0.34,
        });
      } else {
        const targetWorld = Cartesian3.fromDegrees(focusLon, focusLat, focusElev);
        viewer.camera.flyToBoundingSphere(new BoundingSphere(targetWorld, 0), {
          offset: new HeadingPitchRange(desiredHeading, desiredPitch, Math.max(100, focusRange)),
          duration: 0.36,
        });
      }
    });
    morphCompleteUnsubRef.current = removeListener;

    const MORPH_SECONDS = 0.5;
    if (targetSceneMode === SceneMode.SCENE3D) {
      viewer.scene.morphTo3D(MORPH_SECONDS);
    } else if (targetSceneMode === SceneMode.SCENE2D) {
      viewer.scene.morphTo2D(MORPH_SECONDS);
    } else {
      viewer.scene.morphToColumbusView(MORPH_SECONDS);
    }
  }, [projectionMode]);

  // Lighting, Shadows & Vertical Exaggeration
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    viewer.shadows = shadowsEnabled;
    viewer.scene.globe.enableLighting = shadowsEnabled;
    viewer.scene.verticalExaggeration = terrainExaggeration;

    const now = new Date();
    now.setUTCHours(Math.floor(sunHourUtc), Math.round((sunHourUtc % 1) * 60), 0, 0);
    viewer.clock.currentTime = JulianDate.fromDate(now);
  }, [shadowsEnabled, sunHourUtc, terrainExaggeration]);

  // Clear temporary survey points & draft geometry when user resets or switches tool (keeps saved drawnFeatures!)
  useEffect(() => {
    surveyPointsRef.current = [];
    draftCoordsRef.current = [];
    hoverDraftCartesianRef.current = null;
    setDraftCount(0);
    if (surveyDsRef.current) {
      surveyDsRef.current.entities.removeAll();
      hoverMarkerRef.current = null;
    }
    if (draftDsRef.current) {
      draftDsRef.current.entities.removeAll();
    }
  }, [clearSurveySignal, surveyTool]);

  // Sync hovered profile point onto 3D globe
  useEffect(() => {
    const ds = surveyDsRef.current;
    if (!ds) return;
    if (hoverMarkerRef.current) {
      ds.entities.remove(hoverMarkerRef.current);
      hoverMarkerRef.current = null;
    }
    if (hoveredProfilePoint) {
      hoverMarkerRef.current = ds.entities.add({
        position: Cartesian3.fromDegrees(
          hoveredProfilePoint.lon,
          hoveredProfilePoint.lat,
          hoveredProfilePoint.elevationMeters
        ),
        point: {
          pixelSize: 12,
          color: Color.fromCssColorString('#F59E0B'),
          outlineColor: Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
  }, [hoveredProfilePoint]);

  const selectedFeatureObj =
    selectedDrawnId ? drawnFeatures.find((f) => f.id === selectedDrawnId) || null : null;
  const minVertsRequired = selectedFeatureObj?.type === 'polygon' ? 3 : selectedFeatureObj?.type === 'line' ? 2 : 1;
  const canDeleteSelectedVertex =
    Boolean(selectedFeatureObj) &&
    selectedVertexIndex !== null &&
    selectedFeatureObj!.type !== 'point' &&
    selectedFeatureObj!.coords.length > minVertsRequired;

  const isDraftTool =
    surveyTool === 'draw-line' ||
    surveyTool === 'draw-polygon' ||
    surveyTool === 'cut-fill';
  const isTwoTapTool = surveyTool === 'draw-circle' || surveyTool === 'draw-rect';
  const minDraftReady =
    surveyTool === 'draw-polygon' || surveyTool === 'cut-fill' ? 3 : 2;

  return (
    <div className="absolute inset-0 bg-[#06080C]">
      <div
        ref={containerRef}
        className={`w-full h-full ${surveyTool !== 'none' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
      />

      {/* Mobile & Desktop Floating Action Bar for Active Drawing / Editing / Deleting / Quick Selection */}
      {(isDraftTool ||
        isTwoTapTool ||
        surveyTool === 'edit' ||
        surveyTool === 'delete' ||
        surveyTool === 'coords' ||
        (surveyTool === 'none' && Boolean(selectedFeatureObj))) && (
        <div
          className={`absolute top-14 md:top-3 left-1/2 -translate-x-1/2 z-20 max-w-[94%] flex flex-wrap items-center justify-center gap-1.5 rounded-lg md:rounded-none border bg-[#0B0F15]/92 backdrop-blur-md px-2.5 py-1.5 text-[11px] text-slate-100 shadow-xl ${
            surveyTool === 'delete' ? 'border-rose-500/70' : 'border-cyan-500/50'
          }`}
        >
          {surveyTool === 'coords' && (
            <span className="text-cyan-300 font-medium whitespace-nowrap">{t.tapMapToGetCoords}</span>
          )}

          {surveyTool === 'delete' && (
            <>
              <span className="flex items-center gap-1.5 text-rose-300 font-medium whitespace-nowrap">
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t.deleteHintBar}</span>
              </span>
              <button
                type="button"
                onClick={onFinishEditMode}
                className="flex items-center gap-1 px-2.5 py-1 bg-rose-600 hover:bg-rose-500 text-white font-medium"
              >
                <Check className="w-3 h-3" />
                <span>{t.doneEditing}</span>
              </button>
            </>
          )}

          {surveyTool === 'none' && selectedFeatureObj && (
            <>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: selectedFeatureObj.color }}
              />
              <span className="text-amber-200 font-medium truncate max-w-[140px]">
                {selectedFeatureObj.name}
              </span>
              {onStartEditMode && (
                <button
                  type="button"
                  onClick={() => onStartEditMode(selectedFeatureObj.id)}
                  className="flex items-center gap-1 px-2 py-1 border border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                >
                  <Pencil className="w-3 h-3" />
                  <span>{t.doneEditing === 'Done' ? 'Edit' : 'تعديل'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onDrawnFeatureDelete(selectedFeatureObj.id)}
                className="flex items-center gap-1 px-2 py-1 border border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/35"
              >
                <Trash2 className="w-3 h-3" />
                <span>{t.deleteFeature}</span>
              </button>
              <button
                type="button"
                onClick={() => onDrawnFeatureSelect(null, null)}
                className="p-1 text-slate-400 hover:text-white"
                aria-label="Close"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {isTwoTapTool && (
            <>
              <span className="text-cyan-200 font-medium whitespace-nowrap">
                {draftCount === 0
                  ? surveyTool === 'draw-circle'
                    ? t.tapCenterCircle
                    : t.tapFirstCornerRect
                  : surveyTool === 'draw-circle'
                    ? t.tapRadiusCircle
                    : t.tapSecondCornerRect}
              </span>
              {draftCount > 0 && (
                <button
                  type="button"
                  onClick={cancelDraft}
                  className="flex items-center gap-1 px-2 py-1 border border-slate-700 bg-slate-900 hover:text-rose-300 text-slate-300"
                >
                  <X className="w-3 h-3" />
                  <span>{t.cancelDrawing}</span>
                </button>
              )}
            </>
          )}

          {isDraftTool && (
            <>
              <span className="text-slate-200 font-medium whitespace-nowrap">
                {draftCount === 0
                  ? surveyTool === 'draw-polygon' || surveyTool === 'cut-fill'
                    ? t.tapMapHintPoly
                    : t.tapMapHintLine
                  : `${draftCount} ${t.verticesCount}`}
              </span>
              {draftCount > 0 && (
                <button
                  type="button"
                  onClick={undoDraftVertex}
                  className="flex items-center gap-1 px-2 py-1 border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>{t.undoVertex}</span>
                </button>
              )}
              <button
                type="button"
                disabled={draftCount < minDraftReady}
                onClick={commitDraft}
                className="flex items-center gap-1 px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white font-medium"
              >
                <Check className="w-3 h-3" />
                <span>{t.finishDrawing}</span>
              </button>
              {draftCount > 0 && (
                <button
                  type="button"
                  onClick={cancelDraft}
                  className="flex items-center gap-1 px-2 py-1 border border-slate-700 bg-slate-900 hover:text-rose-300 text-slate-300"
                >
                  <X className="w-3 h-3" />
                  <span>{t.cancelDrawing}</span>
                </button>
              )}
            </>
          )}

          {surveyTool === 'edit' && (
            <>
              <span className="text-amber-300 font-medium truncate max-w-[160px]">
                {selectedFeatureObj ? selectedFeatureObj.name : t.editHintBar}
              </span>
              {canDeleteSelectedVertex && selectedFeatureObj && selectedVertexIndex !== null && (
                <button
                  type="button"
                  onClick={() => {
                    const next = selectedFeatureObj.coords.filter((_, idx) => idx !== selectedVertexIndex);
                    onDrawnFeatureUpdate(selectedFeatureObj.id, next);
                    onDrawnFeatureSelect(selectedFeatureObj.id, null);
                  }}
                  className="flex items-center gap-1 px-2 py-1 border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t.deleteVertex}</span>
                </button>
              )}
              {selectedFeatureObj && (
                <button
                  type="button"
                  onClick={() => onDrawnFeatureDelete(selectedFeatureObj.id)}
                  className="flex items-center gap-1 px-2 py-1 border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{t.deleteFeature}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onFinishEditMode}
                className="flex items-center gap-1 px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white font-medium"
              >
                <Check className="w-3 h-3" />
                <span>{t.doneEditing}</span>
              </button>
            </>
          )}
        </div>
      )}

      {initError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#090C10]/95 p-6 text-slate-200">
          <div className="max-w-md border border-slate-700 bg-[#11161E] p-6 space-y-2">
            <h2 className="text-sm font-semibold text-white">{t.webglUnavailableTitle}</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              {t.webglUnavailableDesc} (<span dir="ltr">{initError}</span>)
            </p>
          </div>
        </div>
      )}
      {webglLost && !initError && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#090C10]/95 text-slate-200">
          <div className="max-w-md border border-slate-700 bg-[#11161E] p-6 text-center">
            <h2 className="text-base font-semibold text-white">{t.webglLostTitle}</h2>
            <p className="mt-2 text-sm text-slate-400">{t.webglLostDesc}</p>
          </div>
        </div>
      )}
    </div>
  );
}

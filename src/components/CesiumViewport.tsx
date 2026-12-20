import { useEffect, useRef, useState } from 'react';
import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  CustomDataSource,
  Ellipsoid,
  GeographicProjection,
  HeightReference,
  Ion,
  JulianDate,
  Math as CesiumMath,
  PolygonHierarchy,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Viewer,
  defined,
  type Entity,
  type ImageryLayer,
} from 'cesium';
import { instantiateImageryProvider } from '../engine/providers/imageryRegistry.ts';
import { instantiateTerrainProvider } from '../engine/providers/terrainRegistry.ts';
import {
  computeAreaSurvey,
  computeDistanceSurvey,
  probeLocationTerrain,
  sampleElevationProfile,
} from '../engine/surveyAnalysis.ts';
import type {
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
  onViewerReady: (viewer: Viewer) => void;
  onTelemetryChange: (telemetry: LiveTelemetry) => void;
  onProbeResult: (result: ProbeResult | null) => void;
  onMeasurementResult: (result: MeasurementResult | null) => void;
  onProfileResult: (result: ElevationProfileResult | null) => void;
  onFeatureSelected: (feature: SelectedFeatureInfo | null) => void;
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
    mapProjection: new GeographicProjection(Ellipsoid.WGS84),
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
  onViewerReady,
  onTelemetryChange,
  onProbeResult,
  onMeasurementResult,
  onProfileResult,
  onFeatureSelected,
  onError,
}: CesiumViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const baseImageryLayerRef = useRef<ImageryLayer | null>(null);
  const surveyDsRef = useRef<CustomDataSource | null>(null);
  const hoverMarkerRef = useRef<Entity | null>(null);
  const surveyPointsRef = useRef<Cartesian3[]>([]);
  const surveyToolRef = useRef<SurveyToolMode>(surveyTool);
  const [webglLost, setWebglLost] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  surveyToolRef.current = surveyTool;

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
    viewer.scene.globe.baseColor = Color.fromCssColorString('#0B111A');
    viewer.scene.backgroundColor = Color.fromCssColorString('#06080C');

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
    viewer.dataSources.add(surveyDs);
    surveyDsRef.current = surveyDs;

    viewerRef.current = viewer;
    onViewerReady(viewer);

    // Apply initial imagery & terrain immediately on mount
    try {
      const initialImg = instantiateImageryProvider(activeImagery);
      viewer.imageryLayers.removeAll(true);
      baseImageryLayerRef.current = viewer.imageryLayers.addImageryProvider(initialImg, 0);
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
      if (viewer.isDestroyed()) return;
      const camPos = viewer.camera.positionCartographic;
      const modeName =
        viewer.scene.mode === 2
          ? 'EPSG:4326 (2D)'
          : viewer.scene.mode === 1
            ? 'EPSG:4326 (2.5D)'
            : 'WGS84 / EPSG:4978';

      onTelemetryChange({
        cursorLat,
        cursorLon,
        cursorElev,
        camAlt: Number((camPos?.height || 0).toFixed(1)),
        camHeadingDeg: Number(((CesiumMath.toDegrees(viewer.camera.heading) + 360) % 360).toFixed(1)),
        camPitchDeg: Number(CesiumMath.toDegrees(viewer.camera.pitch).toFixed(1)),
        projectionLabel: modeName,
      });
    };

    handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
      const now = performance.now();
      if (now - lastMoveTs < 45) return;
      lastMoveTs = now;

      const ray = viewer.camera.getPickRay(movement.endPosition);
      const pickedPos = ray ? viewer.scene.globe.pick(ray, viewer.scene) : undefined;
      if (defined(pickedPos)) {
        const carto = Cartographic.fromCartesian(pickedPos, Ellipsoid.WGS84);
        const h = viewer.scene.globe.getHeight(carto);
        emitTelemetry(
          CesiumMath.toDegrees(carto.latitude),
          CesiumMath.toDegrees(carto.longitude),
          Number.isFinite(h) ? Number((h as number).toFixed(1)) : Number(carto.height.toFixed(1))
        );
      } else {
        emitTelemetry(null, null, null);
      }
    }, ScreenSpaceEventType.MOUSE_MOVE);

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

      if (tool === 'none') {
        const picked = viewer.scene.pick(click.position);
        if (defined(picked) && picked.id) {
          const ent = picked.id as Entity & { customProperties?: Record<string, string | number | boolean | null> };
          if (ent.customProperties) {
            onFeatureSelected({
              title: ent.name || 'Surveyed Feature',
              properties: ent.customProperties,
            });
            return;
          }
        }
        onFeatureSelected(null);
        return;
      }

      const ray = viewer.camera.getPickRay(click.position);
      const cartesian = ray ? viewer.scene.globe.pick(ray, viewer.scene) : undefined;
      if (!defined(cartesian)) return;

      if (tool === 'probe') {
        surveyPointsRef.current = [cartesian];
        redrawSurveyGraphics();
        const res = await probeLocationTerrain(viewer, cartesian);
        onProbeResult(res);
        return;
      }

      surveyPointsRef.current = [...surveyPointsRef.current, cartesian];
      redrawSurveyGraphics();

      if (tool === 'distance' && surveyPointsRef.current.length >= 2) {
        const res = await computeDistanceSurvey(viewer, surveyPointsRef.current);
        onMeasurementResult(res);
      } else if (tool === 'area' && surveyPointsRef.current.length >= 3) {
        const res = await computeAreaSurvey(viewer, surveyPointsRef.current);
        onMeasurementResult(res);
      } else if (tool === 'profile' && surveyPointsRef.current.length >= 2) {
        const res = await sampleElevationProfile(viewer, surveyPointsRef.current, 56);
        onProfileResult(res);
      }
    }, ScreenSpaceEventType.LEFT_CLICK);

    emitTelemetry(null, null, null);

    return () => {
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

  // Switch Imagery Basemap dynamically at index 0 while preserving draped map overlays
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    try {
      const provider = instantiateImageryProvider(activeImagery);
      if (baseImageryLayerRef.current && viewer.imageryLayers.contains(baseImageryLayerRef.current)) {
        viewer.imageryLayers.remove(baseImageryLayerRef.current, true);
      }
      baseImageryLayerRef.current = viewer.imageryLayers.addImageryProvider(provider, 0);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load imagery provider.');
    }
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

  // Seamless 2D / 3D / Columbus transitions
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    if (projectionMode === '3D') {
      viewer.scene.morphTo3D(1.0);
    } else if (projectionMode === '2D') {
      viewer.scene.morphTo2D(1.0);
    } else {
      viewer.scene.morphToColumbusView(1.0);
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

  // Clear survey points when user resets or switches tool
  useEffect(() => {
    surveyPointsRef.current = [];
    if (surveyDsRef.current) {
      surveyDsRef.current.entities.removeAll();
      hoverMarkerRef.current = null;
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

  return (
    <div className="absolute inset-0 bg-[#06080C]">
      <div
        ref={containerRef}
        className={`w-full h-full ${surveyTool !== 'none' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
      />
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

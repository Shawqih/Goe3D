import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cartesian3,
  Cesium3DTileset,
  Math as CesiumMath,
  Rectangle,
  type DataSource,
  type ImageryLayer,
  type Viewer,
} from 'cesium';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Copy,
  Download,
  HardDrive,
  Home,
  Languages,
  Layers,
  Minus,
  Mountain,
  MousePointerClick,
  Plus,
  Ruler,
  Search,
  Share2,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import { CesiumViewport } from './components/CesiumViewport.tsx';
import { CoordinateCard } from './components/CoordinateCard.tsx';
import { DrawerLocalStore } from './components/DrawerLocalStore.tsx';
import { DrawerPipeline } from './components/DrawerPipeline.tsx';
import { DrawerProviders } from './components/DrawerProviders.tsx';
import { DrawerSurvey } from './components/DrawerSurvey.tsx';
import { ElevationProfileChart } from './components/ElevationProfileChart.tsx';
import { checkBackendAvailable, safeFetchJson } from './engine/apiClient.ts';
import { computeDrawnFeatureMetrics } from './engine/coordinateFormats.ts';
import {
  copyTextSafe,
  downloadExportedFeatures,
  drawnFeaturesToExportFeatures,
  geoJsonToExportFeaturesAsync,
  saveExportedFile,
  shareExportedFile,
  type ExportDeliveryResult,
} from './engine/geoExportEngine.ts';
import {
  deleteClientDataset,
  getClientDatasetBlob,
  getSessionObjectUrl,
  listClientDatasets,
  registerSessionObjectUrl,
} from './engine/indexedDbStore.ts';
import {
  deleteLocalDem,
  gridToCompiledDataset,
  listLocalDems,
  setActiveLocalDemId,
} from './engine/localDemEngine.ts';
import {
  computeCogoDestination,
  computeCutFillVolume,
  sampleSingleElevationBound,
  snapCoordsToDem,
} from './engine/surveyAnalysis.ts';
import { loadLocal3DDataset, loadOsmBuildingsInExtent } from './engine/providers/buildingsAnd3DTiles.ts';
import {
  BUILTIN_IMAGERY_PROVIDERS,
  instantiateGeoTiffOverlayProvider,
} from './engine/providers/imageryRegistry.ts';
import { BUILTIN_TERRAIN_PROVIDERS } from './engine/providers/terrainRegistry.ts';
import { loadVectorDataset, type LoadedVectorHandle } from './engine/providers/vectorLoader.ts';
import type {
  Active3DTilesLayer,
  ActiveVectorLayer,
  CompiledTerrainDataset,
  CoordinatePointInfo,
  CutFillResult,
  DrawnCoord,
  DrawnFeature,
  ElevationProfilePoint,
  ElevationProfileResult,
  ExportFormatId,
  ImageryProviderConfig,
  LiveTelemetry,
  LocalDatasetRecord,
  Locale,
  MeasurementResult,
  ProbeResult,
  ProjectionMode,
  SelectedFeatureInfo,
  SurveyToolMode,
  TerrainProviderConfig,
  WorkspaceTab,
} from './engine/types.ts';
import { TRANSLATIONS } from './i18n/translations.ts';

interface GeocodeItem {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

export default function App() {
  const viewerRef = useRef<Viewer | null>(null);
  const osmDataSourceRef = useRef<DataSource | null>(null);
  const vectorSourcesRef = useRef<Map<string, LoadedVectorHandle>>(new Map());
  const sessionDatasetsRef = useRef<LocalDatasetRecord[]>([]);
  const geotiffOverlaysRef = useRef<
    Map<string, { layer: ImageryLayer; bounds: [number, number, number, number] }>
  >(new Map());
  const tiles3dSourcesRef = useRef<
    Map<string, { kind: 'tileset'; tileset: Cesium3DTileset } | { kind: 'model'; entityId: string }>
  >(new Map());

  const [locale, setLocale] = useState<Locale>(() => {
    try {
      return localStorage.getItem('geosurvey_locale') === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const t = TRANSLATIONS[locale];

  useEffect(() => {
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = locale;
    try {
      localStorage.setItem('geosurvey_locale', locale);
    } catch {
      // ignore storage failure
    }
  }, [locale]);

  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(max-width: 767px)').matches;
  });

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => {
      setIsMobile(e.matches);
      if (!e.matches) {
        setMobileSearchOpen(false);
        setMobileControlsOpen(false);
      }
    };
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(max-width: 767px)').matches;
  });
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [telemetryExpanded, setTelemetryExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('layers');
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('3D');

  const [imageryList, setImageryList] = useState<ImageryProviderConfig[]>(() => {
    try {
      const saved = localStorage.getItem('geosurvey_custom_imagery_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return [...BUILTIN_IMAGERY_PROVIDERS, ...parsed.filter((p) => p && typeof p.id === 'string' && typeof p.url === 'string')];
        }
      }
    } catch {
      // Ignore invalid localStorage payload
    }
    return BUILTIN_IMAGERY_PROVIDERS;
  });
  const [activeImageryId, setActiveImageryId] = useState<string>('esri-world-imagery');

  const [terrainList, setTerrainList] = useState<TerrainProviderConfig[]>(BUILTIN_TERRAIN_PROVIDERS);
  const [activeTerrainId, setActiveTerrainId] = useState<string>('terrarium-global');
  const [compiledTerrains, setCompiledTerrains] = useState<CompiledTerrainDataset[]>([]);
  const [localDatasets, setLocalDatasets] = useState<LocalDatasetRecord[]>([]);
  const [gdalAvailable, setGdalAvailable] = useState(false);

  const [osmLoading, setOsmLoading] = useState(false);
  const [osmBuildingCount, setOsmBuildingCount] = useState<number | null>(null);
  const [osmVisible, setOsmVisible] = useState(true);

  const [vectorLayers, setVectorLayers] = useState<ActiveVectorLayer[]>([]);
  const [tiles3dLayers, setTiles3dLayers] = useState<Active3DTilesLayer[]>([]);

  const [surveyTool, setSurveyTool] = useState<SurveyToolMode>('none');
  const [clearSurveySignal, setClearSurveySignal] = useState(0);
  const [shadowsEnabled, setShadowsEnabled] = useState(false);
  const [sunHourUtc, setSunHourUtc] = useState(14.5);
  const [terrainExaggeration, setTerrainExaggeration] = useState(1.0);

  const cutFillPolygonRef = useRef<DrawnCoord[]>([]);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
  const [cutFillResult, setCutFillResult] = useState<CutFillResult | null>(null);
  const [measurementResult, setMeasurementResult] = useState<MeasurementResult | null>(null);
  const [profileResult, setProfileResult] = useState<ElevationProfileResult | null>(null);
  const [hoveredProfilePoint, setHoveredProfilePoint] = useState<ElevationProfilePoint | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<SelectedFeatureInfo | null>(null);

  // Persistent offline surveying drawings & multi-format coordinate inspector state
  const [drawnFeatures, setDrawnFeatures] = useState<DrawnFeature[]>(() => {
    try {
      const raw = localStorage.getItem('geosurvey_drawn_features_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as DrawnFeature[];
      }
    } catch {
      // ignore corrupted storage
    }
    return [];
  });
  const [selectedDrawnId, setSelectedDrawnId] = useState<string | null>(null);
  const [selectedVertexIndex, setSelectedVertexIndex] = useState<number | null>(null);
  const [drawColor, setDrawColor] = useState<string>('#06B6D4');
  const [coordinatePoint, setCoordinatePoint] = useState<CoordinatePointInfo | null>(null);
  const [regionalCrs, setRegionalCrs] = useState<string>(() => {
    try {
      return localStorage.getItem('geosurvey_regional_crs_v1') || 'auto-utm';
    } catch {
      return 'auto-utm';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('geosurvey_drawn_features_v1', JSON.stringify(drawnFeatures));
    } catch {
      // ignore storage quota errors
    }
  }, [drawnFeatures]);

  useEffect(() => {
    try {
      localStorage.setItem('geosurvey_regional_crs_v1', regionalCrs);
    } catch {
      // ignore storage errors
    }
  }, [regionalCrs]);

  const [telemetry, setTelemetry] = useState<LiveTelemetry>({
    cursorLat: null,
    cursorLon: null,
    cursorElev: null,
    camAlt: 14500,
    camHeadingDeg: 205,
    camPitchDeg: -32,
    projectionLabel: 'WGS84 / EPSG:4978',
    zoomLevel: 12.6,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodeItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [toastError, setToastError] = useState<string | null>(null);
  const [exportToast, setExportToast] = useState<ExportDeliveryResult | null>(null);
  const [exportToastCopied, setExportToastCopied] = useState(false);
  const [exportToastSaving, setExportToastSaving] = useState(false);
  const [exportToastStatus, setExportToastStatus] = useState<string | null>(null);
  const [exportToastSaved, setExportToastSaved] = useState(false);
  const [undoDeleteState, setUndoDeleteState] = useState<{
    items: Array<{ feature: DrawnFeature; index: number }>;
    label: string;
  } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const showError = useCallback((msg: string) => {
    setToastError(msg);
  }, []);

  const pushUndoDelete = useCallback(
    (items: Array<{ feature: DrawnFeature; index: number }>, label: string) => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      setUndoDeleteState({ items, label });
      undoTimerRef.current = window.setTimeout(() => {
        setUndoDeleteState(null);
        undoTimerRef.current = null;
      }, 9000);
    },
    []
  );

  const handleDrawnFeatureCreate = useCallback(
    (type: DrawnFeature['type'], coords: DrawnCoord[], customName?: string) => {
      const id = `feat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const nowIso = new Date().toISOString();
      const metrics = computeDrawnFeatureMetrics(type, coords);
      setDrawnFeatures((prev) => {
        const sameTypeCount = prev.filter((f) => f.type === type).length + 1;
        const defaultName =
          customName ||
          (locale === 'ar'
            ? type === 'point'
              ? `نقطة ${sameTypeCount}`
              : type === 'line'
                ? `خط ${sameTypeCount}`
                : `مضلع ${sameTypeCount}`
            : type === 'point'
              ? `PT-${sameTypeCount}`
              : type === 'line'
                ? `Line-${sameTypeCount}`
                : `Poly-${sameTypeCount}`);
        const newFeat: DrawnFeature = {
          id,
          name: defaultName,
          type,
          color: drawColor,
          layer: type === 'point' ? 'POINTS' : type === 'line' ? 'LINES' : 'POLYGONS',
          coords,
          visible: true,
          lengthMeters: metrics.lengthMeters,
          areaSqMeters: metrics.areaSqMeters,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        return [newFeat, ...prev];
      });
      setSelectedDrawnId(id);
      setSelectedVertexIndex(type === 'point' ? 0 : null);
    },
    [drawColor, locale]
  );

  const handleDrawnFeatureUpdate = useCallback((id: string, coords: DrawnCoord[]) => {
    const nowIso = new Date().toISOString();
    setDrawnFeatures((prev) =>
      prev.map((f) => {
        if (f.id !== id) return f;
        const metrics = computeDrawnFeatureMetrics(f.type, coords);
        return {
          ...f,
          coords,
          lengthMeters: metrics.lengthMeters,
          areaSqMeters: metrics.areaSqMeters,
          updatedAt: nowIso,
        };
      })
    );
  }, []);

  const handleUpdateDrawnMeta = useCallback(
    (id: string, patch: Partial<Pick<DrawnFeature, 'name' | 'layer' | 'color' | 'notes' | 'visible'>>) => {
      const nowIso = new Date().toISOString();
      setDrawnFeatures((prev) =>
        prev.map((f) => (f.id === id ? { ...f, ...patch, updatedAt: nowIso } : f))
      );
    },
    []
  );

  const handleDeleteDrawnFeature = useCallback(
    (id: string) => {
      setDrawnFeatures((prev) => {
        const idx = prev.findIndex((f) => f.id === id);
        if (idx === -1) return prev;
        const removed = prev[idx];
        pushUndoDelete([{ feature: removed, index: idx }], `${t.deletedToast}: ${removed.name}`);
        return prev.filter((f) => f.id !== id);
      });
      setSelectedDrawnId((prev) => (prev === id ? null : prev));
      setSelectedVertexIndex(null);
    },
    [pushUndoDelete, t.deletedToast]
  );

  const handleUndoDelete = useCallback(() => {
    if (!undoDeleteState) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const itemsToRestore = [...undoDeleteState.items].sort((a, b) => a.index - b.index);
    setDrawnFeatures((prev) => {
      const next = [...prev];
      for (const entry of itemsToRestore) {
        if (!next.some((f) => f.id === entry.feature.id)) {
          const insertAt = Math.max(0, Math.min(next.length, entry.index));
          next.splice(insertAt, 0, entry.feature);
        }
      }
      return next;
    });
    setUndoDeleteState(null);
  }, [undoDeleteState]);

  const handleClearAllDrawn = useCallback(() => {
    setDrawnFeatures((prev) => {
      if (prev.length === 0) return prev;
      pushUndoDelete(
        prev.map((feature, index) => ({ feature, index })),
        `${t.clearedAllToast} (${prev.length})`
      );
      return [];
    });
    setSelectedDrawnId(null);
    setSelectedVertexIndex(null);
  }, [pushUndoDelete, t.clearedAllToast]);

  const handleDuplicateDrawnFeature = useCallback((id: string) => {
    const nowIso = new Date().toISOString();
    setDrawnFeatures((prev) => {
      const target = prev.find((f) => f.id === id);
      if (!target) return prev;
      const newId = `feat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const copy: DrawnFeature = {
        ...target,
        id: newId,
        name: `${target.name} (2)`,
        coords: target.coords.map((c) => ({
          lat: Number((c.lat + 0.0001).toFixed(7)),
          lon: Number((c.lon + 0.0001).toFixed(7)),
          elev: c.elev,
        })),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setSelectedDrawnId(newId);
      setSelectedVertexIndex(null);
      return [copy, ...prev];
    });
  }, []);

  const handleFlyToDrawnFeature = useCallback((feat: DrawnFeature) => {
    const viewer = viewerRef.current;
    if (!viewer || feat.coords.length === 0) return;
    if (feat.type === 'point' || feat.coords.length === 1) {
      const c = feat.coords[0];
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(c.lon, c.lat, Math.max(900, (c.elev || 0) + 1200)),
        orientation: { heading: 0, pitch: CesiumMath.toRadians(-45), roll: 0 },
        duration: 1.0,
      });
      setCoordinatePoint({
        lat: c.lat,
        lon: c.lon,
        elevation: c.elev,
        label: feat.name,
      });
      return;
    }
    const lons = feat.coords.map((c) => c.lon);
    const lats = feat.coords.map((c) => c.lat);
    const pad = 0.002;
    viewer.camera.flyTo({
      destination: Rectangle.fromDegrees(
        Math.min(...lons) - pad,
        Math.min(...lats) - pad,
        Math.max(...lons) + pad,
        Math.max(...lats) + pad
      ),
      duration: 1.1,
    });
  }, []);

  const handleAddPointByCoords = useCallback(
    (lat: number, lon: number, elev: number, name?: string) => {
      handleDrawnFeatureCreate('point', [{ lat, lon, elev }], name);
      setCoordinatePoint({ lat, lon, elevation: elev, label: name });
      const viewer = viewerRef.current;
      if (viewer) {
        viewer.camera.flyTo({
          destination: Cartesian3.fromDegrees(lon, lat, Math.max(900, elev + 1200)),
          orientation: { heading: 0, pitch: CesiumMath.toRadians(-45), roll: 0 },
          duration: 1.1,
        });
      }
    },
    [handleDrawnFeatureCreate]
  );

  const handleExportDrawn = useCallback(
    async (format: ExportFormatId) => {
      if (drawnFeatures.length === 0) return;
      try {
        setExportToastCopied(false);
        setExportToastStatus(null);
        setExportToastSaved(false);
        const result = await downloadExportedFeatures(
          drawnFeaturesToExportFeatures(drawnFeatures),
          format,
          'geosurvey-drawings',
          regionalCrs
        );
        if (result) {
          setExportToast(result);
          if (result.savedLocation) {
            setExportToastSaved(true);
            setExportToastStatus(`${t.exportSavedStatus}: ${result.savedLocation}`);
          } else if (result.triggeredAutoDownload) {
            setExportToastStatus(t.exportStartedStatus);
          }
        }
      } catch (err) {
        showError(err instanceof Error ? err.message : 'Export failed.');
      }
    },
    [drawnFeatures, regionalCrs, showError]
  );

  const handleSampleDemElevation = useCallback(async (lat: number, lon: number): Promise<number> => {
    const res = await sampleSingleElevationBound(viewerRef.current, lon, lat);
    return res.elevation;
  }, []);

  const handleSnapAllToDem = useCallback(async () => {
    const viewer = viewerRef.current;
    if (!viewer || drawnFeatures.length === 0) return;
    try {
      const nowIso = new Date().toISOString();
      let sourceLabel = 'Global DEM';
      const updated: DrawnFeature[] = [];
      for (const feat of drawnFeatures) {
        const { coords, elevationSource } = await snapCoordsToDem(viewer, feat.coords);
        sourceLabel = elevationSource;
        const metrics = computeDrawnFeatureMetrics(feat.type, coords);
        updated.push({
          ...feat,
          coords,
          lengthMeters: metrics.lengthMeters,
          areaSqMeters: metrics.areaSqMeters,
          updatedAt: nowIso,
        });
      }
      setDrawnFeatures(updated);
      showError(`${t.snappedToDemToast} (${sourceLabel})`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to snap drawings to DEM.');
    }
  }, [drawnFeatures, showError, t.snappedToDemToast]);

  const handleCogoStakeout = useCallback(
    async (
      startLat: number,
      startLon: number,
      bearingDeg: number,
      distanceM: number,
      verticalMode: 'deltaZ' | 'slopePct',
      verticalValue: number
    ) => {
      const startSample = await sampleSingleElevationBound(viewerRef.current, startLon, startLat);
      const startCoord: DrawnCoord = {
        lat: Number(startLat.toFixed(7)),
        lon: Number(startLon.toFixed(7)),
        elev: startSample.elevation,
      };
      const endCoord = computeCogoDestination(
        startCoord,
        bearingDeg,
        distanceM,
        verticalMode,
        verticalValue
      );
      handleDrawnFeatureCreate('line', [startCoord, endCoord], `COGO ${bearingDeg}° / ${distanceM}m`);
      handleDrawnFeatureCreate('point', [endCoord], `STK-${bearingDeg}°`);
      setCoordinatePoint({
        lat: endCoord.lat,
        lon: endCoord.lon,
        elevation: endCoord.elev,
        label: `STK ${bearingDeg}° · ${distanceM}m`,
        elevationSource: startSample.elevationSource,
      });
      const viewer = viewerRef.current;
      if (viewer) {
        viewer.camera.flyTo({
          destination: Cartesian3.fromDegrees(
            endCoord.lon,
            endCoord.lat,
            Math.max(850, endCoord.elev + Math.max(400, distanceM * 2.5))
          ),
          orientation: { heading: 0, pitch: CesiumMath.toRadians(-45), roll: 0 },
          duration: 1.0,
        });
      }
    },
    [handleDrawnFeatureCreate]
  );

  const handleComputeCutFillForFeature = useCallback(async (feat: DrawnFeature) => {
    const viewer = viewerRef.current;
    if (!viewer || feat.type !== 'polygon' || feat.coords.length < 3) return;
    cutFillPolygonRef.current = feat.coords;
    const res = await computeCutFillVolume(viewer, feat.coords, null, 18);
    setCutFillResult(res);
  }, []);

  const handleRecalcCutFill = useCallback(async (designElevation: number | null) => {
    const viewer = viewerRef.current;
    if (!viewer || cutFillPolygonRef.current.length < 3) return;
    const res = await computeCutFillVolume(viewer, cutFillPolygonRef.current, designElevation, 18);
    setCutFillResult(res);
  }, []);

  // Load backend capabilities (when reachable) and merge with client-local IndexedDB DEMs & datasets
  const refreshServerDatasets = useCallback(async () => {
    try {
      const [clientLocal, localDems] = await Promise.all([
        listClientDatasets(),
        listLocalDems(),
      ]);
      let serverTerrain: CompiledTerrainDataset[] = [];
      let serverLocal: LocalDatasetRecord[] = [];

      const hasBackend = await checkBackendAvailable();
      if (hasBackend) {
        const [healthRes, dsRes] = await Promise.all([
          safeFetchJson<{ gdalAvailable?: boolean }>('/api/health'),
          safeFetchJson<{ terrain?: CompiledTerrainDataset[]; local?: LocalDatasetRecord[] }>(
            '/api/datasets'
          ),
        ]);
        if (healthRes.ok && healthRes.isJson && healthRes.data) {
          setGdalAvailable(Boolean(healthRes.data.gdalAvailable));
        }
        if (dsRes.ok && dsRes.isJson && dsRes.data) {
          serverTerrain = dsRes.data.terrain || [];
          serverLocal = dsRes.data.local || [];
        }
      } else {
        setGdalAvailable(false);
      }

      const mergedMap = new Map<string, LocalDatasetRecord>();
      for (const item of sessionDatasetsRef.current) mergedMap.set(item.id, item);
      for (const item of clientLocal) {
        if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
      }
      for (const item of serverLocal) mergedMap.set(item.id, item);
      const mergedLocal = Array.from(mergedMap.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );

      const clientTerrainCompiled = localDems.map(gridToCompiledDataset);
      const mergedTerrain = [...clientTerrainCompiled, ...serverTerrain];

      setCompiledTerrains(mergedTerrain);
      setLocalDatasets(mergedLocal);

      const compiledAsProviders: TerrainProviderConfig[] = mergedTerrain.map((tr) => ({
        id: tr.id,
        name: tr.name,
        kind: tr.isClientLocal ? 'local-dem' : 'quantized-mesh',
        url: tr.layerUrl,
        attribution: tr.attribution,
        license: tr.license,
        bounds: tr.bounds,
        maxZoom: tr.maxZoom,
        minElevation: tr.minElevation,
        maxElevation: tr.maxElevation,
        sourceCrs: `${tr.sourceCrs} → ${tr.targetCrs}`,
        reprojectionEngine: tr.reprojectionEngine,
        isClientLocal: tr.isClientLocal,
      }));
      setTerrainList([...BUILTIN_TERRAIN_PROVIDERS, ...compiledAsProviders]);

      const localImageryProviders: ImageryProviderConfig[] = mergedLocal
        .filter((d) => d.category === 'imagery' && !d.bounds)
        .map((d) => ({
          id: d.id,
          name: `${d.name} (Offline)`,
          kind: 'local-xyz',
          url: d.url,
          attribution: d.attribution,
          license: d.license,
          maximumLevel: 19,
        }));
      setImageryList((prev) => {
        const customProviders = prev.filter((item) => !item.isBuiltin && item.kind !== 'local-xyz');
        return [...BUILTIN_IMAGERY_PROVIDERS, ...customProviders, ...localImageryProviders];
      });
    } catch {
      // Non-fatal on startup
    }
  }, []);

  useEffect(() => {
    refreshServerDatasets();
  }, [refreshServerDatasets]);

  // Keep live bilinear DEM elevation sampler synced to the currently active terrain provider
  useEffect(() => {
    const active = terrainList.find((tr) => tr.id === activeTerrainId);
    setActiveLocalDemId(active?.kind === 'local-dem' ? active.id : null);
  }, [activeTerrainId, terrainList]);

  const activeImagery = useMemo(
    () => imageryList.find((i) => i.id === activeImageryId) || imageryList[0],
    [imageryList, activeImageryId]
  );

  const activeTerrain = useMemo(
    () => terrainList.find((t) => t.id === activeTerrainId) || terrainList[0],
    [terrainList, activeTerrainId]
  );

  const handleViewerReady = useCallback((viewer: Viewer) => {
    viewerRef.current = viewer;
  }, []);

  const flyToCoordinates = useCallback((lon: number, lat: number, height: number, pitchDeg = -35) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(lon, lat, height),
      orientation: {
        heading: CesiumMath.toRadians(0),
        pitch: CesiumMath.toRadians(pitchDeg),
        roll: 0,
      },
      duration: 1.2,
    });
  }, []);

  const flyToBounds = useCallback((bounds: [number, number, number, number]) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const [west, south, east, north] = bounds;
    viewer.camera.flyTo({
      destination: Rectangle.fromDegrees(west, south, east, north),
      duration: 1.3,
    });
  }, []);

  const handleResetNorth = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.camera.flyTo({
      destination: viewer.camera.positionWC,
      orientation: {
        heading: 0,
        pitch: viewer.camera.pitch,
        roll: 0,
      },
      duration: 0.6,
    });
  };

  const handleZoom = (factor: number) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const alt = viewer.camera.positionCartographic?.height || 10000;
    const step = Math.max(1.5, Math.abs(alt * factor));
    if (factor > 0) viewer.camera.zoomIn(step);
    else viewer.camera.zoomOut(step);
  };

  const handleHome = () => {
    flyToCoordinates(7.7491, 46.0207, 14500, -32);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;

    // Support direct "lat, lon" coordinate entry
    const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lon = Number(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        flyToCoordinates(lon, lat, 4500, -35);
        setSearchResults([]);
        return;
      }
    }

    setSearching(true);
    try {
      const hasBackend = await checkBackendAvailable();
      let items: GeocodeItem[] | null = null;

      if (hasBackend) {
        const res = await safeFetchJson<GeocodeItem[]>(`/api/geocode?q=${encodeURIComponent(q)}`);
        if (res.ok && res.isJson && Array.isArray(res.data)) {
          items = res.data;
        }
      }

      if (!items) {
        const nomRes = await safeFetchJson<GeocodeItem[]>(
          `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(q)}`,
          { headers: { Accept: 'application/json' } }
        );
        if (nomRes.ok && nomRes.isJson && Array.isArray(nomRes.data)) {
          items = nomRes.data;
        }
      }

      if (items) {
        setSearchResults(items);
      } else {
        showError('Geocoding search unavailable.');
      }
    } catch {
      showError('Geocoding search unavailable.');
    } finally {
      setSearching(false);
    }
  };

  const handleLoadOsmBuildings = async () => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    setOsmLoading(true);
    setToastError(null);
    try {
      const camRect = viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid);
      const centerCarto = viewer.camera.positionCartographic;
      const centerLon = CesiumMath.toDegrees(centerCarto.longitude);
      const centerLat = CesiumMath.toDegrees(centerCarto.latitude);

      // Keep query box compact (<= 0.025 deg per axis) so Overpass responds swiftly with rich 3D footprints
      let west = centerLon - 0.012;
      let east = centerLon + 0.012;
      let south = centerLat - 0.01;
      let north = centerLat + 0.01;

      if (camRect) {
        const rw = CesiumMath.toDegrees(camRect.west);
        const re = CesiumMath.toDegrees(camRect.east);
        const rs = CesiumMath.toDegrees(camRect.south);
        const rn = CesiumMath.toDegrees(camRect.north);
        const midLon = (rw + re) * 0.5;
        const midLat = (rs + rn) * 0.5;
        const halfLon = Math.min(0.015, Math.max(0.006, (re - rw) * 0.35));
        const halfLat = Math.min(0.015, Math.max(0.006, (rn - rs) * 0.35));
        west = midLon - halfLon;
        east = midLon + halfLon;
        south = midLat - halfLat;
        north = midLat + halfLat;
      }

      if (osmDataSourceRef.current) {
        viewer.dataSources.remove(osmDataSourceRef.current, true);
        osmDataSourceRef.current = null;
      }

      const result = await loadOsmBuildingsInExtent(viewer, { west, south, east, north });
      await viewer.dataSources.add(result.dataSource);
      osmDataSourceRef.current = result.dataSource;
      setOsmBuildingCount(result.buildingCount);
      setOsmVisible(true);

      if (result.buildingCount === 0) {
        showError(t.noOsmFound);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load OSM 3D buildings.');
    } finally {
      setOsmLoading(false);
    }
  };

  const handleToggleOsmBuildings = () => {
    if (!osmDataSourceRef.current) return;
    const next = !osmVisible;
    osmDataSourceRef.current.show = next;
    setOsmVisible(next);
  };

  const handleClearOsmBuildings = () => {
    const viewer = viewerRef.current;
    if (viewer && osmDataSourceRef.current) {
      viewer.dataSources.remove(osmDataSourceRef.current, true);
    }
    osmDataSourceRef.current = null;
    setOsmBuildingCount(null);
  };

  const resolveClientUrl = async (record: LocalDatasetRecord): Promise<string> => {
    if (!record.isClientLocal) return record.url;
    const live = getSessionObjectUrl(record.id);
    if (live) return live;
    if (record.url.startsWith('blob:') || record.url.startsWith('session://')) {
      const blob = await getClientDatasetBlob(record.id);
      if (blob) {
        const created = URL.createObjectURL(blob);
        registerSessionObjectUrl(record.id, created);
        return created;
      }
    }
    return record.url;
  };

  const handleMountLocalDataset = async (record: LocalDatasetRecord) => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    try {
      if (record.category === 'imagery') {
        if (record.bounds) {
          if (geotiffOverlaysRef.current.has(record.id)) {
            flyToBounds(record.bounds);
            setActiveTab('layers');
            return;
          }
          const resolvedUrl = await resolveClientUrl(record);
          const provider = await instantiateGeoTiffOverlayProvider(
            resolvedUrl,
            record.bounds,
            record.attribution
          );
          const layer = viewer.imageryLayers.addImageryProvider(provider);
          geotiffOverlaysRef.current.set(record.id, { layer, bounds: record.bounds });
          setVectorLayers((prev) => [
            ...prev.filter((l) => l.id !== record.id),
            {
              id: record.id,
              name: record.name,
              format: record.format,
              featureCount: 1,
              visible: true,
              opacity: 1,
              isRasterOverlay: true,
              canExport: false,
              attribution: record.attribution,
              license: record.license,
            },
          ]);
          flyToBounds(record.bounds);
          setActiveTab('layers');
          return;
        }
        setActiveImageryId(record.id);
        setActiveTab('layers');
        return;
      }

      if (record.category === '3dtiles') {
        if (tiles3dSourcesRef.current.has(record.id)) {
          const existing = tiles3dSourcesRef.current.get(record.id)!;
          if (existing.kind === 'tileset') await viewer.flyTo(existing.tileset);
          return;
        }
        const resolvedUrl = await resolveClientUrl(record);
        const loaded = await loadLocal3DDataset(viewer, resolvedUrl, record.format);
        tiles3dSourcesRef.current.set(record.id, loaded);
        setTiles3dLayers((prev) => [
          ...prev.filter((l) => l.id !== record.id),
          {
            id: record.id,
            name: record.name,
            format: record.format,
            visible: true,
            attribution: record.attribution,
            license: record.license,
          },
        ]);
        setActiveTab('layers');
        return;
      }

      if (record.category === 'vectors') {
        if (vectorSourcesRef.current.has(record.id)) {
          vectorSourcesRef.current.get(record.id)!.flyTo(viewer);
          return;
        }
        const handle = await loadVectorDataset(
          viewer,
          record.url,
          record.format,
          record.name,
          record.id
        );
        vectorSourcesRef.current.set(record.id, handle);
        setVectorLayers((prev) => [
          ...prev.filter((l) => l.id !== record.id),
          {
            id: record.id,
            name: record.name,
            format: record.format,
            featureCount: handle.featureCount,
            visible: true,
            opacity: 1,
            clampedToGround: true,
            lineWidth: handle.kind === 'primitives' ? 1.5 : 2.5,
            pointSize: handle.kind === 'primitives' ? 5 : 6,
            showLabels: true,
            geomStats: handle.geomStats,
            subLayers: handle.subLayers,
            canExport: true,
            attribution: record.attribution,
            license: record.license,
          },
        ]);
        setActiveTab('layers');
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to mount local dataset.');
    }
  };

  const handleDeleteLocalDataset = async (record: LocalDatasetRecord) => {
    const viewer = viewerRef.current;
    if (viewer) {
      if (geotiffOverlaysRef.current.has(record.id)) {
        const entry = geotiffOverlaysRef.current.get(record.id)!;
        viewer.imageryLayers.remove(entry.layer, true);
        geotiffOverlaysRef.current.delete(record.id);
        setVectorLayers((prev) => prev.filter((l) => l.id !== record.id));
      }
      if (vectorSourcesRef.current.has(record.id)) {
        vectorSourcesRef.current.get(record.id)!.remove(viewer);
        vectorSourcesRef.current.delete(record.id);
        setVectorLayers((prev) => prev.filter((l) => l.id !== record.id));
      }
      if (tiles3dSourcesRef.current.has(record.id)) {
        const item = tiles3dSourcesRef.current.get(record.id)!;
        if (item.kind === 'tileset') viewer.scene.primitives.remove(item.tileset);
        else viewer.entities.removeById(item.entityId);
        tiles3dSourcesRef.current.delete(record.id);
        setTiles3dLayers((prev) => prev.filter((l) => l.id !== record.id));
      }
    }
    sessionDatasetsRef.current = sessionDatasetsRef.current.filter((d) => d.id !== record.id);
    if (record.isClientLocal) {
      await deleteClientDataset(record.id);
    } else if (await checkBackendAvailable()) {
      await safeFetchJson(`/api/datasets/${record.category}/${record.id}`, { method: 'DELETE' });
    }
    await refreshServerDatasets();
  };

  const handleDeleteTerrain = async (id: string) => {
    if (activeTerrainId === id) {
      setActiveTerrainId('terrarium-global');
      setActiveLocalDemId(null);
    }
    const target = compiledTerrains.find((tr) => tr.id === id);
    if (target?.isClientLocal) {
      await deleteLocalDem(id);
    } else if (await checkBackendAvailable()) {
      await safeFetchJson(`/api/datasets/terrain/${id}`, { method: 'DELETE' });
    }
    await refreshServerDatasets();
  };

  const openWorkspaceTab = (tab: WorkspaceTab) => {
    if (isMobile && drawerOpen && activeTab === tab) {
      setDrawerOpen(false);
      return;
    }
    setActiveTab(tab);
    setDrawerOpen(true);
  };

  const tabItems: Array<{ id: WorkspaceTab; label: string; navLabel: string; icon: typeof Layers }> = [
    { id: 'layers', label: t.tabLayers, navLabel: t.navProviders, icon: Layers },
    { id: 'survey', label: t.tabSurvey, navLabel: t.navSurvey, icon: Ruler },
    { id: 'pipeline', label: t.tabPipeline, navLabel: t.navPipeline, icon: Mountain },
    { id: 'local', label: t.tabLocal, navLabel: t.navLocal, icon: HardDrive },
  ];

  const activeTabMeta = tabItems.find((item) => item.id === activeTab) || tabItems[0];

  const collapseIfMobile = () => {
    if (isMobile) setDrawerOpen(false);
  };

  const renderActiveDrawerContent = () => (
    <>
      {activeTab === 'layers' && (
        <DrawerProviders
          t={t}
          imageryList={imageryList}
          activeImageryId={activeImageryId}
          onSelectImagery={(id) => {
            setActiveImageryId(id);
            collapseIfMobile();
          }}
          onAddImagery={(cfg) => {
            setImageryList((prev) => {
              const next = [...prev, cfg];
              try {
                const custom = next.filter((item) => !item.isBuiltin && item.kind !== 'local-xyz');
                localStorage.setItem('geosurvey_custom_imagery_v1', JSON.stringify(custom));
              } catch {
                // Ignore storage quota errors
              }
              return next;
            });
            setActiveImageryId(cfg.id);
          }}
          onRemoveImagery={(id) => {
            setImageryList((prev) => {
              const next = prev.filter((item) => item.id !== id || item.isBuiltin);
              try {
                const custom = next.filter((item) => !item.isBuiltin && item.kind !== 'local-xyz');
                localStorage.setItem('geosurvey_custom_imagery_v1', JSON.stringify(custom));
              } catch {
                // Ignore storage quota errors
              }
              return next;
            });
            if (activeImageryId === id) {
              setActiveImageryId('esri-world-imagery');
            }
          }}
          onChangeImageryMaxZoom={(id, maxZoom) => {
            setImageryList((prev) =>
              prev.map((item) => (item.id === id ? { ...item, maximumLevel: maxZoom } : item))
            );
          }}
          terrainList={terrainList}
          activeTerrainId={activeTerrainId}
          onSelectTerrain={(id) => {
            setActiveTerrainId(id);
            collapseIfMobile();
          }}
          onAddTerrain={(cfg) => {
            setTerrainList((prev) => [...prev, cfg]);
            setActiveTerrainId(cfg.id);
          }}
          onFlyToBounds={(bounds) => {
            flyToBounds(bounds);
            collapseIfMobile();
          }}
          osmLoading={osmLoading}
          osmBuildingCount={osmBuildingCount}
          osmVisible={osmVisible}
          onLoadOsmBuildings={handleLoadOsmBuildings}
          onToggleOsmBuildings={handleToggleOsmBuildings}
          onClearOsmBuildings={handleClearOsmBuildings}
          onFlyToPreset={(lon, lat, h, pitch) => {
            flyToCoordinates(lon, lat, h, pitch);
            collapseIfMobile();
          }}
          vectorLayers={vectorLayers}
          onToggleVectorLayer={(id) => {
            const overlay = geotiffOverlaysRef.current.get(id);
            if (overlay) {
              overlay.layer.show = !overlay.layer.show;
              setVectorLayers((prev) =>
                prev.map((l) => (l.id === id ? { ...l, visible: overlay.layer.show } : l))
              );
              return;
            }
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextVisible = !l.visible;
                handle.setVisible(nextVisible);
                return { ...l, visible: nextVisible };
              })
            );
          }}
          onChangeVectorOpacity={(id, opacity) => {
            const clamped = Math.max(0, Math.min(1, opacity));
            const overlay = geotiffOverlaysRef.current.get(id);
            if (overlay) {
              overlay.layer.alpha = clamped;
              overlay.layer.show = clamped > 0;
              setVectorLayers((prev) =>
                prev.map((l) => (l.id === id ? { ...l, opacity: clamped, visible: clamped > 0 } : l))
              );
              return;
            }
            const handle = vectorSourcesRef.current.get(id);
            if (handle) {
              handle.setOpacity(clamped);
              handle.setVisible(clamped > 0);
            }
            setVectorLayers((prev) =>
              prev.map((l) => (l.id === id ? { ...l, opacity: clamped, visible: clamped > 0 } : l))
            );
          }}
          onToggleSubLayer={(id, subLayerName) => {
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextSubs = (l.subLayers || []).map((s) => {
                  if (s.name !== subLayerName) return s;
                  const nextVis = !s.visible;
                  handle.setSubLayerVisible(subLayerName, nextVis);
                  return { ...s, visible: nextVis };
                });
                return { ...l, subLayers: nextSubs };
              })
            );
          }}
          onToggleAllSubLayers={(id, visible) => {
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            handle.setAllSubLayersVisible(visible);
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextSubs = (l.subLayers || []).map((s) => ({ ...s, visible }));
                return { ...l, subLayers: nextSubs };
              })
            );
          }}
          onChangeLayerColor={(id, hexColor) => {
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            handle.setLayerColor(hexColor);
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextSubs = (l.subLayers || []).map((s) => ({ ...s, color: hexColor }));
                return { ...l, overrideColor: hexColor, subLayers: nextSubs };
              })
            );
          }}
          onChangeSubLayerColor={(id, subLayerName, hexColor) => {
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            handle.setSubLayerColor(subLayerName, hexColor);
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextSubs = (l.subLayers || []).map((s) =>
                  s.name === subLayerName ? { ...s, color: hexColor } : s
                );
                return { ...l, subLayers: nextSubs };
              })
            );
          }}
          onResetLayerColors={(id) => {
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            handle.resetColors();
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextSubs = (l.subLayers || []).map((s) => ({
                  ...s,
                  color: s.originalColor || s.color,
                }));
                return { ...l, overrideColor: undefined, subLayers: nextSubs };
              })
            );
          }}
          onChangeLayerLineWidth={(id, width) => {
            const handle = vectorSourcesRef.current.get(id);
            if (handle) handle.setLineWidth(width);
            setVectorLayers((prev) =>
              prev.map((l) => (l.id === id ? { ...l, lineWidth: width } : l))
            );
          }}
          onChangeLayerPointSize={(id, size) => {
            const handle = vectorSourcesRef.current.get(id);
            if (handle) handle.setPointSize(size);
            setVectorLayers((prev) =>
              prev.map((l) => (l.id === id ? { ...l, pointSize: size } : l))
            );
          }}
          onToggleLayerLabels={(id) => {
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextShow = l.showLabels === false;
                handle.setLabelsVisible(nextShow);
                return { ...l, showLabels: nextShow };
              })
            );
          }}
          onFlyToSubLayer={(id, subLayerName) => {
            const handle = vectorSourcesRef.current.get(id);
            if (handle && viewerRef.current) {
              handle.flyToSubLayer(viewerRef.current, subLayerName);
              collapseIfMobile();
            }
          }}
          onToggleVectorClamp={(id) => {
            const handle = vectorSourcesRef.current.get(id);
            if (!handle) return;
            setVectorLayers((prev) =>
              prev.map((l) => {
                if (l.id !== id) return l;
                const nextClamp = l.clampedToGround === false;
                handle.setClampToGround(nextClamp);
                return { ...l, clampedToGround: nextClamp };
              })
            );
          }}
          onExportVectorLayer={async (id, format) => {
            const handle = vectorSourcesRef.current.get(id);
            const meta = vectorLayers.find((l) => l.id === id);
            if (!handle || !meta) return;
            try {
              const rawFc = handle.extractExportGeoJson();
              const exportFeatures = await geoJsonToExportFeaturesAsync(rawFc);
              if (exportFeatures.length === 0) {
                showError(t.exportEmptySubLayers);
                return;
              }
              setExportToastCopied(false);
              setExportToastStatus(null);
              setExportToastSaved(false);
              const result = await downloadExportedFeatures(exportFeatures, format, meta.name, regionalCrs);
              if (result) {
                setExportToast(result);
                if (result.savedLocation) {
                  setExportToastSaved(true);
                  setExportToastStatus(`${t.exportSavedStatus}: ${result.savedLocation}`);
                } else if (result.triggeredAutoDownload) {
                  setExportToastStatus(t.exportStartedStatus);
                }
              }
            } catch (err) {
              showError(err instanceof Error ? err.message : 'Export failed.');
            }
          }}
          onFlyToVectorLayer={(id) => {
            const overlay = geotiffOverlaysRef.current.get(id);
            if (overlay) {
              flyToBounds(overlay.bounds);
              collapseIfMobile();
              return;
            }
            const handle = vectorSourcesRef.current.get(id);
            if (handle && viewerRef.current) {
              handle.flyTo(viewerRef.current);
              collapseIfMobile();
            }
          }}
          onRemoveVectorLayer={(id) => {
            const overlay = geotiffOverlaysRef.current.get(id);
            if (overlay && viewerRef.current) {
              viewerRef.current.imageryLayers.remove(overlay.layer, true);
              geotiffOverlaysRef.current.delete(id);
              setVectorLayers((prev) => prev.filter((l) => l.id !== id));
              return;
            }
            const handle = vectorSourcesRef.current.get(id);
            if (handle && viewerRef.current) handle.remove(viewerRef.current);
            vectorSourcesRef.current.delete(id);
            setVectorLayers((prev) => prev.filter((l) => l.id !== id));
          }}
          tiles3dLayers={tiles3dLayers}
          onToggle3DTilesLayer={(id) => {
            const item = tiles3dSourcesRef.current.get(id);
            if (!item || !viewerRef.current) return;
            let visible = true;
            if (item.kind === 'tileset') {
              item.tileset.show = !item.tileset.show;
              visible = item.tileset.show;
            } else {
              const ent = viewerRef.current.entities.getById(item.entityId);
              if (ent) {
                ent.show = !ent.show;
                visible = ent.show;
              }
            }
            setTiles3dLayers((prev) =>
              prev.map((l) => (l.id === id ? { ...l, visible } : l))
            );
          }}
          onFlyTo3DTilesLayer={(id) => {
            const item = tiles3dSourcesRef.current.get(id);
            if (!item || !viewerRef.current) return;
            if (item.kind === 'tileset') viewerRef.current.flyTo(item.tileset);
            else {
              const ent = viewerRef.current.entities.getById(item.entityId);
              if (ent) viewerRef.current.flyTo(ent);
            }
            collapseIfMobile();
          }}
          onRemove3DTilesLayer={(id) => {
            const item = tiles3dSourcesRef.current.get(id);
            if (item && viewerRef.current) {
              if (item.kind === 'tileset') viewerRef.current.scene.primitives.remove(item.tileset);
              else viewerRef.current.entities.removeById(item.entityId);
            }
            tiles3dSourcesRef.current.delete(id);
            setTiles3dLayers((prev) => prev.filter((l) => l.id !== id));
          }}
        />
      )}

      {activeTab === 'survey' && (
        <DrawerSurvey
          t={t}
          surveyTool={surveyTool}
          onSelectTool={(toolMode) => {
            setSurveyTool(toolMode);
            setProbeResult(null);
            setMeasurementResult(null);
            setProfileResult(null);
            if (toolMode === 'coords' || toolMode === 'draw-point') {
              setSelectedFeature(null);
            }
            if (toolMode !== 'none') collapseIfMobile();
          }}
          onClearSurvey={() => {
            setClearSurveySignal((s) => s + 1);
            setProbeResult(null);
            setCutFillResult(null);
            cutFillPolygonRef.current = [];
            setMeasurementResult(null);
            setProfileResult(null);
            setHoveredProfilePoint(null);
            setCoordinatePoint(null);
          }}
          probeResult={probeResult}
          measurementResult={measurementResult}
          shadowsEnabled={shadowsEnabled}
          onToggleShadows={() => setShadowsEnabled((s) => !s)}
          sunHourUtc={sunHourUtc}
          onChangeSunHour={setSunHourUtc}
          terrainExaggeration={terrainExaggeration}
          onChangeExaggeration={setTerrainExaggeration}
          drawnFeatures={drawnFeatures}
          selectedDrawnId={selectedDrawnId}
          selectedVertexIndex={selectedVertexIndex}
          drawColor={drawColor}
          onChangeDrawColor={setDrawColor}
          onSelectDrawnFeature={(id, vIdx) => {
            setSelectedDrawnId(id);
            setSelectedVertexIndex(vIdx ?? null);
          }}
          onUpdateDrawnMeta={handleUpdateDrawnMeta}
          onUpdateDrawnCoords={handleDrawnFeatureUpdate}
          onDeleteDrawnFeature={handleDeleteDrawnFeature}
          onDuplicateDrawnFeature={handleDuplicateDrawnFeature}
          onClearAllDrawn={handleClearAllDrawn}
          onFlyToDrawnFeature={(feat) => {
            handleFlyToDrawnFeature(feat);
            collapseIfMobile();
          }}
          onAddPointByCoords={(lat, lon, elev, name) => {
            handleAddPointByCoords(lat, lon, elev, name);
            collapseIfMobile();
          }}
          onExportDrawn={handleExportDrawn}
          activeDemName={activeTerrain?.kind === 'local-dem' ? activeTerrain.name : null}
          cutFillResult={cutFillResult}
          onRecalcCutFill={handleRecalcCutFill}
          onComputeCutFillForFeature={handleComputeCutFillForFeature}
          onSnapAllToDem={handleSnapAllToDem}
          onSampleDemElevation={handleSampleDemElevation}
          onCogoStakeout={handleCogoStakeout}
          lastCoordHint={
            coordinatePoint
              ? {
                  lat: coordinatePoint.lat,
                  lon: coordinatePoint.lon,
                  elev: coordinatePoint.elevation,
                }
              : drawnFeatures[0]?.coords[0] || null
          }
        />
      )}

      {activeTab === 'pipeline' && (
        <DrawerPipeline
          t={t}
          compiledTerrains={compiledTerrains}
          activeTerrainId={activeTerrainId}
          gdalAvailable={gdalAvailable}
          onCompiled={async (ds) => {
            await refreshServerDatasets();
            setActiveTerrainId(ds.id);
            flyToBounds(ds.bounds);
            collapseIfMobile();
          }}
          onActivateTerrain={(id, bounds) => {
            setActiveTerrainId(id);
            if (bounds) flyToBounds(bounds);
            collapseIfMobile();
          }}
          onDeleteTerrain={handleDeleteTerrain}
        />
      )}

      {activeTab === 'local' && (
        <DrawerLocalStore
          t={t}
          datasets={localDatasets}
          preferredProjectedCrs={regionalCrs}
          getHintLonLat={() => {
            const carto = viewerRef.current?.camera.positionCartographic;
            if (!carto) return null;
            const lon = CesiumMath.toDegrees(carto.longitude);
            const lat = CesiumMath.toDegrees(carto.latitude);
            return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
          }}
          onUploaded={async (rec) => {
            if (rec.isClientLocal) {
              sessionDatasetsRef.current = [
                rec,
                ...sessionDatasetsRef.current.filter((d) => d.id !== rec.id),
              ];
            }
            await refreshServerDatasets();
            await handleMountLocalDataset(rec);
            collapseIfMobile();
          }}
          onLoadDataset={async (rec) => {
            await handleMountLocalDataset(rec);
            collapseIfMobile();
          }}
          onDeleteDataset={handleDeleteLocalDataset}
        />
      )}
    </>
  );

  return (
    <div className="flex flex-col w-screen h-[100dvh] bg-[#090C10] text-slate-100 overflow-hidden pt-safe">
      {/* Top Bar: Official Logo + Brand — Desktop Nav Links — Primary CTA / Mobile Language Switch */}
      <header className="h-12 shrink-0 flex items-center justify-between gap-3 md:gap-8 px-3 md:px-5 border-b border-slate-800 bg-[#0B0F15] z-30">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            handleHome();
          }}
          className="flex items-center gap-2 text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          <img
            src="/favicon.png"
            alt="GeoSurvey"
            className="w-6 h-6 rounded-md object-cover border border-cyan-500/35 shrink-0"
          />
          <span>GeoSurvey</span>
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {tabItems.map((nav) => {
            const active = drawerOpen && activeTab === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => openWorkspaceTab(nav.id)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-cyan-400 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {nav.navLabel}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {/* Mobile Language Toggle in Header to keep floating map clean */}
          <button
            type="button"
            onClick={() => setLocale((prev) => (prev === 'ar' ? 'en' : 'ar'))}
            className="md:hidden flex items-center gap-1 border border-slate-700/80 bg-[#0D1219] px-2.5 py-1.5 rounded text-xs font-medium text-slate-200 active:bg-slate-800"
            title="Switch Language / تبديل اللغة"
          >
            <Languages className="w-3.5 h-3.5 text-cyan-400" />
            <span>{locale === 'ar' ? 'EN' : 'عربي'}</span>
          </button>

          <button
            type="button"
            onClick={() => openWorkspaceTab('local')}
            className="hidden sm:inline-flex bg-cyan-600 hover:bg-cyan-500 px-3.5 md:px-4 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t.importDatasetCta}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {/* Desktop Precision Side Drawer */}
        {drawerOpen && !isMobile && (
          <aside className="hidden md:flex w-[360px] shrink-0 h-full border-e border-slate-800 bg-[#11161E] flex-col z-20">
            <div className="grid grid-cols-4 border-b border-slate-800 bg-[#0D1219] shrink-0">
              {tabItems.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    activeTab === tab.id
                      ? 'border-cyan-400 text-white bg-[#11161E]'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto geosurvey-scroll p-4">
              {renderActiveDrawerContent()}
            </div>
          </aside>
        )}

        {/* Main CesiumJS 2D/3D Globe Stage */}
        <main className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
          <CesiumViewport
            t={t}
            projectionMode={projectionMode}
            activeImagery={activeImagery}
            activeTerrain={activeTerrain}
            shadowsEnabled={shadowsEnabled}
            sunHourUtc={sunHourUtc}
            terrainExaggeration={terrainExaggeration}
            surveyTool={surveyTool}
            clearSurveySignal={clearSurveySignal}
            hoveredProfilePoint={hoveredProfilePoint}
            drawnFeatures={drawnFeatures}
            selectedDrawnId={selectedDrawnId}
            selectedVertexIndex={selectedVertexIndex}
            drawColor={drawColor}
            coordinatePoint={coordinatePoint}
            onViewerReady={handleViewerReady}
            onTelemetryChange={setTelemetry}
            onProbeResult={setProbeResult}
            onMeasurementResult={setMeasurementResult}
            onProfileResult={setProfileResult}
            onFeatureSelected={(feat) => {
              setSelectedFeature(feat);
              if (feat && surveyTool === 'none') {
                // Keep coordinate card visible when inspecting a drawn point
              }
            }}
            onCoordinatePicked={(coord) => {
              setCoordinatePoint(coord);
              if (coord && (surveyTool === 'coords' || surveyTool === 'draw-point')) {
                setSelectedFeature(null);
              }
            }}
            onDrawnFeatureCreate={(type, coords) => handleDrawnFeatureCreate(type, coords)}
            onDrawnFeatureUpdate={handleDrawnFeatureUpdate}
            onDrawnFeatureSelect={(id, vIdx) => {
              setSelectedDrawnId(id);
              setSelectedVertexIndex(vIdx ?? null);
            }}
            onDrawnFeatureDelete={handleDeleteDrawnFeature}
            onStartEditMode={(id) => {
              setSelectedDrawnId(id);
              setSelectedVertexIndex(null);
              setSurveyTool('edit');
            }}
            onFinishEditMode={() => {
              setSurveyTool('none');
              setSelectedVertexIndex(null);
            }}
            onCutFillResult={(res, polyCoords) => {
              cutFillPolygonRef.current = polyCoords;
              setCutFillResult(res);
              if (res) {
                setActiveTab('survey');
                setDrawerOpen(true);
              }
            }}
            onError={showError}
          />

          {/* Desktop Drawer Collapse Toggle */}
          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            className="hidden md:flex absolute top-3 start-3 z-20 items-center justify-center w-8 h-8 border border-slate-700/80 bg-[#0B0F15]/85 backdrop-blur-md text-slate-200 hover:text-white hover:border-slate-500 transition-colors"
            aria-label={drawerOpen ? t.collapseDrawer : t.expandDrawer}
          >
            {locale === 'ar' ? (
              drawerOpen ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />
            ) : drawerOpen ? (
              <ChevronLeft className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </button>

          {/* ===== MOBILE COMPACT COLLAPSIBLE TOP CONTROLS (Galaxy A15 optimized) ===== */}
          <div className="md:hidden absolute top-2.5 inset-x-2.5 z-20 flex flex-col gap-2 pointer-events-none">
            {mobileSearchOpen ? (
              <div className="relative pointer-events-auto">
                <form
                  onSubmit={(e) => {
                    handleSearch(e);
                  }}
                  className="flex items-center rounded-lg border border-cyan-500/60 bg-[#0B0F15]/95 backdrop-blur-md shadow-xl"
                >
                  <Search className="w-4 h-4 text-cyan-400 ms-3 shrink-0" />
                  <input
                    type="text"
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t.searchPlaceholder}
                    className="flex-1 min-w-0 bg-transparent px-2.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                      setMobileSearchOpen(false);
                    }}
                    className="p-2.5 text-slate-400 hover:text-white"
                    aria-label="Close search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </form>

                {(searching || searchResults.length > 0) && (
                  <div className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0D1219]/98 backdrop-blur-md shadow-2xl divide-y divide-slate-800 max-h-56 overflow-y-auto touch-scroll">
                    {searching && <div className="px-3 py-2.5 text-xs text-slate-400">{t.searchingOsm}</div>}
                    {searchResults.map((item) => (
                      <button
                        key={item.place_id}
                        type="button"
                        onClick={() => {
                          flyToCoordinates(Number(item.lon), Number(item.lat), 3200, -34);
                          setSearchResults([]);
                          setMobileSearchOpen(false);
                        }}
                        className="w-full text-start px-3 py-2.5 text-xs text-slate-200 active:bg-slate-800"
                      >
                        <div className="truncate font-medium">{item.display_name.split(',')[0]}</div>
                        <div className="truncate text-[11px] text-slate-500">{item.display_name}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                {/* Compact 3D / 2D / 2.5D pill switcher */}
                <div className="pointer-events-auto flex items-center rounded-lg border border-slate-700/80 bg-[#0B0F15]/88 backdrop-blur-md p-0.5 shadow-lg">
                  {(
                    [
                      { id: '3D', label: '3D' },
                      { id: '2D', label: '2D' },
                      { id: 'COLUMBUS', label: '2.5D' },
                    ] as Array<{ id: ProjectionMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setProjectionMode(m.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                        projectionMode === m.id
                          ? 'bg-cyan-600 text-white'
                          : 'text-slate-300 active:bg-slate-800'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {/* Compact Coordinates, Search & Collapsible Camera Actions */}
                <div className="pointer-events-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next = surveyTool === 'coords' ? 'none' : 'coords';
                      setSurveyTool(next);
                      if (next === 'coords') setSelectedFeature(null);
                    }}
                    className={`flex items-center justify-center w-9 h-9 rounded-lg border backdrop-blur-md shadow-lg transition-colors ${
                      surveyTool === 'coords'
                        ? 'border-cyan-500/80 bg-cyan-600 text-white'
                        : 'border-slate-700/80 bg-[#0B0F15]/88 text-slate-200 active:bg-slate-800'
                    }`}
                    aria-label={t.toolCoords}
                    title={t.toolCoords}
                  >
                    <MousePointerClick className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileSearchOpen(true)}
                    className="flex items-center justify-center w-9 h-9 rounded-lg border border-slate-700/80 bg-[#0B0F15]/88 backdrop-blur-md text-slate-200 active:bg-slate-800 shadow-lg"
                    aria-label={t.searchPlaceholder}
                  >
                    <Search className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileControlsOpen((v) => !v)}
                    className={`flex items-center justify-center w-9 h-9 rounded-lg border backdrop-blur-md shadow-lg transition-colors ${
                      mobileControlsOpen
                        ? 'border-cyan-500/70 bg-cyan-600/90 text-white'
                        : 'border-slate-700/80 bg-[#0B0F15]/88 text-slate-200 active:bg-slate-800'
                    }`}
                    aria-label="Camera controls"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Collapsible Mobile Vertical Camera Toolbar */}
            {mobileControlsOpen && !mobileSearchOpen && (
              <div className="self-end pointer-events-auto flex flex-col rounded-lg border border-slate-700/80 bg-[#0B0F15]/92 backdrop-blur-md divide-y divide-slate-800 shadow-xl">
                <button
                  type="button"
                  onClick={handleResetNorth}
                  className="p-2.5 text-slate-200 active:bg-slate-800"
                  title={t.alignNorth}
                >
                  <Compass className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleZoom(0.4)}
                  className="p-2.5 text-slate-200 active:bg-slate-800"
                  title={t.zoomIn}
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleZoom(-0.5)}
                  className="p-2.5 text-slate-200 active:bg-slate-800"
                  title={t.zoomOut}
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleHome}
                  className="p-2.5 text-slate-200 active:bg-slate-800"
                  title={t.homeExtent}
                >
                  <Home className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* ===== DESKTOP FLOATING GEOSPATIAL & LANGUAGE CONTROLS ===== */}
          <div className="hidden md:flex absolute top-3 end-3 z-20 flex-wrap items-center justify-end gap-2 pointer-events-none">
            {/* Location Geocoder (Nominatim OSM - Zero API Key) */}
            <div className="relative pointer-events-auto">
              <form onSubmit={handleSearch} className="flex items-center border border-slate-700/80 bg-[#0B0F15]/90 backdrop-blur-md">
                <Search className="w-3.5 h-3.5 text-slate-400 ms-2.5 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  className="w-48 lg:w-56 bg-transparent px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                    }}
                    className="pe-2 text-slate-500 hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </form>

              {(searching || searchResults.length > 0) && (
                <div className="absolute end-0 mt-1 w-72 border border-slate-700 bg-[#0D1219]/95 backdrop-blur-md shadow-xl divide-y divide-slate-800 max-h-64 overflow-y-auto">
                  {searching && <div className="px-3 py-2 text-xs text-slate-400">{t.searchingOsm}</div>}
                  {searchResults.map((item) => (
                    <button
                      key={item.place_id}
                      type="button"
                      onClick={() => {
                        flyToCoordinates(Number(item.lon), Number(item.lat), 3200, -34);
                        setSearchResults([]);
                      }}
                      className="w-full text-start px-3 py-2 text-xs text-slate-200 hover:bg-slate-800/70 transition-colors"
                    >
                      <div className="truncate font-medium">{item.display_name.split(',')[0]}</div>
                      <div className="truncate text-[11px] text-slate-500">{item.display_name}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 3D / 2D / 2.5D Projection Mode Switcher */}
            <div className="pointer-events-auto flex items-center border border-slate-700/80 bg-[#0B0F15]/90 backdrop-blur-md p-0.5">
              {(
                [
                  { id: '3D', label: t.mode3D },
                  { id: '2D', label: t.mode2D },
                  { id: 'COLUMBUS', label: t.mode25D },
                ] as Array<{ id: ProjectionMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setProjectionMode(m.id)}
                  className={`px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    projectionMode === m.id
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Camera Navigation Buttons */}
            <div className="pointer-events-auto flex items-center border border-slate-700/80 bg-[#0B0F15]/90 backdrop-blur-md divide-x rtl:divide-x-reverse divide-slate-800">
              <button
                type="button"
                onClick={handleResetNorth}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800/60"
                title={t.alignNorth}
              >
                <Compass className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleZoom(0.4)}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800/60"
                title={t.zoomIn}
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleZoom(-0.5)}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800/60"
                title={t.zoomOut}
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleHome}
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800/60"
                title={t.homeExtent}
              >
                <Home className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Point Coordinates Inspector Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = surveyTool === 'coords' ? 'none' : 'coords';
                setSurveyTool(next);
                if (next === 'coords') setSelectedFeature(null);
              }}
              className={`pointer-events-auto flex items-center gap-1.5 border backdrop-blur-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                surveyTool === 'coords'
                  ? 'border-cyan-400 bg-cyan-600 text-white'
                  : 'border-slate-700/80 bg-[#0B0F15]/90 text-slate-200 hover:text-white hover:border-cyan-500/60'
              }`}
              title={t.toolCoordsHint}
            >
              <MousePointerClick className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">{t.toolCoords}</span>
            </button>

            {/* Language Switcher (AR / EN) */}
            <button
              type="button"
              onClick={() => setLocale((prev) => (prev === 'ar' ? 'en' : 'ar'))}
              className="pointer-events-auto flex items-center gap-1.5 border border-slate-700/80 bg-[#0B0F15]/90 backdrop-blur-md px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:text-white hover:border-cyan-500/60 transition-colors"
              title="Switch Language / تبديل اللغة"
            >
              <Languages className="w-3.5 h-3.5 text-cyan-400" />
              <span>{locale === 'ar' ? 'EN' : 'عربي'}</span>
            </button>
          </div>

          {/* Multi-Format Point Coordinate Card */}
          {coordinatePoint && (
            <div className="absolute inset-x-2.5 bottom-10 md:inset-x-auto md:bottom-12 md:start-3 z-25 pointer-events-none">
              <CoordinateCard
                t={t}
                locale={locale}
                point={coordinatePoint}
                regionalCrs={regionalCrs}
                onChangeRegionalCrs={setRegionalCrs}
                onSaveAsPoint={
                  surveyTool !== 'draw-point'
                    ? (pt) => {
                        handleDrawnFeatureCreate(
                          'point',
                          [{ lat: pt.lat, lon: pt.lon, elev: pt.elevation }],
                          pt.label
                        );
                      }
                    : undefined
                }
                onClose={() => setCoordinatePoint(null)}
              />
            </div>
          )}

          {/* Selected Feature Attribute Inspector */}
          {selectedFeature && !coordinatePoint && (
            <div className="absolute inset-x-2.5 bottom-10 md:inset-x-auto md:bottom-14 md:end-3 z-20 md:w-80 rounded-lg md:rounded-none border border-slate-700/80 bg-[#0D1219]/95 backdrop-blur-md p-3 shadow-2xl">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2 mb-2">
                <span className="text-xs font-semibold text-white truncate">{selectedFeature.title}</span>
                <button
                  type="button"
                  onClick={() => setSelectedFeature(null)}
                  className="p-0.5 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1.5 max-h-44 md:max-h-52 overflow-y-auto geosurvey-scroll touch-scroll">
                {Object.entries(selectedFeature.properties).map(([k, v]) => (
                  <div key={k} className="flex items-start justify-between gap-3 text-[11px]">
                    <span className="text-slate-400 shrink-0">{k}</span>
                    <span className="font-mono text-slate-200 text-end break-all ltr-nums">
                      {v === null ? '—' : String(v)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Error Toast */}
          {toastError && (
            <div className="absolute top-14 inset-x-2.5 md:inset-x-auto md:end-3 z-30 md:max-w-sm rounded-lg md:rounded-none border border-rose-500/50 bg-[#1A1014]/95 px-3 py-2 text-xs text-rose-200 flex items-start justify-between gap-3 shadow-xl">
              <span>{toastError}</span>
              <button type="button" onClick={() => setToastError(null)} className="text-rose-300 hover:text-white shrink-0">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Export Delivery Toast (Save File / Native Share / Copy Text — reliable on Android APK & Browser) */}
          {exportToast && (
            <div className="absolute top-14 md:top-16 inset-x-2.5 md:inset-x-auto md:end-3 z-30 md:w-80 rounded-lg md:rounded-none border border-emerald-500/50 bg-[#0B1614]/96 backdrop-blur-md px-3 py-2.5 text-xs text-emerald-100 shadow-2xl space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.exportReadyToast}</span>
                    <span className="font-mono text-[10px] uppercase text-emerald-200/80 ltr-nums">
                      ({exportToast.format})
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-slate-200 truncate ltr-nums">
                    {exportToast.filename}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono ltr-nums">
                    {exportToast.featureCount} {t.featuresCount} · {(exportToast.sizeBytes / 1024).toFixed(1)} KB
                  </div>
                  {exportToastStatus && (
                    <div
                      className={`mt-1 text-[10px] leading-snug ${
                        exportToastSaved ? 'text-emerald-300' : 'text-amber-200'
                      }`}
                    >
                      {exportToastStatus}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setExportToast(null);
                    setExportToastStatus(null);
                    setExportToastSaved(false);
                  }}
                  className="p-0.5 text-slate-400 hover:text-white shrink-0"
                  aria-label="Close"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  disabled={exportToastSaving}
                  onClick={async () => {
                    setExportToastSaving(true);
                    try {
                      const outcome = await saveExportedFile(exportToast);
                      if (outcome.ok) {
                        if (outcome.method === 'android-native' || outcome.method === 'file-picker') {
                          setExportToastSaved(true);
                          setExportToastStatus(
                            `${t.exportSavedStatus}: ${outcome.location || exportToast.filename}`
                          );
                        } else {
                          setExportToastSaved(true);
                          setExportToastStatus(t.exportStartedStatus);
                        }
                      } else if (outcome.method === 'cancelled') {
                        setExportToastStatus(null);
                      } else {
                        setExportToastSaved(false);
                        setExportToastStatus(t.exportFailedStatus);
                        if (outcome.error) showError(outcome.error);
                      }
                    } catch (err) {
                      setExportToastSaved(false);
                      setExportToastStatus(t.exportFailedStatus);
                      showError(err instanceof Error ? err.message : t.exportFailedStatus);
                    } finally {
                      setExportToastSaving(false);
                    }
                  }}
                  className="flex-1 flex items-center justify-center gap-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors"
                >
                  {exportToastSaved && !exportToastSaving ? (
                    <Check className="w-3 h-3" />
                  ) : (
                    <Download className="w-3 h-3" />
                  )}
                  <span>
                    {exportToastSaving
                      ? t.exportSavingBtn
                      : exportToastSaved
                        ? t.exportSavedBtn
                        : t.exportDownloadBtn}
                  </span>
                </button>
                {exportToast.isNativeShareSupported && (
                  <button
                    type="button"
                    onClick={async () => {
                      const status = await shareExportedFile(exportToast);
                      if (status === 'shared') {
                        setExportToastStatus(t.exportSharedToast);
                      } else if (status === 'unsupported') {
                        setExportToastStatus(t.exportFailedStatus);
                      }
                    }}
                    className="flex items-center justify-center gap-1 border border-cyan-500/50 bg-cyan-500/15 hover:bg-cyan-500/25 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200"
                  >
                    <Share2 className="w-3 h-3" />
                    <span>{t.exportShareBtn}</span>
                  </button>
                )}
                {exportToast.textContent && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyTextSafe(exportToast.textContent!);
                      if (ok) {
                        setExportToastCopied(true);
                        setExportToastStatus(t.exportCopiedToast);
                        setTimeout(() => setExportToastCopied(false), 2000);
                      } else {
                        setExportToastStatus(t.exportFailedStatus);
                      }
                    }}
                    className="flex items-center justify-center gap-1 border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-1.5 text-[11px] text-slate-200"
                    title={t.exportCopyBtn}
                  >
                    <Copy className="w-3 h-3" />
                    <span>{exportToastCopied ? t.copiedLabel : t.exportCopyBtn}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Undo Delete Toast */}
          {undoDeleteState && (
            <div className="absolute bottom-14 md:bottom-12 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 rounded-lg md:rounded-none border border-amber-500/60 bg-[#1A150D]/95 backdrop-blur-md px-3 py-2 text-xs text-amber-100 shadow-2xl max-w-[92%]">
              <span className="truncate">{undoDeleteState.label}</span>
              <button
                type="button"
                onClick={handleUndoDelete}
                className="flex items-center gap-1 px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white font-semibold shrink-0"
              >
                <Undo2 className="w-3 h-3" />
                <span>{t.undoBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => setUndoDeleteState(null)}
                className="p-0.5 text-amber-300/70 hover:text-white shrink-0"
                aria-label="Close"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Interactive Elevation Profile Tray */}
          {profileResult && (
            <div className="absolute bottom-10 md:bottom-12 start-2.5 end-2.5 md:start-3 md:end-3 z-20 pointer-events-none">
              <ElevationProfileChart
                t={t}
                profile={profileResult}
                onHoverPoint={setHoveredProfilePoint}
                onClose={() => {
                  setProfileResult(null);
                  setHoveredProfilePoint(null);
                }}
              />
            </div>
          )}

          {/* Mobile Collapsible Bottom Sheet Backdrop + Drawer */}
          {isMobile && drawerOpen && (
            <>
              <button
                type="button"
                aria-label={t.collapseDrawer}
                onClick={() => setDrawerOpen(false)}
                className="md:hidden fixed inset-0 z-30 bg-black/45 backdrop-blur-[1px]"
              />
              <section
                className={`md:hidden fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] z-40 flex flex-col rounded-t-2xl border-t border-x border-slate-700/90 bg-[#11161E]/98 backdrop-blur-xl shadow-2xl transition-all duration-200 ${
                  sheetExpanded ? 'h-[78dvh]' : 'h-[50dvh]'
                }`}
              >
                {/* Sheet Handle & Header */}
                <div className="shrink-0 px-3 pt-2 pb-2 border-b border-slate-800/90">
                  <div className="mx-auto w-10 h-1 rounded-full bg-slate-600/80 mb-2" />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <activeTabMeta.icon className="w-4 h-4 text-cyan-400 shrink-0" />
                      <h2 className="text-sm font-semibold text-white truncate">{activeTabMeta.navLabel}</h2>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSheetExpanded((e) => !e)}
                        className="p-1.5 rounded-md text-slate-300 active:bg-slate-800"
                        aria-label={sheetExpanded ? 'Compact sheet' : 'Expand sheet'}
                      >
                        {sheetExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawerOpen(false)}
                        className="p-1.5 rounded-md text-slate-300 active:bg-slate-800"
                        aria-label={t.collapseDrawer}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Scrollable Sheet Content */}
                <div className="flex-1 overflow-y-auto geosurvey-scroll touch-scroll p-3.5 pb-6">
                  {renderActiveDrawerContent()}
                </div>
              </section>
            </>
          )}

          {/* Bottom Precision Telemetry Strip (Desktop full bar / Mobile tappable collapsible bar) */}
          <footer
            onClick={() => {
              if (isMobile) setTelemetryExpanded((v) => !v);
            }}
            className={`absolute bottom-0 inset-x-0 z-10 border-t border-slate-800/90 bg-[#090C10]/92 backdrop-blur-md px-3 md:px-4 text-[11px] text-slate-400 transition-all ${
              isMobile ? 'cursor-pointer active:bg-[#0D1219]' : 'h-8 flex items-center justify-between gap-4'
            }`}
          >
            {isMobile ? (
              <div className="py-1.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 whitespace-nowrap tabular-nums">
                  <div className="flex items-center gap-3 overflow-hidden">
                    <span className="truncate">
                      <strong className="font-mono text-slate-100 font-medium ltr-nums">
                        {telemetry.cursorLat !== null ? `${telemetry.cursorLat.toFixed(4)}°` : '—'}
                      </strong>
                      {', '}
                      <strong className="font-mono text-slate-100 font-medium ltr-nums">
                        {telemetry.cursorLon !== null ? `${telemetry.cursorLon.toFixed(4)}°` : '—'}
                      </strong>
                    </span>
                    <span className="shrink-0">
                      <strong className="font-mono text-cyan-400 font-medium ltr-nums">
                        {telemetry.cursorElev !== null ? `${telemetry.cursorElev} m` : '—'}
                      </strong>
                    </span>
                    <span className="shrink-0 border border-slate-700/80 bg-[#0D1219] px-1.5 py-0.2 text-[10px] font-mono text-amber-300 ltr-nums">
                      {t.zoomLabel}{(telemetry.zoomLevel ?? 12).toFixed(1)}
                    </span>
                  </div>
                  <span className="text-slate-500 shrink-0">
                    {telemetryExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
                  </span>
                </div>

                {telemetryExpanded && (
                  <div className="pt-1.5 border-t border-slate-800/80 space-y-1 text-[10px]">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums ltr-nums">
                      <span>
                        {t.altLabel}:{' '}
                        <strong className="text-slate-200">
                          {telemetry.camAlt >= 1000
                            ? `${(telemetry.camAlt / 1000).toFixed(2)} km`
                            : `${telemetry.camAlt} m`}
                        </strong>
                      </span>
                      <span>
                        {t.hdgLabel} {telemetry.camHeadingDeg}° · {t.pitchLabel} {telemetry.camPitchDeg}°
                      </span>
                    </div>
                    <div className="text-slate-300 font-mono ltr-nums">{telemetry.projectionLabel}</div>
                    <div className="text-slate-500 leading-snug ltr-nums">{activeImagery.attribution}</div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-4 overflow-hidden whitespace-nowrap tabular-nums">
                  <span>
                    {t.latLabel}{' '}
                    <strong className="font-mono text-slate-100 font-medium ltr-nums">
                      {telemetry.cursorLat !== null ? `${telemetry.cursorLat.toFixed(5)}°` : '—'}
                    </strong>
                  </span>
                  <span>
                    {t.lonLabel}{' '}
                    <strong className="font-mono text-slate-100 font-medium ltr-nums">
                      {telemetry.cursorLon !== null ? `${telemetry.cursorLon.toFixed(5)}°` : '—'}
                    </strong>
                  </span>
                  <span>
                    {t.elevLabel}{' '}
                    <strong className="font-mono text-cyan-400 font-medium ltr-nums">
                      {telemetry.cursorElev !== null ? `${telemetry.cursorElev} m` : '—'}
                    </strong>
                  </span>
                  <span>
                    {t.altLabel}{' '}
                    <strong className="font-mono text-slate-200 font-medium ltr-nums">
                      {telemetry.camAlt >= 1000
                        ? `${(telemetry.camAlt / 1000).toFixed(2)} km`
                        : `${telemetry.camAlt} m`}
                    </strong>
                  </span>
                  <span className="border border-slate-700/80 bg-[#0D1219] px-1.5 py-0.5 text-[10px] font-mono text-amber-300 ltr-nums">
                    {t.zoomLabel} {(telemetry.zoomLevel ?? 12).toFixed(1)}
                  </span>
                  <span className="hidden lg:inline font-mono ltr-nums">
                    {t.hdgLabel} {telemetry.camHeadingDeg}° · {t.pitchLabel} {telemetry.camPitchDeg}°
                  </span>
                </div>

                <div className="flex items-center gap-3 shrink-0 truncate max-w-[45%]">
                  <span className="text-slate-300 hidden lg:inline font-mono ltr-nums">{telemetry.projectionLabel}</span>
                  <span aria-hidden="true" className="hidden lg:inline text-slate-600">·</span>
                  <span className="truncate text-slate-500 ltr-nums" title={`${activeImagery.attribution} | ${activeTerrain.attribution}`}>
                    {activeImagery.attribution}
                  </span>
                </div>
              </>
            )}
          </footer>
        </main>
      </div>

      {/* Mobile Native-Style Bottom Navigation Dock (Galaxy A15 friendly thumb reach) */}
      <nav className="md:hidden shrink-0 grid grid-cols-4 border-t border-slate-800 bg-[#0B0F15] pb-safe z-40">
        {tabItems.map((tab) => {
          const Icon = tab.icon;
          const active = drawerOpen && activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => openWorkspaceTab(tab.id)}
              className={`relative h-14 flex flex-col items-center justify-center gap-1 transition-colors active:bg-slate-800/70 ${
                active ? 'text-cyan-400' : 'text-slate-400'
              }`}
            >
              {active && <span className="absolute top-0 inset-x-4 h-0.5 bg-cyan-400 rounded-full" />}
              <Icon className="w-5 h-5" />
              <span className="text-[11px] font-medium leading-none truncate max-w-[92%]">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export type Locale = 'en' | 'ar';

export type ProjectionMode = '3D' | '2D' | 'COLUMBUS';

export type WorkspaceTab = 'layers' | 'survey' | 'pipeline' | 'local';

export type SurveyToolMode =
  | 'none'
  | 'coords'
  | 'probe'
  | 'distance'
  | 'area'
  | 'profile'
  | 'cut-fill'
  | 'draw-point'
  | 'draw-line'
  | 'draw-polygon'
  | 'draw-circle'
  | 'draw-rect'
  | 'edit'
  | 'delete';

export interface ImageryProviderConfig {
  id: string;
  name: string;
  kind: 'osm' | 'xyz' | 'wms' | 'local-xyz' | 'single-tile';
  url: string;
  layers?: string;
  bounds?: [number, number, number, number];
  attribution: string;
  license: string;
  maximumLevel: number;
  /** Highest zoom level actually served by the remote tile server; above this CesiumJS smoothly overzooms. */
  nativeMaxLevel?: number;
  subdomains?: string[];
  /** Direct CORS-open HTTPS URL used automatically on standalone native Capacitor APK builds without Express proxy. */
  directUrl?: string;
  directSubdomains?: string[];
  /** Human-friendly layer category for clear UI badges. */
  category?: 'satellite' | 'street' | 'topo' | 'atlas' | 'custom';
  isBuiltin?: boolean;
}

export interface TerrainProviderConfig {
  id: string;
  name: string;
  kind: 'ellipsoid' | 'terrarium' | 'quantized-mesh' | 'local-dem';
  url?: string;
  attribution: string;
  license: string;
  bounds?: [number, number, number, number];
  maxZoom?: number;
  minElevation?: number;
  maxElevation?: number;
  sourceCrs?: string;
  reprojectionEngine?: string;
  isBuiltin?: boolean;
  isClientLocal?: boolean;
}

export interface CompiledTerrainDataset {
  id: string;
  name: string;
  source: string;
  attribution: string;
  license: string;
  sourceCrs: string;
  targetCrs: string;
  reprojectionEngine: string;
  bounds: [number, number, number, number];
  minZoom: number;
  maxZoom: number;
  tileCount: number;
  minElevation: number;
  maxElevation: number;
  createdAt: string;
  layerUrl: string;
  isClientLocal?: boolean;
  gridWidth?: number;
  gridHeight?: number;
}

export interface LocalDatasetRecord {
  id: string;
  category: 'vectors' | '3dtiles' | 'imagery';
  name: string;
  format: string;
  fileSizeBytes: number;
  attribution: string;
  license: string;
  url: string;
  bounds?: [number, number, number, number];
  sourceCrs?: string;
  crsLabel?: string;
  crsMethod?: string;
  crsConfidence?: 'high' | 'medium' | 'low';
  crsNote?: string;
  createdAt: string;
  isClientLocal?: boolean;
  featureCount?: number;
  sessionOnly?: boolean;
}

export interface LayerSubItem {
  name: string;
  count: number;
  color?: string;
  originalColor?: string;
  visible: boolean;
}

export interface ActiveVectorLayer {
  id: string;
  name: string;
  format: string;
  featureCount: number;
  visible: boolean;
  opacity?: number;
  clampedToGround?: boolean;
  isRasterOverlay?: boolean;
  subLayers?: LayerSubItem[];
  overrideColor?: string;
  lineWidth?: number;
  pointSize?: number;
  showLabels?: boolean;
  geomStats?: { points: number; lines: number; polygons: number };
  canExport?: boolean;
  attribution: string;
  license: string;
}

export type ExportFormatId =
  | 'geojson'
  | 'dxf'
  | 'kml'
  | 'kmz'
  | 'gpx'
  | 'shapefile'
  | 'wkt'
  | 'csv'
  | 'pnezd';

export interface Active3DTilesLayer {
  id: string;
  name: string;
  format: string;
  visible: boolean;
  attribution: string;
  license: string;
}

export interface DemInspectionResult {
  width: number;
  height: number;
  sourceEpsg: number;
  sourceCrs: string;
  wgs84Bounds: [number, number, number, number];
  minElevation: number;
  maxElevation: number;
  meanElevation: number;
  noDataValue: number | null;
  pixelScaleMeters: number;
  gdalAvailable: boolean;
}

export interface LiveTelemetry {
  cursorLat: number | null;
  cursorLon: number | null;
  cursorElev: number | null;
  camAlt: number;
  camHeadingDeg: number;
  camPitchDeg: number;
  projectionLabel: string;
  zoomLevel?: number;
}

export interface ProbeResult {
  lat: number;
  lon: number;
  elevation: number;
  slopeDeg: number;
  aspectDeg: number;
  elevationSource?: string;
}

export interface CutFillResult {
  polygonAreaSqM: number;
  designElevation: number;
  minElev: number;
  maxElev: number;
  meanElev: number;
  cutVolumeM3: number;
  fillVolumeM3: number;
  netVolumeM3: number;
  sampleCount: number;
  elevationSource: string;
}

export interface MeasurementResult {
  mode: 'distance' | 'area';
  pointsCount: number;
  distanceMeters: number;
  surfaceDistanceMeters: number;
  elevationDeltaMeters: number;
  gradePercent: number;
  areaSqMeters: number;
  elevationSource?: string;
}

export interface ElevationProfilePoint {
  distanceMeters: number;
  lat: number;
  lon: number;
  elevationMeters: number;
}

export interface ElevationProfileResult {
  totalDistanceMeters: number;
  minElevation: number;
  maxElevation: number;
  ascentMeters: number;
  descentMeters: number;
  samples: ElevationProfilePoint[];
  elevationSource?: string;
}

export interface SelectedFeatureInfo {
  title: string;
  properties: Record<string, string | number | boolean | null>;
}

export interface DrawnCoord {
  lon: number;
  lat: number;
  elev: number;
}

export type DrawnFeatureType = 'point' | 'line' | 'polygon';

export interface DrawnFeature {
  id: string;
  name: string;
  type: DrawnFeatureType;
  color: string;
  layer: string;
  coords: DrawnCoord[];
  visible: boolean;
  notes?: string;
  lengthMeters?: number;
  areaSqMeters?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CoordinatePointInfo {
  lat: number;
  lon: number;
  elevation: number;
  slopeDeg?: number;
  aspectDeg?: number;
  label?: string;
  source?: string;
  elevationSource?: string;
}


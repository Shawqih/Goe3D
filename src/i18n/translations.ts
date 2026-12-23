import type { Locale } from '../engine/types.ts';

export interface Translations {
  navProviders: string;
  navSurvey: string;
  navPipeline: string;
  navLocal: string;
  importDatasetCta: string;
  tabLayers: string;
  tabSurvey: string;
  tabPipeline: string;
  tabLocal: string;
  searchPlaceholder: string;
  searchingOsm: string;
  mode3D: string;
  mode2D: string;
  mode25D: string;
  alignNorth: string;
  zoomIn: string;
  zoomOut: string;
  homeExtent: string;
  collapseDrawer: string;
  expandDrawer: string;
  latLabel: string;
  lonLabel: string;
  elevLabel: string;
  altLabel: string;
  hdgLabel: string;
  pitchLabel: string;
  // Providers drawer
  imageryBasemap: string;
  addSource: string;
  activeBadge: string;
  maxZoom: string;
  providerNamePlaceholder: string;
  attributionLicensePlaceholder: string;
  wmsLayerPlaceholder: string;
  cancel: string;
  registerProvider: string;
  elevationDemTerrain: string;
  addMesh: string;
  zoomToDemExtent: string;
  terrainNamePlaceholder: string;
  terrainUrlPlaceholder: string;
  registerTerrain: string;
  buildingsAnd3DTiles: string;
  footprints: string;
  osmDescription: string;
  queryingOverpass: string;
  loadOsmBuildings: string;
  quickSurveyRegions: string;
  vectorOverlays: string;
  loadedCount: string;
  noVectorLayers: string;
  featuresCount: string;
  // Survey drawer
  measurementMode: string;
  clear: string;
  toolInspect: string;
  toolInspectHint: string;
  toolProbe: string;
  toolProbeHint: string;
  toolDistance: string;
  toolDistanceHint: string;
  toolArea: string;
  toolAreaHint: string;
  toolProfile: string;
  toolProfileHint: string;
  terrainPointAnalysis: string;
  latitude: string;
  longitude: string;
  elevation: string;
  slopeAspect: string;
  polygonAreaSurvey: string;
  distanceGrade3D: string;
  surfaceArea: string;
  perimeter: string;
  surfaceDist3D: string;
  geodesicDist: string;
  elevationDelta: string;
  meanGrade: string;
  verticalExaggeration: string;
  solarTerrainShadows: string;
  enabled: string;
  off: string;
  solarTime: string;
  // Elevation profile chart
  profileTitle: string;
  profileLength: string;
  profileMinMax: string;
  profileStation: string;
  // Pipeline drawer
  reprojectionEngineTitle: string;
  reprojectionEngineDesc: string;
  importCopernicusTitle: string;
  datasetNamePlaceholder: string;
  latDeg: string;
  lonDeg: string;
  maxLod: string;
  fetchingCog: string;
  compileCopernicusBtn: string;
  processLocalGeotiffTitle: string;
  selectGeotiffBtn: string;
  readingGeoKeys: string;
  detectedCrs: string;
  gridDimensions: string;
  elevationRange: string;
  groundResolution: string;
  compilingTiles: string;
  generateQuantizedMesh: string;
  compiledLocalTerrains: string;
  pyramidsCount: string;
  noCompiledTerrains: string;
  activeCentered: string;
  activateFlyTo: string;
  // Local store drawer
  importLocalTitle: string;
  importLocalDesc: string;
  datasetLabelPlaceholder: string;
  attributionPlaceholder: string;
  licensePlaceholder: string;
  sourceCrsLabel: string;
  crsAutoDetect: string;
  crsCustomPlaceholder: string;
  indexingDataset: string;
  selectFileLocal: string;
  offlineRepository: string;
  storedCount: string;
  repoEmptyTitle: string;
  repoEmptyDesc: string;
  mountToGlobe: string;
  // Viewport & errors
  webglUnavailableTitle: string;
  webglUnavailableDesc: string;
  webglLostTitle: string;
  webglLostDesc: string;
  noOsmFound: string;
  sessionOnlyBadge: string;
  localProcessingStage: string;
  terrainCompileServerOnly: string;
  // Multi-format coordinates & drawing/editing
  toolCoords: string;
  toolCoordsHint: string;
  drawingToolsTitle: string;
  toolDrawPoint: string;
  toolDrawPointHint: string;
  toolDrawLine: string;
  toolDrawLineHint: string;
  toolDrawPolygon: string;
  toolDrawPolygonHint: string;
  toolEdit: string;
  toolEditHint: string;
  drawColorLabel: string;
  drawnFeaturesTitle: string;
  noDrawnFeatures: string;
  finishDrawing: string;
  undoVertex: string;
  cancelDrawing: string;
  deleteVertex: string;
  deleteFeature: string;
  doneEditing: string;
  verticesCount: string;
  editVertexCoords: string;
  featureNameLabel: string;
  featureLayerLabel: string;
  featureNotesLabel: string;
  saveAsDrawnPoint: string;
  exportGeoJson: string;
  exportDxf: string;
  exportCsv: string;
  coordCardTitle: string;
  regionalCrsLabel: string;
  copyLabel: string;
  copiedLabel: string;
  copyAllLabel: string;
  ddLabel: string;
  dmsLabel: string;
  ddmLabel: string;
  utmLabel: string;
  mgrsLabel: string;
  mercatorLabel: string;
  ecefLabel: string;
  addPointByCoords: string;
  addVertexBtn: string;
  zoomToFeature: string;
  renameFeaturePlaceholder: string;
  tapMapToGetCoords: string;
  editHintBar: string;
  tapMapHintLine: string;
  tapMapHintPoly: string;
  // Offline DEM, Circle, Rect, Cut-Fill, COGO
  toolDrawCircle: string;
  toolDrawCircleHint: string;
  toolDrawRect: string;
  toolDrawRectHint: string;
  toolCutFill: string;
  toolCutFillHint: string;
  tapCenterCircle: string;
  tapRadiusCircle: string;
  tapFirstCornerRect: string;
  tapSecondCornerRect: string;
  snapDrawingsToDem: string;
  snappedToDemToast: string;
  sampleDemBtn: string;
  demSourceLabel: string;
  onDeviceDemBadge: string;
  asciiDemCrsLabel: string;
  cogoStakeoutTitle: string;
  cogoUseLastPoint: string;
  cogoBearingDeg: string;
  cogoDistanceM: string;
  cogoDeltaZM: string;
  cogoSlopePct: string;
  cogoPlotBtn: string;
  cutFillTitle: string;
  cutFillTargetElev: string;
  cutFillSetMean: string;
  cutFillRecalc: string;
  cutFillCutVol: string;
  cutFillFillVol: string;
  cutFillNetVol: string;
  cutFillSamples: string;
  cutFillHint: string;
  compileOfflineDemBtn: string;
  // Layer controls & multi-format exports
  opacityLabel: string;
  subLayersTitle: string;
  showAllLayers: string;
  hideAllLayers: string;
  clampToGroundLabel: string;
  clampedBadge: string;
  floating3DBadge: string;
  exportLayerTitle: string;
  exportFormatsTitle: string;
  rasterOverlayBadge: string;
  exportKml: string;
  exportGpx: string;
  exportShp: string;
  exportWkt: string;
  exportPnezd: string;
  exportingLabel: string;
  exportEmptySubLayers: string;
  layerControlsBtn: string;
  // Color editing & pro layer controls
  layerColorLabel: string;
  resetColorsBtn: string;
  lineWidthLabel: string;
  pointSizeLabel: string;
  showLabelsLabel: string;
  labelsOn: string;
  labelsOff: string;
  searchSubLayersPlaceholder: string;
  zoomSubLayerTitle: string;
  changeSubLayerColorTitle: string;
  geomPointsShort: string;
  geomLinesShort: string;
  geomPolygonsShort: string;
  // Export delivery, Z20-Z22 zoom, tap-to-delete & undo
  toolDelete: string;
  toolDeleteHint: string;
  deleteHintBar: string;
  deletedToast: string;
  clearedAllToast: string;
  undoBtn: string;
  clearAllDrawn: string;
  confirmClearAll: string;
  duplicateBtn: string;
  exportReadyToast: string;
  exportDownloadBtn: string;
  exportShareBtn: string;
  exportCopyBtn: string;
  exportCopiedToast: string;
  exportSharedToast: string;
  exportSavedStatus: string;
  exportStartedStatus: string;
  exportFailedStatus: string;
  exportSavingBtn: string;
  exportSavedBtn: string;
  zoomLabel: string;
  maxZoomSelector: string;
  overzoomHint: string;
  copyCoordsShort: string;
  // KMZ export & Auto-CRS detection
  exportKmz: string;
  crsDetectedLabel: string;
  crsConfidenceHigh: string;
  crsConfidenceMedium: string;
  crsConfidenceLow: string;
  crsAutoOptionLabel: string;
  hugeFileStreamingHint: string;
}

const EN: Translations = {
  navProviders: 'Providers',
  navSurvey: 'Survey Tools',
  navPipeline: 'Terrain Pipeline',
  navLocal: 'Local Store',
  importDatasetCta: 'Import Dataset',
  tabLayers: 'Layers',
  tabSurvey: 'Survey',
  tabPipeline: 'DEM',
  tabLocal: 'Local',
  searchPlaceholder: 'Search place or lat, lon...',
  searchingOsm: 'Searching OpenStreetMap...',
  mode3D: '3D Globe',
  mode2D: '2D Map',
  mode25D: '2.5D',
  alignNorth: 'Align North',
  zoomIn: 'Zoom In',
  zoomOut: 'Zoom Out',
  homeExtent: 'Home Extent',
  collapseDrawer: 'Collapse workspace drawer',
  expandDrawer: 'Expand workspace drawer',
  latLabel: 'LAT',
  lonLabel: 'LON',
  elevLabel: 'ELEV',
  altLabel: 'ALT',
  hdgLabel: 'HDG',
  pitchLabel: 'PITCH',
  imageryBasemap: 'Imagery Basemap',
  addSource: 'Add Source',
  activeBadge: 'Active',
  maxZoom: 'Max Z',
  providerNamePlaceholder: 'Provider name (e.g. Regional Orthophoto)',
  attributionLicensePlaceholder: 'Attribution & license',
  wmsLayerPlaceholder: 'WMS layer name (e.g. ortho:2024)',
  cancel: 'Cancel',
  registerProvider: 'Register Provider',
  elevationDemTerrain: 'Elevation & DEM Terrain',
  addMesh: 'Add Mesh',
  zoomToDemExtent: 'Zoom to DEM extent',
  terrainNamePlaceholder: 'Terrain name',
  terrainUrlPlaceholder: 'Quantized-mesh layer.json base URL',
  registerTerrain: 'Register Terrain',
  buildingsAnd3DTiles: '3D Buildings & 3D Tiles',
  footprints: 'footprints',
  osmDescription: 'Query live OpenStreetMap footprints and height tags for the current viewport extent, clamped to active DEM terrain.',
  queryingOverpass: 'Querying Overpass...',
  loadOsmBuildings: 'Load OSM Buildings',
  quickSurveyRegions: 'Quick Survey Regions',
  vectorOverlays: 'Vector & Map Overlays',
  loadedCount: 'loaded',
  noVectorLayers: 'No overlay layers loaded. Import DWG, DXF, Shapefile, GeoJSON, KML/KMZ, GPX, CSV, or GeoTIFF from Local Store.',
  featuresCount: 'features',
  measurementMode: 'Measurement & Analysis Mode',
  clear: 'Clear',
  toolInspect: 'Inspect Feature',
  toolInspectHint: 'Click 3D buildings or vector features',
  toolProbe: 'Terrain Probe',
  toolProbeHint: 'Click globe for elevation, slope & aspect',
  toolDistance: '3D Distance',
  toolDistanceHint: 'Click points to measure geodesic & slope',
  toolArea: 'Area Survey',
  toolAreaHint: 'Click 3+ vertices to measure ENU area',
  toolProfile: 'Elevation Profile',
  toolProfileHint: 'Click 2+ points for terrain cross-section',
  terrainPointAnalysis: 'Terrain Point Analysis',
  latitude: 'Latitude',
  longitude: 'Longitude',
  elevation: 'Elevation',
  slopeAspect: 'Slope / Aspect',
  polygonAreaSurvey: 'Polygon Area Survey',
  distanceGrade3D: '3D Distance & Grade',
  surfaceArea: 'Surface Area',
  perimeter: 'Perimeter',
  surfaceDist3D: '3D Surface Dist',
  geodesicDist: 'Geodesic Dist',
  elevationDelta: 'Elevation Delta',
  meanGrade: 'Mean Grade',
  verticalExaggeration: 'Vertical Exaggeration',
  solarTerrainShadows: 'Solar Terrain Shadows',
  enabled: 'Enabled',
  off: 'Off',
  solarTime: 'Solar Time',
  profileTitle: 'Terrain Elevation Cross-Section',
  profileLength: 'Length',
  profileMinMax: 'Min/Max',
  profileStation: 'Station',
  reprojectionEngineTitle: 'Reprojection & Mesh Engine',
  reprojectionEngineDesc: 'Reprojects GeoTIFF DEM rasters to EPSG:4326 and encodes progressive LOD Quantized-Mesh 1.0 .terrain pyramids locally.',
  importCopernicusTitle: 'Import Copernicus DEM GLO-30 (COG)',
  datasetNamePlaceholder: 'Dataset Name',
  latDeg: 'Lat (°)',
  lonDeg: 'Lon (°)',
  maxLod: 'Max LOD',
  fetchingCog: 'Fetching COG & Compiling Mesh...',
  compileCopernicusBtn: 'Compile Copernicus DEM → Quantized-Mesh',
  processLocalGeotiffTitle: 'Process Local GeoTIFF DEM',
  selectGeotiffBtn: 'Select GeoTIFF (.tif / .tiff) to inspect & reproject',
  readingGeoKeys: 'Reading GeoKeys and raster bounds...',
  detectedCrs: 'Detected CRS',
  gridDimensions: 'Grid Dimensions',
  elevationRange: 'Elevation Range',
  groundResolution: 'Ground Resolution',
  compilingTiles: 'Reprojecting & Encoding Tiles...',
  generateQuantizedMesh: 'Generate Quantized-Mesh Tiles',
  compiledLocalTerrains: 'Compiled Local Terrains',
  pyramidsCount: 'pyramids',
  noCompiledTerrains: 'No compiled terrain pyramids yet. Import a Copernicus tile or GeoTIFF above.',
  activeCentered: 'Active & Centered',
  activateFlyTo: 'Activate & Fly To',
  importLocalTitle: 'Import CAD, GIS & Survey Maps',
  importLocalDesc: 'Supports AutoCAD DWG (R13–R2025 via LibreDWG), DXF, GeoJSON, KML/KMZ, Shapefile (.zip), GPX, CSV/TXT/XYZ/WKT survey tables, GeoTIFF map overlays, 3D Tiles, glTF/GLB, and offline XYZ tile archives.',
  datasetLabelPlaceholder: 'Dataset label (optional)',
  attributionPlaceholder: 'Attribution',
  licensePlaceholder: 'License',
  sourceCrsLabel: 'Source CRS (DWG / DXF / CSV / WKT)',
  crsAutoDetect: 'Auto-Detect (WGS84 / Web Mercator)',
  crsCustomPlaceholder: 'Custom EPSG code (e.g. 32636)',
  indexingDataset: 'Converting & Indexing Dataset...',
  selectFileLocal: 'Select Map / Survey File to Import',
  offlineRepository: 'Offline Repository',
  storedCount: 'stored',
  repoEmptyTitle: 'Local geospatial store is empty',
  repoEmptyDesc: 'Uploaded DXF, GIS, 3D Tiles, and map files persist locally for offline use.',
  mountToGlobe: 'Mount to Globe',
  webglUnavailableTitle: '3D WebGL Viewport Unavailable',
  webglUnavailableDesc: 'CesiumJS could not initialize a WebGL rendering context in this browser session. Enable hardware acceleration / WebGL to render the 3D globe.',
  webglLostTitle: 'WebGL Context Suspended',
  webglLostDesc: 'The hardware graphics context was temporarily interrupted. CesiumJS will restore automatically once available.',
  noOsmFound: 'No OpenStreetMap building footprints found in this immediate extent. Try zooming to an urban center.',
  sessionOnlyBadge: 'Live session (>40 MB)',
  localProcessingStage: 'Processing directly on device',
  terrainCompileServerOnly: 'Compiling multi-level Quantized-Mesh .terrain pyramids requires the GeoSurvey server. You can inspect GeoTIFF DEM headers offline here, or open GeoTIFF files as map overlays in Local Store.',
  toolCoords: 'Point Coordinates',
  toolCoordsHint: 'Click any spot to show DD, DMS, DDM, UTM, MGRS & ECEF',
  drawingToolsTitle: 'Drawing & Editing (CAD / GIS)',
  toolDrawPoint: 'Draw Point',
  toolDrawPointHint: 'Click map to place a surveying benchmark point',
  toolDrawLine: 'Draw Polyline',
  toolDrawLineHint: 'Click vertices for road/parcel lines; finish when done',
  toolDrawPolygon: 'Draw Polygon',
  toolDrawPolygonHint: 'Click 3+ vertices for area boundary; finish when done',
  toolEdit: 'Edit & Move Vertices',
  toolEditHint: 'Tap feature, drag vertices, or tap + midpoint to refine',
  drawColorLabel: 'Drawing Color',
  drawnFeaturesTitle: 'Drawn Features',
  noDrawnFeatures: 'No drawn features yet. Pick Point, Polyline, or Polygon above to start drafting.',
  finishDrawing: 'Finish',
  undoVertex: 'Undo',
  cancelDrawing: 'Cancel',
  deleteVertex: 'Del Vertex',
  deleteFeature: 'Delete',
  doneEditing: 'Done',
  verticesCount: 'pts',
  editVertexCoords: 'Selected Vertex Coordinates',
  featureNameLabel: 'Name',
  featureLayerLabel: 'Layer',
  featureNotesLabel: 'Notes',
  saveAsDrawnPoint: 'Save as Point',
  exportGeoJson: 'GeoJSON',
  exportDxf: 'DXF',
  exportCsv: 'CSV',
  coordCardTitle: 'Point Coordinates',
  regionalCrsLabel: 'Regional Surveying CRS',
  copyLabel: 'Copy',
  copiedLabel: 'Copied',
  copyAllLabel: 'Copy All',
  ddLabel: 'Decimal Degrees (DD)',
  dmsLabel: 'DMS (° ′ ″)',
  ddmLabel: 'DDM (° ′)',
  utmLabel: 'UTM (WGS84)',
  mgrsLabel: 'MGRS Military Grid',
  mercatorLabel: 'Web Mercator (EPSG:3857)',
  ecefLabel: 'ECEF Geocentric (EPSG:4978)',
  addPointByCoords: 'Add Point by Coordinates',
  addVertexBtn: 'Add',
  zoomToFeature: 'Zoom to feature',
  renameFeaturePlaceholder: 'Feature name',
  tapMapToGetCoords: 'Tap any point on the map to read coordinates',
  editHintBar: 'Drag vertex to move · Tap + to insert',
  tapMapHintLine: 'Tap points to draw line',
  tapMapHintPoly: 'Tap 3+ points for polygon',
  toolDrawCircle: 'Circle / Buffer',
  toolDrawCircleHint: 'Tap center then radius to draw a geodesic circle',
  toolDrawRect: 'Rectangle Plot',
  toolDrawRectHint: 'Tap 2 opposite corners for a land plot rectangle',
  toolCutFill: 'Cut & Fill Volume',
  toolCutFillHint: 'Draw a polygon to compute earthwork Cut/Fill volume',
  tapCenterCircle: 'Tap circle center',
  tapRadiusCircle: 'Tap edge to set radius',
  tapFirstCornerRect: 'Tap first corner',
  tapSecondCornerRect: 'Tap opposite corner',
  snapDrawingsToDem: 'Snap Drawings to Active DEM',
  snappedToDemToast: 'All drawn vertices snapped to DEM',
  sampleDemBtn: 'Sample DEM',
  demSourceLabel: 'Source',
  onDeviceDemBadge: 'On-Device DEM',
  asciiDemCrsLabel: 'Source CRS (ASCII .dem/.asc/.grd)',
  cogoStakeoutTitle: 'COGO Bearing & Distance',
  cogoUseLastPoint: 'Use Last Point',
  cogoBearingDeg: 'Bearing (°)',
  cogoDistanceM: 'Dist (m)',
  cogoDeltaZM: 'ΔZ (m)',
  cogoSlopePct: 'Slope (%)',
  cogoPlotBtn: 'Plot Traverse Point & Line',
  cutFillTitle: 'Earthwork Cut & Fill',
  cutFillTargetElev: 'Design Elev (m)',
  cutFillSetMean: 'Set Mean',
  cutFillRecalc: 'Recalc',
  cutFillCutVol: 'Cut Volume',
  cutFillFillVol: 'Fill Volume',
  cutFillNetVol: 'Net Balance',
  cutFillSamples: 'Samples',
  cutFillHint: 'Draw a polygon with Cut & Fill tool or click a saved polygon.',
  compileOfflineDemBtn: 'Build 3D Terrain On Device',
  opacityLabel: 'Opacity',
  subLayersTitle: 'Internal Sub-Layers',
  showAllLayers: 'Show All',
  hideAllLayers: 'Hide All',
  clampToGroundLabel: 'Clamp to Ground (DEM)',
  clampedBadge: 'Clamped',
  floating3DBadge: '3D Height',
  exportLayerTitle: 'Export Visible Data As',
  exportFormatsTitle: 'Export Formats',
  rasterOverlayBadge: 'Raster Overlay',
  exportKml: 'KML',
  exportGpx: 'GPX',
  exportShp: 'SHP',
  exportWkt: 'WKT',
  exportPnezd: 'PNEZD',
  exportingLabel: 'Exporting...',
  exportEmptySubLayers: 'No visible features to export. Enable at least one sub-layer.',
  layerControlsBtn: 'Controls',
  layerColorLabel: 'Layer Color',
  resetColorsBtn: 'Original',
  lineWidthLabel: 'Line Width',
  pointSizeLabel: 'Point Size',
  showLabelsLabel: 'Text Labels',
  labelsOn: 'Shown',
  labelsOff: 'Hidden',
  searchSubLayersPlaceholder: 'Filter layers...',
  zoomSubLayerTitle: 'Zoom to sub-layer',
  changeSubLayerColorTitle: 'Change sub-layer color',
  geomPointsShort: 'PT',
  geomLinesShort: 'LN',
  geomPolygonsShort: 'PG',
  toolDelete: 'Delete on Tap',
  toolDeleteHint: 'Tap any drawn point, line, or polygon to delete it',
  deleteHintBar: 'Tap any drawn shape on map to delete it',
  deletedToast: 'Deleted',
  clearedAllToast: 'Cleared all drawn features',
  undoBtn: 'Undo',
  clearAllDrawn: 'Clear All',
  confirmClearAll: 'Confirm?',
  duplicateBtn: 'Duplicate',
  exportReadyToast: 'Export ready',
  exportDownloadBtn: 'Save File',
  exportShareBtn: 'Share',
  exportCopyBtn: 'Copy',
  exportCopiedToast: 'Export copied to clipboard',
  exportSharedToast: 'Export shared',
  exportSavedStatus: 'Saved to',
  exportStartedStatus: 'Download started — check your Downloads folder',
  exportFailedStatus: 'Direct save blocked — use Share or Copy',
  exportSavingBtn: 'Saving...',
  exportSavedBtn: 'Saved',
  zoomLabel: 'Z',
  maxZoomSelector: 'Tile Max Z',
  overzoomHint: 'Smooth overzoom to Z22',
  copyCoordsShort: 'Copy Coords',
  exportKmz: 'KMZ',
  crsDetectedLabel: 'Auto CRS',
  crsConfidenceHigh: 'High',
  crsConfidenceMedium: 'Medium',
  crsConfidenceLow: 'Verify',
  crsAutoOptionLabel: 'Auto-Detect (.prj / GeoJSON / GeoKeys / UTM)',
  hugeFileStreamingHint: 'Streaming engine active (>200 MB supported)',
};

const AR: Translations = {
  navProviders: 'مزودو البيانات',
  navSurvey: 'أدوات المساحة',
  navPipeline: 'معالجة التضاريس',
  navLocal: 'المستودع المحلي',
  importDatasetCta: 'استيراد خريطة / ملف',
  tabLayers: 'الطبقات',
  tabSurvey: 'المساحة',
  tabPipeline: 'التضاريس',
  tabLocal: 'محلي',
  searchPlaceholder: 'ابحث عن موقع أو خط عرض، طول...',
  searchingOsm: 'جاري البحث في OpenStreetMap...',
  mode3D: 'كرة ثلاثية الأبعاد',
  mode2D: 'خريطة ثنائية الأبعاد',
  mode25D: 'منظور 2.5D',
  alignNorth: 'توجيه للشمال',
  zoomIn: 'تكبير',
  zoomOut: 'تصغير',
  homeExtent: 'العودة للوضع الرئيسي',
  collapseDrawer: 'طي اللوحة الجانبية',
  expandDrawer: 'فتح اللوحة الجانبية',
  latLabel: 'خط العرض',
  lonLabel: 'خط الطول',
  elevLabel: 'الارتفاع',
  altLabel: 'علو الكاميرا',
  hdgLabel: 'الاتجاه',
  pitchLabel: 'الميل',
  imageryBasemap: 'خرائط الصور الفضائية',
  addSource: 'إضافة مصدر',
  activeBadge: 'نشط',
  maxZoom: 'أقصى تقريب Z',
  providerNamePlaceholder: 'اسم المزود (مثال: صور جوية محلية)',
  attributionLicensePlaceholder: 'الإسناد والترخيص',
  wmsLayerPlaceholder: 'اسم طبقة WMS (مثال: ortho:2024)',
  cancel: 'إلغاء',
  registerProvider: 'تسجيل المزود',
  elevationDemTerrain: 'نموذج الارتفاعات الرقمي (DEM)',
  addMesh: 'إضافة شبكة',
  zoomToDemExtent: 'الانتقال إلى نطاق التضاريس',
  terrainNamePlaceholder: 'اسم طبقة التضاريس',
  terrainUrlPlaceholder: 'رابط layer.json لشبكة Quantized-Mesh',
  registerTerrain: 'تسجيل التضاريس',
  buildingsAnd3DTiles: 'المباني ثلاثية الأبعاد و 3D Tiles',
  footprints: 'مبنى',
  osmDescription: 'جلب بصمات مباني OpenStreetMap وارتفاعاتها الحقيقية للنطاق الحالي وإسقاطها على التضاريس النشطة.',
  queryingOverpass: 'جاري جلب البيانات من Overpass...',
  loadOsmBuildings: 'تحميل مباني OSM ثلاثية الأبعاد',
  quickSurveyRegions: 'مناطق مسح سريعة',
  vectorOverlays: 'الطبقات المتجهة والخرائط المضافة',
  loadedCount: 'محمّلة',
  noVectorLayers: 'لا توجد طبقات مضافة. استورد ملفات DWG أو DXF أو Shapefile أو GeoJSON أو KML/KMZ أو GPX أو CSV أو GeoTIFF من المستودع المحلي.',
  featuresCount: 'عنصر',
  measurementMode: 'أدوات القياس والتحليل المساحي',
  clear: 'مسح',
  toolInspect: 'فحص العناصر',
  toolInspectHint: 'انقر على المباني أو العناصر المتجهة لعرض خصائصها',
  toolProbe: 'مسبار التضاريس',
  toolProbeHint: 'انقر على الخريطة لمعرفة الارتفاع والانحدار والاتجاه',
  toolDistance: 'قياس المسافة ثلاثية الأبعاد',
  toolDistanceHint: 'حدد نقطتين أو أكثر لقياس المسافة الجيوديسية والميل',
  toolArea: 'قياس المساحة (ENU)',
  toolAreaHint: 'حدد 3 نقاط أو أكثر لحساب المساحة والمحيط',
  toolProfile: 'المقطع الطولي للارتفاعات',
  toolProfileHint: 'ارسم خط مسار لعرض قطاع التضاريس الرأسي',
  terrainPointAnalysis: 'تحليل نقطة التضاريس',
  latitude: 'خط العرض',
  longitude: 'خط الطول',
  elevation: 'الارتفاع',
  slopeAspect: 'الانحدار / الاتجاه',
  polygonAreaSurvey: 'نتائج مسح المساحة',
  distanceGrade3D: 'المسافة والميل ثلاثي الأبعاد',
  surfaceArea: 'المساحة السطحية',
  perimeter: 'المحيط',
  surfaceDist3D: 'المسافة السطحية',
  geodesicDist: 'المسافة الجيوديسية',
  elevationDelta: 'فرق المنسوب',
  meanGrade: 'متوسط الانحدار',
  verticalExaggeration: 'المبالغة الرأسية للتضاريس',
  solarTerrainShadows: 'ظلال الشمس والتضاريس',
  enabled: 'مفعّل',
  off: 'متوقف',
  solarTime: 'التوقيت الشمسي',
  profileTitle: 'المقطع الطولي لارتفاعات التضاريس',
  profileLength: 'الطول',
  profileMinMax: 'الأدنى / الأعلى',
  profileStation: 'المحطة',
  reprojectionEngineTitle: 'محرك إعادة الإسقاط والشبكة',
  reprojectionEngineDesc: 'يعيد إسقاط ملفات GeoTIFF DEM إلى نظام WGS84 (EPSG:4326) ويولّد بلاطات Quantized-Mesh 1.0 متعددة الدقة محلياً.',
  importCopernicusTitle: 'استيراد بيانات Copernicus DEM GLO-30',
  datasetNamePlaceholder: 'اسم طبقة التضاريس',
  latDeg: 'العرض (°)',
  lonDeg: 'الطول (°)',
  maxLod: 'أقصى دقة',
  fetchingCog: 'جاري تنزيل COG وبناء الشبكة...',
  compileCopernicusBtn: 'معالجة Copernicus DEM إلى Quantized-Mesh',
  processLocalGeotiffTitle: 'معالجة ملف GeoTIFF DEM محلي',
  selectGeotiffBtn: 'اختر ملف GeoTIFF (.tif / .tiff) للفحص وإعادة الإسقاط',
  readingGeoKeys: 'جاري قراءة نظام الإحداثيات والحدود...',
  detectedCrs: 'نظام الإحداثيات المكتشف',
  gridDimensions: 'أبعاد الشبكة',
  elevationRange: 'مدى الارتفاعات',
  groundResolution: 'الدقة الأرضية',
  compilingTiles: 'جاري إعادة الإسقاط وتوليد البلاطات...',
  generateQuantizedMesh: 'توليد بلاطات Quantized-Mesh',
  compiledLocalTerrains: 'التضاريس المحلية المُعالجة',
  pyramidsCount: 'مجموعات',
  noCompiledTerrains: 'لا توجد تضاريس محلية معالجة بعد. استورد شريحة Copernicus أو ملف GeoTIFF أعلاه.',
  activeCentered: 'نشط ومُركّز',
  activateFlyTo: 'تفعيل والانتقال للموقع',
  importLocalTitle: 'استيراد ملفات الخرائط والمساحة وCAD',
  importLocalDesc: 'يدعم ملفات AutoCAD DWG (الإصدارات R13–R2025 عبر محرك LibreDWG) وDXF وGeoJSON وKML/KMZ وShapefile (.zip) وGPX وجداول المساحة (CSV/TXT/XYZ/WKT) وخرائط GeoTIFF والنماذج ثلاثية الأبعاد 3D Tiles وglTF/GLB وأرشيف البلاطات.',
  datasetLabelPlaceholder: 'اسم الطبقة (اختياري)',
  attributionPlaceholder: 'المصدر / الإسناد',
  licensePlaceholder: 'الترخيص',
  sourceCrsLabel: 'نظام الإحداثيات للملف (DWG / DXF / CSV / WKT)',
  crsAutoDetect: 'كشف تلقائي (WGS84 / Web Mercator)',
  crsCustomPlaceholder: 'كود EPSG مخصص (مثال: 32636)',
  indexingDataset: 'جاري التحويل والفهرسة...',
  selectFileLocal: 'اختر ملف خريطة أو مساحة للاستيراد',
  offlineRepository: 'المستودع المحلي (بدون إنترنت)',
  storedCount: 'محفوظ',
  repoEmptyTitle: 'المستودع المحلي فارغ حالياً',
  repoEmptyDesc: 'يتم حفظ ملفات DXF وبيانات المساحة والخرائط محلياً للعمل بدون اتصال.',
  mountToGlobe: 'عرض على الخريطة',
  webglUnavailableTitle: 'عارض WebGL ثلاثي الأبعاد غير متاح',
  webglUnavailableDesc: 'تعذر على CesiumJS تهيئة سياق الرسوميات WebGL في جلسة المتصفح الحالية. يرجى تفعيل تسريع العتاد الرسومي لعرض الكرة الأرضية.',
  webglLostTitle: 'توقف سياق الرسوميات WebGL',
  webglLostDesc: 'تم مقاطعة سياق الرسوميات مؤقتاً، وسيتم الاستعادة تلقائياً عند توفره.',
  noOsmFound: 'لم يتم العثور على بصمات مبانٍ في OpenStreetMap ضمن هذا النطاق الضيق. جرّب التقريب لمركز مدينة.',
  sessionOnlyBadge: 'جلسة حالية (>40 ميجابايت)',
  localProcessingStage: 'معالجة مباشرة على الجهاز',
  terrainCompileServerOnly: 'بناء هرم بلاطات التضاريس Quantized-Mesh يتطلب خادم GeoSurvey. يمكنك فحص ملفات GeoTIFF محلياً هنا بدون إنترنت، أو استيرادها كخرائط وطبقة صور من المستودع المحلي.',
  toolCoords: 'إحداثيات النقطة',
  toolCoordsHint: 'اضغط أي موقع لعرض الإحداثيات (DD, DMS, DDM, UTM, MGRS, ECEF)',
  drawingToolsTitle: 'أدوات الرسم والتعديل المساحية',
  toolDrawPoint: 'رسم نقطة مساحية',
  toolDrawPointHint: 'انقر على الخريطة لإضافة نقطة أو علامة مرجعية',
  toolDrawLine: 'رسم خط / مسار',
  toolDrawLineHint: 'حدد الرؤوس لرسم خط أو طريق ثم اضغط إنهاء',
  toolDrawPolygon: 'رسم مضلع / قطعة أرض',
  toolDrawPolygonHint: 'حدد 3 نقاط أو أكثر لرسم مساحة ثم اضغط إنهاء',
  toolEdit: 'تعديل وتحريك الرؤوس',
  toolEditHint: 'اختر شكلاً واسحب النقاط أو اضغط + لإضافة رأس جديد',
  drawColorLabel: 'لون الرسم',
  drawnFeaturesTitle: 'الأشكال المرسومة',
  noDrawnFeatures: 'لا توجد رسومات بعد. اختر نقطة أو خطاً أو مضلعاً للبدء بالرسم المساحي.',
  finishDrawing: 'إنهاء',
  undoVertex: 'تراجع',
  cancelDrawing: 'إلغاء',
  deleteVertex: 'حذف رأس',
  deleteFeature: 'حذف',
  doneEditing: 'تم',
  verticesCount: 'نقطة',
  editVertexCoords: 'تعديل إحداثيات الرأس المحدد',
  featureNameLabel: 'الاسم',
  featureLayerLabel: 'الطبقة',
  featureNotesLabel: 'ملاحظات',
  saveAsDrawnPoint: 'حفظ كنقطة مرسومة',
  exportGeoJson: 'GeoJSON',
  exportDxf: 'DXF',
  exportCsv: 'CSV',
  coordCardTitle: 'إحداثيات النقطة',
  regionalCrsLabel: 'النظام الإقليمي / المحلي',
  copyLabel: 'نسخ',
  copiedLabel: 'تم النسخ',
  copyAllLabel: 'نسخ الكل',
  ddLabel: 'درجات عشرية (DD)',
  dmsLabel: 'درجات ودقائق وثوانٍ (DMS)',
  ddmLabel: 'درجات ودقائق عشرية (DDM)',
  utmLabel: 'إحداثيات UTM (WGS84)',
  mgrsLabel: 'الشبكة العسكرية MGRS',
  mercatorLabel: 'ميركاتور (EPSG:3857)',
  ecefLabel: 'مركزي ثلاثي الأبعاد ECEF',
  addPointByCoords: 'إضافة نقطة بالإحداثيات',
  addVertexBtn: 'إضافة',
  zoomToFeature: 'الانتقال للشكل',
  renameFeaturePlaceholder: 'اسم العنصر',
  tapMapToGetCoords: 'اضغط على أي نقطة في الخريطة لعرض إحداثياتها',
  editHintBar: 'اسحب الرأس للتحريك · اضغط + لإضافة نقطة وسطية',
  tapMapHintLine: 'اضغط لإضافة نقاط الخط',
  tapMapHintPoly: 'اضغط 3 نقاط أو أكثر للمضلع',
  toolDrawCircle: 'دائرة / نطاق حرم',
  toolDrawCircleHint: 'اضغط المركز ثم المحيط لرسم دائرة جيوديسية',
  toolDrawRect: 'مستطيل / قطعة أرض',
  toolDrawRectHint: 'اضغط زاويتين متقابلتين لرسم قطعة أرض',
  toolCutFill: 'حساب الحفر والردم',
  toolCutFillHint: 'ارسم مضلعاً لحساب كميات الحفر والردم من نموذج الارتفاعات',
  tapCenterCircle: 'اضغط مركز الدائرة',
  tapRadiusCircle: 'اضغط لتحديد نصف القطر',
  tapFirstCornerRect: 'اضغط الزاوية الأولى',
  tapSecondCornerRect: 'اضغط الزاوية المقابلة',
  snapDrawingsToDem: 'ربط الرسومات بنموذج الارتفاع النشط',
  snappedToDemToast: 'تم تحديث منسوب جميع النقاط والرسومات من الـ DEM',
  sampleDemBtn: 'جلب الارتفاع من DEM',
  demSourceLabel: 'المصدر',
  onDeviceDemBadge: 'DEM محلي على الجهاز',
  asciiDemCrsLabel: 'نظام الإحداثيات (ملفات .dem/.asc/.grd)',
  cogoStakeoutTitle: 'التوقيع المساحي (زاوية ومسافة COGO)',
  cogoUseLastPoint: 'استخدام آخر نقطة',
  cogoBearingDeg: 'الانحراف (°)',
  cogoDistanceM: 'المسافة (م)',
  cogoDeltaZM: 'فرق المنسوب (م)',
  cogoSlopePct: 'الميل (%)',
  cogoPlotBtn: 'إسقاط النقطة والخط المساحي',
  cutFillTitle: 'حساب كميات الحفر والردم',
  cutFillTargetElev: 'المنسوب التصميمي (م)',
  cutFillSetMean: 'المتوسط',
  cutFillRecalc: 'إعادة حساب',
  cutFillCutVol: 'حجم الحفر (Cut)',
  cutFillFillVol: 'حجم الردم (Fill)',
  cutFillNetVol: 'الصافي (Net)',
  cutFillSamples: 'نقاط العينة',
  cutFillHint: 'ارسم مضلعاً بأداة الحفر والردم لحساب الكميات مباشرة من التضاريس.',
  compileOfflineDemBtn: 'بناء التضاريس ثلاثية الأبعاد على الجهاز',
  opacityLabel: 'الشفافية',
  subLayersTitle: 'الطبقات الداخلية للملف',
  showAllLayers: 'إظهار الكل',
  hideAllLayers: 'إخفاء الكل',
  clampToGroundLabel: 'تثبيت على سطح الأرض (DEM)',
  clampedBadge: 'مثبّت على الأرض',
  floating3DBadge: 'ارتفاع ثلاثي الأبعاد',
  exportLayerTitle: 'تصدير البيانات الظاهرة بصيغة',
  exportFormatsTitle: 'صيغ التصدير العالمية والهندسية',
  rasterOverlayBadge: 'طبقة صور / خريطة',
  exportKml: 'KML',
  exportGpx: 'GPX',
  exportShp: 'SHP',
  exportWkt: 'WKT',
  exportPnezd: 'PNEZD',
  exportingLabel: 'جاري التصدير...',
  exportEmptySubLayers: 'لا توجد عناصر ظاهرة للتصدير. فعّل طبقة داخلية واحدة على الأقل.',
  layerControlsBtn: 'تحكم',
  layerColorLabel: 'لون الطبقة',
  resetColorsBtn: 'الألوان الأصلية',
  lineWidthLabel: 'سُمك الخط',
  pointSizeLabel: 'حجم النقطة',
  showLabelsLabel: 'النصوص والتسميات',
  labelsOn: 'ظاهرة',
  labelsOff: 'مخفية',
  searchSubLayersPlaceholder: 'بحث في الطبقات...',
  zoomSubLayerTitle: 'الانتقال إلى هذه الطبقة',
  changeSubLayerColorTitle: 'تعديل لون الطبقة',
  geomPointsShort: 'نقطة',
  geomLinesShort: 'خط',
  geomPolygonsShort: 'مضلع',
  toolDelete: 'حذف باللمس',
  toolDeleteHint: 'اضغط على أي عنصر مرسوم في الخريطة لحذفه فوراً',
  deleteHintBar: 'اضغط على أي عنصر مرسوم على الخريطة لحذفه',
  deletedToast: 'تم الحذف',
  clearedAllToast: 'تم مسح جميع العناصر المرسومة',
  undoBtn: 'تراجع',
  clearAllDrawn: 'مسح الكل',
  confirmClearAll: 'تأكيد؟',
  duplicateBtn: 'نسخ العنصر',
  exportReadyToast: 'الملف جاهز للتصدير',
  exportDownloadBtn: 'حفظ الملف',
  exportShareBtn: 'مشاركة',
  exportCopyBtn: 'نسخ النص',
  exportCopiedToast: 'تم نسخ محتوى التصدير إلى الحافظة',
  exportSharedToast: 'تمت مشاركة الملف بنجاح',
  exportSavedStatus: 'تم الحفظ في',
  exportStartedStatus: 'بدأ تنزيل الملف — تحقّق من مجلد التنزيلات',
  exportFailedStatus: 'تعذّر الحفظ المباشر — جرّب زر مشاركة أو نسخ',
  exportSavingBtn: 'جاري الحفظ...',
  exportSavedBtn: 'تم الحفظ',
  zoomLabel: 'Z',
  maxZoomSelector: 'أقصى Z للبلاطات',
  overzoomHint: 'تكبير فائق حتى Z22',
  copyCoordsShort: 'نسخ الإحداثيات',
  exportKmz: 'KMZ',
  crsDetectedLabel: 'الإسقاط المكتشف',
  crsConfidenceHigh: 'دقة عالية',
  crsConfidenceMedium: 'متوسط',
  crsConfidenceLow: 'تحقق',
  crsAutoOptionLabel: 'تعرف تلقائي (.prj / GeoJSON / GeoKeys / UTM)',
  hugeFileStreamingHint: 'محرك البث المباشر مفعّل (يدعم ملفات >200 ميجابايت)',
};

export const TRANSLATIONS: Record<Locale, Translations> = {
  en: EN,
  ar: AR,
};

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
  noVectorLayers: 'No overlay layers loaded. Import DXF, Shapefile, GeoJSON, KML/KMZ, GPX, CSV, or GeoTIFF from Local Store.',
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
  importLocalDesc: 'Supports AutoCAD DXF, GeoJSON, KML/KMZ, Shapefile (.zip), GPX, CSV/TXT/XYZ/WKT survey tables, GeoTIFF map overlays, 3D Tiles, glTF/GLB, and offline XYZ tile archives.',
  datasetLabelPlaceholder: 'Dataset label (optional)',
  attributionPlaceholder: 'Attribution',
  licensePlaceholder: 'License',
  sourceCrsLabel: 'Source CRS (DXF / CSV / WKT)',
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
  noVectorLayers: 'لا توجد طبقات مضافة. استورد ملفات DXF أو Shapefile أو GeoJSON أو KML/KMZ أو GPX أو CSV أو GeoTIFF من المستودع المحلي.',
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
  importLocalDesc: 'يدعم ملفات AutoCAD DXF وGeoJSON وKML/KMZ وShapefile (.zip) وGPX وجداول المساحة (CSV/TXT/XYZ/WKT) وخرائط GeoTIFF والنماذج ثلاثية الأبعاد 3D Tiles وglTF/GLB وأرشيف البلاطات.',
  datasetLabelPlaceholder: 'اسم الطبقة (اختياري)',
  attributionPlaceholder: 'المصدر / الإسناد',
  licensePlaceholder: 'الترخيص',
  sourceCrsLabel: 'نظام الإحداثيات للملف (DXF / CSV / WKT)',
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
};

export const TRANSLATIONS: Record<Locale, Translations> = {
  en: EN,
  ar: AR,
};

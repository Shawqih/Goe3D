import { useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Globe,
  Layers,
  LocateFixed,
  Mountain,
  Palette,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
} from 'lucide-react';
import { QUICK_LAYER_SWATCHES, normalizeCssColorHex } from '../engine/cadColors.ts';
import { isValidImageryUrl, normalizeTileUrl } from '../engine/providers/imageryRegistry.ts';
import type {
  Active3DTilesLayer,
  ActiveVectorLayer,
  ExportFormatId,
  ImageryProviderConfig,
  TerrainProviderConfig,
} from '../engine/types.ts';
import type { Translations } from '../i18n/translations.ts';

interface DrawerProvidersProps {
  t: Translations;
  imageryList: ImageryProviderConfig[];
  activeImageryId: string;
  onSelectImagery: (id: string) => void;
  onAddImagery: (config: ImageryProviderConfig) => void;
  onRemoveImagery?: (id: string) => void;
  onChangeImageryMaxZoom?: (id: string, maxZoom: number) => void;
  terrainList: TerrainProviderConfig[];
  activeTerrainId: string;
  onSelectTerrain: (id: string) => void;
  onAddTerrain: (config: TerrainProviderConfig) => void;
  onFlyToBounds: (bounds: [number, number, number, number]) => void;
  osmLoading: boolean;
  osmBuildingCount: number | null;
  osmVisible: boolean;
  onLoadOsmBuildings: () => void;
  onToggleOsmBuildings: () => void;
  onClearOsmBuildings: () => void;
  onFlyToPreset: (lon: number, lat: number, height: number, pitchDeg?: number) => void;
  vectorLayers: ActiveVectorLayer[];
  onToggleVectorLayer: (id: string) => void;
  onChangeVectorOpacity: (id: string, opacity: number) => void;
  onToggleSubLayer: (id: string, subLayerName: string) => void;
  onToggleAllSubLayers: (id: string, visible: boolean) => void;
  onChangeLayerColor: (id: string, hexColor: string) => void;
  onChangeSubLayerColor: (id: string, subLayerName: string, hexColor: string) => void;
  onResetLayerColors: (id: string) => void;
  onChangeLayerLineWidth: (id: string, width: number) => void;
  onChangeLayerPointSize: (id: string, size: number) => void;
  onToggleLayerLabels: (id: string) => void;
  onFlyToSubLayer: (id: string, subLayerName: string) => void;
  onToggleVectorClamp: (id: string) => void;
  onExportVectorLayer: (id: string, format: ExportFormatId) => Promise<void> | void;
  onFlyToVectorLayer: (id: string) => void;
  onRemoveVectorLayer: (id: string) => void;
  tiles3dLayers: Active3DTilesLayer[];
  onToggle3DTilesLayer: (id: string) => void;
  onFlyTo3DTilesLayer: (id: string) => void;
  onRemove3DTilesLayer: (id: string) => void;
}

export function DrawerProviders({
  t,
  imageryList,
  activeImageryId,
  onSelectImagery,
  onAddImagery,
  onRemoveImagery,
  onChangeImageryMaxZoom,
  terrainList,
  activeTerrainId,
  onSelectTerrain,
  onAddTerrain,
  onFlyToBounds,
  osmLoading,
  osmBuildingCount,
  osmVisible,
  onLoadOsmBuildings,
  onToggleOsmBuildings,
  onClearOsmBuildings,
  onFlyToPreset,
  vectorLayers,
  onToggleVectorLayer,
  onChangeVectorOpacity,
  onToggleSubLayer,
  onToggleAllSubLayers,
  onChangeLayerColor,
  onChangeSubLayerColor,
  onResetLayerColors,
  onChangeLayerLineWidth,
  onChangeLayerPointSize,
  onToggleLayerLabels,
  onFlyToSubLayer,
  onToggleVectorClamp,
  onExportVectorLayer,
  onFlyToVectorLayer,
  onRemoveVectorLayer,
  tiles3dLayers,
  onToggle3DTilesLayer,
  onFlyTo3DTilesLayer,
  onRemove3DTilesLayer,
}: DrawerProvidersProps) {
  const [showAddImagery, setShowAddImagery] = useState(false);
  const [imgName, setImgName] = useState('');
  const [imgKind, setImgKind] = useState<'xyz' | 'wms'>('xyz');
  const [imgUrl, setImgUrl] = useState('');
  const [imgWmsLayer, setImgWmsLayer] = useState('');
  const [imgAttr, setImgAttr] = useState('');
  const [imgMaxZoom, setImgMaxZoom] = useState<number>(22);
  const [imgUrlError, setImgUrlError] = useState<string | null>(null);

  const [showAddTerrain, setShowAddTerrain] = useState(false);
  const [terName, setTerName] = useState('');
  const [terUrl, setTerUrl] = useState('');
  const [terAttr, setTerAttr] = useState('');

  const [expandedLayerIds, setExpandedLayerIds] = useState<Record<string, boolean>>({});
  const [subLayerQueries, setSubLayerQueries] = useState<Record<string, string>>({});
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const toggleExpandLayer = (id: string) => {
    setExpandedLayerIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleLayerExport = async (id: string, format: ExportFormatId) => {
    const key = `${id}:${format}`;
    setExportingKey(key);
    try {
      await onExportVectorLayer(id, format);
    } finally {
      setExportingKey(null);
    }
  };

  const exportFormatButtons: Array<{ id: ExportFormatId; label: string; color: string }> = [
    { id: 'geojson', label: t.exportGeoJson, color: 'text-cyan-400' },
    { id: 'dxf', label: t.exportDxf, color: 'text-amber-400' },
    { id: 'kml', label: t.exportKml, color: 'text-sky-400' },
    { id: 'kmz', label: t.exportKmz, color: 'text-teal-400' },
    { id: 'gpx', label: t.exportGpx, color: 'text-lime-400' },
    { id: 'shapefile', label: t.exportShp, color: 'text-indigo-400' },
    { id: 'wkt', label: t.exportWkt, color: 'text-fuchsia-400' },
    { id: 'csv', label: t.exportCsv, color: 'text-emerald-400' },
    { id: 'pnezd', label: t.exportPnezd, color: 'text-orange-400' },
  ];

  const handleAddImagerySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = imgName.trim();
    const normalized = normalizeTileUrl(imgUrl, imgKind);
    if (!trimmedName || !normalized) return;
    if (!isValidImageryUrl(normalized)) {
      setImgUrlError('URL must start with https:// or http://');
      return;
    }
    if (imgKind === 'xyz' && !normalized.includes('{z}')) {
      setImgUrlError('XYZ URL must include {z}/{x}/{y} or end with /MapServer');
      return;
    }
    setImgUrlError(null);
    onAddImagery({
      id: `custom-img-${Date.now().toString(36)}`,
      name: trimmedName,
      kind: imgKind,
      category: 'custom',
      url: normalized,
      subdomains: normalized.includes('{s}') ? ['a', 'b', 'c'] : undefined,
      layers: imgKind === 'wms' ? imgWmsLayer.trim() || '0' : undefined,
      attribution: imgAttr.trim() || 'Custom Imagery Provider',
      license: 'Provider License',
      maximumLevel: imgMaxZoom,
      nativeMaxLevel: imgMaxZoom,
    });
    setImgName('');
    setImgUrl('');
    setImgWmsLayer('');
    setImgAttr('');
    setImgMaxZoom(22);
    setShowAddImagery(false);
  };

  const handleAddTerrainSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!terName.trim() || !terUrl.trim()) return;
    onAddTerrain({
      id: `custom-ter-${Date.now().toString(36)}`,
      name: terName.trim(),
      kind: 'quantized-mesh',
      url: terUrl.trim(),
      attribution: terAttr.trim() || 'Custom Quantized-Mesh Terrain',
      license: 'Provider License',
      sourceCrs: 'EPSG:4326',
    });
    setTerName('');
    setTerUrl('');
    setTerAttr('');
    setShowAddTerrain(false);
  };

  return (
    <div className="space-y-6">
      {/* 01. Imagery Provider Registry */}
      <section>
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Globe className="w-3.5 h-3.5 text-cyan-400" />
            <span>{t.imageryBasemap}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowAddImagery((v) => !v)}
            className="flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t.addSource}</span>
          </button>
        </div>

        <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#0D1219]">
          {imageryList.map((item) => {
            const active = item.id === activeImageryId;
            const nativeZ = item.nativeMaxLevel ?? item.maximumLevel;
            const hasOverzoom = item.maximumLevel > nativeZ;
            const catLabel =
              item.category === 'satellite'
                ? 'SAT'
                : item.category === 'street'
                  ? 'STREET'
                  : item.category === 'topo'
                    ? 'TOPO'
                    : item.category === 'atlas'
                      ? 'ATLAS'
                      : item.kind.toUpperCase();
            return (
              <div
                key={item.id}
                className={`px-3 py-2.5 transition-colors ${
                  active ? 'bg-cyan-500/10 text-white' : 'hover:bg-slate-800/40 text-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectImagery(item.id)}
                    className="flex-1 min-w-0 text-start"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{item.name}</span>
                      <span className={`text-[10px] font-mono shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`}>
                        {active ? t.activeBadge : catLabel}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 truncate ltr-nums">
                      {item.license} · Z{nativeZ}
                      {hasOverzoom ? `→Z${item.maximumLevel}` : ''}
                    </div>
                  </button>
                  {!item.isBuiltin && item.kind !== 'local-xyz' && onRemoveImagery && (
                    <button
                      type="button"
                      onClick={() => onRemoveImagery(item.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                      aria-label="Remove source"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {active && onChangeImageryMaxZoom && item.kind !== 'local-xyz' && (
                  <div className="mt-2 pt-2 border-t border-slate-800/70 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400 truncate" title={t.overzoomHint}>
                      {t.maxZoomSelector}
                    </span>
                    <div className="flex items-center gap-1 shrink-0 ltr-nums">
                      {[19, 20, 22].map((zVal) => (
                        <button
                          key={zVal}
                          type="button"
                          onClick={() => onChangeImageryMaxZoom(item.id, zVal)}
                          className={`px-2 py-0.5 text-[10px] font-mono border transition-colors ${
                            item.maximumLevel === zVal
                              ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                              : 'border-slate-700 bg-[#090C10] text-slate-400 hover:text-white'
                          }`}
                        >
                          Z{zVal}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {showAddImagery && (
          <form onSubmit={handleAddImagerySubmit} className="mt-2.5 space-y-2 border border-slate-800 bg-[#0D1219] p-3">
            <input
              type="text"
              placeholder={t.providerNamePlaceholder}
              value={imgName}
              onChange={(e) => setImgName(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              required
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setImgKind('xyz')}
                className={`flex-1 py-1 text-xs font-medium border ${
                  imgKind === 'xyz'
                    ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                    : 'border-slate-700 text-slate-400'
                }`}
              >
                XYZ / TMS
              </button>
              <button
                type="button"
                onClick={() => setImgKind('wms')}
                className={`flex-1 py-1 text-xs font-medium border ${
                  imgKind === 'wms'
                    ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                    : 'border-slate-700 text-slate-400'
                }`}
              >
                OGC WMS
              </button>
            </div>
            <input
              type="text"
              dir="ltr"
              placeholder={imgKind === 'xyz' ? 'https://host/{z}/{x}/{y}.png' : 'https://host/geoserver/wms'}
              value={imgUrl}
              onChange={(e) => {
                setImgUrl(e.target.value);
                if (imgUrlError) setImgUrlError(null);
              }}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              required
            />
            {imgUrlError && (
              <div className="text-[10px] text-rose-400 ltr-nums">{imgUrlError}</div>
            )}
            {imgKind === 'wms' && (
              <input
                type="text"
                dir="ltr"
                placeholder={t.wmsLayerPlaceholder}
                value={imgWmsLayer}
                onChange={(e) => setImgWmsLayer(e.target.value)}
                className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            )}
            <input
              type="text"
              placeholder={t.attributionLicensePlaceholder}
              value={imgAttr}
              onChange={(e) => setImgAttr(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400">{t.maxZoomSelector}</span>
              <div className="flex items-center gap-1 ltr-nums">
                {[18, 19, 20, 21, 22].map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setImgMaxZoom(z)}
                    className={`px-2 py-0.5 text-[10px] font-mono border ${
                      imgMaxZoom === z
                        ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 bg-[#090C10] text-slate-400'
                    }`}
                  >
                    Z{z}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddImagery(false)}
                className="px-3 py-1 text-xs text-slate-400 hover:text-white"
              >
                {t.cancel}
              </button>
              <button
                type="submit"
                className="bg-cyan-600 hover:bg-cyan-500 px-3 py-1 text-xs font-medium text-white transition-colors"
              >
                {t.registerProvider}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 02. Terrain Provider Registry */}
      <section>
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Mountain className="w-3.5 h-3.5 text-cyan-400" />
            <span>{t.elevationDemTerrain}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowAddTerrain((v) => !v)}
            className="flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t.addMesh}</span>
          </button>
        </div>

        <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#0D1219]">
          {terrainList.map((item) => {
            const active = item.id === activeTerrainId;
            return (
              <div
                key={item.id}
                className={`px-3 py-2.5 transition-colors ${active ? 'bg-cyan-500/10' : 'hover:bg-slate-800/40'}`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTerrain(item.id)}
                  className="w-full text-start"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-medium truncate ${active ? 'text-white' : 'text-slate-300'}`}>
                      {item.name}
                    </span>
                    <span className={`text-[11px] font-mono shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`}>
                      {active ? t.activeBadge : item.kind === 'quantized-mesh' ? 'QM-1.0' : item.kind}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 truncate ltr-nums">
                    {item.sourceCrs || 'EPSG:4326'}
                    {item.minElevation !== undefined && item.maxElevation !== undefined
                      ? ` · ${item.minElevation}m – ${item.maxElevation}m`
                      : ` · ${item.license}`}
                  </div>
                </button>
                {item.bounds && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectTerrain(item.id);
                      onFlyToBounds(item.bounds!);
                    }}
                    className="mt-1.5 text-[11px] text-cyan-400 hover:underline"
                  >
                    {t.zoomToDemExtent}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {showAddTerrain && (
          <form onSubmit={handleAddTerrainSubmit} className="mt-2.5 space-y-2 border border-slate-800 bg-[#0D1219] p-3">
            <input
              type="text"
              placeholder={t.terrainNamePlaceholder}
              value={terName}
              onChange={(e) => setTerName(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              required
            />
            <input
              type="text"
              dir="ltr"
              placeholder={t.terrainUrlPlaceholder}
              value={terUrl}
              onChange={(e) => setTerUrl(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              required
            />
            <input
              type="text"
              placeholder={t.attributionLicensePlaceholder}
              value={terAttr}
              onChange={(e) => setTerAttr(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddTerrain(false)}
                className="px-3 py-1 text-xs text-slate-400 hover:text-white"
              >
                {t.cancel}
              </button>
              <button
                type="submit"
                className="bg-cyan-600 hover:bg-cyan-500 px-3 py-1 text-xs font-medium text-white transition-colors"
              >
                {t.registerTerrain}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 03. OSM 3D Buildings & 3D Tiles */}
      <section>
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Building2 className="w-3.5 h-3.5 text-cyan-400" />
            <span>{t.buildingsAnd3DTiles}</span>
          </div>
          {osmBuildingCount !== null && (
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              {osmBuildingCount} {t.footprints}
            </span>
          )}
        </div>

        <div className="border border-slate-800 bg-[#0D1219] p-3 space-y-2.5">
          <p className="text-[11px] text-slate-400 leading-relaxed">{t.osmDescription}</p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={osmLoading}
              onClick={onLoadOsmBuildings}
              className="flex-1 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              {osmLoading ? t.queryingOverpass : t.loadOsmBuildings}
            </button>
            {osmBuildingCount !== null && (
              <>
                <button
                  type="button"
                  onClick={onToggleOsmBuildings}
                  className="border border-slate-700 hover:border-slate-500 p-2 text-slate-300"
                >
                  {osmVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={onClearOsmBuildings}
                  className="border border-slate-700 hover:border-rose-500/60 p-2 text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          <div className="pt-1 border-t border-slate-800/80">
            <div className="text-[11px] text-slate-500 mb-1.5">{t.quickSurveyRegions}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { label: 'Zermatt Alps', lon: 7.7491, lat: 46.0207, h: 4200 },
                { label: 'Cairo / Giza', lon: 31.1342, lat: 29.9792, h: 2400 },
                { label: 'Riyadh KAFD', lon: 46.6406, lat: 24.7648, h: 1800 },
                { label: 'Dubai Marina', lon: 55.1403, lat: 25.0805, h: 1800 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => onFlyToPreset(p.lon, p.lat, p.h, -34)}
                  className="border border-slate-800 hover:border-cyan-500/50 bg-[#090C10] px-2 py-1.5 text-[11px] text-slate-300 hover:text-white text-start transition-colors truncate"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {tiles3dLayers.length > 0 && (
          <div className="mt-2.5 divide-y divide-slate-800/80 border border-slate-800 bg-[#0D1219]">
            {tiles3dLayers.map((layer) => (
              <div key={layer.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => onFlyTo3DTilesLayer(layer.id)}
                  className="text-start min-w-0 flex-1"
                >
                  <div className="text-xs font-medium text-slate-200 truncate">{layer.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">{layer.format} · {layer.license}</div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggle3DTilesLayer(layer.id)}
                    className="p-1.5 text-slate-400 hover:text-white"
                  >
                    {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove3DTilesLayer(layer.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 04. Vector & Map Overlays */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            <span>{t.vectorOverlays}</span>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            {vectorLayers.length} {t.loadedCount}
          </span>
        </div>

        {vectorLayers.length === 0 ? (
          <div className="border border-dashed border-slate-800 px-3 py-4 text-center text-xs text-slate-500 leading-relaxed">
            {t.noVectorLayers}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#0D1219]">
            {vectorLayers.map((v) => {
              const isExpanded = Boolean(expandedLayerIds[v.id]);
              const opacityPct = Math.round((v.opacity ?? 1) * 100);
              const subLayers = v.subLayers || [];
              const visibleSubCount = subLayers.filter((s) => s.visible).length;
              const isClamped = v.clampedToGround !== false;

              return (
                <div key={v.id} className="bg-[#0D1219]">
                  {/* Header row */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onFlyToVectorLayer(v.id)}
                      className="text-start min-w-0 flex-1"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-medium text-slate-100 truncate">{v.name}</span>
                        {v.isRasterOverlay && (
                          <span className="text-[9px] font-mono text-amber-300 border border-amber-500/40 bg-amber-500/10 px-1 py-0.5 shrink-0">
                            {t.rasterOverlayBadge}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-slate-400 truncate mt-0.5 ltr-nums">
                        {v.format}
                        {!v.isRasterOverlay ? ` · ${v.featureCount} ${t.featuresCount}` : ''}
                        {subLayers.length > 0 ? ` · ${visibleSubCount}/${subLayers.length} LYR` : ''}
                        {` · ${opacityPct}%`}
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleExpandLayer(v.id)}
                        className={`p-1.5 rounded transition-colors ${
                          isExpanded
                            ? 'text-cyan-300 bg-cyan-500/15'
                            : 'text-slate-400 hover:text-cyan-300'
                        }`}
                        title={t.layerControlsBtn}
                        aria-label={t.layerControlsBtn}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleVectorLayer(v.id)}
                        className={`p-1.5 transition-colors ${
                          v.visible ? 'text-slate-200 hover:text-white' : 'text-slate-600 hover:text-slate-300'
                        }`}
                        aria-label={v.visible ? 'Hide layer' : 'Show layer'}
                      >
                        {v.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleExpandLayer(v.id)}
                        className="p-1 text-slate-500 hover:text-slate-200"
                        aria-label="Toggle layer details"
                      >
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveVectorLayer(v.id)}
                        className="p-1.5 text-slate-500 hover:text-rose-400"
                        aria-label="Remove layer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded controls panel */}
                  {isExpanded && (
                    <div className="px-3 pb-3 pt-2 border-t border-slate-800/70 bg-[#090C10] space-y-3">
                      {/* Opacity / Transparency slider (works on GeoTIFF + all vector layers) */}
                      <div>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="text-slate-300 font-medium">{t.opacityLabel}</span>
                          <span className="font-mono tabular-nums text-cyan-400 ltr-nums">{opacityPct}%</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          step="5"
                          value={opacityPct}
                          onChange={(e) => onChangeVectorOpacity(v.id, Number(e.target.value) / 100)}
                          className="w-full accent-cyan-500"
                        />
                        <div className="flex items-center justify-between gap-1 mt-1">
                          {[0, 25, 50, 75, 100].map((val) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => onChangeVectorOpacity(v.id, val / 100)}
                              className={`flex-1 py-0.5 text-[10px] font-mono border transition-colors ${
                                opacityPct === val
                                  ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-300'
                                  : 'border-slate-800 text-slate-500 hover:text-slate-200'
                              }`}
                            >
                              {val}%
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Geometry Stats Badges (PT / LN / PG) */}
                      {!v.isRasterOverlay && v.geomStats && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono tabular-nums ltr-nums">
                          {v.geomStats.points > 0 && (
                            <span className="border border-amber-500/35 bg-amber-500/10 text-amber-300 px-1.5 py-0.5">
                              {v.geomStats.points} {t.geomPointsShort}
                            </span>
                          )}
                          {v.geomStats.lines > 0 && (
                            <span className="border border-cyan-500/35 bg-cyan-500/10 text-cyan-300 px-1.5 py-0.5">
                              {v.geomStats.lines} {t.geomLinesShort}
                            </span>
                          )}
                          {v.geomStats.polygons > 0 && (
                            <span className="border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 px-1.5 py-0.5">
                              {v.geomStats.polygons} {t.geomPolygonsShort}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Layer Color Override + Swatches + Reset Original Colors */}
                      {!v.isRasterOverlay && (() => {
                        const activeLayerHex = normalizeCssColorHex(v.overrideColor) || '#06B6D4';
                        const hasColorOverride =
                          Boolean(v.overrideColor) ||
                          subLayers.some((s) => s.originalColor && s.color && s.color !== s.originalColor);
                        return (
                          <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                                <Palette className="w-3 h-3 text-cyan-400" />
                                <span>{t.layerColorLabel}</span>
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <label
                                  className="relative w-5 h-5 rounded-sm border border-slate-500 cursor-pointer overflow-hidden"
                                  style={{ backgroundColor: activeLayerHex }}
                                  title={t.layerColorLabel}
                                >
                                  <input
                                    type="color"
                                    value={activeLayerHex}
                                    onChange={(e) => onChangeLayerColor(v.id, e.target.value)}
                                    className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                                    aria-label={t.layerColorLabel}
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() => onResetLayerColors(v.id)}
                                  className={`flex items-center gap-1 px-1.5 py-0.5 text-[10px] border transition-colors ${
                                    hasColorOverride
                                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25'
                                      : 'border-slate-700 text-slate-400 hover:text-slate-200'
                                  }`}
                                  title={t.resetColorsBtn}
                                >
                                  <RotateCcw className="w-2.5 h-2.5" />
                                  <span>{t.resetColorsBtn}</span>
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                              {QUICK_LAYER_SWATCHES.map((sw) => {
                                const isSel = v.overrideColor && normalizeCssColorHex(v.overrideColor) === sw;
                                return (
                                  <button
                                    key={sw}
                                    type="button"
                                    onClick={() => onChangeLayerColor(v.id, sw)}
                                    className={`w-5 h-5 rounded-sm border transition-transform ${
                                      isSel
                                        ? 'border-white scale-110 ring-1 ring-cyan-400'
                                        : 'border-slate-600 hover:scale-105'
                                    }`}
                                    style={{ backgroundColor: sw }}
                                    aria-label={`Color ${sw}`}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Vector Styling: Line Width, Point Size & Text Labels Toggle */}
                      {!v.isRasterOverlay && (
                        <div className="pt-2 border-t border-slate-800/70 space-y-2">
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <div className="flex items-center justify-between text-[10px] mb-1">
                                <span className="text-slate-400">{t.lineWidthLabel}</span>
                                <span className="font-mono text-cyan-400 ltr-nums">
                                  {(v.lineWidth ?? 2).toFixed(1)}px
                                </span>
                              </div>
                              <input
                                type="range"
                                min="1"
                                max="6"
                                step="0.5"
                                value={v.lineWidth ?? 2}
                                onChange={(e) => onChangeLayerLineWidth(v.id, Number(e.target.value))}
                                className="w-full accent-cyan-500"
                              />
                            </div>
                            <div>
                              <div className="flex items-center justify-between text-[10px] mb-1">
                                <span className="text-slate-400">{t.pointSizeLabel}</span>
                                <span className="font-mono text-amber-400 ltr-nums">
                                  {v.pointSize ?? 6}px
                                </span>
                              </div>
                              <input
                                type="range"
                                min="4"
                                max="14"
                                step="1"
                                value={v.pointSize ?? 6}
                                onChange={(e) => onChangeLayerPointSize(v.id, Number(e.target.value))}
                                className="w-full accent-amber-500"
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 text-[11px] text-slate-300">
                              <Tag className="w-3 h-3 text-cyan-400" />
                              <span>{t.showLabelsLabel}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => onToggleLayerLabels(v.id)}
                              className={`px-2 py-0.5 text-[10px] font-medium border transition-colors shrink-0 ${
                                v.showLabels !== false
                                  ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300'
                                  : 'border-slate-700 bg-slate-900 text-slate-500'
                              }`}
                            >
                              {v.showLabels !== false ? t.labelsOn : t.labelsOff}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Ground Clamping Toggle (Vector layers: KML, DXF, DWG, GeoJSON, SHP, GPX, CSV) */}
                      {!v.isRasterOverlay && (
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                          <span className="text-[11px] text-slate-300">{t.clampToGroundLabel}</span>
                          <button
                            type="button"
                            onClick={() => onToggleVectorClamp(v.id)}
                            className={`px-2 py-1 text-[10px] font-medium border transition-colors shrink-0 ${
                              isClamped
                                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                                : 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                            }`}
                          >
                            {isClamped ? t.clampedBadge : t.floating3DBadge}
                          </button>
                        </div>
                      )}

                      {/* Internal Sub-Layers (DXF/DWG Layers, KML Folders, GIS Categories) */}
                      {subLayers.length > 0 && (() => {
                        const query = (subLayerQueries[v.id] || '').trim().toLowerCase();
                        const filteredSubs = query
                          ? subLayers.filter((s) => s.name.toLowerCase().includes(query))
                          : subLayers;
                        return (
                          <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-slate-200">
                                {t.subLayersTitle} ({visibleSubCount}/{subLayers.length})
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => onToggleAllSubLayers(v.id, true)}
                                  className="px-1.5 py-0.5 text-[10px] border border-slate-700 text-emerald-300 hover:bg-emerald-500/10"
                                >
                                  {t.showAllLayers}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onToggleAllSubLayers(v.id, false)}
                                  className="px-1.5 py-0.5 text-[10px] border border-slate-700 text-slate-400 hover:text-white hover:bg-slate-800"
                                >
                                  {t.hideAllLayers}
                                </button>
                              </div>
                            </div>

                            {subLayers.length > 6 && (
                              <div className="relative">
                                <Search className="w-3 h-3 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2 pointer-events-none" />
                                <input
                                  type="text"
                                  value={subLayerQueries[v.id] || ''}
                                  onChange={(e) =>
                                    setSubLayerQueries((prev) => ({
                                      ...prev,
                                      [v.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={t.searchSubLayersPlaceholder}
                                  className="w-full border border-slate-700 bg-[#0D1219] ps-7 pe-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                                />
                              </div>
                            )}

                            <div className="max-h-52 overflow-y-auto geosurvey-scroll divide-y divide-slate-800/60 border border-slate-800 bg-[#0D1219]">
                              {filteredSubs.map((sl) => {
                                const slHex = normalizeCssColorHex(sl.color) || '#06B6D4';
                                return (
                                  <div
                                    key={sl.name}
                                    className={`flex items-center justify-between gap-1.5 px-2 py-1.5 transition-colors ${
                                      sl.visible ? 'text-slate-100 hover:bg-slate-800/35' : 'text-slate-500 hover:bg-slate-800/20'
                                    }`}
                                  >
                                    <label
                                      className="relative w-4 h-4 rounded-sm border border-slate-500 shrink-0 cursor-pointer overflow-hidden"
                                      style={{
                                        backgroundColor: sl.visible ? slHex : 'transparent',
                                      }}
                                      title={t.changeSubLayerColorTitle}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <input
                                        type="color"
                                        value={slHex}
                                        onChange={(e) =>
                                          onChangeSubLayerColor(v.id, sl.name, e.target.value)
                                        }
                                        className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                                        aria-label={`${t.changeSubLayerColorTitle}: ${sl.name}`}
                                      />
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() => onToggleSubLayer(v.id, sl.name)}
                                      className="flex items-center justify-between gap-1.5 min-w-0 flex-1 text-start"
                                    >
                                      <span className={`text-[11px] truncate ${sl.visible ? '' : 'line-through'}`}>
                                        {sl.name}
                                      </span>
                                      <span className="text-[10px] font-mono tabular-nums text-slate-500 ltr-nums shrink-0">
                                        {sl.count}
                                      </span>
                                    </button>
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => onFlyToSubLayer(v.id, sl.name)}
                                        className="p-1 text-slate-500 hover:text-cyan-400 transition-colors"
                                        title={t.zoomSubLayerTitle}
                                        aria-label={`${t.zoomSubLayerTitle}: ${sl.name}`}
                                      >
                                        <LocateFixed className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onToggleSubLayer(v.id, sl.name)}
                                        className="p-1"
                                        aria-label={sl.visible ? 'Hide sub-layer' : 'Show sub-layer'}
                                      >
                                        {sl.visible ? (
                                          <Eye className="w-3 h-3 text-cyan-400" />
                                        ) : (
                                          <EyeOff className="w-3 h-3 text-slate-600" />
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Multi-Format Geospatial & Engineering Export */}
                      {v.canExport && (
                        <div className="pt-2 border-t border-slate-800/70 space-y-1.5">
                          <div className="text-[11px] font-medium text-slate-200">{t.exportLayerTitle}</div>
                          <div className="grid grid-cols-3 gap-1">
                            {exportFormatButtons.map((btn) => {
                              const busy = exportingKey === `${v.id}:${btn.id}`;
                              return (
                                <button
                                  key={btn.id}
                                  type="button"
                                  disabled={busy || (subLayers.length > 0 && visibleSubCount === 0)}
                                  onClick={() => handleLayerExport(v.id, btn.id)}
                                  className="flex flex-col items-center justify-center gap-0.5 border border-slate-700 bg-[#0D1219] hover:border-cyan-500/60 disabled:opacity-40 py-1.5 px-1 text-[10px] font-medium text-slate-200 transition-colors"
                                >
                                  <Download className={`w-3 h-3 ${btn.color}`} />
                                  <span className="ltr-nums">{busy ? '...' : btn.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

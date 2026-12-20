import { useState } from 'react';
import { Building2, Eye, EyeOff, Globe, Layers, Mountain, Plus, Trash2 } from 'lucide-react';
import type {
  Active3DTilesLayer,
  ActiveVectorLayer,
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

  const [showAddTerrain, setShowAddTerrain] = useState(false);
  const [terName, setTerName] = useState('');
  const [terUrl, setTerUrl] = useState('');
  const [terAttr, setTerAttr] = useState('');

  const handleAddImagerySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!imgName.trim() || !imgUrl.trim()) return;
    onAddImagery({
      id: `custom-img-${Date.now().toString(36)}`,
      name: imgName.trim(),
      kind: imgKind,
      url: imgUrl.trim(),
      layers: imgKind === 'wms' ? imgWmsLayer.trim() || '0' : undefined,
      attribution: imgAttr.trim() || 'Custom Imagery Provider',
      license: 'Provider License',
      maximumLevel: 19,
    });
    setImgName('');
    setImgUrl('');
    setImgWmsLayer('');
    setImgAttr('');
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
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectImagery(item.id)}
                className={`w-full text-start px-3 py-2.5 transition-colors ${
                  active ? 'bg-cyan-500/10 text-white' : 'hover:bg-slate-800/40 text-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium truncate">{item.name}</span>
                  <span className={`text-[11px] font-mono shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`}>
                    {active ? t.activeBadge : item.kind.toUpperCase()}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 truncate">
                  {item.license} · {t.maxZoom} {item.maximumLevel}
                </div>
              </button>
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
              onChange={(e) => setImgUrl(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              required
            />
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
            {vectorLayers.map((v) => (
              <div key={v.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => onFlyToVectorLayer(v.id)}
                  className="text-start min-w-0 flex-1"
                >
                  <div className="text-xs font-medium text-slate-200 truncate">{v.name}</div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
                    {v.format} · {v.featureCount} {t.featuresCount}
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleVectorLayer(v.id)}
                    className="p-1.5 text-slate-400 hover:text-white"
                  >
                    {v.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveVectorLayer(v.id)}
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
    </div>
  );
}

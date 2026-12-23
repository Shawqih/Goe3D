import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  Copy,
  Crosshair,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  MousePointerClick,
  Mountain,
  Navigation,
  Pencil,
  Pentagon,
  Plus,
  Ruler,
  Spline,
  Square,
  Sun,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  computeDrawnFeatureMetrics,
  formatArea,
  formatLength,
} from '../engine/coordinateFormats.ts';
import type {
  CutFillResult,
  DrawnCoord,
  DrawnFeature,
  ExportFormatId,
  MeasurementResult,
  ProbeResult,
  SurveyToolMode,
} from '../engine/types.ts';
import type { Translations } from '../i18n/translations.ts';

interface DrawerSurveyProps {
  t: Translations;
  surveyTool: SurveyToolMode;
  onSelectTool: (tool: SurveyToolMode) => void;
  onClearSurvey: () => void;
  probeResult: ProbeResult | null;
  measurementResult: MeasurementResult | null;
  shadowsEnabled: boolean;
  onToggleShadows: () => void;
  sunHourUtc: number;
  onChangeSunHour: (hour: number) => void;
  terrainExaggeration: number;
  onChangeExaggeration: (val: number) => void;
  drawnFeatures: DrawnFeature[];
  selectedDrawnId: string | null;
  selectedVertexIndex: number | null;
  drawColor: string;
  onChangeDrawColor: (color: string) => void;
  onSelectDrawnFeature: (id: string | null, vertexIndex?: number | null) => void;
  onUpdateDrawnMeta: (
    id: string,
    patch: Partial<Pick<DrawnFeature, 'name' | 'layer' | 'color' | 'notes' | 'visible'>>
  ) => void;
  onUpdateDrawnCoords: (id: string, coords: DrawnCoord[]) => void;
  onDeleteDrawnFeature: (id: string) => void;
  onDuplicateDrawnFeature?: (id: string) => void;
  onClearAllDrawn?: () => void;
  onFlyToDrawnFeature: (feature: DrawnFeature) => void;
  onAddPointByCoords: (lat: number, lon: number, elev: number, name?: string) => void;
  onExportDrawn: (format: ExportFormatId) => Promise<void> | void;
  activeDemName?: string | null;
  cutFillResult?: CutFillResult | null;
  onRecalcCutFill?: (designElevation: number | null) => void;
  onComputeCutFillForFeature?: (feature: DrawnFeature) => void;
  onSnapAllToDem?: () => void;
  onSampleDemElevation?: (lat: number, lon: number) => Promise<number>;
  onCogoStakeout?: (
    startLat: number,
    startLon: number,
    bearingDeg: number,
    distanceM: number,
    verticalMode: 'deltaZ' | 'slopePct',
    verticalValue: number
  ) => void;
  lastCoordHint?: { lat: number; lon: number; elev: number } | null;
}

const DRAW_PALETTE = [
  '#06B6D4',
  '#F59E0B',
  '#22C55E',
  '#EF4444',
  '#A855F7',
  '#F8FAFC',
];

export function DrawerSurvey({
  t,
  surveyTool,
  onSelectTool,
  onClearSurvey,
  probeResult,
  measurementResult,
  shadowsEnabled,
  onToggleShadows,
  sunHourUtc,
  onChangeSunHour,
  terrainExaggeration,
  onChangeExaggeration,
  drawnFeatures,
  selectedDrawnId,
  selectedVertexIndex,
  drawColor,
  onChangeDrawColor,
  onSelectDrawnFeature,
  onUpdateDrawnMeta,
  onUpdateDrawnCoords,
  onDeleteDrawnFeature,
  onDuplicateDrawnFeature,
  onClearAllDrawn,
  onFlyToDrawnFeature,
  onAddPointByCoords,
  onExportDrawn,
  activeDemName,
  cutFillResult,
  onRecalcCutFill,
  onComputeCutFillForFeature,
  onSnapAllToDem,
  onSampleDemElevation,
  onCogoStakeout,
  lastCoordHint,
}: DrawerSurveyProps) {
  const [drawSectionOpen, setDrawSectionOpen] = useState(true);
  const [analysisSectionOpen, setAnalysisSectionOpen] = useState(true);
  const [featuresSectionOpen, setFeaturesSectionOpen] = useState(true);
  const [addByCoordOpen, setAddByCoordOpen] = useState(false);
  const [cogoOpen, setCogoOpen] = useState(false);
  const [inputLat, setInputLat] = useState('');
  const [inputLon, setInputLon] = useState('');
  const [inputElev, setInputElev] = useState('');
  const [inputName, setInputName] = useState('');
  const [samplingZ, setSamplingZ] = useState(false);

  const [cogoLat, setCogoLat] = useState('');
  const [cogoLon, setCogoLon] = useState('');
  const [cogoBearing, setCogoBearing] = useState('90');
  const [cogoDist, setCogoDist] = useState('100');
  const [cogoVMode, setCogoVMode] = useState<'deltaZ' | 'slopePct'>('deltaZ');
  const [cogoVVal, setCogoVVal] = useState('0');

  const [designElevInput, setDesignElevInput] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<ExportFormatId | null>(null);

  const analysisTools: Array<{
    id: SurveyToolMode;
    label: string;
    hint: string;
    icon: typeof Crosshair;
  }> = [
    { id: 'none', label: t.toolInspect, hint: t.toolInspectHint, icon: Compass },
    { id: 'coords', label: t.toolCoords, hint: t.toolCoordsHint, icon: MousePointerClick },
    { id: 'probe', label: t.toolProbe, hint: t.toolProbeHint, icon: Crosshair },
    { id: 'distance', label: t.toolDistance, hint: t.toolDistanceHint, icon: Ruler },
    { id: 'area', label: t.toolArea, hint: t.toolAreaHint, icon: Maximize2 },
    { id: 'profile', label: t.toolProfile, hint: t.toolProfileHint, icon: TrendingUp },
    { id: 'cut-fill', label: t.toolCutFill, hint: t.toolCutFillHint, icon: Layers },
  ];

  const drawTools: Array<{
    id: SurveyToolMode;
    label: string;
    hint: string;
    icon: typeof MapPin;
  }> = [
    { id: 'draw-point', label: t.toolDrawPoint, hint: t.toolDrawPointHint, icon: MapPin },
    { id: 'draw-line', label: t.toolDrawLine, hint: t.toolDrawLineHint, icon: Spline },
    { id: 'draw-polygon', label: t.toolDrawPolygon, hint: t.toolDrawPolygonHint, icon: Pentagon },
    { id: 'draw-circle', label: t.toolDrawCircle, hint: t.toolDrawCircleHint, icon: Circle },
    { id: 'draw-rect', label: t.toolDrawRect, hint: t.toolDrawRectHint, icon: Square },
    { id: 'edit', label: t.toolEdit, hint: t.toolEditHint, icon: Pencil },
    { id: 'delete', label: t.toolDelete, hint: t.toolDeleteHint, icon: Trash2 },
  ];

  const formatUtc = (h: number) => {
    const hrs = Math.floor(h);
    const mins = Math.round((h - hrs) * 60);
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')} UTC`;
  };

  const handleManualPointSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(inputLat);
    const lon = Number(inputLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return;
    }
    let elev = inputElev.trim() === '' ? NaN : Number(inputElev);
    if (!Number.isFinite(elev) && onSampleDemElevation) {
      elev = await onSampleDemElevation(lat, lon);
    }
    onAddPointByCoords(lat, lon, Number.isFinite(elev) ? elev : 0, inputName.trim() || undefined);
    setInputLat('');
    setInputLon('');
    setInputElev('');
    setInputName('');
    setAddByCoordOpen(false);
  };

  const handleSampleDemClick = async () => {
    if (!onSampleDemElevation) return;
    const lat = Number(inputLat);
    const lon = Number(inputLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    setSamplingZ(true);
    try {
      const z = await onSampleDemElevation(lat, lon);
      setInputElev(String(Number(z.toFixed(2))));
    } finally {
      setSamplingZ(false);
    }
  };

  const handleCogoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCogoStakeout) return;
    const sLat = Number(cogoLat);
    const sLon = Number(cogoLon);
    const brng = Number(cogoBearing);
    const dist = Number(cogoDist);
    const vVal = Number(cogoVVal) || 0;
    if (!Number.isFinite(sLat) || !Number.isFinite(sLon) || !Number.isFinite(brng) || !Number.isFinite(dist) || dist <= 0) {
      return;
    }
    onCogoStakeout(sLat, sLon, brng, dist, cogoVMode, vVal);
  };

  const selectedFeature = selectedDrawnId
    ? drawnFeatures.find((f) => f.id === selectedDrawnId) || null
    : null;

  return (
    <div className="space-y-4">
      {/* 01. Drawing & Editing Tools (CAD / GIS) */}
      <section className="border border-slate-800 bg-[#0D1219]">
        <button
          type="button"
          onClick={() => setDrawSectionOpen((v) => !v)}
          className="w-full flex items-center justify-between px-3 py-2.5 text-xs font-semibold text-slate-100 border-b border-slate-800/70"
        >
          <span className="flex items-center gap-2">
            <Pencil className="w-3.5 h-3.5 text-amber-400" />
            <span>{t.drawingToolsTitle}</span>
          </span>
          {drawSectionOpen ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>

        {drawSectionOpen && (
          <div className="p-2.5 space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              {drawTools.map((tool) => {
                const Icon = tool.icon;
                const active = surveyTool === tool.id;
                const isEdit = tool.id === 'edit';
                const isDelete = tool.id === 'delete';
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onSelectTool(tool.id)}
                    className={`flex flex-col items-start gap-1 px-2.5 py-2 border text-start transition-colors ${
                      isDelete ? 'col-span-2 flex-row items-center gap-2' : ''
                    } ${
                      active
                        ? isDelete
                          ? 'border-rose-500/80 bg-rose-500/20 text-rose-100'
                          : isEdit
                            ? 'border-amber-500/80 bg-amber-500/15 text-amber-100'
                            : 'border-cyan-500/80 bg-cyan-500/15 text-white'
                        : isDelete
                          ? 'border-rose-500/30 bg-[#090C10] text-rose-300 hover:border-rose-500/60'
                          : 'border-slate-800 bg-[#090C10] text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active
                          ? isDelete
                            ? 'text-rose-400'
                            : isEdit
                              ? 'text-amber-400'
                              : 'text-cyan-400'
                          : isDelete
                            ? 'text-rose-400/80'
                            : 'text-slate-500'
                      }`}
                    />
                    <div className="text-[11px] font-medium leading-tight">{tool.label}</div>
                  </button>
                );
              })}
            </div>

            {/* Color Palette Swatches */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-400">{t.drawColorLabel}</span>
              <div className="flex items-center gap-1.5">
                {DRAW_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={hex}
                    onClick={() => {
                      onChangeDrawColor(hex);
                      if (selectedFeature) {
                        onUpdateDrawnMeta(selectedFeature.id, { color: hex });
                      }
                    }}
                    className={`w-5 h-5 rounded-full border-2 transition-transform ${
                      drawColor === hex ? 'border-white scale-110' : 'border-slate-700'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            {/* Quick Add Point by Exact Coordinates */}
            <div className="pt-1 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => setAddByCoordOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] text-cyan-300 hover:text-cyan-200 py-1"
              >
                <span className="flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.addPointByCoords}</span>
                </span>
                {addByCoordOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {addByCoordOpen && (
                <form onSubmit={handleManualPointSubmit} className="mt-2 space-y-2">
                  <input
                    type="text"
                    placeholder={t.renameFeaturePlaceholder}
                    value={inputName}
                    onChange={(e) => setInputName(e.target.value)}
                    className="w-full border border-slate-700 bg-[#090C10] px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <div className="grid grid-cols-3 gap-1.5 font-mono">
                    <input
                      type="number"
                      step="any"
                      required
                      dir="ltr"
                      placeholder="Lat °"
                      value={inputLat}
                      onChange={(e) => setInputLat(e.target.value)}
                      className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                    <input
                      type="number"
                      step="any"
                      required
                      dir="ltr"
                      placeholder="Lon °"
                      value={inputLon}
                      onChange={(e) => setInputLon(e.target.value)}
                      className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                    <input
                      type="number"
                      step="any"
                      dir="ltr"
                      placeholder="Z (m)"
                      value={inputElev}
                      onChange={(e) => setInputElev(e.target.value)}
                      className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={samplingZ || !onSampleDemElevation}
                      onClick={handleSampleDemClick}
                      className="flex-1 border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 py-1.5 text-[11px] font-medium text-emerald-200"
                    >
                      {samplingZ ? '...' : t.sampleDemBtn}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 bg-cyan-600 hover:bg-cyan-500 py-1.5 text-xs font-medium text-white"
                    >
                      {t.addVertexBtn}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* COGO Bearing & Distance Stakeout */}
            {onCogoStakeout && (
              <div className="pt-1 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setCogoOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] text-amber-300 hover:text-amber-200 py-1"
                >
                  <span className="flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5" />
                    <span>{t.cogoStakeoutTitle}</span>
                  </span>
                  {cogoOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {cogoOpen && (
                  <form onSubmit={handleCogoSubmit} className="mt-2 space-y-2">
                    {lastCoordHint && (
                      <button
                        type="button"
                        onClick={() => {
                          setCogoLat(String(Number(lastCoordHint.lat.toFixed(6))));
                          setCogoLon(String(Number(lastCoordHint.lon.toFixed(6))));
                        }}
                        className="w-full border border-slate-700 bg-[#090C10] hover:border-amber-500/50 py-1 text-[10px] text-amber-200"
                      >
                        {t.cogoUseLastPoint} ({lastCoordHint.lat.toFixed(4)}°, {lastCoordHint.lon.toFixed(4)}°)
                      </button>
                    )}
                    <div className="grid grid-cols-2 gap-1.5 font-mono">
                      <input
                        type="number"
                        step="any"
                        required
                        dir="ltr"
                        placeholder="Start Lat °"
                        value={cogoLat}
                        onChange={(e) => setCogoLat(e.target.value)}
                        className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                      />
                      <input
                        type="number"
                        step="any"
                        required
                        dir="ltr"
                        placeholder="Start Lon °"
                        value={cogoLon}
                        onChange={(e) => setCogoLon(e.target.value)}
                        className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 font-mono">
                      <div>
                        <label className="block text-[9px] font-sans text-slate-500 mb-0.5">{t.cogoBearingDeg}</label>
                        <input
                          type="number"
                          step="any"
                          required
                          dir="ltr"
                          value={cogoBearing}
                          onChange={(e) => setCogoBearing(e.target.value)}
                          className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-sans text-slate-500 mb-0.5">{t.cogoDistanceM}</label>
                        <input
                          type="number"
                          step="any"
                          required
                          dir="ltr"
                          value={cogoDist}
                          onChange={(e) => setCogoDist(e.target.value)}
                          className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-sans text-slate-500 mb-0.5">
                          <button
                            type="button"
                            onClick={() => setCogoVMode((m) => (m === 'deltaZ' ? 'slopePct' : 'deltaZ'))}
                            className="text-cyan-400 underline"
                          >
                            {cogoVMode === 'deltaZ' ? t.cogoDeltaZM : t.cogoSlopePct}
                          </button>
                        </label>
                        <input
                          type="number"
                          step="any"
                          dir="ltr"
                          value={cogoVVal}
                          onChange={(e) => setCogoVVal(e.target.value)}
                          className="w-full border border-slate-700 bg-[#090C10] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="w-full bg-amber-600 hover:bg-amber-500 py-1.5 text-xs font-medium text-white"
                    >
                      {t.cogoPlotBtn}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* One-tap Snap All Drawings to Active DEM */}
            {onSnapAllToDem && drawnFeatures.length > 0 && (
              <button
                type="button"
                onClick={onSnapAllToDem}
                className="w-full flex items-center justify-center gap-1.5 border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 py-1.5 text-[11px] font-medium text-emerald-200"
              >
                <Mountain className="w-3.5 h-3.5" />
                <span className="truncate">
                  {t.snapDrawingsToDem}
                  {activeDemName ? ` (${activeDemName})` : ''}
                </span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* 02. Drawn Features Manager & Export */}
      <section className="border border-slate-800 bg-[#0D1219]">
        <button
          type="button"
          onClick={() => setFeaturesSectionOpen((v) => !v)}
          className="w-full flex items-center justify-between px-3 py-2.5 text-xs font-semibold text-slate-100 border-b border-slate-800/70"
        >
          <span>
            {t.drawnFeaturesTitle}{' '}
            <span className="font-mono text-cyan-400 ms-1 ltr-nums">({drawnFeatures.length})</span>
          </span>
          {featuresSectionOpen ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>

        {featuresSectionOpen && (
          <div className="p-2.5 space-y-2.5">
            {drawnFeatures.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[10px] font-medium text-slate-400">{t.exportFormatsTitle}</div>
                  {onClearAllDrawn && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!confirmClearAll) {
                          setConfirmClearAll(true);
                          setTimeout(() => setConfirmClearAll(false), 4000);
                          return;
                        }
                        setConfirmClearAll(false);
                        onClearAllDrawn();
                      }}
                      className={`flex items-center gap-1 px-2 py-0.5 text-[10px] border transition-colors ${
                        confirmClearAll
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                      }`}
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                      <span>{confirmClearAll ? t.confirmClearAll : t.clearAllDrawn}</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'geojson', label: t.exportGeoJson, color: 'text-cyan-400' },
                      { id: 'dxf', label: t.exportDxf, color: 'text-amber-400' },
                      { id: 'kml', label: t.exportKml, color: 'text-sky-400' },
                      { id: 'kmz', label: t.exportKmz, color: 'text-teal-400' },
                      { id: 'gpx', label: t.exportGpx, color: 'text-lime-400' },
                      { id: 'shapefile', label: t.exportShp, color: 'text-indigo-400' },
                      { id: 'wkt', label: t.exportWkt, color: 'text-fuchsia-400' },
                      { id: 'csv', label: t.exportCsv, color: 'text-emerald-400' },
                      { id: 'pnezd', label: t.exportPnezd, color: 'text-orange-400' },
                    ] as Array<{ id: ExportFormatId; label: string; color: string }>
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      disabled={exportingFormat === btn.id}
                      onClick={async () => {
                        setExportingFormat(btn.id);
                        try {
                          await onExportDrawn(btn.id);
                        } finally {
                          setExportingFormat(null);
                        }
                      }}
                      className="flex flex-col items-center justify-center gap-0.5 border border-slate-700 bg-[#090C10] hover:border-cyan-500/60 disabled:opacity-50 py-1.5 px-1 text-[10px] font-medium text-slate-200 transition-colors"
                    >
                      <Download className={`w-3 h-3 ${btn.color}`} />
                      <span className="ltr-nums">{exportingFormat === btn.id ? '...' : btn.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {drawnFeatures.length === 0 ? (
              <div className="border border-dashed border-slate-800 px-3 py-4 text-center text-[11px] text-slate-500">
                {t.noDrawnFeatures}
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#090C10] max-h-60 overflow-y-auto geosurvey-scroll">
                {drawnFeatures.map((feat) => {
                  const selected = selectedDrawnId === feat.id;
                  const metrics = computeDrawnFeatureMetrics(feat.type, feat.coords);
                  const subtitle =
                    feat.type === 'polygon' && metrics.areaSqMeters !== undefined
                      ? formatArea(metrics.areaSqMeters)
                      : feat.type === 'line' && metrics.lengthMeters !== undefined
                        ? formatLength(metrics.lengthMeters)
                        : feat.coords[0]
                          ? `${feat.coords[0].lat.toFixed(5)}°, ${feat.coords[0].lon.toFixed(5)}°`
                          : '';

                  return (
                    <div
                      key={feat.id}
                      className={`p-2 space-y-1.5 ${selected ? 'bg-amber-500/10' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectDrawnFeature(feat.id, feat.type === 'point' ? 0 : null);
                            onFlyToDrawnFeature(feat);
                          }}
                          className="flex items-center gap-2 min-w-0 flex-1 text-start"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: feat.color }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-100 truncate">{feat.name}</div>
                            <div className="text-[10px] font-mono text-slate-400 truncate ltr-nums">
                              {feat.type.toUpperCase()} · {feat.coords.length} {t.verticesCount} · {subtitle}
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {feat.type === 'polygon' && onComputeCutFillForFeature && (
                            <button
                              type="button"
                              onClick={() => onComputeCutFillForFeature(feat)}
                              className="p-1 text-slate-400 hover:text-amber-300"
                              title={t.toolCutFill}
                            >
                              <Layers className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onUpdateDrawnMeta(feat.id, { visible: !feat.visible })}
                            className="p-1 text-slate-400 hover:text-white"
                          >
                            {feat.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectDrawnFeature(feat.id, feat.type === 'point' ? 0 : null);
                              onSelectTool('edit');
                            }}
                            className="p-1 text-slate-400 hover:text-amber-300"
                            title={t.toolEdit}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {onDuplicateDrawnFeature && (
                            <button
                              type="button"
                              onClick={() => onDuplicateDrawnFeature(feat.id)}
                              className="p-1 text-slate-400 hover:text-emerald-300"
                              title={t.duplicateBtn}
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onFlyToDrawnFeature(feat)}
                            className="p-1 text-slate-400 hover:text-cyan-300"
                            title={t.zoomToFeature}
                          >
                            <LocateFixed className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteDrawnFeature(feat.id)}
                            className="p-1 text-slate-400 hover:text-rose-400"
                            title={t.deleteFeature}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Inline editor when selected */}
                      {selected && (
                        <div className="pt-2 border-t border-slate-800/80 space-y-2">
                          <div className="grid grid-cols-2 gap-1.5">
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">{t.featureNameLabel}</label>
                              <input
                                type="text"
                                value={feat.name}
                                onChange={(e) => onUpdateDrawnMeta(feat.id, { name: e.target.value })}
                                className="w-full border border-slate-700 bg-[#0D1219] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">{t.featureLayerLabel}</label>
                              <input
                                type="text"
                                value={feat.layer}
                                onChange={(e) => onUpdateDrawnMeta(feat.id, { layer: e.target.value })}
                                className="w-full border border-slate-700 bg-[#0D1219] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                              />
                            </div>
                          </div>

                          {/* Exact vertex coordinate editing */}
                          {selectedVertexIndex !== null && feat.coords[selectedVertexIndex] && (
                            <div className="space-y-1">
                              <div className="text-[10px] text-amber-300 font-medium">
                                {t.editVertexCoords} (V{selectedVertexIndex + 1})
                              </div>
                              <div className="grid grid-cols-3 gap-1 font-mono">
                                <input
                                  type="number"
                                  step="0.00001"
                                  dir="ltr"
                                  value={feat.coords[selectedVertexIndex].lat}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    if (!Number.isFinite(val)) return;
                                    const next = feat.coords.map((c, idx) =>
                                      idx === selectedVertexIndex ? { ...c, lat: val } : c
                                    );
                                    onUpdateDrawnCoords(feat.id, next);
                                  }}
                                  className="w-full border border-slate-700 bg-[#0D1219] px-1 py-0.5 text-[10px] text-slate-100 focus:border-amber-500 focus:outline-none"
                                />
                                <input
                                  type="number"
                                  step="0.00001"
                                  dir="ltr"
                                  value={feat.coords[selectedVertexIndex].lon}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    if (!Number.isFinite(val)) return;
                                    const next = feat.coords.map((c, idx) =>
                                      idx === selectedVertexIndex ? { ...c, lon: val } : c
                                    );
                                    onUpdateDrawnCoords(feat.id, next);
                                  }}
                                  className="w-full border border-slate-700 bg-[#0D1219] px-1 py-0.5 text-[10px] text-slate-100 focus:border-amber-500 focus:outline-none"
                                />
                                <input
                                  type="number"
                                  step="0.1"
                                  dir="ltr"
                                  value={feat.coords[selectedVertexIndex].elev}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    if (!Number.isFinite(val)) return;
                                    const next = feat.coords.map((c, idx) =>
                                      idx === selectedVertexIndex ? { ...c, elev: val } : c
                                    );
                                    onUpdateDrawnCoords(feat.id, next);
                                  }}
                                  className="w-full border border-slate-700 bg-[#0D1219] px-1 py-0.5 text-[10px] text-slate-100 focus:border-amber-500 focus:outline-none"
                                />
                              </div>
                            </div>
                          )}

                          <div>
                            <label className="block text-[10px] text-slate-500 mb-0.5">{t.featureNotesLabel}</label>
                            <input
                              type="text"
                              value={feat.notes || ''}
                              onChange={(e) => onUpdateDrawnMeta(feat.id, { notes: e.target.value })}
                              className="w-full border border-slate-700 bg-[#0D1219] px-1.5 py-1 text-[11px] text-slate-100 focus:border-amber-500 focus:outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 03. Measurement & Coordinate Analysis */}
      <section className="border border-slate-800 bg-[#0D1219]">
        <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-800/70">
          <button
            type="button"
            onClick={() => setAnalysisSectionOpen((v) => !v)}
            className="flex items-center gap-2 text-xs font-semibold text-slate-200 flex-1 text-start"
          >
            <Ruler className="w-3.5 h-3.5 text-cyan-400" />
            <span>{t.measurementMode}</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClearSurvey}
              className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition-colors"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>{t.clear}</span>
            </button>
            <button
              type="button"
              onClick={() => setAnalysisSectionOpen((v) => !v)}
              className="text-slate-400"
            >
              {analysisSectionOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {analysisSectionOpen && (
          <div className="p-2.5 space-y-1.5">
            {analysisTools.map((tool) => {
              const Icon = tool.icon;
              const active = surveyTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onSelectTool(tool.id)}
                  className={`w-full flex items-start gap-2.5 px-3 py-2 border text-start transition-colors ${
                    active
                      ? 'border-cyan-500/70 bg-cyan-500/10 text-white'
                      : 'border-slate-800 bg-[#090C10] text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{tool.label}</div>
                    <div className="text-[11px] text-slate-500 leading-snug">{tool.hint}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {probeResult && (
        <section className="border border-slate-800 bg-[#0D1219] p-3">
          <div className="text-xs font-semibold text-slate-200 mb-2">{t.terrainPointAnalysis}</div>
          <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 font-mono tabular-nums">
            <div>
              <div className="text-[11px] font-sans text-slate-500">{t.latitude}</div>
              <div className="text-xs text-slate-100 ltr-nums">{probeResult.lat.toFixed(6)}°</div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">{t.longitude}</div>
              <div className="text-xs text-slate-100 ltr-nums">{probeResult.lon.toFixed(6)}°</div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">{t.elevation}</div>
              <div className="text-sm font-semibold text-cyan-400 ltr-nums">{probeResult.elevation} m</div>
            </div>
            <div>
              <div className="text-[11px] font-sans text-slate-500">{t.slopeAspect}</div>
              <div className="text-xs text-slate-100 ltr-nums">
                {probeResult.slopeDeg}° · {probeResult.aspectDeg}°
              </div>
            </div>
            {probeResult.elevationSource && (
              <div className="col-span-2 text-[10px] font-sans text-emerald-300 border-t border-slate-800/80 pt-1.5">
                {t.demSourceLabel}: {probeResult.elevationSource}
              </div>
            )}
          </div>
        </section>
      )}

      {cutFillResult && (
        <section className="border border-amber-500/45 bg-[#0D1219] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
              <Layers className="w-3.5 h-3.5 text-amber-400" />
              <span>{t.cutFillTitle}</span>
            </div>
            <span className="text-[10px] font-mono text-slate-400 ltr-nums">
              {cutFillResult.sampleCount} {t.cutFillSamples}
            </span>
          </div>

          <div className="flex items-end gap-1.5">
            <div className="flex-1">
              <label className="block text-[10px] text-slate-400 mb-0.5">{t.cutFillTargetElev}</label>
              <input
                type="number"
                step="0.1"
                dir="ltr"
                placeholder={String(cutFillResult.meanElev)}
                value={designElevInput}
                onChange={(e) => setDesignElevInput(e.target.value)}
                className="w-full border border-slate-700 bg-[#090C10] px-2 py-1 text-xs font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            {onRecalcCutFill && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDesignElevInput(String(cutFillResult.meanElev));
                    onRecalcCutFill(cutFillResult.meanElev);
                  }}
                  className="px-2 py-1.5 border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[10px] text-slate-200"
                >
                  {t.cutFillSetMean}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const parsed = Number(designElevInput);
                    onRecalcCutFill(Number.isFinite(parsed) && designElevInput.trim() !== '' ? parsed : null);
                  }}
                  className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-500 text-[10px] font-medium text-white"
                >
                  {t.cutFillRecalc}
                </button>
              </>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums pt-1 border-t border-slate-800/80">
            <div>
              <div className="text-[10px] font-sans text-slate-500">{t.cutFillCutVol}</div>
              <div className="text-xs font-semibold text-rose-300 ltr-nums">
                {cutFillResult.cutVolumeM3.toLocaleString()} m³
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">{t.cutFillFillVol}</div>
              <div className="text-xs font-semibold text-emerald-300 ltr-nums">
                {cutFillResult.fillVolumeM3.toLocaleString()} m³
              </div>
            </div>
            <div>
              <div className="text-[10px] font-sans text-slate-500">{t.cutFillNetVol}</div>
              <div className="text-xs font-semibold text-cyan-300 ltr-nums">
                {cutFillResult.netVolumeM3 >= 0 ? '+' : ''}
                {cutFillResult.netVolumeM3.toLocaleString()} m³
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono ltr-nums border-t border-slate-800/80 pt-1.5">
            <span>{formatArea(cutFillResult.polygonAreaSqM)}</span>
            <span>
              {cutFillResult.minElev}m – {cutFillResult.maxElev}m (avg {cutFillResult.meanElev}m)
            </span>
          </div>
          <div className="text-[10px] text-emerald-300 truncate">
            {t.demSourceLabel}: {cutFillResult.elevationSource}
          </div>
        </section>
      )}

      {measurementResult && (
        <section className="border border-slate-800 bg-[#0D1219] p-3">
          <div className="text-xs font-semibold text-slate-200 mb-2">
            {measurementResult.mode === 'area' ? t.polygonAreaSurvey : t.distanceGrade3D}
          </div>
          <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 font-mono tabular-nums">
            {measurementResult.mode === 'area' ? (
              <>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.surfaceArea}</div>
                  <div className="text-sm font-semibold text-cyan-400 ltr-nums">
                    {formatArea(measurementResult.areaSqMeters)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.perimeter}</div>
                  <div className="text-xs text-slate-100 ltr-nums">
                    {formatLength(measurementResult.distanceMeters)}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.surfaceDist3D}</div>
                  <div className="text-sm font-semibold text-cyan-400 ltr-nums">
                    {formatLength(measurementResult.surfaceDistanceMeters)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.geodesicDist}</div>
                  <div className="text-xs text-slate-100 ltr-nums">
                    {formatLength(measurementResult.distanceMeters)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.elevationDelta}</div>
                  <div className="text-xs text-slate-100 ltr-nums">
                    {measurementResult.elevationDeltaMeters >= 0 ? '+' : ''}
                    {measurementResult.elevationDeltaMeters} m
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.meanGrade}</div>
                  <div className="text-xs text-slate-100 ltr-nums">{measurementResult.gradePercent}%</div>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* Terrain Exaggeration & Solar Shadow Calibration */}
      <section className="border border-slate-800 bg-[#0D1219] p-3 space-y-4">
        <div>
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-slate-300 font-medium">{t.verticalExaggeration}</span>
            <span className="font-mono tabular-nums text-cyan-400 ltr-nums">{terrainExaggeration.toFixed(1)}×</span>
          </div>
          <input
            type="range"
            min="1"
            max="3"
            step="0.1"
            value={terrainExaggeration}
            onChange={(e) => onChangeExaggeration(Number(e.target.value))}
            className="w-full accent-cyan-500"
          />
        </div>

        <div className="pt-3 border-t border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              <span>{t.solarTerrainShadows}</span>
            </div>
            <button
              type="button"
              onClick={onToggleShadows}
              className={`px-2.5 py-1 text-xs font-medium border transition-colors ${
                shadowsEnabled
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                  : 'border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              {shadowsEnabled ? t.enabled : t.off}
            </button>
          </div>

          {shadowsEnabled && (
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-400">{t.solarTime}</span>
                <span className="font-mono tabular-nums text-amber-300 ltr-nums">{formatUtc(sunHourUtc)}</span>
              </div>
              <input
                type="range"
                min="0"
                max="23.75"
                step="0.25"
                value={sunHourUtc}
                onChange={(e) => onChangeSunHour(Number(e.target.value))}
                className="w-full accent-amber-500"
              />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

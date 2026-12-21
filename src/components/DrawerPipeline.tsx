import { useRef, useState } from 'react';
import { Cpu, Download, FileUp, Mountain, Trash2 } from 'lucide-react';
import { checkBackendAvailable, safeFetchJson } from '../engine/apiClient.ts';
import {
  compileCopernicusDemLocally,
  compileLocalElevationFile,
  inspectElevationFileLocally,
} from '../engine/localDemEngine.ts';
import type { CompiledTerrainDataset, DemInspectionResult } from '../engine/types.ts';
import type { Translations } from '../i18n/translations.ts';

interface DrawerPipelineProps {
  t: Translations;
  compiledTerrains: CompiledTerrainDataset[];
  activeTerrainId: string;
  gdalAvailable: boolean;
  onCompiled: (dataset: CompiledTerrainDataset) => void;
  onActivateTerrain: (id: string, bounds?: [number, number, number, number]) => void;
  onDeleteTerrain: (id: string) => void;
}

const COPERNICUS_PRESETS = [
  { name: 'Matterhorn Alps', lat: 45.9766, lon: 7.6585, span: 0.18 },
  { name: 'Mount Fuji', lat: 35.3606, lon: 138.7274, span: 0.22 },
  { name: 'Jebel Toubkal', lat: 31.0598, lon: -7.9158, span: 0.2 },
  { name: 'Wadi Rum', lat: 29.5765, lon: 35.4194, span: 0.2 },
];

const ASCII_CRS_OPTIONS = [
  { value: 'EPSG:4326', label: 'WGS84 (EPSG:4326)' },
  { value: 'EPSG:3857', label: 'Web Mercator (EPSG:3857)' },
  { value: 'EPSG:32636', label: 'UTM 36N (EPSG:32636)' },
  { value: 'EPSG:32637', label: 'UTM 37N (EPSG:32637)' },
  { value: 'EPSG:32638', label: 'UTM 38N (EPSG:32638)' },
  { value: 'EPSG:32639', label: 'UTM 39N (EPSG:32639)' },
  { value: 'EPSG:32632', label: 'UTM 32N (EPSG:32632)' },
  { value: 'EPSG:22992', label: 'Egypt Red Belt (EPSG:22992)' },
  { value: 'EPSG:3997', label: 'Dubai Local TM (EPSG:3997)' },
  { value: 'EPSG:2056', label: 'Swiss LV95 (EPSG:2056)' },
];

export function DrawerPipeline({
  t,
  compiledTerrains,
  activeTerrainId,
  gdalAvailable,
  onCompiled,
  onActivateTerrain,
  onDeleteTerrain,
}: DrawerPipelineProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sourceCrs, setSourceCrs] = useState('EPSG:4326');
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<DemInspectionResult | null>(null);
  const [compilingFile, setCompilingFile] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');

  const [copName, setCopName] = useState('Matterhorn Copernicus GLO-30');
  const [copLat, setCopLat] = useState('45.9766');
  const [copLon, setCopLon] = useState('7.6585');
  const [copSpan, setCopSpan] = useState('0.18');
  const [copZoom, setCopZoom] = useState('12');
  const [importingCop, setImportingCop] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isAsciiGridName = (name: string) => /\.(dem|asc|grd)$/i.test(name);

  const handleFileChange = async (file: File | null, crsOverride?: string) => {
    setSelectedFile(file);
    setInspection(null);
    setErrorMsg(null);
    setProgressPct(0);
    setProgressStage('');
    if (!file) return;

    setInspecting(true);
    try {
      const effectiveCrs = crsOverride ?? (isAsciiGridName(file.name) ? sourceCrs : undefined);
      const localInspection = await inspectElevationFileLocally(file, effectiveCrs);
      setInspection(localInspection);
      if (localInspection.sourceCrs) {
        setSourceCrs(localInspection.sourceCrs);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to inspect elevation file.');
    } finally {
      setInspecting(false);
    }
  };

  const handleCompileElevationFile = async () => {
    if (!selectedFile) return;
    setCompilingFile(true);
    setErrorMsg(null);
    setProgressPct(5);
    setProgressStage(t.compilingTiles);

    try {
      const isTiff = /\.(tiff?|geotiff)$/i.test(selectedFile.name);
      const hasBackend = isTiff && selectedFile.size <= 45 * 1024 * 1024
        ? await checkBackendAvailable()
        : false;

      if (hasBackend && isTiff) {
        const form = new FormData();
        form.append('file', selectedFile);
        form.append('name', selectedFile.name.replace(/\.(tiff?|geotiff)$/i, ''));
        form.append('maxZoom', copZoom);
        const res = await safeFetchJson<CompiledTerrainDataset>('/api/terrain/process-geotiff', {
          method: 'POST',
          body: form,
        });
        if (res.ok && res.isJson && res.data) {
          onCompiled(res.data);
          setSelectedFile(null);
          setInspection(null);
          setProgressPct(0);
          setProgressStage('');
          return;
        }
        // Any HTML fallback / server error seamlessly drops into on-device DEM compilation below!
      }

      const { dataset } = await compileLocalElevationFile(selectedFile, {
        name: selectedFile.name.replace(/\.(tiff?|geotiff|dem|asc|grd|hgt)$/i, ''),
        sourceCrs: isAsciiGridName(selectedFile.name) ? sourceCrs : undefined,
        maxZoom: Number(copZoom) || 13,
        maxGridDim: 512,
        onProgress: (pct, stage) => {
          setProgressPct(pct);
          setProgressStage(stage);
        },
      });
      onCompiled(dataset);
      setSelectedFile(null);
      setInspection(null);
      setProgressPct(0);
      setProgressStage('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Elevation compilation failed.');
    } finally {
      setCompilingFile(false);
    }
  };

  const handleImportCopernicus = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportingCop(true);
    setErrorMsg(null);
    setProgressPct(5);
    setProgressStage(t.fetchingCog);
    try {
      const hasBackend = await checkBackendAvailable();
      if (hasBackend) {
        const res = await safeFetchJson<CompiledTerrainDataset>('/api/terrain/import-copernicus', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: copName.trim() || 'Copernicus GLO-30 DEM',
            lat: Number(copLat),
            lon: Number(copLon),
            spanDeg: Number(copSpan),
            maxZoom: Number(copZoom),
          }),
        });
        if (res.ok && res.isJson && res.data) {
          onCompiled(res.data);
          setProgressPct(0);
          setProgressStage('');
          return;
        }
        // Fall through to on-device COG / Terrarium compilation on APK or non-JSON fallback
      }

      const { dataset } = await compileCopernicusDemLocally({
        name: copName.trim() || 'Copernicus GLO-30 DEM',
        lat: Number(copLat),
        lon: Number(copLon),
        spanDeg: Number(copSpan),
        maxZoom: Number(copZoom),
        onProgress: (pct, stage) => {
          setProgressPct(pct);
          setProgressStage(stage);
        },
      });
      onCompiled(dataset);
      setProgressPct(0);
      setProgressStage('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Copernicus import failed.');
    } finally {
      setImportingCop(false);
    }
  };

  const isBusy = compilingFile || importingCop;

  return (
    <div className="space-y-5">
      <div className="border border-slate-800 bg-[#0D1219] p-3 text-[11px] text-slate-400 space-y-1">
        <div className="flex items-center justify-between text-slate-200 font-medium gap-2">
          <span className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>{t.reprojectionEngineTitle}</span>
          </span>
          <span className="font-mono text-cyan-400 ltr-nums shrink-0 text-[10px]">
            {gdalAvailable ? 'GDAL + PROJ + QM-1.0' : 'proj4 + geotiff + DEM Mesh'}
          </span>
        </div>
        <p className="leading-relaxed">{t.reprojectionEngineDesc}</p>
      </div>

      {errorMsg && (
        <div className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {isBusy && (
        <div className="border border-cyan-500/40 bg-cyan-500/10 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-cyan-200">
            <span className="truncate">{progressStage || t.compilingTiles}</span>
            <span className="font-mono ltr-nums">{progressPct}%</span>
          </div>
          <div className="h-1.5 bg-slate-900 overflow-hidden">
            <div
              className="h-full bg-cyan-400 transition-all duration-200"
              style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
            />
          </div>
        </div>
      )}

      {/* 01. Live Copernicus GLO-30 COG Import (works on-device & server!) */}
      <section>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 mb-2">
          <Download className="w-3.5 h-3.5 text-cyan-400" />
          <span>{t.importCopernicusTitle}</span>
        </div>

        <form onSubmit={handleImportCopernicus} className="border border-slate-800 bg-[#0D1219] p-3 space-y-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            {COPERNICUS_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  setCopName(`${p.name} GLO-30`);
                  setCopLat(String(p.lat));
                  setCopLon(String(p.lon));
                  setCopSpan(String(p.span));
                }}
                className="border border-slate-800 hover:border-cyan-500/50 bg-[#090C10] px-2 py-1.5 text-[11px] text-slate-300 text-start truncate"
              >
                {p.name}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={copName}
            onChange={(e) => setCopName(e.target.value)}
            placeholder={t.datasetNamePlaceholder}
            className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
          />

          <div className="grid grid-cols-3 gap-2 font-mono">
            <div>
              <label className="block text-[10px] font-sans text-slate-500 mb-1">{t.latDeg}</label>
              <input
                type="number"
                dir="ltr"
                step="0.0001"
                value={copLat}
                onChange={(e) => setCopLat(e.target.value)}
                className="w-full border border-slate-700 bg-[#090C10] px-2 py-1 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-sans text-slate-500 mb-1">{t.lonDeg}</label>
              <input
                type="number"
                dir="ltr"
                step="0.0001"
                value={copLon}
                onChange={(e) => setCopLon(e.target.value)}
                className="w-full border border-slate-700 bg-[#090C10] px-2 py-1 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-sans text-slate-500 mb-1">{t.maxLod}</label>
              <select
                value={copZoom}
                dir="ltr"
                onChange={(e) => setCopZoom(e.target.value)}
                className="w-full border border-slate-700 bg-[#090C10] px-2 py-1 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                <option value="10">Z10</option>
                <option value="11">Z11</option>
                <option value="12">Z12</option>
                <option value="13">Z13</option>
                <option value="14">Z14</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={isBusy}
            className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3 py-2 text-xs font-medium text-white transition-colors"
          >
            {importingCop ? t.fetchingCog : t.compileCopernicusBtn}
          </button>
        </form>
      </section>

      {/* 02. Upload Local GeoTIFF / .dem / .asc / .grd / .hgt DEM */}
      <section>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 mb-2">
          <FileUp className="w-3.5 h-3.5 text-cyan-400" />
          <span>{t.processLocalGeotiffTitle}</span>
        </div>

        <div className="border border-slate-800 bg-[#0D1219] p-3 space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".tif,.tiff,.geotiff,.dem,.asc,.grd,.hgt,*/*"
            className="hidden"
            onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full border border-dashed border-slate-700 hover:border-cyan-500/60 bg-[#090C10] px-3 py-3 text-xs text-slate-300 transition-colors"
          >
            {selectedFile
              ? `${selectedFile.name} (${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB)`
              : `${t.selectGeotiffBtn} (.tif, .dem, .asc, .grd, .hgt)`}
          </button>

          {selectedFile && isAsciiGridName(selectedFile.name) && (
            <div className="space-y-1">
              <label className="block text-[10px] text-slate-400">{t.asciiDemCrsLabel}</label>
              <select
                value={sourceCrs}
                onChange={(e) => {
                  const next = e.target.value;
                  setSourceCrs(next);
                  handleFileChange(selectedFile, next);
                }}
                className="w-full border border-slate-700 bg-[#090C10] px-2 py-1.5 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                {ASCII_CRS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {inspecting && <div className="text-xs text-cyan-400">{t.readingGeoKeys}</div>}

          {inspection && (
            <div className="space-y-2 border-t border-slate-800 pt-2.5 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">{t.detectedCrs}</span>
                <span className="text-slate-200 ltr-nums">{inspection.sourceCrs} → EPSG:4326</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">{t.gridDimensions}</span>
                <span className="text-slate-200 ltr-nums">{inspection.width} × {inspection.height} px</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">{t.elevationRange}</span>
                <span className="text-cyan-400 ltr-nums">{inspection.minElevation}m – {inspection.maxElevation}m</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-500">{t.groundResolution}</span>
                <span className="text-slate-200 ltr-nums">~{inspection.pixelScaleMeters} m/px</span>
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={handleCompileElevationFile}
                className="w-full mt-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3 py-2 font-sans text-xs font-medium text-white"
              >
                {compilingFile ? t.compilingTiles : t.compileOfflineDemBtn}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 03. Compiled Local Terrain Datasets (On-Device DEM Mesh + Server Quantized-Mesh) */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Mountain className="w-3.5 h-3.5 text-cyan-400" />
            <span>{t.compiledLocalTerrains}</span>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            {compiledTerrains.length} {t.pyramidsCount}
          </span>
        </div>

        {compiledTerrains.length === 0 ? (
          <div className="border border-dashed border-slate-800 px-3 py-4 text-center text-xs text-slate-500">
            {t.noCompiledTerrains}
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#0D1219]">
            {compiledTerrains.map((item) => {
              const active = activeTerrainId === item.id;
              return (
                <div key={item.id} className="p-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-medium text-slate-100 truncate">{item.name}</span>
                        {item.isClientLocal && (
                          <span className="text-[9px] px-1.5 py-0.5 border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 shrink-0">
                            {t.onDeviceDemBadge}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 ltr-nums">
                        {item.gridWidth && item.gridHeight
                          ? `${item.gridWidth}×${item.gridHeight} · `
                          : `Z0–Z${item.maxZoom} · ${item.tileCount} tiles · `}
                        {item.minElevation}m..{item.maxElevation}m
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteTerrain(item.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] text-slate-500 truncate">{item.reprojectionEngine}</span>
                    <button
                      type="button"
                      onClick={() => onActivateTerrain(item.id, item.bounds)}
                      className={`px-2.5 py-1 text-xs font-medium transition-colors shrink-0 ${
                        active
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                      }`}
                    >
                      {active ? t.activeCentered : t.activateFlyTo}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

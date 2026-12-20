import { useRef, useState } from 'react';
import { Cpu, Download, FileUp, Mountain, Trash2 } from 'lucide-react';
import { checkBackendAvailable, safeFetchJson } from '../engine/apiClient.ts';
import { inspectGeoTiffBlobLocally } from '../engine/localImportEngine.ts';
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
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<DemInspectionResult | null>(null);
  const [compilingFile, setCompilingFile] = useState(false);

  const [copName, setCopName] = useState('Matterhorn Copernicus GLO-30');
  const [copLat, setCopLat] = useState('45.9766');
  const [copLon, setCopLon] = useState('7.6585');
  const [copSpan, setCopSpan] = useState('0.18');
  const [copZoom, setCopZoom] = useState('12');
  const [importingCop, setImportingCop] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFileChange = async (file: File | null) => {
    setSelectedFile(file);
    setInspection(null);
    setErrorMsg(null);
    if (!file) return;

    setInspecting(true);
    try {
      const hasBackend = await checkBackendAvailable();
      // Inspect locally via Blob range-reads in offline/Android mode or for huge (>45 MB) GeoTIFFs
      if (!hasBackend || file.size > 45 * 1024 * 1024) {
        const localInspection = await inspectGeoTiffBlobLocally(file);
        setInspection(localInspection);
        return;
      }

      const form = new FormData();
      form.append('file', file);
      const res = await safeFetchJson<DemInspectionResult>('/api/terrain/inspect-geotiff', {
        method: 'POST',
        body: form,
      });
      if (res.ok && res.isJson && res.data) {
        setInspection(res.data);
      } else if (res.isHtmlFallback || res.status === 0) {
        const localInspection = await inspectGeoTiffBlobLocally(file);
        setInspection(localInspection);
      } else {
        throw new Error(res.error || 'Inspection failed');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to inspect GeoTIFF.');
    } finally {
      setInspecting(false);
    }
  };

  const handleCompileGeoTiff = async () => {
    if (!selectedFile) return;
    setCompilingFile(true);
    setErrorMsg(null);
    try {
      const hasBackend = await checkBackendAvailable();
      if (!hasBackend) {
        setErrorMsg(t.terrainCompileServerOnly);
        return;
      }

      const form = new FormData();
      form.append('file', selectedFile);
      form.append('name', selectedFile.name.replace(/\.(tiff?|geotiff)$/i, ''));
      form.append('maxZoom', copZoom);
      const res = await safeFetchJson<CompiledTerrainDataset>('/api/terrain/process-geotiff', {
        method: 'POST',
        body: form,
      });
      if (res.isHtmlFallback) {
        setErrorMsg(t.terrainCompileServerOnly);
        return;
      }
      if (!res.ok || !res.isJson || !res.data) {
        throw new Error(res.error || 'Compilation failed');
      }
      onCompiled(res.data);
      setSelectedFile(null);
      setInspection(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GeoTIFF compilation failed.');
    } finally {
      setCompilingFile(false);
    }
  };

  const handleImportCopernicus = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportingCop(true);
    setErrorMsg(null);
    try {
      const hasBackend = await checkBackendAvailable();
      if (!hasBackend) {
        setErrorMsg(t.terrainCompileServerOnly);
        return;
      }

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
      if (res.isHtmlFallback) {
        setErrorMsg(t.terrainCompileServerOnly);
        return;
      }
      if (!res.ok || !res.isJson || !res.data) {
        throw new Error(res.error || 'Copernicus import failed');
      }
      onCompiled(res.data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Copernicus import failed.');
    } finally {
      setImportingCop(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border border-slate-800 bg-[#0D1219] p-3 text-[11px] text-slate-400 space-y-1">
        <div className="flex items-center justify-between text-slate-200 font-medium gap-2">
          <span className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>{t.reprojectionEngineTitle}</span>
          </span>
          <span className="font-mono text-cyan-400 ltr-nums shrink-0">
            {gdalAvailable ? 'GDAL + PROJ + QM-1.0' : 'proj4 + geotiff + QM-1.0'}
          </span>
        </div>
        <p className="leading-relaxed">{t.reprojectionEngineDesc}</p>
      </div>

      {errorMsg && (
        <div className="border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* 01. Live Copernicus GLO-30 COG Import */}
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
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={importingCop}
            className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3 py-2 text-xs font-medium text-white transition-colors"
          >
            {importingCop ? t.fetchingCog : t.compileCopernicusBtn}
          </button>
        </form>
      </section>

      {/* 02. Upload Local GeoTIFF DEM */}
      <section>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 mb-2">
          <FileUp className="w-3.5 h-3.5 text-cyan-400" />
          <span>{t.processLocalGeotiffTitle}</span>
        </div>

        <div className="border border-slate-800 bg-[#0D1219] p-3 space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".tif,.tiff,.geotiff"
            className="hidden"
            onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full border border-dashed border-slate-700 hover:border-cyan-500/60 bg-[#090C10] px-3 py-3 text-xs text-slate-300 transition-colors"
          >
            {selectedFile ? selectedFile.name : t.selectGeotiffBtn}
          </button>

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
                disabled={compilingFile}
                onClick={handleCompileGeoTiff}
                className="w-full mt-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3 py-2 font-sans text-xs font-medium text-white"
              >
                {compilingFile ? t.compilingTiles : t.generateQuantizedMesh}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 03. Compiled Local Quantized-Mesh Datasets */}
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
                      <div className="text-xs font-medium text-slate-100 truncate">{item.name}</div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 ltr-nums">
                        Z0–Z{item.maxZoom} · {item.tileCount} tiles · {item.minElevation}m..{item.maxElevation}m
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
                    <span className="text-[11px] text-slate-500">{item.reprojectionEngine}</span>
                    <button
                      type="button"
                      onClick={() => onActivateTerrain(item.id, item.bounds)}
                      className={`px-2.5 py-1 text-xs font-medium transition-colors ${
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

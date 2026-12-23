import { useRef, useState } from 'react';
import { FolderOpen, HardDrive, Plus, Trash2, Upload } from 'lucide-react';
import { checkBackendAvailable, safeFetchJson } from '../engine/apiClient.ts';
import { importDatasetLocally } from '../engine/localImportEngine.ts';
import type { LocalDatasetRecord } from '../engine/types.ts';
import type { Translations } from '../i18n/translations.ts';

interface DrawerLocalStoreProps {
  t: Translations;
  datasets: LocalDatasetRecord[];
  preferredProjectedCrs?: string | null;
  getHintLonLat?: () => [number, number] | null;
  onUploaded: (record: LocalDatasetRecord) => void;
  onLoadDataset: (record: LocalDatasetRecord) => void;
  onDeleteDataset: (record: LocalDatasetRecord) => void;
}

const DIRECT_LOCAL_THRESHOLD_BYTES = 15 * 1024 * 1024;

const CRS_OPTIONS = [
  { value: 'auto', label: 'Auto (WGS84 / Web Mercator)' },
  { value: 'EPSG:4326', label: 'EPSG:4326 — WGS84 Geographic (°)' },
  { value: 'EPSG:3857', label: 'EPSG:3857 — Web Mercator (m)' },
  { value: 'EPSG:32636', label: 'EPSG:32636 — UTM Zone 36N' },
  { value: 'EPSG:32637', label: 'EPSG:32637 — UTM Zone 37N' },
  { value: 'EPSG:32638', label: 'EPSG:32638 — UTM Zone 38N' },
  { value: 'EPSG:32639', label: 'EPSG:32639 — UTM Zone 39N' },
  { value: 'EPSG:32632', label: 'EPSG:32632 — UTM Zone 32N' },
  { value: 'EPSG:22992', label: 'EPSG:22992 — Egypt Red Belt' },
  { value: 'EPSG:3997', label: 'EPSG:3997 — Dubai DLTM' },
  { value: 'custom', label: 'Custom EPSG...' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function DrawerLocalStore({
  t,
  datasets,
  preferredProjectedCrs,
  getHintLonLat,
  onUploaded,
  onLoadDataset,
  onDeleteDataset,
}: DrawerLocalStoreProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [name, setName] = useState('');
  const [attribution, setAttribution] = useState('');
  const [license, setLicense] = useState('Open Data / ODbL');
  const [crsPreset, setCrsPreset] = useState('auto');
  const [customEpsg, setCustomEpsg] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastDetectedCrs, setLastDetectedCrs] = useState<{
    name: string;
    epsg: string;
    label?: string;
    method?: string;
    confidence?: string;
  } | null>(null);

  const methodTag = (method?: string) => {
    switch (method) {
      case 'prj-wkt':
        return 'PRJ';
      case 'geojson-crs':
        return 'GeoJSON';
      case 'geotiff-geokey':
        return 'GeoKey';
      case 'header-comment':
        return 'Header';
      case 'dxf-header':
        return 'DXF';
      case 'dwg-header':
        return 'DWG';
      case 'manual':
        return 'Manual';
      default:
        return 'Auto';
    }
  };

  const confidenceColor = (confidence?: string) => {
    if (confidence === 'high') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
    if (confidence === 'medium') return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
    return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
  };

  const confidenceLabel = (confidence?: string) => {
    if (confidence === 'high') return t.crsConfidenceHigh;
    if (confidence === 'medium') return t.crsConfidenceMedium;
    return t.crsConfidenceLow;
  };

  const uploadToServer = async (file: File, resolvedCrs: string) => {
    const form = new FormData();
    form.append('file', file);
    if (name.trim()) form.append('name', name.trim());
    if (attribution.trim()) form.append('attribution', attribution.trim());
    if (license.trim()) form.append('license', license.trim());
    form.append('sourceCrs', resolvedCrs);

    return safeFetchJson<LocalDatasetRecord>('/api/datasets/upload', {
      method: 'POST',
      body: form,
    });
  };

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setProgressPct(5);
    setProgressStage('');
    setErrorMsg(null);

    const resolvedCrs =
      crsPreset === 'custom'
        ? customEpsg.trim() || 'EPSG:4326'
        : crsPreset;

    const runLocalImport = async () => {
      setProgressStage(t.localProcessingStage);
      return importDatasetLocally(file, {
        name: name.trim() || undefined,
        attribution: attribution.trim() || undefined,
        license: license.trim() || undefined,
        sourceCrs: resolvedCrs,
        preferredProjectedCrs,
        hintLonLat: getHintLonLat?.() ?? null,
        onProgress: (pct, stage) => {
          setProgressPct(pct);
          setProgressStage(stage ? `${t.localProcessingStage} (${stage})` : t.localProcessingStage);
        },
      });
    };

    try {
      const lowerName = file.name.toLowerCase();
      const isDwg = lowerName.endsWith('.dwg');
      const hasBackend = isDwg ? false : await checkBackendAvailable();
      let record: LocalDatasetRecord;

      // In standalone Android APK (no backend), for real DWG binary CAD files (LibreDWG WASM),
      // OR for huge files (>45 MB), process directly on-device with streaming/WASM parsers.
      if (isDwg || !hasBackend || file.size > DIRECT_LOCAL_THRESHOLD_BYTES) {
        try {
          record = await runLocalImport();
        } catch (localErr) {
          const msg = localErr instanceof Error ? localErr.message : '';
          // Multi-file 3D Tiles ZIP bundles require server extraction if backend is reachable
          if (hasBackend && msg.includes('GeoSurvey server')) {
            setProgressPct(35);
            setProgressStage('Server');
            const res = await uploadToServer(file, resolvedCrs);
            if (!res.ok || !res.isJson || !res.data) {
              throw new Error(res.error || 'Upload failed');
            }
            record = res.data;
          } else {
            throw localErr;
          }
        }
      } else {
        const res = await uploadToServer(file, resolvedCrs);
        if (res.ok && res.isJson && res.data) {
          record = res.data;
        } else if (res.isHtmlFallback || res.status === 0) {
          // Graceful automatic fallback to offline streaming parser if backend became unreachable or returned HTML
          record = await runLocalImport();
        } else {
          throw new Error(res.error || 'Dataset upload failed.');
        }
      }

      setProgressPct(100);
      if (record.sourceCrs) {
        setLastDetectedCrs({
          name: record.name,
          epsg: record.sourceCrs,
          label: record.crsLabel,
          method: record.crsMethod,
          confidence: record.crsConfidence,
        });
      }
      onUploaded(record);
      setName('');
      setAttribution('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Dataset upload failed.');
    } finally {
      setUploading(false);
      setProgressPct(0);
      setProgressStage('');
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <section>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 mb-2">
          <Upload className="w-3.5 h-3.5 text-cyan-400" />
          <span>{t.importLocalTitle}</span>
        </div>

        <div className="border border-slate-800 bg-[#0D1219] p-3 space-y-2.5">
          <p className="text-[11px] text-slate-400 leading-relaxed">{t.importLocalDesc}</p>

          <input
            type="text"
            placeholder={t.datasetLabelPlaceholder}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              placeholder={t.attributionPlaceholder}
              value={attribution}
              onChange={(e) => setAttribution(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <input
              type="text"
              placeholder={t.licensePlaceholder}
              value={license}
              onChange={(e) => setLicense(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">{t.sourceCrsLabel}</label>
            <select
              value={crsPreset}
              onChange={(e) => setCrsPreset(e.target.value)}
              className="w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {CRS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value === 'auto' ? t.crsAutoOptionLabel : opt.label}
                </option>
              ))}
            </select>
            {crsPreset === 'custom' && (
              <input
                type="text"
                dir="ltr"
                placeholder={t.crsCustomPlaceholder}
                value={customEpsg}
                onChange={(e) => setCustomEpsg(e.target.value)}
                className="mt-2 w-full border border-slate-700 bg-[#090C10] px-2.5 py-1.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept=".dwg,.dxf,.geojson,.json,.kml,.kmz,.zip,.gpx,.csv,.txt,.xyz,.wkt,.tif,.tiff,.geotiff,.glb,.gltf,*/*"
            className="hidden"
            onChange={(e) => handleUpload(e.target.files?.[0] || null)}
          />

          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3 py-2 text-xs font-medium text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{uploading ? t.indexingDataset : t.selectFileLocal}</span>
          </button>

          {uploading && (
            <div className="space-y-1 pt-0.5">
              <div className="flex items-center justify-between text-[10px] text-cyan-300">
                <span className="truncate">{progressStage || t.indexingDataset}</span>
                <span className="font-mono tabular-nums ltr-nums ms-2">{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-cyan-500 transition-all duration-150"
                  style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
                />
              </div>
            </div>
          )}

          <div className="text-[10px] font-mono text-slate-500 text-center ltr-nums">
            .DWG · .DXF · .SHP(.ZIP) · .GEOJSON · .KML/.KMZ · .GPX · .CSV/.WKT · .TIF · .GLB · 3DTILES
          </div>
          <div className="text-[10px] text-cyan-400/80 text-center">{t.hugeFileStreamingHint}</div>

          {lastDetectedCrs && (
            <div className="border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
              <div className="min-w-0 truncate text-slate-200">
                <span className="text-slate-400">{t.crsDetectedLabel}: </span>
                <span className="font-mono text-cyan-300 ltr-nums">{lastDetectedCrs.epsg}</span>
                {lastDetectedCrs.label ? (
                  <span className="text-slate-400 ms-1">({lastDetectedCrs.label})</span>
                ) : null}
              </div>
              <span
                className={`shrink-0 border px-1.5 py-0.5 text-[9px] font-mono ${confidenceColor(lastDetectedCrs.confidence)}`}
              >
                {methodTag(lastDetectedCrs.method)} · {confidenceLabel(lastDetectedCrs.confidence)}
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}
        </div>
      </section>

      <section>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
            <span>{t.offlineRepository}</span>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            {datasets.length} {t.storedCount}
          </span>
        </div>

        {datasets.length === 0 ? (
          <div className="border border-dashed border-slate-800 px-3 py-6 text-center space-y-1.5">
            <FolderOpen className="w-5 h-5 text-slate-600 mx-auto" />
            <div className="text-xs text-slate-400">{t.repoEmptyTitle}</div>
            <div className="text-[11px] text-slate-500">{t.repoEmptyDesc}</div>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#0D1219]">
            {datasets.map((ds) => (
              <div key={ds.id} className="p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100 truncate">{ds.name}</div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate ltr-nums">
                      {ds.format} · {formatBytes(ds.fileSizeBytes)}
                      {ds.featureCount ? ` · ${ds.featureCount.toLocaleString()} feat` : ''} · {ds.license}
                    </div>
                    {ds.sourceCrs && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span
                          className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-mono ltr-nums ${confidenceColor(ds.crsConfidence)}`}
                          title={ds.crsNote || ds.crsLabel || ds.sourceCrs}
                        >
                          <span>{ds.sourceCrs}</span>
                          <span className="opacity-75">· {methodTag(ds.crsMethod)}</span>
                          {ds.crsConfidence ? (
                            <span className="opacity-90">· {confidenceLabel(ds.crsConfidence)}</span>
                          ) : null}
                        </span>
                        {ds.crsLabel && (
                          <span className="text-[10px] text-slate-400 truncate max-w-[160px]">
                            {ds.crsLabel}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteDataset(ds)}
                    className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-500 truncate">
                    {ds.sessionOnly ? t.sessionOnlyBadge : ds.attribution}
                  </span>
                  <button
                    type="button"
                    onClick={() => onLoadDataset(ds)}
                    className="bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs font-medium text-slate-100 shrink-0"
                  >
                    {t.mountToGlobe}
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

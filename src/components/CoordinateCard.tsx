import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Copy,
  MapPinPlus,
  Navigation2,
  X,
} from 'lucide-react';
import {
  REGIONAL_CRS_PRESETS,
  convertToMultiFormatCoords,
} from '../engine/coordinateFormats.ts';
import type { CoordinatePointInfo, Locale } from '../engine/types.ts';
import type { Translations } from '../i18n/translations.ts';

interface CoordinateCardProps {
  t: Translations;
  locale: Locale;
  point: CoordinatePointInfo;
  regionalCrs: string;
  onChangeRegionalCrs: (crs: string) => void;
  onSaveAsPoint?: (point: CoordinatePointInfo) => void;
  onClose: () => void;
}

export function CoordinateCard({
  t,
  locale,
  point,
  regionalCrs,
  onChangeRegionalCrs,
  onSaveAsPoint,
  onClose,
}: CoordinateCardProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const formatted = useMemo(
    () => convertToMultiFormatCoords(point.lat, point.lon, point.elevation, regionalCrs),
    [point.lat, point.lon, point.elevation, regionalCrs]
  );

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Fallback for restricted WebView clipboard contexts
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        // ignore
      }
      document.body.removeChild(ta);
    }
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1400);
  };

  const rows: Array<{ key: string; label: string; value: string; accent?: boolean }> = [
    { key: 'dd', label: t.ddLabel, value: formatted.dd, accent: true },
    { key: 'dms', label: t.dmsLabel, value: formatted.dms },
    { key: 'ddm', label: t.ddmLabel, value: formatted.ddm },
    { key: 'utm', label: `${t.utmLabel} · ${formatted.utmZone}`, value: formatted.utmFormatted },
    { key: 'mgrs', label: t.mgrsLabel, value: formatted.mgrs },
    { key: 'merc', label: t.mercatorLabel, value: formatted.mercatorFormatted },
    { key: 'ecef', label: t.ecefLabel, value: formatted.ecefFormatted },
  ];

  if (formatted.regionalCrs && formatted.regionalFormatted) {
    rows.push({
      key: 'regional',
      label: formatted.regionalCrs,
      value: formatted.regionalFormatted,
      accent: true,
    });
  }

  const copyAllPayload = () => {
    const lines = [
      point.label ? `${point.label}` : t.coordCardTitle,
      `Elevation: ${formatted.elevation} m`,
      ...rows.map((r) => `${r.label}: ${r.value}`),
    ];
    if (point.slopeDeg !== undefined && point.aspectDeg !== undefined) {
      lines.push(`Slope / Aspect: ${point.slopeDeg}° / ${point.aspectDeg}°`);
    }
    copyText('__all__', lines.join('\n'));
  };

  return (
    <div className="pointer-events-auto rounded-lg md:rounded-none border border-cyan-500/45 bg-[#0D1219]/96 backdrop-blur-md shadow-2xl overflow-hidden md:w-[340px]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-[#090C10]/90">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 min-w-0 flex-1 text-start"
        >
          <Navigation2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              {point.label || t.coordCardTitle}
            </div>
            <div className="text-[10px] font-mono text-cyan-300 ltr-nums truncate">
              {formatted.dd} · {formatted.elevation} m
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={copyAllPayload}
            className="p-1 text-slate-400 hover:text-cyan-300"
            title={t.copyAllLabel}
          >
            {copiedKey === '__all__' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <ClipboardCopy className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="p-1 text-slate-400 hover:text-white"
            aria-label={collapsed ? 'Expand' : 'Collapse'}
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-2.5 space-y-2 max-h-[42dvh] md:max-h-[55dvh] overflow-y-auto geosurvey-scroll touch-scroll">
          {/* Quick elevation + source + slope/aspect summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 bg-[#090C10] border border-slate-800/90 text-[11px] font-mono tabular-nums">
            <span className="text-slate-400 font-sans">
              {t.elevation}:{' '}
              <strong className="font-mono text-cyan-400 ltr-nums">{formatted.elevation} m</strong>
            </span>
            {point.slopeDeg !== undefined && point.aspectDeg !== undefined && (
              <span className="text-slate-300 ltr-nums">
                {point.slopeDeg}° · {point.aspectDeg}°
              </span>
            )}
            {point.elevationSource && (
              <div className="w-full text-[10px] font-sans text-emerald-300/90 truncate border-t border-slate-800/70 pt-1">
                {t.demSourceLabel}: {point.elevationSource}
              </div>
            )}
          </div>

          {/* Regional CRS selector */}
          <div className="flex items-center justify-between gap-2">
            <label className="text-[10px] text-slate-400 shrink-0">{t.regionalCrsLabel}</label>
            <select
              value={regionalCrs}
              onChange={(e) => onChangeRegionalCrs(e.target.value)}
              className="flex-1 min-w-0 border border-slate-700 bg-[#090C10] px-2 py-1 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {REGIONAL_CRS_PRESETS.map((p) => (
                <option key={p.code} value={p.code}>
                  {locale === 'ar' ? p.labelAr : p.labelEn}
                </option>
              ))}
            </select>
          </div>

          {/* All coordinate rows */}
          <div className="divide-y divide-slate-800/80 border border-slate-800 bg-[#090C10]">
            {rows.map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                <div className="min-w-0">
                  <div className="text-[10px] text-slate-400 truncate">{row.label}</div>
                  <div
                    className={`text-[11px] font-mono tabular-nums break-all ltr-nums ${
                      row.accent ? 'text-cyan-300 font-medium' : 'text-slate-100'
                    }`}
                  >
                    {row.value}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(row.key, row.value)}
                  className="p-1.5 text-slate-400 hover:text-cyan-300 active:bg-slate-800 rounded shrink-0"
                  title={copiedKey === row.key ? t.copiedLabel : t.copyLabel}
                >
                  {copiedKey === row.key ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>

          {/* Quick save as drawn point */}
          {onSaveAsPoint && (
            <button
              type="button"
              onClick={() => onSaveAsPoint(point)}
              className="w-full flex items-center justify-center gap-1.5 bg-cyan-600/90 hover:bg-cyan-500 px-3 py-1.5 text-xs font-medium text-white transition-colors"
            >
              <MapPinPlus className="w-3.5 h-3.5" />
              <span>{t.saveAsDrawnPoint}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

import { useState } from 'react';
import { X } from 'lucide-react';
import type { ElevationProfilePoint, ElevationProfileResult } from '../engine/types.ts';
import type { Translations } from '../i18n/translations.ts';

interface ElevationProfileChartProps {
  t: Translations;
  profile: ElevationProfileResult;
  onHoverPoint: (pt: ElevationProfilePoint | null) => void;
  onClose: () => void;
}

export function ElevationProfileChart({
  t,
  profile,
  onHoverPoint,
  onClose,
}: ElevationProfileChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (profile.samples.length < 2) return null;

  const width = 760;
  const height = 132;
  const padL = 48;
  const padR = 18;
  const padT = 14;
  const padB = 24;

  const minE = profile.minElevation;
  const maxE = Math.max(profile.minElevation + 1, profile.maxElevation);
  const spanE = maxE - minE;
  const maxD = Math.max(1, profile.totalDistanceMeters);

  const toX = (d: number) => padL + (d / maxD) * (width - padL - padR);
  const toY = (e: number) => padT + (1 - (e - minE) / spanE) * (height - padT - padB);

  const linePath = profile.samples
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.distanceMeters).toFixed(1)} ${toY(pt.elevationMeters).toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L ${toX(profile.samples[profile.samples.length - 1].distanceMeters).toFixed(1)} ${(height - padB).toFixed(1)} L ${padL} ${(height - padB).toFixed(1)} Z`;

  const hovered = hoverIdx !== null ? profile.samples[hoverIdx] : null;

  return (
    <div className="pointer-events-auto border border-slate-700/80 bg-[#0D1219]/95 backdrop-blur-md p-2.5 sm:p-3 shadow-2xl rounded-lg sm:rounded-none">
      <div className="flex items-start sm:items-center justify-between gap-2 sm:gap-4 border-b border-slate-800 pb-2 mb-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs min-w-0">
          <span className="font-semibold text-slate-100">{t.profileTitle}</span>
          <span className="font-mono tabular-nums text-slate-400">
            {t.profileLength}: <strong className="text-slate-200 ltr-nums">{(profile.totalDistanceMeters / 1000).toFixed(2)} km</strong>
          </span>
          <span className="font-mono tabular-nums text-slate-400">
            {t.profileMinMax}: <strong className="text-cyan-400 ltr-nums">{profile.minElevation}m</strong> / <strong className="text-amber-400 ltr-nums">{profile.maxElevation}m</strong>
          </span>
          <span className="font-mono tabular-nums text-slate-400 ltr-nums hidden sm:inline">
            +{profile.ascentMeters}m / -{profile.descentMeters}m
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="relative w-full" dir="ltr">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-24 sm:h-32 select-none touch-none"
          onMouseLeave={() => {
            setHoverIdx(null);
            onHoverPoint(null);
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * width;
            const frac = Math.max(0, Math.min(1, (relX - padL) / (width - padL - padR)));
            const idx = Math.round(frac * (profile.samples.length - 1));
            setHoverIdx(idx);
            onHoverPoint(profile.samples[idx] || null);
          }}
          onTouchMove={(e) => {
            const touch = e.touches[0];
            if (!touch) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((touch.clientX - rect.left) / rect.width) * width;
            const frac = Math.max(0, Math.min(1, (relX - padL) / (width - padL - padR)));
            const idx = Math.round(frac * (profile.samples.length - 1));
            setHoverIdx(idx);
            onHoverPoint(profile.samples[idx] || null);
          }}
          onTouchEnd={() => {
            setHoverIdx(null);
            onHoverPoint(null);
          }}
        >
          <defs>
            <linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {[0, 0.5, 1].map((step) => {
            const y = padT + step * (height - padT - padB);
            const val = maxE - step * spanE;
            return (
              <g key={step}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1E293B" strokeDasharray="3 3" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
                  {Math.round(val)}m
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill="url(#elevFill)" />
          <path d={linePath} fill="none" stroke="#06B6D4" strokeWidth="2" />

          {hovered && (
            <g>
              <line
                x1={toX(hovered.distanceMeters)}
                y1={padT}
                x2={toX(hovered.distanceMeters)}
                y2={height - padB}
                stroke="#F59E0B"
                strokeWidth="1"
              />
              <circle
                cx={toX(hovered.distanceMeters)}
                cy={toY(hovered.elevationMeters)}
                r="4"
                fill="#F59E0B"
                stroke="#090C10"
                strokeWidth="1.5"
              />
            </g>
          )}

          <text x={padL} y={height - 6} className="fill-slate-500 text-[10px] font-mono">
            0 m
          </text>
          <text x={width - padR} y={height - 6} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
            {Math.round(maxD)} m
          </text>
        </svg>

        {hovered && (
          <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-300">
            <span>
              {t.profileStation}: {hovered.distanceMeters} m · {t.elevation}: <strong className="text-amber-400">{hovered.elevationMeters} m</strong>
            </span>
            <span className="text-slate-400">
              {hovered.lat.toFixed(5)}°, {hovered.lon.toFixed(5)}°
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

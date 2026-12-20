import { Compass, Crosshair, Eraser, Maximize2, Ruler, Sun, TrendingUp } from 'lucide-react';
import type { MeasurementResult, ProbeResult, SurveyToolMode } from '../engine/types.ts';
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
}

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
}: DrawerSurveyProps) {
  const tools: Array<{ id: SurveyToolMode; label: string; hint: string; icon: typeof Crosshair }> = [
    { id: 'none', label: t.toolInspect, hint: t.toolInspectHint, icon: Compass },
    { id: 'probe', label: t.toolProbe, hint: t.toolProbeHint, icon: Crosshair },
    { id: 'distance', label: t.toolDistance, hint: t.toolDistanceHint, icon: Ruler },
    { id: 'area', label: t.toolArea, hint: t.toolAreaHint, icon: Maximize2 },
    { id: 'profile', label: t.toolProfile, hint: t.toolProfileHint, icon: TrendingUp },
  ];

  const formatUtc = (h: number) => {
    const hrs = Math.floor(h);
    const mins = Math.round((h - hrs) * 60);
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')} UTC`;
  };

  return (
    <div className="space-y-6">
      <section>
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs font-semibold text-slate-200">{t.measurementMode}</span>
          <button
            type="button"
            onClick={onClearSurvey}
            className="flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors"
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>{t.clear}</span>
          </button>
        </div>

        <div className="space-y-1.5">
          {tools.map((tool) => {
            const Icon = tool.icon;
            const active = surveyTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onSelectTool(tool.id)}
                className={`w-full flex items-start gap-2.5 px-3 py-2.5 border text-start transition-colors ${
                  active
                    ? 'border-cyan-500/70 bg-cyan-500/10 text-white'
                    : 'border-slate-800 bg-[#0D1219] text-slate-300 hover:border-slate-700'
                }`}
              >
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`} />
                <div className="min-w-0">
                  <div className="text-xs font-medium">{tool.label}</div>
                  <div className="text-[11px] text-slate-500">{tool.hint}</div>
                </div>
              </button>
            );
          })}
        </div>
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
                    {measurementResult.areaSqMeters >= 10000
                      ? `${(measurementResult.areaSqMeters / 10000).toFixed(2)} ha`
                      : `${measurementResult.areaSqMeters.toFixed(1)} m²`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.perimeter}</div>
                  <div className="text-xs text-slate-100 ltr-nums">
                    {measurementResult.distanceMeters >= 1000
                      ? `${(measurementResult.distanceMeters / 1000).toFixed(3)} km`
                      : `${measurementResult.distanceMeters.toFixed(1)} m`}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.surfaceDist3D}</div>
                  <div className="text-sm font-semibold text-cyan-400 ltr-nums">
                    {measurementResult.surfaceDistanceMeters >= 1000
                      ? `${(measurementResult.surfaceDistanceMeters / 1000).toFixed(3)} km`
                      : `${measurementResult.surfaceDistanceMeters.toFixed(1)} m`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-slate-500">{t.geodesicDist}</div>
                  <div className="text-xs text-slate-100 ltr-nums">
                    {measurementResult.distanceMeters >= 1000
                      ? `${(measurementResult.distanceMeters / 1000).toFixed(3)} km`
                      : `${measurementResult.distanceMeters.toFixed(1)} m`}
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

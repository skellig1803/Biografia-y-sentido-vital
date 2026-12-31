import React, { useMemo, useRef, useState } from 'react';
import {
  AnnualTransitCrossing,
  CorePlanetId,
  PLANET_CYCLE_META,
  PLANET_ORDER_FOR_MULTIPLES,
} from '../utils/egm';

type ZoomMode = '1m' | '3m' | '6m' | '1y';

interface SmallMultiplesChartProps {
  year: number;
  todayIso: string;
  crossings: AnnualTransitCrossing[];
  orbDeg: number;
  includeSlow: boolean;
  loading?: boolean;
  source?: 'sweph' | 'approx' | null;
  selectedPlanet?: CorePlanetId | null;
  onSelectPlanet?: (planetId: CorePlanetId | null) => void;
}

const MONTH_LABELS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const ZOOM_OPTIONS: Array<{ id: ZoomMode; label: string }> = [
  { id: '1m', label: '1 mes' },
  { id: '3m', label: '3 meses' },
  { id: '6m', label: '6 meses' },
  { id: '1y', label: '1 año' },
];

// Ancho típico (en días) de la loma sinusoidal alrededor de cada cruce exacto
const PLANET_WAVE_HALF_WIDTH_DAYS: Record<CorePlanetId, number> = {
  moon: 2.2,
  mercury: 6,
  venus: 7,
  sun: 7,
  mars: 10,
  jupiter: 18,
  saturn: 24,
  uranus: 28,
  neptune: 30,
  pluto: 32,
};

function parseIsoUtcMs(iso: string, fallbackYear: number): number {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  const now = new Date();
  return Date.UTC(fallbackYear || now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function getAspectColor(nature: AnnualTransitCrossing['nature']): string {
  if (nature === 'challenging') return '#fb7185'; // rose-400
  if (nature === 'harmonious') return '#34d399'; // emerald-400
  return '#fbbf24'; // amber-400
}

function formatDayShort(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTH_LABELS[d.getUTCMonth()]}`;
}

/**
 * Construye una onda sinusoidal continua (SVG path) por planeta a partir de:
 * - Su ritmo base suave
 * - Crestas sinusoidales (seno elevado) centradas en cada cruce real dentro de ±orbDeg
 *   Armónico sube hacia arriba (+Y invertido), tensión baja hacia abajo, conjunción refuerza la cresta.
 */
function buildPlanetWavePaths(
  planetId: CorePlanetId,
  items: Array<{ crossing: AnnualTransitCrossing; ms: number; pct: number }>,
  startMs: number,
  endMs: number,
  orbDeg: number,
): { linePath: string; areaPath: string; hasExactNear: boolean } {
  const width = 1000;
  const height = 40;
  const midY = 20;
  const maxAmp = 15.5;
  const steps = 160;
  const totalMs = Math.max(86400000, endMs - startMs);
  const halfWidthMs = PLANET_WAVE_HALF_WIDTH_DAYS[planetId] * 86400000;

  // Frecuencia base sutil diferenciada por ritmo orbital (solo guía visual muy suave)
  const baseCycles =
    planetId === 'moon'
      ? Math.max(1, totalMs / (27.3 * 86400000))
      : planetId === 'mercury' || planetId === 'venus' || planetId === 'sun'
      ? 2
      : 1;

  const points: Array<{ x: number; y: number }> = [];
  let maxSignal = 0;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ms = startMs + t * totalMs;
    const x = t * width;

    // Onda base muy suave para evocar el ritmo orbital aunque no haya cruces exactos
    let offset = -Math.sin(t * Math.PI * 2 * baseCycles) * 1.4;

    for (const item of items) {
      const dist = Math.abs(ms - item.ms);
      if (dist <= halfWidthMs) {
        // Perfil sinusoidal elevado (Hanning): 1 en el centro, 0 suave en bordes
        const phase = (ms - item.ms) / halfWidthMs; // -1..1
        const envelope = 0.5 * (1 + Math.cos(Math.PI * phase));
        const exactness = Math.max(0.28, 1 - Math.abs(item.crossing.orb) / (orbDeg + 0.5));
        const amp = envelope * exactness * maxAmp;
        // Armónico / Conjunción suben; Tensión baja (onda bipolar intuitiva)
        const sign = item.crossing.nature === 'challenging' ? 1 : -1;
        offset += sign * amp;
        if (exactness > maxSignal) maxSignal = exactness;
      }
    }

    const clamped = Math.max(-maxAmp, Math.min(maxAmp, offset));
    points.push({ x, y: midY + clamped });
  }

  let linePath = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = (prev.x + curr.x) / 2;
    const midYSeg = (prev.y + curr.y) / 2;
    linePath += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)} ${midX.toFixed(1)} ${midYSeg.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  linePath += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

  const areaPath = `${linePath} L ${width} ${midY} L 0 ${midY} Z`;
  return { linePath, areaPath, hasExactNear: maxSignal > 0 };
}

export const SmallMultiplesChart: React.FC<SmallMultiplesChartProps> = ({
  year,
  todayIso,
  crossings,
  orbDeg,
  includeSlow,
  loading = false,
  source,
  selectedPlanet = null,
  onSelectPlanet,
}) => {
  const [zoomMode, setZoomMode] = useState<ZoomMode>('6m');
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<{
    crossing: AnnualTransitCrossing;
    xPct: number;
    yPx: number;
    placeBelow: boolean;
  } | null>(null);

  const openTooltipForButton = (
    el: HTMLElement | null,
    crossing: AnnualTransitCrossing,
    pct: number,
    rowIdx: number,
  ) => {
    const container = chartContainerRef.current;
    let yPx = rowIdx === 0 ? 90 : rowIdx * 46 + 44;
    if (el && container) {
      const btnRect = el.getBoundingClientRect();
      const boxRect = container.getBoundingClientRect();
      yPx =
        rowIdx === 0
          ? btnRect.bottom - boxRect.top + 8
          : btnRect.top - boxRect.top - 8;
    }
    setHovered({
      crossing,
      xPct: Math.min(Math.max(pct, 16), 84),
      yPx,
      placeBelow: rowIdx === 0,
    });
  };

  const todayMs = useMemo(() => parseIsoUtcMs(todayIso, year), [todayIso, year]);

  // Ventana temporal con 4 zooms fijos: 1 año, 6 meses, 3 meses, 1 mes
  const { startMs, endMs, totalSpanMs } = useMemo(() => {
    if (zoomMode === '1y') {
      const s = Date.UTC(year, 0, 1);
      const e = Date.UTC(year, 11, 31);
      return { startMs: s, endMs: e, totalSpanMs: Math.max(86400000, e - s) };
    }
    const halfDays = zoomMode === '1m' ? 15 : zoomMode === '3m' ? 45 : 91;
    const s = todayMs - halfDays * 86400000;
    const e = todayMs + halfDays * 86400000;
    return { startMs: s, endMs: e, totalSpanMs: Math.max(86400000, e - s) };
  }, [zoomMode, todayMs, year]);

  const todayPct = useMemo(
    () => Math.max(0, Math.min(100, ((todayMs - startMs) / totalSpanMs) * 100)),
    [todayMs, startMs, totalSpanMs],
  );

  const visiblePlanets = useMemo(
    () =>
      PLANET_ORDER_FOR_MULTIPLES.filter((id) => includeSlow || !PLANET_CYCLE_META[id].isSlow),
    [includeSlow],
  );

  // Marcas de eje X adaptadas al nivel de zoom
  const axisTicks = useMemo(() => {
    const ticks: Array<{ key: string; label: string; pct: number }> = [];

    if (zoomMode === '1m') {
      for (let d = 0; d <= 30; d += 7) {
        const ms = startMs + d * 86400000;
        if (ms > endMs) break;
        ticks.push({
          key: `d-${d}`,
          label: formatDayShort(ms),
          pct: ((ms - startMs) / totalSpanMs) * 100,
        });
      }
      return ticks;
    }

    const startDate = new Date(startMs);
    const cursor = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1));
    if (cursor.getTime() < startMs) {
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }

    const spansYears = new Date(startMs).getUTCFullYear() !== new Date(endMs).getUTCFullYear();

    while (cursor.getTime() <= endMs) {
      const m = cursor.getUTCMonth();
      const y = cursor.getUTCFullYear();
      const shortYear = String(y).slice(-2);
      const label = spansYears && m === 0 ? `${MONTH_LABELS[m]} '${shortYear}` : MONTH_LABELS[m];
      ticks.push({
        key: `${y}-${m}`,
        label,
        pct: ((cursor.getTime() - startMs) / totalSpanMs) * 100,
      });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    return ticks;
  }, [zoomMode, startMs, endMs, totalSpanMs]);

  const filteredByPlanet = useMemo(() => {
    const map: Record<string, Array<{ crossing: AnnualTransitCrossing; ms: number; pct: number }>> = {};
    for (const id of visiblePlanets) map[id] = [];

    for (const c of crossings) {
      if (c.orb > orbDeg) continue;
      if (!includeSlow && c.isSlow) continue;
      if (!map[c.transitPlanetId]) continue;

      const ms = parseIsoUtcMs(c.date, year);
      if (ms < startMs || ms > endMs) continue;
      const pct = ((ms - startMs) / totalSpanMs) * 100;
      map[c.transitPlanetId].push({ crossing: c, ms, pct });
    }
    return map;
  }, [crossings, orbDeg, includeSlow, visiblePlanets, startMs, endMs, totalSpanMs, year]);

  const rangeLabel = useMemo(() => {
    if (zoomMode === '1y') return `Año ${year}`;
    const s = new Date(startMs);
    const e = new Date(endMs);
    if (zoomMode === '1m') return `${formatDayShort(startMs)} – ${formatDayShort(endMs)}`;
    return `${MONTH_LABELS[s.getUTCMonth()]} ${s.getUTCFullYear()} – ${MONTH_LABELS[e.getUTCMonth()]} ${e.getUTCFullYear()}`;
  }, [zoomMode, startMs, endMs, year]);

  return (
    <div className="bg-stone-950/90 border border-stone-800 rounded-2xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-serif text-sm sm:text-base font-bold text-stone-100">
            Ondas de Tránsitos ({rangeLabel})
          </h3>
          <p className="text-[11px] text-stone-400">
            Intensidad sinusoidal dentro de <strong className="text-amber-300">±{orbDeg}°</strong> · arriba armonía, abajo tensión
            {source === 'sweph' ? ' · Efemérides Suizas' : ''}
          </p>
        </div>

        {/* Zooms fijos: 1 mes, 3 meses, 6 meses, 1 año */}
        <div className="inline-flex items-center bg-stone-900 p-0.5 rounded-lg border border-stone-800 text-[10px]">
          {ZOOM_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setHovered(null);
                setZoomMode(opt.id);
              }}
              className={`px-2 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                zoomMode === opt.id
                  ? 'bg-amber-400 text-stone-950'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Leyenda compacta */}
      <div className="flex flex-wrap items-center gap-3 text-[10px] text-stone-400">
        <span className="flex items-center gap-1">
          <span className="w-3 h-[2px] rounded bg-emerald-400" /> Cresta arriba: armónico / conjunción
        </span>
        <span className="flex items-center gap-1">
          <span className="w-3 h-[2px] rounded bg-rose-400" /> Valle abajo: tensión evolutiva
        </span>
        <span className="flex items-center gap-1">
          <span className="w-[2px] h-3 rounded bg-amber-400" /> Hoy
        </span>
      </div>

      {loading ? (
        <div className="py-10 text-center text-xs text-stone-400 animate-pulse">
          Calculando ondas de efemérides...
        </div>
      ) : (
        <div className="relative overflow-x-auto pb-1">
          <div ref={chartContainerRef} className="min-w-[540px] space-y-1.5 relative pt-4">
            {/* Eje superior */}
            <div className="grid grid-cols-[120px_1fr] items-end pb-1">
              <div className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold">
                Planeta · Ciclo
              </div>
              <div className="relative h-4">
                {axisTicks.map((t) => (
                  <span
                    key={t.key}
                    className="absolute text-[10px] text-stone-400 whitespace-nowrap"
                    style={{ left: `${t.pct}%` }}
                  >
                    {t.label}
                  </span>
                ))}
              </div>
            </div>

            {/* Filas de ondas sinusoidales */}
            {visiblePlanets.map((planetId, rowIdx) => {
              const meta = PLANET_CYCLE_META[planetId];
              const rowItems = filteredByPlanet[planetId] || [];
              const isHighlighted = !selectedPlanet || selectedPlanet === planetId;
              const { linePath, areaPath, hasExactNear } = buildPlanetWavePaths(
                planetId,
                rowItems,
                startMs,
                endMs,
                orbDeg,
              );
              const gradId = `wave-grad-${planetId}`;

              return (
                <div
                  key={planetId}
                  onClick={() =>
                    onSelectPlanet && onSelectPlanet(selectedPlanet === planetId ? null : planetId)
                  }
                  className={`grid grid-cols-[120px_1fr] items-center rounded-lg px-1.5 py-0.5 transition-all cursor-pointer ${
                    selectedPlanet === planetId
                      ? 'bg-amber-500/10 ring-1 ring-amber-500/30'
                      : 'hover:bg-stone-900/70'
                  } ${isHighlighted ? 'opacity-100' : 'opacity-40'}`}
                >
                  <div className="flex items-center gap-1.5 pr-2">
                    <span className="text-sm font-bold leading-none" style={{ color: meta.accentHex }}>
                      {meta.symbol}
                    </span>
                    <span className="text-[11px] font-medium text-stone-200 truncate">{meta.name}</span>
                    <span className="text-[10px] text-stone-500 ml-auto">{meta.periodLabel}</span>
                  </div>

                  {/* Canal de onda sinusoidal */}
                  <div className="relative h-10 flex items-center">
                    {/* Guías temporales */}
                    {axisTicks.map((t) => (
                      <div
                        key={t.key}
                        className="absolute top-0 bottom-0 w-px bg-stone-800/50 pointer-events-none"
                        style={{ left: `${t.pct}%` }}
                      />
                    ))}

                    {/* Línea media neutra */}
                    <div className="absolute left-0 right-0 top-1/2 h-px bg-stone-800/80 pointer-events-none" />

                    {/* Onda sinusoidal SVG */}
                    <svg
                      viewBox="0 0 1000 40"
                      preserveAspectRatio="none"
                      className="w-full h-10 block"
                      aria-hidden="true"
                    >
                      <defs>
                        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#34d399" stopOpacity={hasExactNear ? 0.35 : 0.08} />
                          <stop offset="50%" stopColor={meta.accentHex} stopOpacity={0.05} />
                          <stop offset="100%" stopColor="#fb7185" stopOpacity={hasExactNear ? 0.35 : 0.08} />
                        </linearGradient>
                      </defs>
                      <path d={areaPath} fill={`url(#${gradId})`} />
                      <path
                        d={linePath}
                        fill="none"
                        stroke={hasExactNear ? meta.accentHex : 'rgba(120,113,108,0.55)'}
                        strokeWidth={hasExactNear ? 2 : 1.2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    </svg>

                    {/* Marcador vertical "Hoy" */}
                    <div
                      className="absolute top-[-2px] bottom-[-2px] w-[1.5px] bg-amber-400/80 pointer-events-none z-10"
                      style={{ left: `${todayPct}%` }}
                    >
                      {rowIdx === 0 && (
                        <span className="absolute -top-4 left-1/2 -translate-x-1/2 px-1.5 py-0.2 rounded bg-amber-400 text-stone-950 text-[8px] font-bold tracking-wider uppercase whitespace-nowrap">
                          Hoy
                        </span>
                      )}
                    </div>

                    {/* Zonas invisibles de hover sobre cada cresta/valle real para tooltip */}
                    {rowItems.map(({ crossing: c, pct }, idx) => (
                      <button
                        key={`${c.transitPlanetId}-${c.natalPlanetId}-${c.aspectType}-${c.date}-${idx}`}
                        type="button"
                        aria-label={`${c.date}: ${c.transitPlanetName} ${c.aspectLabel} ${c.natalPlanetName} (${c.orb}°)`}
                        onMouseEnter={(e) =>
                          openTooltipForButton(e.currentTarget, c, pct, rowIdx)
                        }
                        onMouseLeave={() => setHovered(null)}
                        onFocus={(e) =>
                          openTooltipForButton(e.currentTarget, c, pct, rowIdx)
                        }
                        onBlur={() => setHovered(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          openTooltipForButton(e.currentTarget, c, pct, rowIdx);
                        }}
                        className="absolute -translate-x-1/2 top-0 bottom-0 w-4 bg-transparent hover:bg-white/5 rounded cursor-pointer z-20"
                        style={{ left: `${pct}%` }}
                      />
                    ))}
                  </div>
                </div>
              );
            })}

            {/* Tooltip flotante (debajo en la primera fila para evitar recorte superior) */}
            {hovered && (
              <div
                className={`pointer-events-none absolute z-30 -translate-x-1/2 px-3 py-2 rounded-xl bg-stone-900/95 border border-amber-500/40 shadow-2xl text-[11px] whitespace-nowrap ${
                  hovered.placeBelow ? '' : '-translate-y-full'
                }`}
                style={{
                  left: `calc(120px + (100% - 120px) * ${hovered.xPct / 100})`,
                  top: `${Math.max(hovered.yPx, 4)}px`,
                }}
              >
                <div className="font-semibold text-stone-100">
                  ○ {hovered.crossing.transitPlanetName} en tránsito → ● {hovered.crossing.natalPlanetName} natal
                </div>
                <div className="text-stone-300 flex items-center gap-1.5 mt-0.5">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: getAspectColor(hovered.crossing.nature) }}
                  />
                  <span>{hovered.crossing.aspectLabel}</span>
                  <span className="text-stone-500">·</span>
                  <span className="text-amber-300 font-medium">Orbe {hovered.crossing.orb}°</span>
                  <span className="text-stone-500">·</span>
                  <span className="text-stone-400">{hovered.crossing.date}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

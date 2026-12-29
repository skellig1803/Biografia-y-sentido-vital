import React, { useMemo, useState } from 'react';
import type { TransitAspect } from '../types';
import {
  CORE_PLANET_IDS,
  CorePlanetId,
  EgmAnchor,
  PLANET_CYCLE_META,
  getChordStrokeWidth,
} from '../utils/egm';

interface AspectChordChartProps {
  aspects: TransitAspect[];
  orbDeg: number;
  selectedPlanet?: CorePlanetId | null;
  onSelectPlanet?: (planetId: CorePlanetId | null) => void;
  activeAnchor?: EgmAnchor | null;
}

function getRibbonColor(nature: TransitAspect['nature']): string {
  if (nature === 'challenging') return '#fb7185'; // rose-400
  if (nature === 'harmonious') return '#34d399'; // emerald-400
  return '#fbbf24'; // amber-400
}

function getAspectLabelEs(aspectType: TransitAspect['aspectType']): string {
  switch (aspectType) {
    case 'conjunction':
      return 'Conjunción';
    case 'opposition':
      return 'Oposición';
    case 'trine':
      return 'Trígono';
    case 'square':
      return 'Cuadratura';
    case 'sextile':
      return 'Sextil';
    default:
      return aspectType;
  }
}

function polarToCartesian(cx: number, cy: number, r: number, angleRad: number) {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
): string {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle <= Math.PI ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * Calcula un triángulo de flecha apuntando desde (ctrlX, ctrlY) hacia (endX, endY),
 * retrocedido ligeramente para que quede limpio sobre el extremo del planeta natal.
 */
function buildArrowHeadPoints(
  ctrlX: number,
  ctrlY: number,
  endX: number,
  endY: number,
  size: number,
): string {
  const dx = endX - ctrlX;
  const dy = endY - ctrlY;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const tipX = endX - ux * 2;
  const tipY = endY - uy * 2;
  const backX = tipX - ux * size;
  const backY = tipY - uy * size;
  const halfW = size * 0.6;

  return `${tipX.toFixed(1)},${tipY.toFixed(1)} ${(backX + px * halfW).toFixed(1)},${(backY + py * halfW).toFixed(1)} ${(backX - px * halfW).toFixed(1)},${(backY - py * halfW).toFixed(1)}`;
}

export const AspectChordChart: React.FC<AspectChordChartProps> = ({
  aspects,
  orbDeg,
  selectedPlanet = null,
  onSelectPlanet,
  activeAnchor = null,
}) => {
  const [hoveredAspect, setHoveredAspect] = useState<TransitAspect | null>(null);
  const [hoveredPlanet, setHoveredPlanet] = useState<CorePlanetId | null>(null);

  const size = 360;
  const cx = size / 2;
  const cy = size / 2;
  const arcRadius = 132;
  const ribbonRadius = 120;
  const labelRadius = 156;

  const segments = useMemo(() => {
    const count = CORE_PLANET_IDS.length;
    const step = (Math.PI * 2) / count;
    const gap = 0.08;

    return CORE_PLANET_IDS.map((id, idx) => {
      const start = -Math.PI / 2 + idx * step + gap / 2;
      const end = -Math.PI / 2 + (idx + 1) * step - gap / 2;
      const mid = (start + end) / 2;
      return {
        id,
        meta: PLANET_CYCLE_META[id],
        start,
        end,
        mid,
        labelPos: polarToCartesian(cx, cy, labelRadius, mid),
      };
    });
  }, []);

  const segmentMap = useMemo(() => {
    const map = new Map<string, (typeof segments)[number]>();
    for (const s of segments) map.set(s.id, s);
    return map;
  }, [segments]);

  const focusedPlanet = hoveredPlanet || selectedPlanet;

  const connectedPlanets = useMemo(() => {
    const set = new Set<string>();
    if (!focusedPlanet) return set;
    set.add(focusedPlanet);
    for (const a of aspects) {
      if (a.transitPlanet.id === focusedPlanet || a.natalPlanet.id === focusedPlanet) {
        set.add(a.transitPlanet.id);
        set.add(a.natalPlanet.id);
      }
    }
    return set;
  }, [focusedPlanet, aspects]);

  return (
    <div className="bg-stone-950/90 border border-stone-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-serif text-sm sm:text-base font-bold text-stone-100">
              Diagrama de Cuerdas (Hoy · ±{orbDeg}°)
            </h3>
            <p className="text-[11px] text-stone-400">
              Dirección del aspecto: tránsito sobre natal · Toca un planeta para aislarlo
            </p>
          </div>
        </div>

        {/* Leyenda de dirección + grosor */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-stone-400 bg-stone-900/70 px-2.5 py-1.5 rounded-lg border border-stone-800/80">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-stone-200 font-medium">
              <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-amber-300 bg-stone-950" />
              Tránsito
            </span>
            <span className="text-stone-500">──▶</span>
            <span className="inline-flex items-center gap-1 text-stone-200 font-medium">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-300" />
              Natal
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1">
              <span className="inline-block w-2.5 h-[4px] rounded bg-stone-300" /> ≤0.5°
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-2.5 h-[2px] rounded bg-stone-400" /> ≤1.5°
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-2.5 h-[1px] rounded bg-stone-500" /> &gt;1.5°
            </span>
          </div>
        </div>
      </div>

      <div className="relative flex items-center justify-center">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="w-full max-w-[330px] h-auto select-none"
          role="img"
          aria-label="Diagrama de cuerdas direccional de aspectos tránsito hacia natal"
        >
          {/* Anillo guía sutil */}
          <circle
            cx={cx}
            cy={cy}
            r={ribbonRadius}
            fill="none"
            stroke="rgba(68,64,60,0.45)"
            strokeWidth={1}
          />

          {/* Cuerdas tránsito → natal con marcadores direccionales */}
          {aspects.map((aspect) => {
            const fromSeg = segmentMap.get(aspect.transitPlanet.id);
            const toSeg = segmentMap.get(aspect.natalPlanet.id);
            if (!fromSeg || !toSeg) return null;

            const isSelf = fromSeg.id === toSeg.id;
            const color = getRibbonColor(aspect.nature);
            const strokeWidth = getChordStrokeWidth(aspect.orb);
            const isHovered = hoveredAspect?.id === aspect.id;
            const isConnected =
              !focusedPlanet ||
              aspect.transitPlanet.id === focusedPlanet ||
              aspect.natalPlanet.id === focusedPlanet;
            const opacity = isHovered ? 1 : isConnected ? 0.78 : 0.08;

            // Desplazamos ligeramente el punto de origen vs destino para evitar superposición
            const p1 = isSelf
              ? polarToCartesian(cx, cy, ribbonRadius, fromSeg.start + 0.08)
              : polarToCartesian(cx, cy, ribbonRadius, fromSeg.mid - 0.05);
            const p2 = isSelf
              ? polarToCartesian(cx, cy, ribbonRadius, fromSeg.end - 0.08)
              : polarToCartesian(cx, cy, ribbonRadius, toSeg.mid + 0.05);

            const ctrl = isSelf
              ? polarToCartesian(cx, cy, ribbonRadius - 56, fromSeg.mid)
              : { x: cx, y: cy };

            const d = `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Q ${ctrl.x.toFixed(2)} ${ctrl.y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
            const arrowPoints = buildArrowHeadPoints(
              ctrl.x,
              ctrl.y,
              p2.x,
              p2.y,
              isHovered ? 9 : 7,
            );

            return (
              <g
                key={aspect.id}
                className="cursor-pointer transition-opacity duration-200"
                style={{ opacity }}
                onMouseEnter={() => setHoveredAspect(aspect)}
                onMouseLeave={() => setHoveredAspect(null)}
                onClick={() => setHoveredAspect(aspect)}
              >
                <path
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth={isHovered ? strokeWidth + 2 : strokeWidth}
                  strokeLinecap="round"
                />
                {/* Origen (Tránsito): anillo hueco */}
                <circle
                  cx={p1.x}
                  cy={p1.y}
                  r={isHovered ? 4.8 : 3.6}
                  fill="#0c0a09"
                  stroke={color}
                  strokeWidth={2}
                />
                {/* Destino (Natal): punta de flecha + punto sólido */}
                <polygon points={arrowPoints} fill={color} />
                <circle
                  cx={p2.x}
                  cy={p2.y}
                  r={isHovered ? 4 : 3}
                  fill={color}
                  stroke="#0c0a09"
                  strokeWidth={0.8}
                />
              </g>
            );
          })}

          {/* Segmentos perimetrales (10 planetas) */}
          {segments.map((seg) => {
            const hasAspects = aspects.some(
              (a) => a.transitPlanet.id === seg.id || a.natalPlanet.id === seg.id,
            );
            const isActive = !focusedPlanet || connectedPlanets.has(seg.id);
            const isSelected = selectedPlanet === seg.id;

            return (
              <g
                key={seg.id}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredPlanet(seg.id)}
                onMouseLeave={() => setHoveredPlanet(null)}
                onClick={() =>
                  onSelectPlanet && onSelectPlanet(selectedPlanet === seg.id ? null : seg.id)
                }
              >
                <path
                  d={describeArc(cx, cy, arcRadius, seg.start, seg.end)}
                  fill="none"
                  stroke={seg.meta.accentHex}
                  strokeWidth={isSelected ? 10 : hasAspects ? 8 : 5}
                  strokeLinecap="round"
                  strokeOpacity={isActive ? (hasAspects ? 0.95 : 0.45) : 0.16}
                  className="transition-all duration-200"
                />
                <text
                  x={seg.labelPos.x}
                  y={seg.labelPos.y - 3}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={isActive ? seg.meta.accentHex : '#57534e'}
                  fontSize="14"
                  fontWeight="700"
                >
                  {seg.meta.symbol}
                </text>
                <text
                  x={seg.labelPos.x}
                  y={seg.labelPos.y + 10}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={isActive ? '#d6d3d1' : '#57534e'}
                  fontSize="8.5"
                  fontWeight="600"
                >
                  {seg.meta.name}
                </text>
              </g>
            );
          })}

          {/* Estado central cuando no hay aspectos dentro del orbe */}
          {aspects.length === 0 && (
            <g>
              <text
                x={cx}
                y={cy - 6}
                textAnchor="middle"
                fill="#e7e5e4"
                fontSize="11"
                fontWeight="600"
              >
                Ritmo abierto hoy
              </text>
              <text
                x={cx}
                y={cy + 10}
                textAnchor="middle"
                fill="#a8a29e"
                fontSize="9.5"
              >
                Sin cruces dentro de ±{orbDeg}°
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* Tooltip / Detalle inferior fijo */}
      <div className="min-h-[48px] px-3 py-2 rounded-xl bg-stone-900/90 border border-stone-800 text-[11px] flex flex-col justify-center">
        {hoveredAspect ? (
          <div className="space-y-0.5">
            <div className="font-semibold text-stone-100 flex flex-wrap items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full border-2 bg-stone-950 shrink-0"
                style={{ borderColor: getRibbonColor(hoveredAspect.nature) }}
              />
              <span>
                {hoveredAspect.transitPlanet.name.replace(' en Tránsito', '')}{' '}
                <span className="text-stone-400 font-normal">(tránsito)</span>
              </span>
              <span className="text-stone-500">──▶</span>
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: getRibbonColor(hoveredAspect.nature) }}
              />
              <span>
                {hoveredAspect.natalPlanet.name}{' '}
                <span className="text-stone-400 font-normal">(natal)</span>
              </span>
            </div>
            <div className="text-[10px] text-stone-300 flex flex-wrap items-center gap-1.5">
              <span className="text-amber-300 font-medium">
                {getAspectLabelEs(hoveredAspect.aspectType)}
              </span>
              <span className="text-stone-500">·</span>
              <span>Orbe {hoveredAspect.orb}°</span>
              {activeAnchor && (
                <>
                  <span className="text-stone-500">·</span>
                  <span className="text-emerald-300/90">Anclado en: {activeAnchor.title}</span>
                </>
              )}
            </div>
          </div>
        ) : focusedPlanet ? (
          <div className="text-stone-300 flex items-center justify-between gap-2">
            <span>
              Planeta aislado:{' '}
              <strong className="text-amber-300">
                {PLANET_CYCLE_META[focusedPlanet].symbol} {PLANET_CYCLE_META[focusedPlanet].name}
              </strong>{' '}
              ({PLANET_CYCLE_META[focusedPlanet].periodLabel})
            </span>
            {selectedPlanet && onSelectPlanet && (
              <button
                type="button"
                onClick={() => onSelectPlanet(null)}
                className="text-[10px] text-stone-400 hover:text-stone-100 underline cursor-pointer"
              >
                Ver todos
              </button>
            )}
          </div>
        ) : (
          <span className="text-stone-400">
            {aspects.length === 0
              ? `Sin cruces exactos hoy dentro de ±${orbDeg}°; prueba ampliar a ±5° para exploración.`
              : `${aspects.length} ${aspects.length === 1 ? 'conexión activa' : 'conexiones activas'} dentro de ±${orbDeg}°. ○ origen en tránsito → ● planeta natal.`}
          </span>
        )}
      </div>
    </div>
  );
};

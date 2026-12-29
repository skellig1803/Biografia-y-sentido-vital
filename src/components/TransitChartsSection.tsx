import React, { useEffect, useMemo, useState } from 'react';
import { Orbit } from 'lucide-react';
import type { PlanetPosition, TransitAspect } from '../types';
import { SmallMultiplesChart } from './SmallMultiplesChart';
import { AspectChordChart } from './AspectChordChart';
import {
  AnnualTransitCrossing,
  CorePlanetId,
  DEFAULT_ORB_DEG,
  filterAspectsByOrb,
} from '../utils/egm';

interface TransitChartsSectionProps {
  natalPlanets: PlanetPosition[];
  transitDate: string;
  activeTransits: TransitAspect[];
}

function resolveYearFromDateStr(dateStr: string): number {
  const m = String(dateStr || '').match(/(\d{4})/);
  return m ? Number(m[1]) : new Date().getUTCFullYear();
}

function toIsoDate(dateStr: string): string {
  const m = String(dateStr || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return new Date().toISOString().split('T')[0];
}

export const TransitChartsSection: React.FC<TransitChartsSectionProps> = ({
  natalPlanets,
  transitDate,
  activeTransits,
}) => {
  const orbDeg = DEFAULT_ORB_DEG; // Fijo estricto en ±2°
  const [includeSlow, setIncludeSlow] = useState<boolean>(true);
  const [selectedPlanet, setSelectedPlanet] = useState<CorePlanetId | null>(null);

  const targetYear = useMemo(() => resolveYearFromDateStr(transitDate), [transitDate]);
  const todayIso = useMemo(() => toIsoDate(transitDate), [transitDate]);
  const [annualCrossings, setAnnualCrossings] = useState<AnnualTransitCrossing[]>([]);
  const [annualSource, setAnnualSource] = useState<'sweph' | 'approx' | null>(null);
  const [annualLoading, setAnnualLoading] = useState(false);

  const natalSignature = useMemo(
    () =>
      natalPlanets
        .map((p) => `${p.id}:${p.longitude.toFixed(2)}`)
        .sort()
        .join('|'),
    [natalPlanets],
  );

  const yearsToFetch = useMemo(() => {
    const match = todayIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const baseMs = match
      ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      : Date.UTC(targetYear, 5, 15);
    const startYear = new Date(baseMs - 95 * 86400000).getUTCFullYear();
    const endYear = new Date(baseMs + 95 * 86400000).getUTCFullYear();
    const set = new Set<number>([targetYear, startYear, endYear]);
    return Array.from(set).sort((a, b) => a - b);
  }, [todayIso, targetYear]);

  useEffect(() => {
    if (!natalPlanets.length) return;
    let cancelled = false;
    setAnnualLoading(true);

    const payloadPlanets = natalPlanets.map((p) => ({
      id: p.id,
      name: p.name,
      longitude: p.longitude,
    }));

    Promise.all(
      yearsToFetch.map((y) =>
        fetch('/api/transits/annual', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            year: y,
            orbMax: orbDeg,
            planets: payloadPlanets,
          }),
        })
          .then((res) => res.json())
          .catch(() => null),
      ),
    )
      .then((results) => {
        if (cancelled) return;
        const merged: AnnualTransitCrossing[] = [];
        let resolvedSource: 'sweph' | 'approx' | null = null;
        for (const data of results) {
          if (data?.success && Array.isArray(data.crossings)) {
            merged.push(...data.crossings);
            if (data.source === 'sweph') resolvedSource = 'sweph';
            else if (!resolvedSource && data.source) resolvedSource = data.source;
          }
        }
        setAnnualCrossings(merged);
        setAnnualSource(resolvedSource);
      })
      .finally(() => {
        if (!cancelled) setAnnualLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [yearsToFetch, natalSignature, natalPlanets.length, orbDeg]);

  const orbFilteredCore = useMemo(
    () => filterAspectsByOrb(activeTransits, orbDeg, includeSlow, true),
    [activeTransits, orbDeg, includeSlow],
  );

  return (
    <div className="bg-stone-900/90 border border-stone-800 rounded-2xl p-5 sm:p-6 shadow-xl space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-stone-800/80">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/30">
              <Orbit className="w-3.5 h-3.5 text-amber-400" />
              Mapa Dinámico · Orbe exacto ±{orbDeg}°
            </span>
          </div>
          <h3 className="font-serif text-lg sm:text-xl font-bold text-stone-100 mt-1.5">
            Ondas de Tránsitos y Conexiones Planetarias
          </h3>
          <p className="text-xs text-stone-400 mt-0.5">
            Visualiza cómo los 10 planetas en tránsito interactúan con tu carta natal en el tiempo y hoy.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIncludeSlow((prev) => !prev)}
          className={`self-start sm:self-auto px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
            includeSlow
              ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
              : 'bg-stone-950 text-stone-400 border-stone-800 hover:text-stone-200'
          }`}
        >
          {includeSlow ? 'Planetas lentos (♃–♇): ON' : 'Planetas lentos (♃–♇): OFF'}
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1.45fr_1fr] gap-4">
        <SmallMultiplesChart
          year={targetYear}
          todayIso={todayIso}
          crossings={annualCrossings}
          orbDeg={orbDeg}
          includeSlow={includeSlow}
          loading={annualLoading}
          source={annualSource}
          selectedPlanet={selectedPlanet}
          onSelectPlanet={setSelectedPlanet}
        />
        <AspectChordChart
          aspects={orbFilteredCore}
          orbDeg={orbDeg}
          selectedPlanet={selectedPlanet}
          onSelectPlanet={setSelectedPlanet}
        />
      </div>
    </div>
  );
};

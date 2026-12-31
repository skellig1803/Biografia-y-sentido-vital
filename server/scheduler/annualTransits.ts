import path from 'path';
import fs from 'fs';
import { createRequire } from 'module';
import type {
  AnnualTransitCrossing,
  AnnualTransitsResponse,
  CorePlanetId,
} from '../../src/utils/egm.js';
import {
  PLANET_CYCLE_META,
  SLOW_PLANET_SET,
  isCorePlanetId,
} from '../../src/utils/egm.js';

let sweph: any = null;
try {
  const dynamicRequire =
    typeof require === 'function'
      ? require
      : createRequire(
          typeof import.meta !== 'undefined' && import.meta?.url
            ? import.meta.url
            : `file://${process.cwd()}/server.js`,
        );
  sweph = dynamicRequire('sweph');
  const ephePath = path.resolve(process.cwd(), 'ephe');
  if (sweph && fs.existsSync(ephePath)) {
    sweph.set_ephe_path(ephePath);
  }
} catch {
  sweph = null;
}

const SEFLG_SWIEPH = 2;
const SEFLG_MOSEPH = 4;

interface PlanetSweSpec {
  id: CorePlanetId;
  sweId: number;
  stepDays: number;
  approxDegPerDay: number;
  epoch2025Lon: number;
}

const PLANET_SPECS: PlanetSweSpec[] = [
  { id: 'moon', sweId: 1, stepDays: 1, approxDegPerDay: 13.176358, epoch2025Lon: 295.0 },
  { id: 'mercury', sweId: 2, stepDays: 2, approxDegPerDay: 0.9856, epoch2025Lon: 261.0 },
  { id: 'venus', sweId: 3, stepDays: 2, approxDegPerDay: 0.9856, epoch2025Lon: 326.0 },
  { id: 'sun', sweId: 0, stepDays: 2, approxDegPerDay: 0.985647, epoch2025Lon: 280.8 },
  { id: 'mars', sweId: 4, stepDays: 3, approxDegPerDay: 0.524033, epoch2025Lon: 121.0 },
  { id: 'jupiter', sweId: 5, stepDays: 5, approxDegPerDay: 0.083091, epoch2025Lon: 73.0 },
  { id: 'saturn', sweId: 6, stepDays: 5, approxDegPerDay: 0.033459, epoch2025Lon: 344.5 },
  { id: 'uranus', sweId: 7, stepDays: 7, approxDegPerDay: 0.011731, epoch2025Lon: 53.5 },
  { id: 'neptune', sweId: 8, stepDays: 7, approxDegPerDay: 0.005981, epoch2025Lon: 357.2 },
  { id: 'pluto', sweId: 9, stepDays: 7, approxDegPerDay: 0.003974, epoch2025Lon: 300.8 },
];

const ASPECT_DEFS: Array<{
  angle: number;
  type: AnnualTransitCrossing['aspectType'];
  label: string;
  nature: AnnualTransitCrossing['nature'];
}> = [
  { angle: 0, type: 'conjunction', label: 'Conjunción', nature: 'neutral' },
  { angle: 60, type: 'sextile', label: 'Sextil', nature: 'harmonious' },
  { angle: 90, type: 'square', label: 'Cuadratura', nature: 'challenging' },
  { angle: 120, type: 'trine', label: 'Trígono', nature: 'harmonious' },
  { angle: 180, type: 'opposition', label: 'Oposición', nature: 'challenging' },
];

const annualCache = new Map<string, AnnualTransitsResponse>();
const MAX_CACHE_ENTRIES = 100;

function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function angularDistance(lonA: number, lonB: number): number {
  const diff = Math.abs(normalizeDeg(lonA) - normalizeDeg(lonB));
  return diff > 180 ? 360 - diff : diff;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function formatDayOfYear(year: number, dayOfYear: number): string {
  const d = new Date(Date.UTC(year, 0, dayOfYear));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeLongitudeForDay(spec: PlanetSweSpec, year: number, dayOfYear: number): { lon: number; usedSweph: boolean } {
  const date = new Date(Date.UTC(year, 0, dayOfYear, 12, 0, 0));
  if (sweph) {
    try {
      const jd = sweph.julday(
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        12,
        1,
      );
      let res = sweph.calc_ut(jd, spec.sweId, SEFLG_SWIEPH);
      if (res?.error || !Array.isArray(res?.data)) {
        res = sweph.calc_ut(jd, spec.sweId, SEFLG_MOSEPH);
      }
      if (Array.isArray(res?.data) && Number.isFinite(res.data[0])) {
        return { lon: normalizeDeg(res.data[0]), usedSweph: true };
      }
    } catch {
      // Fall back to mean motion approximation
    }
  }

  const epochMs = Date.UTC(2025, 0, 1, 12, 0, 0);
  const diffDays = (date.getTime() - epochMs) / (1000 * 60 * 60 * 24);
  return {
    lon: normalizeDeg(spec.epoch2025Lon + diffDays * spec.approxDegPerDay),
    usedSweph: false,
  };
}

function resolveAspectNature(
  transitId: CorePlanetId,
  baseNature: AnnualTransitCrossing['nature'],
): AnnualTransitCrossing['nature'] {
  if (baseNature !== 'neutral') return baseNature;
  if (transitId === 'jupiter' || transitId === 'venus') return 'harmonious';
  if (transitId === 'saturn' || transitId === 'mars' || transitId === 'pluto') return 'challenging';
  return 'neutral';
}

export interface NatalInputPlanet {
  id: string;
  name?: string;
  longitude: number;
}

/**
 * Calcula y cachea todos los cruces tránsito→natal del año (Ene–Dic) dentro de `orbMax` (default 5°).
 * Mantiene el cálculo astronómico estrictamente en servidor para evitar recálculos en cada render.
 */
export function computeAnnualTransits(
  natalPlanets: NatalInputPlanet[],
  year: number,
  orbMax: number = 5,
): AnnualTransitsResponse {
  const safeYear = Math.min(Math.max(Math.round(year) || new Date().getUTCFullYear(), 1950), 2100);
  const safeOrb = Math.min(Math.max(Number(orbMax) || 5, 1), 8);

  const coreNatal = natalPlanets
    .filter((p) => isCorePlanetId(p.id) && Number.isFinite(p.longitude))
    .map((p) => ({
      id: p.id as CorePlanetId,
      name: p.name || PLANET_CYCLE_META[p.id as CorePlanetId].name,
      longitude: normalizeDeg(p.longitude),
    }));

  const sig = `${safeYear}:${safeOrb}:${coreNatal
    .map((p) => `${p.id}=${p.longitude.toFixed(1)}`)
    .sort()
    .join(',')}`;

  const cached = annualCache.get(sig);
  if (cached) return cached;

  const daysInYear = isLeapYear(safeYear) ? 366 : 365;
  const crossings: AnnualTransitCrossing[] = [];
  let usedSwephAny = false;

  for (const spec of PLANET_SPECS) {
    const meta = PLANET_CYCLE_META[spec.id];
    const samples: Array<{ day: number; lon: number }> = [];

    for (let day = 1; day <= daysInYear; day += spec.stepDays) {
      const { lon, usedSweph } = computeLongitudeForDay(spec, safeYear, day);
      if (usedSweph) usedSwephAny = true;
      samples.push({ day, lon });
    }
    if (samples[samples.length - 1]?.day !== daysInYear) {
      const { lon, usedSweph } = computeLongitudeForDay(spec, safeYear, daysInYear);
      if (usedSweph) usedSwephAny = true;
      samples.push({ day: daysInYear, lon });
    }

    // Para cada par (planeta tránsito, planeta natal, aspecto) detectamos cada ventana
    // continua dentro de `safeOrb` y guardamos su punto de mínimo orbe (cruce más exacto).
    for (const natal of coreNatal) {
      for (const aspect of ASPECT_DEFS) {
        let inWindow = false;
        let bestDay = 1;
        let bestOrb = Infinity;

        const flushWindow = () => {
          if (inWindow && bestOrb <= safeOrb) {
            crossings.push({
              date: formatDayOfYear(safeYear, bestDay),
              dayOfYear: bestDay,
              transitPlanetId: spec.id,
              transitPlanetName: meta.name,
              natalPlanetId: natal.id,
              natalPlanetName: natal.name,
              aspectType: aspect.type,
              aspectLabel: aspect.label,
              orb: Number(bestOrb.toFixed(2)),
              nature: resolveAspectNature(spec.id, aspect.nature),
              isSlow: SLOW_PLANET_SET.has(spec.id),
            });
          }
          inWindow = false;
          bestOrb = Infinity;
        };

        for (const s of samples) {
          const dist = angularDistance(s.lon, natal.longitude);
          const orb = Math.abs(dist - aspect.angle);

          if (orb <= safeOrb) {
            if (!inWindow) {
              inWindow = true;
              bestOrb = orb;
              bestDay = s.day;
            } else if (orb < bestOrb) {
              bestOrb = orb;
              bestDay = s.day;
            }
          } else if (inWindow) {
            flushWindow();
          }
        }
        flushWindow();
      }
    }
  }

  crossings.sort((a, b) => a.dayOfYear - b.dayOfYear || a.orb - b.orb);

  const response: AnnualTransitsResponse = {
    success: true,
    year: safeYear,
    orbMax: safeOrb,
    source: usedSwephAny ? 'sweph' : 'approx',
    crossings,
  };

  if (annualCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = annualCache.keys().next().value;
    if (firstKey) annualCache.delete(firstKey);
  }
  annualCache.set(sig, response);

  return response;
}

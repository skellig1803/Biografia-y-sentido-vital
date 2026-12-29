import type { PlanetId, TransitAspect } from '../types.js';

export const CORE_PLANET_IDS = [
  'sun',
  'moon',
  'mercury',
  'venus',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
] as const;

export type CorePlanetId = (typeof CORE_PLANET_IDS)[number];

export interface PlanetCycleMeta {
  id: CorePlanetId;
  name: string;
  symbol: string;
  periodLabel: string;
  isSlow: boolean;
  accentHex: string;
  accentClass: string;
}

export const PLANET_CYCLE_META: Record<CorePlanetId, PlanetCycleMeta> = {
  moon: {
    id: 'moon',
    name: 'Luna',
    symbol: '☽',
    periodLabel: '28d',
    isSlow: false,
    accentHex: '#cbd5e1',
    accentClass: 'text-slate-300',
  },
  mercury: {
    id: 'mercury',
    name: 'Mercurio',
    symbol: '☿',
    periodLabel: '88d',
    isSlow: false,
    accentHex: '#38bdf8',
    accentClass: 'text-sky-400',
  },
  venus: {
    id: 'venus',
    name: 'Venus',
    symbol: '♀',
    periodLabel: '225d',
    isSlow: false,
    accentHex: '#34d399',
    accentClass: 'text-emerald-400',
  },
  sun: {
    id: 'sun',
    name: 'Sol',
    symbol: '☉',
    periodLabel: '365d',
    isSlow: false,
    accentHex: '#fbbf24',
    accentClass: 'text-amber-400',
  },
  mars: {
    id: 'mars',
    name: 'Marte',
    symbol: '♂',
    periodLabel: '687d',
    isSlow: false,
    accentHex: '#fb7185',
    accentClass: 'text-rose-400',
  },
  jupiter: {
    id: 'jupiter',
    name: 'Júpiter',
    symbol: '♃',
    periodLabel: '11.8a',
    isSlow: true,
    accentHex: '#f59e0b',
    accentClass: 'text-amber-500',
  },
  saturn: {
    id: 'saturn',
    name: 'Saturno',
    symbol: '♄',
    periodLabel: '29.5a',
    isSlow: true,
    accentHex: '#a8a29e',
    accentClass: 'text-stone-300',
  },
  uranus: {
    id: 'uranus',
    name: 'Urano',
    symbol: '♅',
    periodLabel: '84a',
    isSlow: true,
    accentHex: '#22d3ee',
    accentClass: 'text-cyan-400',
  },
  neptune: {
    id: 'neptune',
    name: 'Neptuno',
    symbol: '♆',
    periodLabel: '165a',
    isSlow: true,
    accentHex: '#818cf8',
    accentClass: 'text-indigo-400',
  },
  pluto: {
    id: 'pluto',
    name: 'Plutón',
    symbol: '♇',
    periodLabel: '248a',
    isSlow: true,
    accentHex: '#c084fc',
    accentClass: 'text-purple-400',
  },
};

export const PLANET_ORDER_FOR_MULTIPLES: CorePlanetId[] = [
  'moon',
  'mercury',
  'venus',
  'sun',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
];

export const SLOW_PLANET_SET = new Set<string>(['jupiter', 'saturn', 'uranus', 'neptune', 'pluto']);
const CORE_PLANET_SET = new Set<string>(CORE_PLANET_IDS);

export function isCorePlanetId(id: string): id is CorePlanetId {
  return CORE_PLANET_SET.has(id);
}

/**
 * Punto de cruce tránsito → natal dentro del calendario anual (Small Multiples).
 */
export interface AnnualTransitCrossing {
  date: string; // YYYY-MM-DD
  dayOfYear: number; // 1..366
  transitPlanetId: CorePlanetId;
  transitPlanetName: string;
  natalPlanetId: CorePlanetId;
  natalPlanetName: string;
  aspectType: 'conjunction' | 'sextile' | 'square' | 'trine' | 'opposition';
  aspectLabel: string;
  orb: number; // grados decimales (>= 0)
  nature: 'harmonious' | 'challenging' | 'neutral';
  isSlow: boolean;
}

export interface AnnualTransitsResponse {
  success: boolean;
  year: number;
  orbMax: number;
  source: 'sweph' | 'approx';
  crossings: AnnualTransitCrossing[];
}

export interface EgmMotifEntry {
  key: string;
  label: string;
  date: string; // YYYY-MM-DD
}

export interface EgmAnchor {
  id: string;
  title: string;
  content: string;
  source: 'user' | 'biografia';
  anchorDate?: string | null;
  pinned?: boolean;
}

export type CadenceMode = 'daily' | 'gentle_return' | 'weekly';

export interface GoldfishState {
  user_id?: string | null;
  active_date: string | null;
  last_delivered_at: string | null;
  last_read_at: string | null;
  recent_motifs: EgmMotifEntry[];
  muted_motifs: string[];
  pinned_anchor: EgmAnchor | null;
  recent_tone: string | null;
  cadence_mode: CadenceMode;
  ephemeral_note: string | null;
  expires_at: string | null;
  updated_at?: string | null;
}

export interface EgmPromptContext {
  cadenceMode: CadenceMode;
  isGentleReturn: boolean;
  daysSinceLastRead: number | null;
  excludedMotifLabels: string[];
  excludedMotifKeys: string[];
  activeAnchor: EgmAnchor | null; // Máximo 1 ancla (presupuesto fijo)
  ephemeralNote: string | null; // Vigente (no expirada)
  recentTone: string | null;
}

export const DEFAULT_ORB_DEG = 2;
export const EXPLORATION_ORB_DEG = 5;
export const MOTIF_TTL_DAYS = 14;
export const GENTLE_RETURN_DAYS = 10;

export function getAspectExactnessBucket(orbDeg: number): 'exact' | 'close' | 'wide' {
  const absOrb = Math.abs(orbDeg);
  if (absOrb <= 0.5) return 'exact';
  if (absOrb <= 1.5) return 'close';
  return 'wide';
}

export function getChordStrokeWidth(orbDeg: number): number {
  const bucket = getAspectExactnessBucket(orbDeg);
  if (bucket === 'exact') return 6;
  if (bucket === 'close') return 3.2;
  return 1.5;
}

/**
 * Filtra aspectos tránsito-natal estrictamente por orbe y opcionalmente excluye planetas lentos.
 * Mantiene únicamente los 10 planetas principales (Sol–Plutón) para visualizaciones limpias.
 */
export function filterAspectsByOrb(
  aspects: TransitAspect[],
  orbDeg: number = DEFAULT_ORB_DEG,
  includeSlow: boolean = true,
  onlyCorePlanets: boolean = true,
): TransitAspect[] {
  return aspects
    .filter((t) => {
      if (Math.abs(t.orb) > orbDeg) return false;
      if (onlyCorePlanets) {
        if (!isCorePlanetId(t.transitPlanet.id) || !isCorePlanetId(t.natalPlanet.id)) {
          return false;
        }
      }
      if (!includeSlow && SLOW_PLANET_SET.has(t.transitPlanet.id)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => Math.abs(a.orb) - Math.abs(b.orb));
}

export function buildMotifKey(
  transitPlanetId: string,
  aspectType: string,
  natalPlanetId: string,
): string {
  return `${transitPlanetId}_${aspectType}_${natalPlanetId}`.toLowerCase();
}

export function buildMotifLabelFromAspect(aspect: {
  transitPlanet: { id: PlanetId; name: string };
  natalPlanet: { id: PlanetId; name: string };
  aspectType: string;
}): string {
  const tName = aspect.transitPlanet.name.replace(' en Tránsito', '');
  const nName = aspect.natalPlanet.name;
  const aspectEs =
    aspect.aspectType === 'conjunction'
      ? 'conjunción'
      : aspect.aspectType === 'opposition'
      ? 'oposición'
      : aspect.aspectType === 'trine'
      ? 'trígono'
      : aspect.aspectType === 'square'
      ? 'cuadratura'
      : 'sextil';
  return `${tName} ${aspectEs} ${nName}`;
}

export function extractMotifsFromAspects(
  aspects: TransitAspect[],
  date: string,
  limit: number = 4,
): EgmMotifEntry[] {
  return aspects.slice(0, limit).map((a) => ({
    key: buildMotifKey(a.transitPlanet.id, a.aspectType, a.natalPlanet.id),
    label: buildMotifLabelFromAspect(a),
    date,
  }));
}

/**
 * Calcula los días transcurridos desde la última lectura y determina el modo de cadencia.
 */
export function computeCadenceMode(
  lastReadAt: string | null | undefined,
  currentMode: CadenceMode = 'daily',
  now: Date = new Date(),
): { cadenceMode: CadenceMode; daysSinceLastRead: number | null; isGentleReturn: boolean } {
  if (!lastReadAt) {
    return { cadenceMode: currentMode === 'weekly' ? 'weekly' : 'daily', daysSinceLastRead: null, isGentleReturn: false };
  }
  const readMs = Date.parse(lastReadAt);
  if (Number.isNaN(readMs)) {
    return { cadenceMode: currentMode === 'weekly' ? 'weekly' : 'daily', daysSinceLastRead: null, isGentleReturn: false };
  }
  const diffDays = Math.floor((now.getTime() - readMs) / (1000 * 60 * 60 * 24));
  if (diffDays >= GENTLE_RETURN_DAYS) {
    return { cadenceMode: 'gentle_return', daysSinceLastRead: diffDays, isGentleReturn: true };
  }
  return {
    cadenceMode: currentMode === 'weekly' ? 'weekly' : 'daily',
    daysSinceLastRead: Math.max(0, diffDays),
    isGentleReturn: false,
  };
}

/**
 * Purga motivos más antiguos de MOTIF_TTL_DAYS (14 días por defecto).
 */
export function pruneExpiredMotifs(
  motifs: EgmMotifEntry[],
  now: Date = new Date(),
  ttlDays: number = MOTIF_TTL_DAYS,
): EgmMotifEntry[] {
  const cutoffMs = now.getTime() - ttlDays * 24 * 60 * 60 * 1000;
  const seen = new Set<string>();
  const kept: EgmMotifEntry[] = [];

  for (const m of motifs || []) {
    if (!m || !m.key) continue;
    const dMs = Date.parse(m.date || '');
    if (!Number.isNaN(dMs) && dMs < cutoffMs) continue;
    if (seen.has(m.key)) continue;
    seen.add(m.key);
    kept.push(m);
  }
  return kept.slice(0, 24);
}

/**
 * Ensamblador puro de contexto EGM con presupuesto fijo:
 * - Máximo 1 ancla (prioriza pinned_anchor del usuario; si no, fallback opcional de biografias)
 * - ephemeral_note solo si no ha expirado
 * - recent_motifs y muted_motifs usados únicamente como lista negativa de exclusión
 * - En modo gentle_return, omite culpa/resúmenes perdidos
 */
export function buildEgmContext(
  state: Partial<GoldfishState> | null | undefined,
  biografiaAnchor?: EgmAnchor | null,
  now: Date = new Date(),
): EgmPromptContext {
  const safeState = state || {};
  const { cadenceMode, daysSinceLastRead, isGentleReturn } = computeCadenceMode(
    safeState.last_read_at,
    safeState.cadence_mode || 'daily',
    now,
  );

  const validMotifs = pruneExpiredMotifs(safeState.recent_motifs || [], now);
  const mutedKeys = Array.isArray(safeState.muted_motifs) ? safeState.muted_motifs : [];
  const excludedKeySet = new Set<string>([...mutedKeys, ...validMotifs.map((m) => m.key)]);

  const excludedLabelSet = new Set<string>();
  for (const m of validMotifs) {
    if (m.label) excludedLabelSet.add(m.label);
  }

  let ephemeralNote: string | null = null;
  if (safeState.ephemeral_note && safeState.ephemeral_note.trim()) {
    const expMs = safeState.expires_at ? Date.parse(safeState.expires_at) : NaN;
    if (Number.isNaN(expMs) || expMs > now.getTime()) {
      ephemeralNote = safeState.ephemeral_note.trim().slice(0, 240);
    }
  }

  // Presupuesto fijo: máximo 1 ancla
  const activeAnchor: EgmAnchor | null = safeState.pinned_anchor?.title
    ? safeState.pinned_anchor
    : !isGentleReturn && biografiaAnchor?.title
    ? biografiaAnchor
    : null;

  return {
    cadenceMode,
    isGentleReturn,
    daysSinceLastRead,
    excludedMotifLabels: Array.from(excludedLabelSet).slice(0, 8),
    excludedMotifKeys: Array.from(excludedKeySet).slice(0, 20),
    activeAnchor,
    ephemeralNote,
    recentTone: safeState.recent_tone || null,
  };
}

/**
 * Convierte el contexto EGM en un bloque conciso para el prompt de IA del audio diario.
 */
export function buildEgmPromptBlock(ctx: EgmPromptContext | null | undefined): string {
  if (!ctx) return '';
  const lines: string[] = [];

  if (ctx.isGentleReturn) {
    lines.push(
      `- MODO RETORNO AMABLE: la persona retoma tras ${ctx.daysSinceLastRead ?? 'varios'} días. Da una bienvenida fresca y ligera sin mencionar días perdidos, retrasos ni culpa.`,
    );
  }

  if (ctx.excludedMotifLabels.length > 0) {
    lines.push(
      `- ANTI-REPETICIÓN (NO repetir el mismo enfoque ni fraseo de estos motivos recientes): ${ctx.excludedMotifLabels.join(', ')}. Si alguno sigue activo por ser planeta lento, aborda una faceta práctica nueva.`,
    );
  }

  if (ctx.activeAnchor) {
    lines.push(
      `- ANCLA PERSONAL (opcional, 1 mención sutil si aporta valor): "${ctx.activeAnchor.title}" — ${ctx.activeAnchor.content.slice(0, 140)}`,
    );
  }

  if (ctx.ephemeralNote) {
    lines.push(`- NOTA DE ENFOQUE ACTUAL DEL USUARIO: ${ctx.ephemeralNote}`);
  }

  if (lines.length === 0) return '';
  return `\nCONTEXTO DE MEMORIA (EGM):\n${lines.join('\n')}\n`;
}

/**
 * Perfil de referencia para pruebas unitarias o fallback de desarrollo únicamente.
 * Sol 12°28' Virgo, Luna 00°48' Acuario, Mercurio 05°17' Virgo, Venus 15°30' Virgo,
 * Marte 18°10' Cáncer, Júpiter 25°05' Leo, Saturno 16°38' Virgo, Urano 17°38' Escorpio,
 * Neptuno 17°44' Sagitario, Plutón 17°43' Libra.
 */
export const REFERENCE_NATAL_FIXTURE: Array<{ id: CorePlanetId; name: string; longitude: number }> = [
  { id: 'sun', name: 'Sol', longitude: 150 + 12 + 28 / 60 },
  { id: 'moon', name: 'Luna', longitude: 300 + 0 + 48 / 60 },
  { id: 'mercury', name: 'Mercurio', longitude: 150 + 5 + 17 / 60 },
  { id: 'venus', name: 'Venus', longitude: 150 + 15 + 30 / 60 },
  { id: 'mars', name: 'Marte', longitude: 90 + 18 + 10 / 60 },
  { id: 'jupiter', name: 'Júpiter', longitude: 120 + 25 + 5 / 60 },
  { id: 'saturn', name: 'Saturno', longitude: 150 + 16 + 38 / 60 },
  { id: 'uranus', name: 'Urano', longitude: 210 + 17 + 38 / 60 },
  { id: 'neptune', name: 'Neptuno', longitude: 240 + 17 + 44 / 60 },
  { id: 'pluto', name: 'Plutón', longitude: 180 + 17 + 43 / 60 },
];

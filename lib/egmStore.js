import { getSupabase, getBiografiasByUserId } from './db.js';
import {
  buildEgmContext,
  computeCadenceMode,
  pruneExpiredMotifs,
} from '../src/utils/egm.js';

const TABLE = 'goldfish_state';

function isMissingTableError(err) {
  const code = err?.code || '';
  const msg = String(err?.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('Could not find the table')
  );
}

function emptyState(userId) {
  return {
    user_id: userId,
    active_date: null,
    last_delivered_at: null,
    last_read_at: null,
    recent_motifs: [],
    muted_motifs: [],
    pinned_anchor: null,
    recent_tone: null,
    cadence_mode: 'daily',
    ephemeral_note: null,
    expires_at: null,
  };
}

/**
 * Extrae opcionalmente 1 ancla biográfica desde la tabla existente `public.biografias`
 * (sin crear tablas extra).
 */
export async function getLatestBiografiaAnchor(userId) {
  if (!userId) return null;
  try {
    const rows = await getBiografiasByUserId(userId);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const withContent = rows.find(
      (r) => (r.patrones_clave && r.patrones_clave.trim()) || (r.recuerdos && r.recuerdos.trim()),
    );
    if (!withContent) return null;
    const rawText = (withContent.patrones_clave || withContent.recuerdos || '').trim();
    return {
      id: `biografia_${withContent.septenio_num}`,
      title: `Septenio ${withContent.septenio_num}`,
      content: rawText.slice(0, 160),
      source: 'biografia',
      anchorDate: withContent.updated_at || null,
      pinned: false,
    };
  } catch {
    return null;
  }
}

/**
 * Lee `goldfish_state` y opcionalmente adjunta el ancla derivada de `public.biografias`.
 * Degrada limpiamente si la migración `schema_egm_lite.sql` aún no se ha ejecutado.
 */
export async function getGoldfishState(userId) {
  if (!userId) {
    return { state: emptyState(null), biografiaAnchor: null, persisted: false };
  }

  const biografiaAnchor = await getLatestBiografiaAnchor(userId);

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from(TABLE)
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        return { state: emptyState(userId), biografiaAnchor, persisted: false };
      }
      throw error;
    }

    if (!data) {
      return { state: emptyState(userId), biografiaAnchor, persisted: true };
    }

    const normalized = {
      user_id: data.user_id,
      active_date: data.active_date || null,
      last_delivered_at: data.last_delivered_at || null,
      last_read_at: data.last_read_at || null,
      recent_motifs: Array.isArray(data.recent_motifs) ? data.recent_motifs : [],
      muted_motifs: Array.isArray(data.muted_motifs) ? data.muted_motifs : [],
      pinned_anchor: data.pinned_anchor || null,
      recent_tone: data.recent_tone || null,
      cadence_mode: data.cadence_mode || 'daily',
      ephemeral_note: data.ephemeral_note || null,
      expires_at: data.expires_at || null,
      updated_at: data.updated_at || null,
    };

    return { state: normalized, biografiaAnchor, persisted: true };
  } catch (err) {
    console.warn('[EGM Store] getGoldfishState fallback:', err?.message || err);
    return { state: emptyState(userId), biografiaAnchor, persisted: false };
  }
}

/**
 * Construye el contexto EGM listo para el prompt del audio diario o para la UI.
 */
export async function getEgmContextForUser(userId) {
  const { state, biografiaAnchor, persisted } = await getGoldfishState(userId);
  const context = buildEgmContext(state, biografiaAnchor, new Date());
  return { state, biografiaAnchor, context, persisted };
}

/**
 * Hace upsert en `goldfish_state`. Si la tabla aún no existe, retorna `{ persisted: false }`.
 */
export async function upsertGoldfishState(userId, patch) {
  if (!userId) return { state: emptyState(null), persisted: false };

  try {
    const supabase = getSupabase();
    const payload = {
      user_id: userId,
      ...patch,
    };

    const { data, error } = await supabase
      .from(TABLE)
      .upsert(payload, { onConflict: 'user_id' })
      .select()
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        return { state: { ...emptyState(userId), ...patch }, persisted: false };
      }
      throw error;
    }

    return { state: data, persisted: true };
  } catch (err) {
    console.warn('[EGM Store] upsertGoldfishState warning:', err?.message || err);
    return { state: { ...emptyState(userId), ...patch }, persisted: false };
  }
}

/**
 * Registra la entrega diaria (Web Push o Email) y actualiza la lista negativa `recent_motifs`.
 */
export async function recordDailyDelivery(userId, date, newMotifs = []) {
  if (!userId) return;
  try {
    const { state, persisted } = await getGoldfishState(userId);
    if (!persisted) return;

    const merged = pruneExpiredMotifs([...(newMotifs || []), ...(state.recent_motifs || [])]);
    await upsertGoldfishState(userId, {
      active_date: date,
      last_delivered_at: new Date().toISOString(),
      recent_motifs: merged,
    });
  } catch (err) {
    console.warn('[EGM Store] recordDailyDelivery warning:', err?.message || err);
  }
}

/**
 * Registra que el usuario leyó/escuchó su Faro Diario (`last_read_at`).
 */
export async function recordDailyRead(userId) {
  if (!userId) return;
  try {
    const { state, persisted } = await getGoldfishState(userId);
    if (!persisted) return;

    const nowIso = new Date().toISOString();
    const nextCadence = computeCadenceMode(nowIso, state.cadence_mode || 'daily').cadenceMode;

    await upsertGoldfishState(userId, {
      last_read_at: nowIso,
      cadence_mode: nextCadence,
    });
  } catch (err) {
    console.warn('[EGM Store] recordDailyRead warning:', err?.message || err);
  }
}

/**
 * Aplica una acción de control del usuario sobre su memoria ligera EGM:
 * mute_motif | unmute_motif | delete_motif | pin_anchor | clear_anchor | save_note | clear_note
 */
export async function applyEgmUserAction(userId, body = {}) {
  const { state, biografiaAnchor, persisted } = await getGoldfishState(userId);
  const action = String(body.action || '');
  const patch = {};

  if (action === 'mute_motif' && typeof body.key === 'string' && body.key.trim()) {
    const key = body.key.trim().slice(0, 100);
    patch.muted_motifs = Array.from(new Set([...(state.muted_motifs || []), key])).slice(0, 40);
  } else if (action === 'unmute_motif' && typeof body.key === 'string') {
    const key = body.key.trim();
    patch.muted_motifs = (state.muted_motifs || []).filter((k) => k !== key);
  } else if (action === 'delete_motif' && typeof body.key === 'string') {
    const key = body.key.trim();
    patch.recent_motifs = (state.recent_motifs || []).filter((m) => m.key !== key);
    patch.muted_motifs = (state.muted_motifs || []).filter((k) => k !== key);
  } else if (action === 'pin_anchor' && body.anchor && typeof body.anchor.title === 'string') {
    const title = body.anchor.title.trim().slice(0, 80);
    const content = String(body.anchor.content || '').trim().slice(0, 220);
    if (title) {
      patch.pinned_anchor = {
        id: String(body.anchor.id || `anchor_${Date.now()}`).slice(0, 80),
        title,
        content,
        source: body.anchor.source === 'biografia' ? 'biografia' : 'user',
        anchorDate: new Date().toISOString().split('T')[0],
        pinned: true,
      };
    }
  } else if (action === 'clear_anchor') {
    patch.pinned_anchor = null;
  } else if (action === 'save_note') {
    const note = String(body.note || '').trim().slice(0, 240);
    const ttlDays = Math.min(Math.max(Number(body.ttlDays) || 7, 1), 30);
    patch.ephemeral_note = note || null;
    patch.expires_at = note
      ? new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString()
      : null;
  } else if (action === 'clear_note') {
    patch.ephemeral_note = null;
    patch.expires_at = null;
  }

  if (Object.keys(patch).length === 0) {
    return {
      state,
      biografiaAnchor,
      context: buildEgmContext(state, biografiaAnchor, new Date()),
      persisted,
    };
  }

  const nextRes = persisted
    ? await upsertGoldfishState(userId, patch)
    : { state: { ...state, ...patch }, persisted: false };

  return {
    state: nextRes.state,
    biografiaAnchor,
    context: buildEgmContext(nextRes.state, biografiaAnchor, new Date()),
    persisted: nextRes.persisted,
  };
}

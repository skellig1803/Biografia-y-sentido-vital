/**
 * @file aiModelResolver.js
 * @description Selector dinámico de modelos ligeros de Gemini con autodescubrimiento
 * vía `ai.models.list()`, caché en memoria (12 h), exclusión de modelos obsoletos
 * y cooldown automático para modelos que devuelven 404/retirados.
 *
 * Orden de prioridad:
 *   1. Variable de entorno (`GEMINI_MODEL_OVERRIDE` / `GEMINI_TTS_MODEL_OVERRIDE`)
 *   2. Modelos ligeros vigentes descubiertos automáticamente desde la API de Gemini
 *   3. Lista mínima de respaldo vigente (sin modelos deprecados)
 */

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas
const UNAVAILABLE_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 horas
const LIST_TIMEOUT_MS = 2000;

export const DEFAULT_TEXT_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
  'gemini-2.5-flash',
];

export const DEFAULT_TTS_FALLBACK_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
];

const DEPRECATED_PATTERNS = [
  /^gemini-1\./i,
  /^gemini-2\.0/i,
  /^gemini-pro$/i,
  /^gemini-pro-vision$/i,
  /deprecated/i,
  /thinking-exp/i,
  /realtime-exp/i,
];

const NON_TEXT_PATTERNS = [
  /embedding/i,
  /imagen/i,
  /\bimage\b/i,
  /-image/i,
  /\bveo\b/i,
  /\blyria\b/i,
  /genie/i,
  /transcribe/i,
  /translate/i,
  /\blive\b/i,
  /audio/i,
  /robotics/i,
  /computer-use/i,
  /learnlm/i,
  /gemma/i,
  /aqa/i,
];

const cache = {
  fetchedAt: 0,
  textModels: [],
  ttsModels: [],
};

/** @type {Map<string, number>} */
const unavailableUntil = new Map();

function normalizeModelId(rawName) {
  return String(rawName || '')
    .trim()
    .replace(/^models\//i, '');
}

function isDeprecated(id) {
  if (!id) return true;
  return DEPRECATED_PATTERNS.some((re) => re.test(id));
}

function parseVersionScore(id) {
  const match = id.match(/gemini-(\d+(?:\.\d+)?)/i);
  if (match) return parseFloat(match[1]);
  if (id.includes('helium')) return 4.0;
  return 0;
}

function isPreviewModel(id) {
  return /preview|exp/i.test(id);
}

function rankTextModel(id) {
  const lower = id.toLowerCase();
  const version = parseVersionScore(lower);
  const stableBonus = isPreviewModel(lower) ? 0 : 10;
  let tierScore = 0;
  if (lower.includes('flash-lite') || lower.includes('lite')) tierScore = 5;
  else if (lower === 'gemini-helium') tierScore = 4.5;
  else if (lower.includes('helium')) tierScore = 4;
  else if (lower.includes('flash')) tierScore = 3;
  return version * 100 + stableBonus + tierScore;
}

function rankTtsModel(id) {
  const lower = id.toLowerCase();
  const version = parseVersionScore(lower);
  const stableBonus = isPreviewModel(lower) ? 0 : 10;
  const liteBonus = lower.includes('lite') ? 3 : 1;
  return version * 100 + stableBonus + liteBonus;
}

function getCanonicalFamily(id) {
  const lower = id.toLowerCase();
  if (/^gemini-(?:\d+-)?helium$/.test(lower)) return 'helium';
  return lower;
}

function dedupeAndFilter(models) {
  const now = Date.now();
  const seenIds = new Set();
  const seenFamilies = new Set();
  const result = [];
  for (const raw of models) {
    const id = normalizeModelId(raw);
    if (!id || seenIds.has(id) || isDeprecated(id)) continue;
    const blockedUntil = unavailableUntil.get(id);
    if (blockedUntil && blockedUntil > now) continue;
    const family = getCanonicalFamily(id);
    if (seenFamilies.has(family)) continue;
    seenIds.add(id);
    seenFamilies.add(family);
    result.push(id);
  }
  return result;
}

function withTimeout(promise, ms) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`models.list timeout (${ms}ms)`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

async function discoverModelsFromApi(client) {
  if (!client?.models?.list) return false;

  const listTask = (async () => {
    const rawModels = [];
    const response = await client.models.list();
    if (response && typeof response[Symbol.asyncIterator] === 'function') {
      for await (const m of response) {
        rawModels.push(m);
        if (rawModels.length >= 120) break;
      }
    } else if (Array.isArray(response?.models)) {
      rawModels.push(...response.models);
    } else if (Array.isArray(response)) {
      rawModels.push(...response);
    }
    return rawModels;
  })();

  const rawModels = await withTimeout(listTask, LIST_TIMEOUT_MS);
  if (!rawModels.length) return false;

  const textCandidates = [];
  const ttsCandidates = [];

  for (const entry of rawModels) {
    const id = normalizeModelId(entry?.name || entry?.id || '');
    if (!id || !/^gemini-/i.test(id) || isDeprecated(id)) continue;

    const lower = id.toLowerCase();
    const actions = Array.isArray(entry?.supportedGenerationMethods)
      ? entry.supportedGenerationMethods
      : Array.isArray(entry?.supportedActions)
      ? entry.supportedActions
      : null;

    if (lower.includes('tts')) {
      ttsCandidates.push(id);
      continue;
    }

    if (NON_TEXT_PATTERNS.some((re) => re.test(lower))) continue;

    const isLightFamily =
      lower.includes('flash-lite') ||
      lower.includes('lite') ||
      lower.includes('helium') ||
      lower.includes('flash');
    if (!isLightFamily) continue;

    if (actions && actions.length > 0) {
      const supportsGen = actions.some((a) => /generateContent/i.test(String(a)));
      if (!supportsGen) continue;
    }

    textCandidates.push(id);
  }

  textCandidates.sort((a, b) => rankTextModel(b) - rankTextModel(a));
  ttsCandidates.sort((a, b) => rankTtsModel(b) - rankTtsModel(a));

  const uniqueTextCandidates = dedupeAndFilter(textCandidates);
  const uniqueTtsCandidates = dedupeAndFilter(ttsCandidates);

  if (uniqueTextCandidates.length > 0 || uniqueTtsCandidates.length > 0) {
    cache.fetchedAt = Date.now();
    cache.textModels = uniqueTextCandidates.slice(0, 3);
    cache.ttsModels = uniqueTtsCandidates.slice(0, 2);
    console.log('[aiModelResolver] Catálogo actualizado:', {
      text: cache.textModels,
      tts: cache.ttsModels,
    });
    return true;
  }

  return false;
}

async function ensureFreshCache(client) {
  const isFresh = cache.fetchedAt > 0 && Date.now() - cache.fetchedAt < CACHE_TTL_MS;
  if (isFresh || !client) return;
  try {
    await discoverModelsFromApi(client);
  } catch (err) {
    console.warn('[aiModelResolver] No se pudo consultar models.list(), usando respaldo:', err?.message || err);
    // Evitar reintentar en cada llamada durante un fallo temporal de red
    cache.fetchedAt = Date.now() - CACHE_TTL_MS + 10 * 60 * 1000;
  }
}

/**
 * Marca temporalmente un modelo como no disponible (p. ej. 404 / retirado)
 * para evitar latencia repetida en solicitudes siguientes.
 * @param {string} modelName
 */
export function markModelUnavailable(modelName) {
  const id = normalizeModelId(modelName);
  if (!id) return;
  unavailableUntil.set(id, Date.now() + UNAVAILABLE_COOLDOWN_MS);
}

/**
 * Detecta si un error indica que el modelo fue retirado, no existe o no está soportado.
 * @param {unknown} err
 * @returns {boolean}
 */
export function isModelUnavailableError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = Number(err?.status || err?.code || 0);
  if (status === 404) return true;
  return (
    msg.includes('not found') ||
    msg.includes('is not supported') ||
    msg.includes('deprecated') ||
    msg.includes('retired') ||
    msg.includes('no longer available') ||
    msg.includes('does not exist')
  );
}

/**
 * Devuelve la lista priorizada de modelos ligeros de texto de Gemini.
 * @param {any} client - Instancia de GoogleGenAI (opcional).
 * @returns {Promise<string[]>}
 */
export async function resolveGeminiTextModels(client) {
  await ensureFreshCache(client);
  const override = process.env.GEMINI_MODEL_OVERRIDE?.trim() || null;
  const combined = dedupeAndFilter([
    ...(override ? [override] : []),
    ...cache.textModels,
    ...DEFAULT_TEXT_FALLBACK_MODELS,
  ]);
  return combined.length > 0 ? combined : [...DEFAULT_TEXT_FALLBACK_MODELS];
}

/**
 * Devuelve la lista priorizada de modelos ligeros TTS de Gemini.
 * @param {any} client - Instancia de GoogleGenAI (opcional).
 * @returns {Promise<string[]>}
 */
export async function resolveGeminiTtsModels(client) {
  await ensureFreshCache(client);
  const override = process.env.GEMINI_TTS_MODEL_OVERRIDE?.trim() || null;
  const combined = dedupeAndFilter([
    ...(override ? [override] : []),
    ...cache.ttsModels,
    ...DEFAULT_TTS_FALLBACK_MODELS,
  ]);
  return combined.length > 0 ? combined : [...DEFAULT_TTS_FALLBACK_MODELS];
}

/**
 * Devuelve el thinking_level seguro para un modelo en ai.interactions.create().
 * Evita que los modelos con razonamiento consuman todo el presupuesto de salida
 * o devuelvan 400 por usar 'minimal' en modelos que no lo soportan.
 * @param {string} modelName
 * @param {boolean} [preferMinimal=false]
 * @returns {'minimal' | 'low' | undefined}
 */
export function getThinkingLevelForModel(modelName, preferMinimal = false) {
  const lower = normalizeModelId(modelName).toLowerCase();
  if (lower.includes('flash-lite') || (preferMinimal && lower === 'gemini-helium')) {
    return 'minimal';
  }
  if (lower.includes('helium') || lower.startsWith('gemini-4-') || lower.startsWith('gemini-3')) {
    return 'low';
  }
  return undefined;
}

/**
 * Estado actual de caché para diagnóstico.
 */
export function getAiModelResolverStatus() {
  const now = Date.now();
  return {
    cachedAt: cache.fetchedAt ? new Date(cache.fetchedAt).toISOString() : null,
    textModels: [...cache.textModels],
    ttsModels: [...cache.ttsModels],
    temporarilyBlocked: Array.from(unavailableUntil.entries())
      .filter(([, until]) => until > now)
      .map(([model, until]) => ({ model, until: new Date(until).toISOString() })),
  };
}

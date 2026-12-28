/**
 * @file pushSubscriptions.js
 * @description Módulo de acceso a datos para suscripciones Web Push (VAPID)
 * y preferencias de notificación (Web Push, Correo, Telegram) en Supabase.
 */

import { getSupabase } from './db.js';

/**
 * Guarda o actualiza una suscripción Web Push por su endpoint único.
 * @param {Object} params
 * @param {string|null} [params.userId]
 * @param {string|null} [params.email]
 * @param {string} params.endpoint
 * @param {string} params.p256dh
 * @param {string} params.auth
 * @param {string|null} [params.userAgent]
 * @returns {Promise<Object>}
 */
export async function upsertPushSubscription({
  userId = null,
  email = null,
  endpoint,
  p256dh,
  auth,
  userAgent = null,
}) {
  const supabase = getSupabase();

  const payload = {
    user_id: userId || null,
    email: email ? String(email).trim().toLowerCase() : null,
    endpoint: String(endpoint).trim(),
    p256dh: String(p256dh).trim(),
    auth: String(auth).trim(),
    user_agent: userAgent ? String(userAgent).slice(0, 300) : null,
    enabled: true,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('push_subscriptions')
    .upsert(payload, { onConflict: 'endpoint' })
    .select()
    .single();

  if (error) {
    throw new Error(`upsertPushSubscription: ${error.message}`);
  }

  return data;
}

/**
 * Desactiva o elimina una suscripción Web Push por su endpoint.
 * @param {string} endpoint
 * @returns {Promise<boolean>}
 */
export async function removePushSubscription(endpoint) {
  const supabase = getSupabase();
  const cleanEndpoint = String(endpoint || '').trim();
  if (!cleanEndpoint) return false;

  const { error } = await supabase
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', cleanEndpoint);

  if (error) {
    throw new Error(`removePushSubscription: ${error.message}`);
  }

  return true;
}

/**
 * Deshabilita una suscripción expirada (ej. HTTP 404/410 de Push Service).
 * @param {string} endpoint
 * @returns {Promise<void>}
 */
export async function disablePushSubscription(endpoint) {
  const supabase = getSupabase();
  const cleanEndpoint = String(endpoint || '').trim();
  if (!cleanEndpoint) return;

  await supabase
    .from('push_subscriptions')
    .update({ enabled: false, updated_at: new Date().toISOString() })
    .eq('endpoint', cleanEndpoint);
}

/**
 * Obtiene todas las suscripciones Web Push activas de un usuario.
 * @param {string} userId
 * @returns {Promise<Object[]>}
 */
export async function getPushSubscriptionsForUser(userId) {
  const supabase = getSupabase();
  if (!userId) return [];

  const { data, error } = await supabase
    .from('push_subscriptions')
    .select('id, user_id, email, endpoint, p256dh, auth, enabled')
    .eq('user_id', userId)
    .eq('enabled', true);

  if (error) {
    throw new Error(`getPushSubscriptionsForUser: ${error.message}`);
  }

  return data ?? [];
}

/**
 * Obtiene las preferencias de notificación de un usuario.
 * @param {string} userId
 * @returns {Promise<Object|null>}
 */
export async function getUserNotificationPrefs(userId) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('users')
    .select('id, email, notify_web_push, notify_email, notify_telegram, telegram_chat_id')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(`getUserNotificationPrefs: ${error.message}`);
  }

  return data ?? null;
}

/**
 * Actualiza las preferencias de canales de notificación de un usuario.
 * @param {string} userId
 * @param {Object} prefs
 * @returns {Promise<Object>}
 */
export async function updateUserNotificationPrefs(userId, prefs) {
  const supabase = getSupabase();
  const patch = { updated_at: new Date().toISOString() };

  if (typeof prefs.notify_web_push === 'boolean') patch.notify_web_push = prefs.notify_web_push;
  if (typeof prefs.notify_email === 'boolean') patch.notify_email = prefs.notify_email;
  if (typeof prefs.notify_telegram === 'boolean') patch.notify_telegram = prefs.notify_telegram;
  if (prefs.telegram_chat_id !== undefined) {
    const cleanChatId = String(prefs.telegram_chat_id || '').trim();
    patch.telegram_chat_id = cleanChatId || null;
  }

  const { data, error } = await supabase
    .from('users')
    .update(patch)
    .eq('id', userId)
    .select('id, email, notify_web_push, notify_email, notify_telegram, telegram_chat_id')
    .single();

  if (error) {
    throw new Error(`updateUserNotificationPrefs: ${error.message}`);
  }

  return data;
}

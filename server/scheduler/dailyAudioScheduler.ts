/**
 * @file dailyAudioScheduler.ts
 * @description Orquestador del proceso batch de generación de audio diario para todos
 * los suscriptores activos. Diseñado para ejecutarse cada noche (ej. a la 1:00 AM UTC)
 * via cron o trigger externo a través del endpoint `/api/scheduler/run-daily`.
 *
 * Flujo por usuario:
 *  1. Verificar si el audio ya existe y está listo → omitir (skipped).
 *  2. Verificar si ya está en proceso (con guarda contra procesos colgados).
 *  3. Marcar como "generating" para evitar duplicados concurrentes.
 *  4. Calcular tránsitos astronómicos del día.
 *  5. Generar el audio con IA.
 *  6. Subir el buffer de audio al almacenamiento.
 *  7. Persistir el resultado en la caché de audio diario.
 */

import { getActiveSubscribers } from '../../lib/subscriptions.js';
import {
  getDailyAudio,
  markAsGenerating,
  markAsError,
  upsertDailyAudio,
  markDailyAudioDispatched,
} from '../../lib/dailyAudioCache.js';
import { computeDailyTransitsPoint4 } from './dailyTransits.js';
import { generateDailyAudio, isQuotaExhaustedError } from './audioGenerator.js';
import { uploadDailyAudio, getSignedAudioUrl } from './audioStorage.js';
import { sendDailyWebPushForUser } from './webPushSender.js';
import { sendDailyFaroEmail } from './emailSender.js';
import { getEgmContextForUser, recordDailyDelivery } from '../../lib/egmStore.js';
import type { EgmMotifEntry } from '../../src/utils/egm.js';

// ---------------------------------------------------------------------------
// Tipos públicos
// ---------------------------------------------------------------------------

/** Resumen de la ejecución del scheduler para una fecha concreta. */
export interface SchedulerResult {
  /** Fecha procesada en formato YYYY-MM-DD. */
  date: string;
  /** Total de suscriptores activos evaluados. */
  totalUsers: number;
  /** Audios generados exitosamente en esta ejecución. */
  generated: number;
  /** Audios que ya existían y fueron omitidos. */
  skipped: number;
  /** Usuarios con error durante el proceso. */
  failed: number;
  /** Indica si la cuota de tokens se agotó durante el procesamiento. */
  quotaExhausted?: boolean;
  /** Detalle de errores por usuario para diagnóstico. */
  errors: Array<{ userId: string; name: string; error: string }>;
  /** Detalle de despacho por canal para diagnóstico. */
  dispatches?: Array<{
    userId: string;
    name: string;
    webPush: { sent: number; failed: number; reason?: string };
    email: { sent: boolean; skipped?: boolean; provider?: string; reason?: string };
  }>;
}

// ---------------------------------------------------------------------------
// Utilidades internas
// ---------------------------------------------------------------------------

/** Umbral en milisegundos para considerar un proceso de generación como colgado (10 minutos). */
const STALE_GENERATING_THRESHOLD_MS = 10 * 60 * 1000;

/**
 * Procesa una lista de ítems con límite de concurrencia usando un patrón de semáforo.
 * @param items   - Lista de ítems a procesar.
 * @param limit   - Máximo de promesas activas simultáneamente.
 * @param fn      - Función asíncrona a aplicar sobre cada ítem.
 */
async function processWithConcurrency<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const executing: Promise<void>[] = [];

  for (const item of items) {
    const p = fn(item).finally(() => {
      executing.splice(executing.indexOf(p), 1);
    });
    executing.push(p);

    if (executing.length >= limit) {
      await Promise.race(executing);
    }
  }

  await Promise.all(executing);
}

// ---------------------------------------------------------------------------
// Función principal exportada
// ---------------------------------------------------------------------------

/**
 * Ejecuta la generación de audio diario para todos los suscriptores activos.
 *
 * @param targetDate - Fecha objetivo en formato YYYY-MM-DD.
 *                     Si se omite, se usa la fecha actual en UTC.
 * @returns Resumen de la ejecución con contadores y lista de errores.
 */
export async function runDailyAudioGeneration(
  targetDate?: string,
): Promise<SchedulerResult> {
  // Fecha objetivo: parámetro recibido o hoy en UTC
  const date: string = targetDate ?? new Date().toISOString().split('T')[0];

  console.log(`[Scheduler] Iniciando generación de audio diario para la fecha: ${date}`);

  const result: SchedulerResult = {
    date,
    totalUsers: 0,
    generated: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    dispatches: [],
  };

  // Obtener todos los suscriptores activos
  const subscribers = await getActiveSubscribers();
  result.totalUsers = subscribers.length;

  console.log(`[Scheduler] Procesando ${subscribers.length} suscriptores activos.`);

  // Flag de cortocircuito si se agota la cuota semanal/diaria de tokens
  let quotaExhausted = false;

  /**
   * Lógica de procesamiento de un único usuario.
   * El bloque completo está encapsulado para que los errores queden contenidos
   * y no interrumpan el procesamiento del resto de usuarios.
   */
  async function processUser(user: any): Promise<void> {
    const userId: string = user.id;
    const userName: string = user.nombre || user.name || user.email || userId;

    // Si los tokens ya se agotaron en esta ejecución, omitir el resto para no saturar
    if (quotaExhausted) {
      console.warn(
        `[Scheduler] Cuota de tokens agotada; posponiendo usuario ${userName} hasta recarga semanal.`,
      );
      result.skipped++;
      return;
    }

    try {
      const appBaseUrl = (process.env.APP_URL || 'https://www.farobiografico.com').replace(/\/+$/, '');
      const faroTodayUrl = `${appBaseUrl}/?tab=transits&date=${encodeURIComponent(date)}`;

      // 1. Verificar si el audio ya está listo y si ya fue despachado hoy (idempotencia)
      const existing = await getDailyAudio(userId, date);

      let textoGenerado = existing?.texto_generado || '';
      let audioUrl = existing?.audio_url || '';
      let generatedNow = false;

      if (existing?.status === 'ready') {
        if (existing.dispatched_at) {
          console.log(`[Scheduler] Faro Diario ya generado y despachado para ${userName} (${userId}). Omitiendo.`);
          result.skipped++;
          return;
        }
        console.log(`[Scheduler] Audio ya listo pero pendiente de despacho para ${userName}. Enviando canales...`);
      } else {
        // 2. Verificar si está en proceso (pero sin quedar colgado más de 10 min)
        if (existing?.status === 'generating') {
          const generatedAt: Date | null = existing.generated_at
            ? new Date(existing.generated_at)
            : null;
          const isStale =
            !generatedAt ||
            Date.now() - generatedAt.getTime() > STALE_GENERATING_THRESHOLD_MS;

          if (!isStale) {
            console.log(
              `[Scheduler] Generación en curso (no colgada) para ${userName}. Omitiendo.`,
            );
            result.skipped++;
            return;
          }

          console.warn(
            `[Scheduler] Generación colgada detectada para ${userName}. Reintentando.`,
          );
        }

        // 3. Marcar como "generating" para evitar ejecuciones concurrentes
        await markAsGenerating(userId, date);

        // 4. Calcular los tránsitos astronómicos del día y cargar contexto EGM ligero
        const [transitResult, egmBundle] = await Promise.all([
          computeDailyTransitsPoint4(user, new Date(date)),
          getEgmContextForUser(userId),
        ]);

        // Guardar motivos del día para la lista negativa anti-repetición
        const todayMotifs: EgmMotifEntry[] = [
          ...(transitResult.aspectosConflictivos || []).slice(0, 2),
          ...(transitResult.aspectosBeneficos || []).slice(0, 2),
        ].map((a) => ({
          key: `${a.planetaTransitante}_${a.tipo}_${a.planetaNatal}`
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, '_'),
          label: `${a.planetaTransitante} ${a.tipo} ${a.planetaNatal}`,
          date,
        }));
        (user as any).__todayMotifs = todayMotifs;

        // 5. Generar el audio con IA usando presupuesto fijo EGM
        const generated = await generateDailyAudio(user, transitResult, egmBundle.context);
        textoGenerado = generated.textoGenerado;

        // 6. Subir el audio al almacenamiento (Supabase Storage)
        audioUrl = await uploadDailyAudio(userId, date, generated.audioBuffer);

        // 7. Persistir el resultado como "ready" en la caché de audio diario
        await upsertDailyAudio({
          userId,
          fecha: date,
          status: 'ready',
          audioUrl,
          textoGenerado,
          transitosJson: transitResult,
          audioDurationSeconds: 0,
        });
        generatedNow = true;
      }

      // 8. Despacho multicanal desacoplado: Web Push (principal) + Correo (respaldo)
      const deliveryUrl = (await getSignedAudioUrl(userId, date)) || audioUrl || faroTodayUrl;
      const summaryText = textoGenerado || `Tu lectura de tránsitos para hoy (${date}) ya está disponible.`;

      const [webPushRes, emailRes] = await Promise.all([
        user.notify_web_push !== false
          ? sendDailyWebPushForUser({
              userId,
              userName,
              fecha: date,
              summaryText,
              targetUrl: faroTodayUrl,
            })
          : Promise.resolve({ sent: 0, failed: 0, skipped: true, reason: 'Desactivado por el usuario.' }),
        user.notify_email !== false
          ? sendDailyFaroEmail({
              toEmail: user.email,
              userName,
              fecha: date,
              summaryText,
              appLink: faroTodayUrl,
              audioUrl: deliveryUrl,
            })
          : Promise.resolve({ sent: false, skipped: true, reason: 'Desactivado por el usuario.' }),
      ]);

      const anyDelivered = webPushRes.sent > 0 || emailRes.sent;

      if (anyDelivered) {
        await markDailyAudioDispatched(userId, date, {
          webPush: webPushRes,
          email: emailRes,
        });
        await recordDailyDelivery(userId, date, (user as any).__todayMotifs || []);
      }

      console.log(
        `[Scheduler] ✓ Faro Diario procesado para ${userName} (${userId}) — ` +
          `Push:${webPushRes.sent}, Email:${emailRes.sent}${emailRes.reason ? ` (${emailRes.reason})` : ''}.`,
      );
      result.dispatches?.push({
        userId,
        name: userName,
        webPush: {
          sent: webPushRes.sent,
          failed: webPushRes.failed,
          ...(webPushRes.reason ? { reason: webPushRes.reason } : {}),
        },
        email: {
          sent: emailRes.sent,
          ...(emailRes.skipped ? { skipped: true } : {}),
          ...('provider' in emailRes && emailRes.provider ? { provider: emailRes.provider } : {}),
          ...(emailRes.reason ? { reason: emailRes.reason } : {}),
        },
      });
      if (generatedNow || anyDelivered) {
        result.generated++;
      } else {
        result.skipped++;
      }
    } catch (err: any) {
      const errorMessage: string = err?.message || String(err);
      console.error(
        `[Scheduler] ✗ Error procesando a ${userName} (${userId}):`,
        errorMessage,
      );

      if (isQuotaExhaustedError(err)) {
        quotaExhausted = true;
        result.quotaExhausted = true;
        console.warn(
          `[Scheduler] ⚠️ Agotamiento de tokens detectado. Pausando cola. Se reanudará al recargarse.`,
        );
      }

      // Marcar el registro como fallido para diagnóstico y reintento automático tras recarga
      await markAsError(userId, date, errorMessage).catch(() => {});

      result.failed++;
      result.errors.push({ userId, name: userName, error: errorMessage });
    }
  }

  // Procesar todos los suscriptores con concurrencia máxima de 3
  await processWithConcurrency(subscribers, 3, processUser);

  console.log(
    `[Scheduler] Proceso finalizado. Generados: ${result.generated}, ` +
      `Omitidos: ${result.skipped}, Fallidos: ${result.failed}, ` +
      `CuotaAgotada: ${result.quotaExhausted ? 'SÍ (esperando recarga)' : 'NO'}.`,
  );

  return result;
}

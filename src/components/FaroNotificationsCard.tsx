import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  Mail,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  isWebPushSupported,
  isIosNonStandalone,
  getExistingPushSubscription,
  subscribeToFaroWebPush,
  unsubscribeFromFaroWebPush,
  sendTestFaroWebPush,
} from '../utils/webPush';
import { getProfileToken } from '../utils/creditManager';

export const FaroNotificationsCard: React.FC = () => {
  const [supported] = useState(() => isWebPushSupported());
  const [iosNeedsInstall] = useState(() => isIosNonStandalone());
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [loadingPush, setLoadingPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [hasProfile] = useState(() => Boolean(getProfileToken()));
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);

  useEffect(() => {
    let active = true;
    getExistingPushSubscription()
      .then((sub) => {
        if (active) setIsSubscribed(Boolean(sub));
      })
      .catch(() => {});

    const token = getProfileToken();
    if (token) {
      fetch('/api/notifications/preferences', {
        headers: { 'x-profile-token': token },
      })
        .then((r) => r.json())
        .then((data) => {
          if (active && data?.success && data?.preferences) {
            setNotifyEmail(data.preferences.notify_email !== false);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, []);

  const handleTogglePush = async () => {
    setStatusMsg(null);
    setLoadingPush(true);
    try {
      if (isSubscribed) {
        await unsubscribeFromFaroWebPush();
        setIsSubscribed(false);
        setStatusMsg({
          type: 'ok',
          text: 'Notificaciones pausadas en este dispositivo. Puedes reactivarlas cuando desees.',
        });
      } else {
        await subscribeToFaroWebPush();
        setIsSubscribed(true);
        setStatusMsg({
          type: 'ok',
          text: 'Notificaciones activadas. Recibirás tu Faro Diario cada mañana directamente en tu navegador.',
        });
      }
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'No se pudo actualizar el estado de las notificaciones.',
      });
    } finally {
      setLoadingPush(false);
    }
  };

  const handleTestPush = async () => {
    setStatusMsg(null);
    setTestingPush(true);
    try {
      await sendTestFaroWebPush();
      setStatusMsg({
        type: 'ok',
        text: 'Notificación de prueba enviada. Haz clic sobre ella para abrir tus tránsitos del día.',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'Error enviando la notificación de prueba.',
      });
    } finally {
      setTestingPush(false);
    }
  };

  const handleSavePreferences = async () => {
    const token = getProfileToken();
    if (!token) return;
    setSavingPrefs(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/notifications/preferences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-profile-token': token,
        },
        body: JSON.stringify({
          notify_email: notifyEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudieron guardar las preferencias.');
      }
      setStatusMsg({
        type: 'ok',
        text: 'Preferencia de respaldo por correo guardada.',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'Error guardando preferencias.',
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleTestEmail = async () => {
    const token = getProfileToken();
    if (!token) return;
    setTestingEmail(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/notifications/test-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-profile-token': token,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudo enviar el correo de prueba.');
      }
      setStatusMsg({
        type: 'ok',
        text: `Correo de prueba enviado a ${data.to} vía ${data.provider || 'proveedor de correo'}. Revisa tu bandeja o spam.`,
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'Error enviando el correo de prueba.',
      });
    } finally {
      setTestingEmail(false);
    }
  };

  return (
    <div className="bg-stone-950/70 border border-stone-800 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-400" />
            <h4 className="font-serif font-bold text-sm sm:text-base text-stone-100">
              Entrega Directa de Faro Diario
            </h4>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Web Push + Correo
            </span>
          </div>
          <p className="text-xs text-stone-400 leading-relaxed max-w-2xl">
            <strong>Qué se envía:</strong> tu síntesis matutina de tránsitos con acceso directo al audio y lectura del día.{' '}
            <strong>Horario:</strong> cada mañana a las <strong>05:00 AM (ECT / 10:00 UTC)</strong>.{' '}
            <strong>Cómo pausarlo:</strong> pulsa el botón de pausa en este panel en cualquier momento.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {supported && !iosNeedsInstall && (
            <button
              type="button"
              onClick={handleTogglePush}
              disabled={loadingPush}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 ${
                isSubscribed
                  ? 'bg-stone-800 hover:bg-stone-700 text-stone-200 border border-stone-700'
                  : 'bg-amber-500 hover:bg-amber-400 text-stone-950 shadow-md shadow-amber-950/40'
              }`}
            >
              {loadingPush ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isSubscribed ? (
                <BellOff className="w-3.5 h-3.5 text-stone-400" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span>{isSubscribed ? 'Pausar Push en este navegador' : 'Activar Push en este navegador'}</span>
            </button>
          )}

          {isSubscribed && (
            <button
              type="button"
              onClick={handleTestPush}
              disabled={testingPush}
              className="px-3.5 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 border border-amber-500/30 text-amber-300 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60"
            >
              {testingPush ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>Probar notificación</span>
            </button>
          )}
        </div>
      </div>

      {iosNeedsInstall && (
        <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
          <strong>En iPhone / iPad (iOS Safari):</strong> para activar notificaciones push, toca el botón <em>Compartir</em> y selecciona <strong>«Añadir a pantalla de inicio»</strong>; luego abre la app desde tu pantalla de inicio.
        </div>
      )}

      {!supported && !iosNeedsInstall && (
        <div className="p-3 rounded-lg bg-stone-900 border border-stone-800 text-xs text-stone-400">
          Este navegador no soporta Web Push. Mantendremos tu respaldo diario por correo electrónico.
        </div>
      )}

      {hasProfile && (
        <div className="pt-3 border-t border-stone-800/80 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 text-xs">
          <label className="flex items-center gap-2.5 bg-stone-900/80 border border-stone-800 rounded-lg px-3 py-2.5 cursor-pointer flex-1">
            <input
              type="checkbox"
              checked={notifyEmail}
              onChange={(e) => setNotifyEmail(e.target.checked)}
              className="accent-amber-500 rounded"
            />
            <Mail className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="text-stone-200">Respaldo diario por correo electrónico</span>
          </label>

          <button
            type="button"
            onClick={handleSavePreferences}
            disabled={savingPrefs}
            className="px-4 py-2.5 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-700 text-stone-200 font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
          >
            {savingPrefs && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Guardar preferencia</span>
          </button>

          <button
            type="button"
            onClick={handleTestEmail}
            disabled={testingEmail}
            className="px-4 py-2.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-amber-500/30 text-amber-300 font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
          >
            {testingEmail ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Mail className="w-3.5 h-3.5" />
            )}
            <span>Probar correo</span>
          </button>
        </div>
      )}

      {statusMsg && (
        <div
          className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
            statusMsg.type === 'ok'
              ? 'bg-emerald-950/40 border border-emerald-500/30 text-emerald-300'
              : 'bg-rose-950/40 border border-rose-500/30 text-rose-300'
          }`}
        >
          {statusMsg.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}
    </div>
  );
};

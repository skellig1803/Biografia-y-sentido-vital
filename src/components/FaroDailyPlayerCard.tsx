import React, { useCallback, useEffect, useState } from 'react';
import { Headphones, RefreshCw, ExternalLink, Sparkles, Lock } from 'lucide-react';
import { getProfileToken } from '../utils/creditManager';

interface DailyAudioState {
  loading: boolean;
  available: boolean;
  needsProfile: boolean;
  needsSubscription: boolean;
  fecha: string;
  audioUrl: string | null;
  textoGenerado: string | null;
  error: string | null;
}

function getTargetDateFromUrl(): string {
  if (typeof window === 'undefined') return new Date().toISOString().split('T')[0];
  const dateParam = new URLSearchParams(window.location.search).get('date');
  if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) return dateParam;
  return new Date().toISOString().split('T')[0];
}

export const FaroDailyPlayerCard: React.FC = () => {
  const [targetDate] = useState<string>(() => getTargetDateFromUrl());
  const [state, setState] = useState<DailyAudioState>({
    loading: true,
    available: false,
    needsProfile: false,
    needsSubscription: false,
    fecha: targetDate,
    audioUrl: null,
    textoGenerado: null,
    error: null,
  });

  const loadDailyAudio = useCallback(async () => {
    const token = getProfileToken();
    if (!token) {
      setState((prev) => ({
        ...prev,
        loading: false,
        needsProfile: true,
        available: false,
      }));
      return;
    }

    setState((prev) => ({ ...prev, loading: true, error: null, needsProfile: false }));

    try {
      const res = await fetch(`/api/user/daily-audio?date=${encodeURIComponent(targetDate)}`, {
        headers: { 'x-profile-token': token },
      });

      if (res.status === 401) {
        setState((prev) => ({ ...prev, loading: false, needsProfile: true, available: false }));
        return;
      }
      if (res.status === 403) {
        setState((prev) => ({ ...prev, loading: false, needsSubscription: true, available: false }));
        return;
      }

      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudo cargar tu Faro Diario.');
      }

      setState({
        loading: false,
        available: Boolean(data.available),
        needsProfile: false,
        needsSubscription: false,
        fecha: data.fecha || targetDate,
        audioUrl: data.audioUrl || null,
        textoGenerado: data.textoGenerado || null,
        error: null,
      });
    } catch (err: any) {
      setState((prev) => ({
        ...prev,
        loading: false,
        error: err?.message || 'Error cargando tu audio diario.',
      }));
    }
  }, [targetDate]);

  useEffect(() => {
    loadDailyAudio();
  }, [loadDailyAudio]);

  if (state.needsSubscription) {
    return null;
  }

  return (
    <div className="bg-stone-950/90 border border-amber-500/30 rounded-xl p-4 sm:p-5 space-y-3 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Headphones className="w-4 h-4 text-amber-400" />
          <h4 className="font-serif font-bold text-sm sm:text-base text-stone-100">
            Tu Audio y Síntesis de Hoy ({state.fecha})
          </h4>
        </div>

        <button
          type="button"
          onClick={loadDailyAudio}
          disabled={state.loading}
          className="px-2.5 py-1 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-[11px] text-stone-300 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${state.loading ? 'animate-spin' : ''}`} />
          <span>Actualizar</span>
        </button>
      </div>

      {state.loading && (
        <p className="text-xs text-stone-400">Cargando tu cápsula de audio de hoy...</p>
      )}

      {!state.loading && state.needsProfile && (
        <div className="p-3 rounded-lg bg-stone-900/80 border border-stone-800 text-xs text-stone-300 flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Vincula o recupera tu sesión desde el botón <strong>«Mi Perfil»</strong> (arriba a la derecha) para reproducir aquí tu audio diario y leer tu síntesis completa.
          </span>
        </div>
      )}

      {!state.loading && state.error && (
        <p className="text-xs text-rose-300">{state.error}</p>
      )}

      {!state.loading && !state.needsProfile && !state.error && !state.available && (
        <p className="text-xs text-stone-400">
          El audio para <strong>{state.fecha}</strong> aún no está disponible en caché. Se genera automáticamente cada mañana a las 05:00 AM (ECT).
        </p>
      )}

      {!state.loading && state.available && (
        <div className="space-y-3">
          {state.audioUrl && (
            <div className="p-3 rounded-lg bg-stone-900 border border-stone-800 space-y-2">
              <audio
                controls
                preload="metadata"
                src={state.audioUrl}
                className="w-full h-10"
              >
                Tu navegador no soporta reproducción de audio HTML5.
              </audio>
              <div className="flex justify-end">
                <a
                  href={state.audioUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] text-amber-300 hover:text-amber-200 flex items-center gap-1"
                >
                  <span>Abrir o descargar audio (.wav)</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )}

          {state.textoGenerado && (
            <div className="p-3.5 rounded-lg bg-stone-900/60 border border-stone-800/80 space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                Síntesis Completa del Día
              </span>
              <p className="text-xs sm:text-sm text-stone-200 leading-relaxed whitespace-pre-line">
                {state.textoGenerado}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

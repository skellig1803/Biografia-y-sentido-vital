import React, { useState, useEffect } from 'react';
import { BirthData } from '../types';
import {
  getCreditBalance,
  getProfileToken,
  setCreditBalanceFromServer,
  setProfileToken,
} from '../utils/creditManager';
import {
  X,
  Sparkles,
  Headphones,
  Check,
  AlertCircle,
  ExternalLink,
  ShieldCheck,
  Volume2,
  Loader2,
  Calendar,
  Clock,
  MapPin,
  User,
  Mail,
  Phone,
} from 'lucide-react';

interface SubscriptionConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentBirthData: BirthData;
  onApplyBirthData?: (data: BirthData) => void;
  checkoutUrl?: string | null;
  initialProvider?: 'paypal' | 'payphone';
}

export const SubscriptionConfirmModal: React.FC<SubscriptionConfirmModalProps> = ({
  isOpen,
  onClose,
  currentBirthData,
  onApplyBirthData,
  checkoutUrl,
  initialProvider = 'paypal',
}) => {
  const isDefaultDemo = currentBirthData.name === 'Rudolf Steiner';

  const [selectedProvider, setSelectedProvider] = useState<'paypal' | 'payphone'>(initialProvider);
  const [name, setName] = useState(isDefaultDemo ? '' : currentBirthData.name);
  const [birthDate, setBirthDate] = useState(isDefaultDemo ? '' : currentBirthData.birthDate);
  const [birthTime, setBirthTime] = useState(isDefaultDemo ? '12:00' : currentBirthData.birthTime);
  const [placeName, setPlaceName] = useState(isDefaultDemo ? '' : currentBirthData.placeName);
  const [latitude, setLatitude] = useState<number>(currentBirthData.latitude);
  const [longitude, setLongitude] = useState<number>(currentBirthData.longitude);
  const [email, setEmail] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isStartingTrial, setIsStartingTrial] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [paypalSubUrl, setPaypalSubUrl] = useState<string | null>(null);
  const [payphoneSubUrl, setPayphoneSubUrl] = useState<string | null>(null);
  const [payphoneMode, setPayphoneMode] = useState<'auto' | 'manual'>('manual');
  const [pendingExternalCheckoutUrl, setPendingExternalCheckoutUrl] = useState<string | null>(null);

  // Audio preview state
  const [isGeneratingTestAudio, setIsGeneratingTestAudio] = useState(false);
  const [testAudioUrl, setTestAudioUrl] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedProvider(initialProvider || 'paypal');
      if (currentBirthData.name === 'Rudolf Steiner') {
        setName('');
        setBirthDate('');
        setBirthTime('12:00');
        setPlaceName('');
      } else {
        setName(currentBirthData.name);
        setBirthDate(currentBirthData.birthDate);
        setBirthTime(currentBirthData.birthTime);
        setPlaceName(currentBirthData.placeName);
        setLatitude(currentBirthData.latitude);
        setLongitude(currentBirthData.longitude);
      }
      setStatusMsg(null);
      setTestAudioUrl(null);
      setPendingExternalCheckoutUrl(null);

      fetch('/api/billing/config')
        .then((r) => (r.ok ? r.json() : null))
        .then((cfg) => {
          if (cfg?.payphoneMode === 'auto' || cfg?.hasLivePayphone) {
            setPayphoneMode('auto');
          } else {
            setPayphoneMode('manual');
          }
          const faro = cfg?.services?.find((s: any) => s.id === 'service_faro_diario');
          if (faro) {
            setPaypalSubUrl(faro.paypalCheckoutUrl || null);
            setPayphoneSubUrl(faro.payphoneCheckoutUrl || null);
          }
        })
        .catch(() => {});
    }
  }, [isOpen, currentBirthData, initialProvider]);

  if (!isOpen) return null;

  const handleTestAudio = async () => {
    if (!name.trim() || !birthDate) {
      setStatusMsg({
        type: 'error',
        text: 'Por favor ingresa al menos tu nombre y fecha de nacimiento para generar el audio de prueba.',
      });
      return;
    }

    setIsGeneratingTestAudio(true);
    setStatusMsg(null);

    try {
      const res = await fetch('/api/scheduler/test-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: name.trim(),
          fecha_nacimiento: birthDate,
          hora_nacimiento: birthTime || '12:00',
          lugar_nacimiento: placeName || 'Desconocido',
          latitude: latitude || 0,
          longitude: longitude || 0,
          timezone: currentBirthData.ianaTimeZone || 'America/Bogota',
        }),
      });

      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`Respuesta inválida del servidor (HTTP ${res.status}).`);
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || `No se pudo generar el audio de prueba (HTTP ${res.status}).`);
      }

      setTestAudioUrl(data.audioDataUrl);
      setStatusMsg({
        type: 'success',
        text: '¡Audio de prueba generado exitosamente con el cielo de hoy!',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: `Error al probar audio: ${err.message}`,
      });
    } finally {
      setIsGeneratingTestAudio(false);
    }
  };

  const handleStartFiveDayTrial = async () => {
    if (!name.trim()) {
      setStatusMsg({ type: 'error', text: 'Por favor ingresa tu nombre completo.' });
      return;
    }
    if (!birthDate) {
      setStatusMsg({ type: 'error', text: 'Por favor ingresa tu fecha de nacimiento.' });
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setStatusMsg({
        type: 'error',
        text: 'Por favor ingresa un correo electrónico válido para activar tus 5 días gratis.',
      });
      return;
    }

    setIsStartingTrial(true);
    setStatusMsg(null);
    try {
      const existingToken = getProfileToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (existingToken) {
        headers['Authorization'] = `Bearer ${existingToken}`;
      }

      const res = await fetch('/api/user/start-trial', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          nombre: name.trim(),
          fecha_nacimiento: birthDate,
          hora_nacimiento: birthTime || '12:00',
          lugar_nacimiento: placeName || 'Desconocido',
          latitude: latitude || 0,
          longitude: longitude || 0,
          timezone: currentBirthData.ianaTimeZone || 'America/Guayaquil',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.profileToken) {
        setProfileToken(data.profileToken);
      }
      if (data?.user && typeof data.user.credits === 'number') {
        setCreditBalanceFromServer(data.user.credits);
      }
      if (!res.ok || !data?.success) {
        setStatusMsg({
          type: 'error',
          text: data?.error || 'No se pudo activar la prueba gratuita de 5 días.',
        });
        return;
      }

      if (onApplyBirthData) {
        onApplyBirthData({
          name: name.trim(),
          birthDate,
          birthTime: birthTime || '12:00',
          placeName: placeName || 'Desconocido',
          latitude: latitude || 0,
          longitude: longitude || 0,
          timezoneOffset: currentBirthData.timezoneOffset || 0,
          ianaTimeZone: currentBirthData.ianaTimeZone || 'America/Guayaquil',
          nodeType: currentBirthData.nodeType || 'mean',
        });
      }

      setStatusMsg({
        type: 'success',
        text: data.message || '¡Prueba gratuita de 5 días activada! Ya puedes usar Faro Diario.',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: `Error al activar la prueba de 5 días: ${err.message}`,
      });
    } finally {
      setIsStartingTrial(false);
    }
  };

  const handleSaveAndProceed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setStatusMsg({ type: 'error', text: 'Por favor ingresa tu nombre completo.' });
      return;
    }
    if (!birthDate) {
      setStatusMsg({ type: 'error', text: 'Por favor ingresa tu fecha de nacimiento.' });
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setStatusMsg({
        type: 'error',
        text: 'Por favor ingresa un correo electrónico válido.',
      });
      return;
    }

    setIsSaving(true);
    setStatusMsg(null);

    try {
      const payload = {
        email: email.trim().toLowerCase(),
        nombre: name.trim(),
        fecha_nacimiento: birthDate,
        hora_nacimiento: birthTime || '12:00',
        lugar_nacimiento: placeName || 'Desconocido',
        latitude: latitude || 0,
        longitude: longitude || 0,
        timezone: currentBirthData.ianaTimeZone || 'America/Bogota',
        clientCredits: getCreditBalance(),
      };

      const existingToken = getProfileToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (existingToken) {
        headers['Authorization'] = `Bearer ${existingToken}`;
      }

      const res = await fetch('/api/user/profile', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`Respuesta inválida del servidor (HTTP ${res.status}).`);
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Error al guardar perfil en el servidor (HTTP ${res.status}).`);
      }

      if (data.profileToken) {
        setProfileToken(data.profileToken);
      }
      if (data.user && typeof data.user.credits === 'number') {
        setCreditBalanceFromServer(data.user.credits);
      }

      // Update in local client state too
      if (onApplyBirthData) {
        onApplyBirthData({
          name: name.trim(),
          birthDate,
          birthTime: birthTime || '12:00',
          placeName: placeName || 'Desconocido',
          latitude: latitude || 0,
          longitude: longitude || 0,
          timezoneOffset: currentBirthData.timezoneOffset || 0,
          ianaTimeZone: currentBirthData.ianaTimeZone || 'America/Bogota',
          nodeType: currentBirthData.nodeType || 'mean',
        });
      }

      const redirectOrShowCheckoutLink = (url: string) => {
        try {
          if (typeof window !== 'undefined' && window.self === window.top) {
            window.location.assign(url);
            return;
          }
        } catch {
          // Cross-origin iframe
        }
        setPendingExternalCheckoutUrl(url);
        setStatusMsg({
          type: 'success',
          text: '¡Ficha guardada en Supabase! Haz clic en el botón verde de abajo para abrir la pasarela de pago.',
        });
      };

      // Redirect to selected payment gateway
      if (selectedProvider === 'payphone') {
        const directPayphone = payphoneSubUrl || (checkoutUrl && checkoutUrl.includes('payphone') ? checkoutUrl : null);
        if (directPayphone) {
          redirectOrShowCheckoutLink(directPayphone);
          return;
        }

        if (payphoneMode === 'auto') {
          try {
            const payphoneRes = await fetch('/api/payphone/create-payment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                serviceId: 'service_faro_diario',
                email: email.trim().toLowerCase(),
                name: name.trim(),
              }),
            });
            const payphoneData = await payphoneRes.json();
            if (payphoneData.success && payphoneData.payUrl) {
              redirectOrShowCheckoutLink(payphoneData.payUrl);
              return;
            }
          } catch (e) {
            console.warn('Payphone create-payment error:', e);
          }
        }

        // Flujo manual Payphone: guardar datos en Supabase y coordinar enlace por correo
        const manualRes = await fetch('/api/payphone/request-manual', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            serviceId: 'service_faro_diario',
            email: email.trim().toLowerCase(),
            nombre: name.trim(),
            fecha_nacimiento: birthDate,
            hora_nacimiento: birthTime || '12:00',
            lugar_nacimiento: placeName || 'Ecuador',
            latitude: latitude || 0,
            longitude: longitude || 0,
            timezone: currentBirthData.ianaTimeZone || 'America/Guayaquil',
          }),
        });
        const manualData = await manualRes.json();
        if (!manualRes.ok || !manualData.success) {
          throw new Error(manualData?.error || 'No se pudo registrar la solicitud de Payphone.');
        }

        setStatusMsg({
          type: 'success',
          text: '¡Tus datos quedaron guardados! Escríbenos a joseluis@farobiografico.com para recibir tu enlace de cobro Payphone ($7.99 USD).',
        });
        return;
      }

      const targetPayPalUrl =
        paypalSubUrl || (checkoutUrl && checkoutUrl.includes('paypal.com') ? checkoutUrl : null);

      if (!targetPayPalUrl) {
        setStatusMsg({
          type: 'error',
          text: 'Tu ficha se guardó en Supabase, pero falta configurar PAYPAL_CHECKOUT_URL_FARO_DIARIO en las variables de entorno de Vercel.',
        });
        return;
      }

      redirectOrShowCheckoutLink(targetPayPalUrl);
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: `Error al vincular tus datos: ${err.message}`,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in overflow-y-auto">
      <div className="relative w-full max-w-xl bg-stone-900 border border-amber-500/30 rounded-2xl shadow-2xl overflow-hidden my-6 flex flex-col">
        {/* Header */}
        <div className="bg-gradient-to-r from-stone-950 via-stone-900 to-amber-950/40 p-5 border-b border-stone-800 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300">
              <Headphones className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider block">
                Faro Diario • 5 Días Gratis (sin tarjeta), luego $7.99 USD/mes
              </span>
              <h3 className="font-serif text-lg font-bold text-stone-100">
                Confirmación de Ficha Natal y Acceso
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-100 hover:bg-stone-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Form */}
        <form onSubmit={handleSaveAndProceed} className="p-6 space-y-4">
          {/* Default Steiner Demo Warning Banner */}
          {isDefaultDemo ? (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <strong>Aún no has configurado tus datos personales.</strong>
                <p className="text-[11px] text-stone-300 mt-0.5">
                  La pantalla tenía cargada la carta de ejemplo de Rudolf Steiner. Ingresa tus datos reales para que el audio diario corresponda a tu mapa biográfico.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-stone-950 border border-stone-800 text-xs text-stone-300 flex items-start gap-2.5">
              <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <span>
                  Confirmando datos natales para <strong>{name || currentBirthData.name}</strong>. Puedes corregir cualquier dato antes de proceder al pago.
                </span>
              </div>
            </div>
          )}

          {/* Form Fields Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Pasarela de pago para la suscripción */}
            <div className="sm:col-span-2 p-3 bg-stone-950 rounded-xl border border-stone-800 space-y-2">
                  <label className="block text-xs font-semibold text-stone-200">
                Prueba 5 días gratis sin tarjeta o elige cómo pagar ($7.99/mes):
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedProvider('paypal')}
                  className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                    selectedProvider === 'paypal'
                      ? 'bg-amber-500/15 border-amber-500 text-stone-100 shadow-sm'
                      : 'bg-stone-900 border-stone-800 text-stone-400 hover:border-stone-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-semibold text-xs text-amber-300">🌎 PayPal (Global)</span>
                    {selectedProvider === 'paypal' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                  </div>
                  <p className="text-[10px] text-stone-400 leading-tight">
                    Pago mensual de $7.99/mes con tarjeta o saldo PayPal (para activar o renovar tras los 5 días gratis).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedProvider('payphone')}
                  className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                    selectedProvider === 'payphone'
                      ? 'bg-amber-500/15 border-amber-500 text-stone-100 shadow-sm'
                      : 'bg-stone-900 border-stone-800 text-stone-400 hover:border-stone-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="font-semibold text-xs text-amber-300">🇪🇨 Payphone (Ecuador)</span>
                    {selectedProvider === 'payphone' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                  </div>
                  <p className="text-[10px] text-stone-400 leading-tight">
                    {payphoneMode === 'manual' && !payphoneSubUrl
                      ? 'Guardamos tus datos y coordinamos el enlace directo de Payphone por WhatsApp.'
                      : 'Tarjetas de débito/crédito locales de Ecuador y saldo de la App Payphone.'}
                  </p>
                </button>
              </div>
            </div>

            {/* Nombre */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-300 mb-1 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-amber-400" />
                Nombre del Titular del Audio
              </label>
              <input
                type="text"
                required
                placeholder="Ej: María Elena Gómez"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-amber-500/60"
              />
            </div>

            {/* Fecha de Nacimiento */}
            <div>
              <label className="block text-xs font-medium text-stone-300 mb-1 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-400" />
                Fecha de Nacimiento
              </label>
              <input
                type="date"
                required
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-amber-500/60"
              />
            </div>

            {/* Hora de Nacimiento */}
            <div>
              <label className="block text-xs font-medium text-stone-300 mb-1 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                Hora de Nacimiento (Aprox.)
              </label>
              <input
                type="time"
                value={birthTime}
                onChange={(e) => setBirthTime(e.target.value)}
                className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-amber-500/60"
              />
            </div>

            {/* Ciudad / Lugar */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-300 mb-1 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                Lugar / Ciudad de Nacimiento
              </label>
              <input
                type="text"
                placeholder="Ej: Quito, Ecuador o Bogotá, Colombia"
                value={placeName}
                onChange={(e) => setPlaceName(e.target.value)}
                className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-amber-500/60"
              />
            </div>

            {/* Correo Electrónico (para facturación y recuperación) */}
            <div className="sm:col-span-2 border-t border-stone-800 pt-3">
              <label className="block text-xs font-medium text-stone-200 mb-1 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-amber-400" />
                Correo Electrónico (Para facturación y recuperación)
              </label>
              <input
                type="email"
                required
                placeholder="tu-correo@ejemplo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-amber-500/60"
              />
              <span className="text-[10px] text-stone-500 mt-1 block">
                Este correo te servirá para vincular tu suscripción y recuperar tu perfil en cualquier dispositivo.
              </span>
            </div>
          </div>

          {/* Test Audio Section */}
          <div className="p-3.5 rounded-xl bg-stone-950/80 border border-stone-800 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-stone-200">
                <Volume2 className="w-4 h-4 text-amber-400" />
                ¿Quieres escuchar cómo sonará tu audio de hoy?
              </div>
              <button
                type="button"
                disabled={isGeneratingTestAudio}
                onClick={handleTestAudio}
                className="px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {isGeneratingTestAudio ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    <span>Calculando cielo...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>Probar Audio Ahora</span>
                  </>
                )}
              </button>
            </div>

            {testAudioUrl && (
              <div className="mt-2 pt-2 border-t border-stone-800">
                <audio controls src={testAudioUrl} className="w-full h-8" autoPlay />
                <span className="text-[10px] text-emerald-400 mt-1 block">
                  ✓ Generado con Swiss Ephemeris y voz Gemini TTS para el día de hoy.
                </span>
              </div>
            )}
          </div>

          {/* Status Message */}
          {statusMsg && (
            <div
              className={`p-3 rounded-lg text-xs ${
                statusMsg.type === 'success'
                  ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border border-rose-500/30 text-rose-300'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {pendingExternalCheckoutUrl && (
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-between gap-3">
              <span className="text-xs text-emerald-200 font-medium">
                Pasarela lista para activar Faro Diario:
              </span>
              <a
                href={pendingExternalCheckoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-stone-950 font-bold text-xs flex items-center gap-1.5 shrink-0"
              >
                <span>Ir a {selectedProvider === 'paypal' ? 'PayPal' : 'Payphone'}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2.5 pt-3 border-t border-stone-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs text-stone-400 hover:text-stone-200 hover:bg-stone-800 transition-colors cursor-pointer"
            >
              Cerrar
            </button>
            <button
              type="button"
              disabled={isStartingTrial || isSaving}
              onClick={handleStartFiveDayTrial}
              className="px-4 py-2.5 rounded-xl font-bold text-xs bg-emerald-500 hover:bg-emerald-400 text-stone-950 shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isStartingTrial ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Activando prueba...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Iniciar 5 días gratis (sin tarjeta)</span>
                </>
              )}
            </button>
            <button
              type="submit"
              disabled={isSaving || isStartingTrial}
              className="px-4 py-2.5 rounded-xl font-semibold text-xs bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-stone-950 shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Guardando perfil...</span>
                </>
              ) : (
                <>
                  <span>
                    {selectedProvider === 'paypal'
                      ? 'Pagar con PayPal ($7.99/mes)'
                      : payphoneMode === 'manual' && !payphoneSubUrl
                      ? 'Solicitar Payphone ($7.99/mes)'
                      : 'Pagar con Payphone ($7.99/mes)'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

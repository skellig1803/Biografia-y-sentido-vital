import React, { useState, useEffect } from 'react';
import { BirthData } from '../types';
import {
  PRICING_PLANS,
  PricingPlan,
  CONSULTING_SERVICES,
  ConsultingService,
  addCredits,
  redeemPromoVoucher,
  getCreditBalance,
  getProfileToken,
  INITIAL_WELCOME_CREDITS,
} from '../utils/creditManager';
import {
  X,
  Sparkles,
  Check,
  CreditCard,
  ShieldCheck,
  Tag,
  Gift,
  ExternalLink,
  Lock,
  Headphones,
  Compass,
  Calendar,
  MessageSquare,
  Clock,
  Layers,
  Phone,
  Mail,
  User,
} from 'lucide-react';

interface CreditModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreditsUpdated?: (newBalance: number) => void;
  onOpenLegal?: (tab?: 'terms' | 'refund' | 'privacy' | 'compliance' | 'polar_guide' | 'payment_guide') => void;
  initialTab?: 'credits' | 'services';
  onRequestSubscribeFaroDiario?: (checkoutUrl?: string | null, provider?: 'paypal' | 'payphone') => void;
  currentBirthData?: BirthData;
}

export const CreditModal: React.FC<CreditModalProps> = ({
  isOpen,
  onClose,
  onCreditsUpdated,
  onOpenLegal,
  initialTab = 'credits',
  onRequestSubscribeFaroDiario,
  currentBirthData,
}) => {
  const [activeTab, setActiveTab] = useState<'credits' | 'services'>(initialTab);
  const [paymentGateway, setPaymentGateway] = useState<'paypal' | 'payphone'>('paypal');

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);
  const [plans, setPlans] = useState<PricingPlan[]>(PRICING_PLANS);
  const [services, setServices] = useState<ConsultingService[]>(CONSULTING_SERVICES);
  const [selectedPlan, setSelectedPlan] = useState<PricingPlan>(PRICING_PLANS[1]); // Default to 5-pack
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherMsg, setVoucherMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [purchaseSuccess, setPurchaseSuccess] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [pendingCheckoutLink, setPendingCheckoutLink] = useState<{ label: string; url: string } | null>(null);
  const [payphoneMode, setPayphoneMode] = useState<'auto' | 'manual'>('manual');
  const [manualPayphoneTarget, setManualPayphoneTarget] = useState<{
    planId?: string;
    serviceId?: string;
    title: string;
    priceUsd: number;
  } | null>(null);
  const [manualName, setManualName] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualWhatsApp, setManualWhatsApp] = useState('');
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualWhatsAppUrl, setManualWhatsAppUrl] = useState<string | null>(null);
  const [hasLivePayPal, setHasLivePayPal] = useState(false);
  const [hasLivePayphone, setHasLivePayphone] = useState(false);
  const currentBalance = getCreditBalance();

  useEffect(() => {
    if (isOpen) {
      setManualPayphoneTarget(null);
      setManualWhatsAppUrl(null);
      setPaymentError(null);
      setPendingCheckoutLink(null);
      if (currentBirthData && currentBirthData.name && currentBirthData.name !== 'Rudolf Steiner') {
        setManualName(currentBirthData.name);
      }
    }
  }, [isOpen, currentBirthData]);

  const redirectToExternalCheckout = (url: string, label: string) => {
    try {
      if (typeof window !== 'undefined' && window.self === window.top) {
        window.location.assign(url);
        return;
      }
    } catch {
      // Cross-origin iframe: fall back to direct anchor link inside modal
    }
    setPendingCheckoutLink({ url, label });
  };

  // Fetch billing configuration from backend
  useEffect(() => {
    let isMounted = true;
    fetch('/api/billing/config')
      .then((res) => res.json())
      .then((data) => {
        if (!isMounted) return;
        if (data?.plans && Array.isArray(data.plans)) {
          setPlans((prevPlans) =>
            prevPlans.map((p) => {
              const remote = data.plans.find((rp: any) => rp.id === p.id);
              return remote
                ? {
                    ...p,
                    checkoutUrl: remote.paypalCheckoutUrl || undefined,
                    paypalCheckoutUrl: remote.paypalCheckoutUrl || undefined,
                    payphoneCheckoutUrl: remote.payphoneCheckoutUrl || undefined,
                  }
                : p;
            })
          );
        }
        if (data?.services && Array.isArray(data.services)) {
          setServices((prevServices) =>
            prevServices.map((s) => {
              const remote = data.services.find((rs: any) => rs.id === s.id);
              return remote
                ? {
                    ...s,
                    checkoutUrl: remote.paypalCheckoutUrl || undefined,
                    paypalCheckoutUrl: remote.paypalCheckoutUrl || undefined,
                    payphoneCheckoutUrl: remote.payphoneCheckoutUrl || undefined,
                    paypalPlanId: remote.paypalPlanId || undefined,
                    externalLink: remote.calendarUrl || s.externalLink,
                  }
                : s;
            })
          );
        }
        if (data?.hasLivePayPal) setHasLivePayPal(true);
        if (data?.hasLivePayphone || data?.payphoneMode === 'auto') {
          setHasLivePayphone(true);
          setPayphoneMode('auto');
        } else {
          setPayphoneMode('manual');
        }
      })
      .catch((err) => {
        console.warn('Could not load billing config:', err);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  if (!isOpen) return null;

  const handlePurchase = async (plan: PricingPlan) => {
    setIsProcessing(true);
    setPurchaseSuccess(null);
    setPaymentError(null);
    setPendingCheckoutLink(null);
    setVoucherMsg(null);

    // 1. Caso PayPal
    if (paymentGateway === 'paypal') {
      if (plan.paypalCheckoutUrl) {
        redirectToExternalCheckout(plan.paypalCheckoutUrl, `Continuar al pago de "${plan.name}" en PayPal`);
        setIsProcessing(false);
        return;
      }

      // Crear orden vía API REST de PayPal
      try {
        const orderRes = await fetch('/api/paypal/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId: plan.id }),
        });
        const orderData = await orderRes.json();
        if (orderData.success && orderData.approvalUrl) {
          redirectToExternalCheckout(orderData.approvalUrl, `Continuar al pago de "${plan.name}" en PayPal`);
          setIsProcessing(false);
          return;
        }
        if (orderData?.error) {
          setIsProcessing(false);
          setPaymentError(orderData.error);
          return;
        }
      } catch (e) {
        console.warn('PayPal create-order API fallback:', e);
      }
    }

    // 2. Caso Payphone Ecuador
    if (paymentGateway === 'payphone') {
      if (plan.payphoneCheckoutUrl) {
        redirectToExternalCheckout(plan.payphoneCheckoutUrl, `Continuar al pago de "${plan.name}" en Payphone`);
        setIsProcessing(false);
        return;
      }

      if (payphoneMode === 'auto') {
        try {
          const payphoneRes = await fetch('/api/payphone/create-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ planId: plan.id }),
          });
          const payphoneData = await payphoneRes.json();
          if (payphoneData.success && payphoneData.payUrl) {
            redirectToExternalCheckout(payphoneData.payUrl, `Continuar al pago de "${plan.name}" en Payphone`);
            setIsProcessing(false);
            return;
          }
        } catch (e) {
          console.warn('Payphone create-payment fallback:', e);
        }
      }

      // Cuenta individual Payphone: abrir formulario manual en el modal para guardar datos y enviar WhatsApp
      setIsProcessing(false);
      setManualWhatsAppUrl(null);
      setManualPayphoneTarget({
        planId: plan.id,
        title: `${plan.name} (${plan.credits} ${plan.credits === 1 ? 'Crédito' : 'Créditos'})`,
        priceUsd: plan.priceUsd,
      });
      return;
    }

    // 3. Fallback solo en desarrollo local; en producción informar claramente
    const providerLabel = paymentGateway === 'paypal' ? 'PayPal Business' : 'Payphone Ecuador';
    if (!import.meta.env.DEV) {
      setIsProcessing(false);
      setPaymentError(
        paymentGateway === 'payphone'
          ? `Payphone aún no tiene credenciales o enlace configurado para "${plan.name}". Selecciona PayPal (Global) arriba o configura PAYPHONE_TOKEN / PAYPHONE_URL_* en Vercel.`
          : `No se pudo iniciar el checkout en ${providerLabel} para "${plan.name}". Verifica las credenciales de PayPal en el servidor.`
      );
      return;
    }

    setTimeout(() => {
      const updated = addCredits(
        plan.credits,
        `Adquisición de ${plan.name} ($${plan.priceUsd} USD) vía ${providerLabel}`,
        'purchase',
        paymentGateway,
        `${paymentGateway.toUpperCase()}_TX_${Math.random().toString(36).substring(2, 9).toUpperCase()}`
      );
      setIsProcessing(false);
      setPurchaseSuccess(
        `¡Pago de prueba procesado con ${providerLabel}! Se han acreditado +${plan.credits} créditos a tu monedero vital.`
      );
      if (onCreditsUpdated) onCreditsUpdated(updated);
    }, 900);
  };

  const handleServiceAction = async (service: ConsultingService) => {
    setPaymentError(null);
    setPendingCheckoutLink(null);

    if (service.id === 'service_faro_diario') {
      if (onRequestSubscribeFaroDiario) {
        const targetUrl =
          paymentGateway === 'paypal' ? service.paypalCheckoutUrl : service.payphoneCheckoutUrl;
        onRequestSubscribeFaroDiario(targetUrl, paymentGateway);
        return;
      }
    }

    if (service.id === 'service_consultas') {
      const waLink =
        service.externalLink ||
        'https://wa.me/593999429478?text=' +
          encodeURIComponent('Hola, me gustaría coordinar una Consulta Privada Individual de Biografía Vital.');
      redirectToExternalCheckout(waLink, 'Abrir chat de WhatsApp');
      return;
    }

    if (paymentGateway === 'paypal') {
      if (service.paypalCheckoutUrl) {
        redirectToExternalCheckout(service.paypalCheckoutUrl, `Continuar al pago de "${service.name}" en PayPal`);
        return;
      }
      try {
        setIsProcessing(true);
        const orderRes = await fetch('/api/paypal/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serviceId: service.id }),
        });
        const orderData = await orderRes.json();
        setIsProcessing(false);
        if (orderData.success && orderData.approvalUrl) {
          redirectToExternalCheckout(orderData.approvalUrl, `Continuar al pago de "${service.name}" en PayPal`);
          return;
        }
      } catch (e) {
        setIsProcessing(false);
        console.warn('PayPal service order fallback:', e);
      }
    }

    if (paymentGateway === 'payphone') {
      if (service.payphoneCheckoutUrl) {
        redirectToExternalCheckout(service.payphoneCheckoutUrl, `Continuar al pago de "${service.name}" en Payphone`);
        return;
      }
      if (payphoneMode === 'auto') {
        try {
          setIsProcessing(true);
          const payphoneRes = await fetch('/api/payphone/create-payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ serviceId: service.id }),
          });
          const payphoneData = await payphoneRes.json();
          setIsProcessing(false);
          if (payphoneData.success && payphoneData.payUrl) {
            redirectToExternalCheckout(payphoneData.payUrl, `Continuar al pago de "${service.name}" en Payphone`);
            return;
          }
        } catch (e) {
          setIsProcessing(false);
          console.warn('Payphone service payment fallback:', e);
        }
      }

      setManualWhatsAppUrl(null);
      setManualPayphoneTarget({
        serviceId: service.id,
        title: service.name,
        priceUsd: service.priceUsd || 80,
      });
      return;
    }

    setPaymentError(
      paymentGateway === 'payphone'
        ? `Payphone aún no tiene enlace o PAYPHONE_TOKEN configurado para "${service.name}". Puedes cambiar a PayPal arriba para pagar ahora.`
        : `No se pudo generar el enlace de PayPal para "${service.name}". Verifica PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET.`
    );
  };

  const handleManualPayphoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPayphoneTarget) return;
    setPaymentError(null);
    setPurchaseSuccess(null);

    if (!manualName.trim() || manualName.trim().length < 2) {
      setPaymentError('Por favor ingresa tu nombre completo para registrar la solicitud.');
      return;
    }
    if (!manualEmail.trim() || !manualEmail.includes('@')) {
      setPaymentError('Por favor ingresa un correo electrónico válido.');
      return;
    }
    if (!manualWhatsApp.trim() || manualWhatsApp.trim().replace(/[^\d]/g, '').length < 8) {
      setPaymentError('Por favor ingresa tu número de WhatsApp con código de país (ej. +593 99 942 9478).');
      return;
    }

    setManualSubmitting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = getProfileToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const isCustomChart =
        currentBirthData && currentBirthData.name && currentBirthData.name !== 'Rudolf Steiner';

      const res = await fetch('/api/payphone/request-manual', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          planId: manualPayphoneTarget.planId,
          serviceId: manualPayphoneTarget.serviceId,
          nombre: manualName.trim(),
          email: manualEmail.trim().toLowerCase(),
          whatsapp: manualWhatsApp.trim(),
          ...(isCustomChart
            ? {
                fecha_nacimiento: currentBirthData.birthDate,
                hora_nacimiento: currentBirthData.birthTime,
                lugar_nacimiento: currentBirthData.placeName,
                latitude: currentBirthData.latitude,
                longitude: currentBirthData.longitude,
                timezone: currentBirthData.ianaTimeZone || 'America/Guayaquil',
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || 'No se pudo registrar la solicitud.');
      }

      setManualWhatsAppUrl(data.clientWhatsAppUrl);
      setPurchaseSuccess(
        data.whatsappNotified
          ? `¡Datos guardados en Supabase y solicitud enviada! Pulsa el botón verde abajo para recibir tu link Payphone por WhatsApp.`
          : `¡Datos guardados en Supabase! Pulsa el botón verde abajo para enviarnos tu mensaje por WhatsApp y recibir tu link Payphone ($${manualPayphoneTarget.priceUsd.toFixed(2)} USD).`
      );
    } catch (err: any) {
      setPaymentError(err?.message || 'Error al registrar solicitud manual de Payphone.');
    } finally {
      setManualSubmitting(false);
    }
  };

  const handleRedeemVoucher = (e: React.FormEvent) => {
    e.preventDefault();
    if (!voucherCode.trim()) return;

    const res = redeemPromoVoucher(voucherCode);
    if (res.success) {
      setVoucherMsg({ type: 'success', text: res.message });
      setVoucherCode('');
      if (onCreditsUpdated) onCreditsUpdated(getCreditBalance());
    } else {
      setVoucherMsg({ type: 'error', text: res.message });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-stone-900 border border-stone-800 rounded-2xl shadow-2xl overflow-hidden my-8 max-h-[92vh] flex flex-col">
        {/* Top Header */}
        <div className="bg-gradient-to-r from-stone-950 via-stone-900 to-amber-950/40 p-6 border-b border-stone-800 flex items-start justify-between gap-4 shrink-0">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/20 mb-2">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Faro Biográfico • Tarifas & Servicios
            </div>
            <h2 className="font-serif text-2xl font-bold text-stone-100">
              Planes, Reportes y Consultoría Especializada
            </h2>
            <p className="text-xs text-stone-400 mt-1 max-w-2xl">
              Cálculo de cartas y cronología de septenios 100% libre. Pagos globales protegidos por <strong>PayPal Business</strong> y <strong>Payphone Ecuador</strong>.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-100 hover:bg-stone-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation Buttons */}
        <div className="flex border-b border-stone-800 bg-stone-950/60 px-6 pt-3 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('credits')}
            className={`flex items-center gap-2 pb-3 px-3 text-xs font-semibold transition-all border-b-2 cursor-pointer ${
              activeTab === 'credits'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-stone-400 hover:text-stone-200'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>1. Paquetes de Créditos (Reportes con IA)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('services')}
            className={`flex items-center gap-2 pb-3 px-3 text-xs font-semibold transition-all border-b-2 cursor-pointer ${
              activeTab === 'services'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-stone-400 hover:text-stone-200'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span>2. Servicios Continuos y Consultoría</span>
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1">
          {/* Selector de Pasarela de Pago: PayPal (Global) vs Payphone (Ecuador) */}
          <div className="p-3 bg-stone-950/90 rounded-xl border border-stone-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-stone-300">
              <CreditCard className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-medium">Pasarela de pago:</span>
              <span className="text-[11px] text-stone-400 hidden md:inline">
                ({paymentGateway === 'paypal' ? 'Visa, Mastercard, Amex, PayPal' : 'Tarjetas locales Ecuador / Payphone app'})
              </span>
            </div>
            <div className="inline-flex rounded-lg bg-stone-900 p-1 border border-stone-800 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setPaymentGateway('paypal')}
                className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  paymentGateway === 'paypal'
                    ? 'bg-amber-500 text-stone-950 shadow-sm'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <span>🌎 PayPal (Global)</span>
              </button>
              <button
                type="button"
                onClick={() => setPaymentGateway('payphone')}
                className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  paymentGateway === 'payphone'
                    ? 'bg-amber-500 text-stone-950 shadow-sm'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <span>🇪🇨 Payphone (Ecuador)</span>
              </button>
            </div>
          </div>

          {/* TAB 1: PAQUETES DE CRÉDITOS */}
          {activeTab === 'credits' && (
            <>
              {/* Welcome Gift Highlight Banner */}
              <div className="p-3.5 rounded-xl bg-gradient-to-r from-amber-500/15 via-yellow-500/10 to-amber-500/5 border border-amber-500/30 flex items-start sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold shrink-0 text-base shadow-sm">
                    🎁
                  </div>
                  <div>
                    <p className="text-amber-200 font-semibold flex items-center gap-1.5">
                      <span>¡Obsequio de bienvenida: 5 créditos gratuitos!</span>
                    </p>
                    <p className="text-[11px] text-stone-300 mt-0.5">
                      Recibes <strong>{INITIAL_WELCOME_CREDITS} créditos de cortesía</strong> para generar tus primeros informes completos con IA sin costo alguno.
                    </p>
                  </div>
                </div>
                <span className="hidden sm:inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-400 text-stone-950 uppercase tracking-wider shrink-0">
                  5 Gratis
                </span>
              </div>

              {/* Current balance notification banner */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 bg-stone-950 rounded-xl border border-stone-800 text-xs">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300 font-bold">
                    {currentBalance}
                  </div>
                  <div>
                    <span className="text-stone-300 font-medium block">
                      Tu saldo actual: <strong>{currentBalance} {currentBalance === 1 ? 'crédito disponible' : 'créditos disponibles'}</strong>
                    </span>
                    <span className="text-[11px] text-stone-500">
                      1 crédito = 1 informe biográfico profundo completo con IA
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-stone-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Tus créditos nunca caducan</span>
                </div>
              </div>

              {/* Success / Error Notification */}
              {purchaseSuccess && (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-3">
                  <Check className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span>{purchaseSuccess}</span>
                </div>
              )}
              {paymentError && (
                <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between gap-3">
                  <span>{paymentError}</span>
                  <button
                    type="button"
                    onClick={() => setPaymentError(null)}
                    className="text-rose-200 hover:text-white text-[11px] underline shrink-0 cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>
              )}
              {pendingCheckoutLink && (
                <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span>Tu enlace de pago seguro está listo:</span>
                  <a
                    href={pendingCheckoutLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-stone-950 font-bold transition-colors shrink-0"
                  >
                    <span>{pendingCheckoutLink.label}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
              {manualPayphoneTarget && activeTab === 'credits' && (
                <form
                  onSubmit={handleManualPayphoneSubmit}
                  className="p-4 rounded-xl bg-stone-950 border border-emerald-500/40 space-y-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block">
                        🇪🇨 Pago Directo Payphone Ecuador
                      </span>
                      <h4 className="font-serif font-bold text-sm text-stone-100 mt-0.5">
                        {manualPayphoneTarget.title} — ${manualPayphoneTarget.priceUsd.toFixed(2)} USD
                      </h4>
                      <p className="text-[11px] text-stone-400 mt-0.5">
                        Registra tu contacto para enviarte el enlace de pago de Payphone por WhatsApp y acreditar tus créditos de inmediato.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setManualPayphoneTarget(null);
                        setManualWhatsAppUrl(null);
                      }}
                      className="text-stone-400 hover:text-stone-200 text-[11px] underline shrink-0 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-stone-300 mb-1 flex items-center gap-1">
                        <User className="w-3 h-3 text-amber-400" /> Nombre completo
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Tu nombre"
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        className="w-full px-2.5 py-2 bg-stone-900 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-emerald-500/60"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-stone-300 mb-1 flex items-center gap-1">
                        <Mail className="w-3 h-3 text-amber-400" /> Correo electrónico
                      </label>
                      <input
                        type="email"
                        required
                        placeholder="tu-correo@ejemplo.com"
                        value={manualEmail}
                        onChange={(e) => setManualEmail(e.target.value)}
                        className="w-full px-2.5 py-2 bg-stone-900 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-emerald-500/60"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-stone-300 mb-1 flex items-center gap-1">
                        <Phone className="w-3 h-3 text-emerald-400" /> WhatsApp
                      </label>
                      <input
                        type="tel"
                        required
                        placeholder="+593 99 942 9478"
                        value={manualWhatsApp}
                        onChange={(e) => setManualWhatsApp(e.target.value)}
                        className="w-full px-2.5 py-2 bg-stone-900 border border-emerald-500/40 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {manualWhatsAppUrl ? (
                      <a
                        href={manualWhatsAppUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-bold text-xs flex items-center gap-1.5"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Enviar Solicitud por WhatsApp (+593 99 942 9478)</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <button
                        type="submit"
                        disabled={manualSubmitting}
                        className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{manualSubmitting ? 'Registrando...' : 'Registrar y Pedir Enlace por WhatsApp'}</span>
                      </button>
                    )}
                  </div>
                </form>
              )}

              {/* Pricing Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {plans.map((plan) => {
                  const isSelected = selectedPlan.id === plan.id;
                  const targetCheckout =
                    paymentGateway === 'paypal'
                      ? plan.paypalCheckoutUrl || plan.checkoutUrl
                      : plan.payphoneCheckoutUrl || plan.checkoutUrl;

                  return (
                    <div
                      key={plan.id}
                      onClick={() => setSelectedPlan(plan)}
                      className={`relative flex flex-col justify-between p-5 rounded-xl border cursor-pointer transition-all ${
                        isSelected
                          ? 'bg-amber-950/20 border-amber-500/60 shadow-lg shadow-amber-900/10 ring-1 ring-amber-500/50'
                          : 'bg-stone-950/80 border-stone-800 hover:border-stone-700'
                      }`}
                    >
                      {plan.popular && (
                        <span className="absolute -top-2.5 right-4 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-stone-950 shadow-sm uppercase tracking-wider">
                          Más Popular
                        </span>
                      )}

                      <div>
                        <div className="text-[10px] uppercase font-bold tracking-wider text-amber-400/90 mb-1">
                          {plan.typeLabel || 'One-time purchase'}
                        </div>
                        <h3 className="font-serif font-bold text-base text-stone-100">{plan.name}</h3>
                        <p className="text-[11px] text-stone-400 mt-0.5">{plan.tagline}</p>

                        <div className="mt-4 mb-4 flex items-baseline gap-1">
                          <span className="font-serif text-3xl font-bold text-amber-300">
                            ${plan.priceUsd}
                          </span>
                          <span className="text-xs text-stone-400">USD</span>
                          {plan.savingsPercent && (
                            <span className="ml-auto text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
                              Ahorras {plan.savingsPercent}%
                            </span>
                          )}
                        </div>

                        {plan.netEstimateUsd && (
                          <div className="text-[10px] text-stone-500 mb-3">
                            Neto estimado: ~${plan.netEstimateUsd.toFixed(2)} USD
                          </div>
                        )}

                        <div className="space-y-2 border-t border-stone-800/80 pt-3 text-xs text-stone-300">
                          {plan.features.map((feat, idx) => (
                            <div key={idx} className="flex items-start gap-2">
                              <Check className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                              <span className="text-[11px] leading-tight text-stone-300">{feat}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePurchase(plan);
                        }}
                        className={`mt-5 w-full py-2.5 rounded-xl font-semibold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                          isSelected
                            ? 'bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-stone-950 shadow-md'
                            : 'bg-stone-800 hover:bg-stone-700 text-stone-200'
                        }`}
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>
                          {isProcessing
                            ? 'Conectando con pasarela...'
                            : paymentGateway === 'paypal'
                            ? `Adquirir vía PayPal (${plan.credits} ${plan.credits === 1 ? 'Crédito' : 'Créditos'})`
                            : `Adquirir vía Payphone (${plan.credits} ${plan.credits === 1 ? 'Crédito' : 'Créditos'})`}
                        </span>
                        {targetCheckout && <ExternalLink className="w-3 h-3 ml-0.5" />}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Promotional / Voucher Code Section */}
              <div className="bg-stone-950/60 p-4 rounded-xl border border-stone-800/80 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-stone-300">
                  <Gift className="w-4 h-4 text-amber-400" />
                  ¿Tienes un cupón promocional o código de activación?
                </div>

                <form onSubmit={handleRedeemVoucher} className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-stone-500" />
                    <input
                      type="text"
                      placeholder="Ej: STEINER2026, BIOGRAFIAVIP o VITALPASS"
                      value={voucherCode}
                      onChange={(e) => setVoucherCode(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 bg-stone-900 border border-stone-800 rounded-lg text-xs text-stone-200 uppercase placeholder:normal-case placeholder:text-stone-500 focus:outline-none focus:border-amber-500/50"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-medium rounded-lg transition-colors cursor-pointer shrink-0"
                  >
                    Canjear Código
                  </button>
                </form>

                {voucherMsg && (
                  <p
                    className={`text-xs ${
                      voucherMsg.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {voucherMsg.text}
                  </p>
                )}
              </div>
            </>
          )}

          {/* TAB 2: SERVICIOS CONTINUOS Y CONSULTORÍA */}
          {activeTab === 'services' && (
            <div className="space-y-4">
              {purchaseSuccess && (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-3">
                  <Check className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span>{purchaseSuccess}</span>
                </div>
              )}
              {paymentError && (
                <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between gap-3">
                  <span>{paymentError}</span>
                  <button
                    type="button"
                    onClick={() => setPaymentError(null)}
                    className="text-rose-200 hover:text-white text-[11px] underline shrink-0 cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>
              )}
              {pendingCheckoutLink && (
                <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span>Tu enlace de pago seguro está listo:</span>
                  <a
                    href={pendingCheckoutLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-stone-950 font-bold transition-colors shrink-0"
                  >
                    <span>{pendingCheckoutLink.label}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
              {manualPayphoneTarget && activeTab === 'services' && (
                <form
                  onSubmit={handleManualPayphoneSubmit}
                  className="p-4 rounded-xl bg-stone-950 border border-emerald-500/40 space-y-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block">
                        🇪🇨 Pago Directo Payphone Ecuador
                      </span>
                      <h4 className="font-serif font-bold text-sm text-stone-100 mt-0.5">
                        {manualPayphoneTarget.title} — ${manualPayphoneTarget.priceUsd.toFixed(2)} USD
                      </h4>
                      <p className="text-[11px] text-stone-400 mt-0.5">
                        Registra tu contacto para enviarte el enlace de pago de Payphone por WhatsApp y coordinar tu servicio de inmediato.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setManualPayphoneTarget(null);
                        setManualWhatsAppUrl(null);
                      }}
                      className="text-stone-400 hover:text-stone-200 text-[11px] underline shrink-0 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-stone-300 mb-1 flex items-center gap-1">
                        <User className="w-3 h-3 text-amber-400" /> Nombre completo
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Tu nombre"
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        className="w-full px-2.5 py-2 bg-stone-900 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-emerald-500/60"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-stone-300 mb-1 flex items-center gap-1">
                        <Mail className="w-3 h-3 text-amber-400" /> Correo electrónico
                      </label>
                      <input
                        type="email"
                        required
                        placeholder="tu-correo@ejemplo.com"
                        value={manualEmail}
                        onChange={(e) => setManualEmail(e.target.value)}
                        className="w-full px-2.5 py-2 bg-stone-900 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-emerald-500/60"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-stone-300 mb-1 flex items-center gap-1">
                        <Phone className="w-3 h-3 text-emerald-400" /> WhatsApp
                      </label>
                      <input
                        type="tel"
                        required
                        placeholder="+593 99 942 9478"
                        value={manualWhatsApp}
                        onChange={(e) => setManualWhatsApp(e.target.value)}
                        className="w-full px-2.5 py-2 bg-stone-900 border border-emerald-500/40 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {manualWhatsAppUrl ? (
                      <a
                        href={manualWhatsAppUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-bold text-xs flex items-center gap-1.5"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Enviar Solicitud por WhatsApp (+593 99 942 9478)</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <button
                        type="submit"
                        disabled={manualSubmitting}
                        className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{manualSubmitting ? 'Registrando...' : 'Registrar y Pedir Enlace por WhatsApp'}</span>
                      </button>
                    )}
                  </div>
                </form>
              )}
              <div className="p-4 rounded-xl bg-stone-950 border border-stone-800 flex items-start gap-3 text-xs">
                <Compass className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-stone-200">
                    Acompañamiento Personalizado y Servicios Especializados
                  </h4>
                  <p className="text-stone-400 text-[11px] mt-0.5 leading-relaxed">
                    Además de los informes con IA, ofrecemos suscripciones continuas con micro-audios diarios, rectificaciones artesanales mediante técnica de atacires y sesiones 1 a 1 para profundizar en tu mapa biográfico.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {services.map((service) => (
                  <div
                    key={service.id}
                    className="flex flex-col justify-between p-5 rounded-xl border border-stone-800 bg-stone-950/90 hover:border-amber-500/40 transition-all"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-300 border border-amber-500/20">
                          {service.typeLabel}
                        </span>
                        {service.type === 'subscription' && (
                          <span className="flex items-center gap-1 text-[10px] text-cyan-400 font-semibold">
                            <Headphones className="w-3 h-3" /> Audio PWA
                          </span>
                        )}
                        {service.type === 'one_time' && (
                          <span className="flex items-center gap-1 text-[10px] text-emerald-400 font-semibold">
                            <Clock className="w-3 h-3" /> 3 días
                          </span>
                        )}
                      </div>

                      <h3 className="font-serif font-bold text-base text-stone-100">{service.name}</h3>
                      <p className="text-[11px] text-stone-400 mt-1">{service.tagline}</p>

                      <div className="mt-4 mb-2 flex items-baseline gap-1">
                        {service.priceUsd !== null ? (
                          <>
                            <span className="font-serif text-3xl font-bold text-amber-300">
                              ${service.priceUsd.toFixed(2)}
                            </span>
                            <span className="text-xs text-stone-400">
                              USD {service.billingInterval ? `/ ${service.billingInterval}` : ''}
                            </span>
                          </>
                        ) : (
                          <span className="font-serif text-lg font-bold text-amber-300">
                            Tarifa a convenir
                          </span>
                        )}
                      </div>

                      {service.netEstimateUsd && (
                        <div className="text-[10px] text-stone-500 mb-3">
                          Neto estimado: ~${service.netEstimateUsd.toFixed(2)} USD
                        </div>
                      )}

                      {/* Entregable destacado */}
                      <div className="p-2.5 rounded-lg bg-stone-900 border border-stone-800 text-[11px] text-stone-300 mb-4">
                        <strong className="text-amber-300 block mb-0.5">Entregable:</strong>
                        <span>{service.deliverable}</span>
                      </div>

                      {/* Features */}
                      <div className="space-y-2 border-t border-stone-800/80 pt-3 text-xs text-stone-300">
                        {service.features.map((feat, idx) => (
                          <div key={idx} className="flex items-start gap-2">
                            <Check className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <span className="text-[11px] leading-tight text-stone-300">{feat}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleServiceAction(service)}
                      className="mt-5 w-full py-2.5 rounded-xl font-semibold text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer bg-gradient-to-r from-amber-500/90 to-amber-400/90 hover:from-amber-400 hover:to-amber-300 text-stone-950 shadow-md"
                    >
                      {service.type === 'subscription' && <Headphones className="w-3.5 h-3.5" />}
                      {service.type === 'one_time' && <Calendar className="w-3.5 h-3.5" />}
                      {service.type === 'custom' && <MessageSquare className="w-3.5 h-3.5" />}
                      <span>
                        {service.type === 'subscription'
                          ? 'Probar 7 días gratis ($7.99/mes después)'
                          : service.type === 'one_time'
                          ? 'Solicitar Rectificación ($80)'
                          : 'Escribir por WhatsApp (+593 99 942 9478)'}
                      </span>
                      <ExternalLink className="w-3 h-3 ml-0.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* PayPal & Payphone Provider Assurance Badge */}
          <div className="p-4 rounded-xl bg-stone-950/70 border border-stone-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-lg shrink-0">
                🛡️
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-stone-200">
                    Procesado por PayPal Business &amp; Payphone
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    Verificado PCI-DSS
                  </span>
                </div>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  Acepta Tarjetas Internacionales (Visa, Mastercard, Amex vía PayPal) y Tarjetas de Ecuador (Débito/Crédito y App vía Payphone) de forma 100% segura.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-stone-400 text-[11px] shrink-0">
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              <span>Cifrado SSL de 256 bits</span>
            </div>
          </div>

          {/* Legal and Compliance Links for Merchant of Record Approval */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-stone-400">
            <span className="text-stone-500">
              Al ordenar, confirmas haber leído y aceptado nuestras políticas comerciales:
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenLegal?.('terms')}
                className="text-stone-400 hover:text-purple-300 underline underline-offset-2 transition-colors cursor-pointer"
              >
                Términos del Servicio
              </button>
              <span className="text-stone-600">•</span>
              <button
                type="button"
                onClick={() => onOpenLegal?.('refund')}
                className="text-stone-400 hover:text-emerald-300 underline underline-offset-2 transition-colors cursor-pointer"
              >
                Política de Reembolso
              </button>
              <span className="text-stone-600">•</span>
              <button
                type="button"
                onClick={() => onOpenLegal?.('privacy')}
                className="text-stone-400 hover:text-blue-300 underline underline-offset-2 transition-colors cursor-pointer"
              >
                Privacidad
              </button>
            </div>
          </div>

          {/* Footer note & transparency */}
          <div className="text-[11px] text-stone-500 flex flex-col sm:flex-row items-center justify-between gap-2 border-t border-stone-800/60 pt-4">
            <span>
              Pagos procesados de forma segura con PayPal Business y Payphone • Moneda: USD
            </span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => onOpenLegal?.('payment_guide')}
                className="text-amber-400 hover:text-amber-300 underline transition-colors cursor-pointer"
              >
                ¿Cómo configurar PayPal y Payphone?
              </button>
              <button
                type="button"
                onClick={onClose}
                className="text-stone-400 hover:text-stone-200 transition-colors cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

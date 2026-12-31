import React, { useState, useEffect, useRef } from 'react';
import { BirthData, NatalChartCalculationResult } from './types';
import { calculateCompleteChart, calculateSwissChartAsync } from './utils/calculator';
import { Header } from './components/Header';
import { BirthDataForm } from './components/BirthDataForm';
import { KeyMetricsBar } from './components/KeyMetricsBar';
import { SeptenioTimeline } from './components/SeptenioTimeline';
import { LunarNodeCompass } from './components/LunarNodeCompass';
import { YearOfLifeCard } from './components/YearOfLifeCard';
import { TransitsPanel } from './components/TransitsPanel';
import { DeepSynthesisCard } from './components/DeepSynthesisCard';
import { PlanetaryTable } from './components/PlanetaryTable';
import { TransitChartsSection } from './components/TransitChartsSection';
import { CreditModal } from './components/CreditModal';
import { LegalModal, LegalTab } from './components/LegalModal';
import { AboutModal } from './components/AboutModal';
import { SubscriptionConfirmModal } from './components/SubscriptionConfirmModal';
import { RestoreProfileModal } from './components/RestoreProfileModal';
import {
  getCreditBalance,
  subscribeToCredits,
  addCredits,
  getProfileToken,
  setProfileToken,
  clearProfileToken,
  setCreditBalanceFromServer,
} from './utils/creditManager';
import {
  TableProperties,
  Compass,
  Clock,
  SunMedium,
  BookOpen,
  Sparkles,
  ShieldCheck,
  MapPin,
  Calendar,
  Globe2,
  ArrowRight,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Mic,
  Headphones,
  PlusCircle,
  ExternalLink,
  MessageSquare,
} from 'lucide-react';

const DEFAULT_BIRTH_DATA: BirthData = {
  name: 'Rudolf Steiner',
  birthDate: '1861-02-27',
  birthTime: '23:15',
  placeName: 'Donji Kraljevec, Croatia',
  latitude: 43.367,
  longitude: 16.650,
  timezoneOffset: 1.11,
};

type ActiveTab = 'overview' | 'septenio' | 'lunarNodes' | 'yearOfLife' | 'transits' | 'synthesis';

export default function App() {
  const [birthData, setBirthData] = useState<BirthData>(DEFAULT_BIRTH_DATA);
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    if (typeof window === 'undefined') return 'lunarNodes';
    const tabParam = new URLSearchParams(window.location.search).get('tab');
    const validTabs: ActiveTab[] = ['lunarNodes', 'septenio', 'yearOfLife', 'transits', 'synthesis', 'overview'];
    return validTabs.includes(tabParam as ActiveTab) ? (tabParam as ActiveTab) : 'lunarNodes';
  });
  const [isCalculating, setIsCalculating] = useState(false);
  const [isSwissPrecision, setIsSwissPrecision] = useState(true);
  const [creditBalance, setCreditBalance] = useState<number>(() => getCreditBalance());
  const [isCreditModalOpen, setIsCreditModalOpen] = useState(false);
  const [creditModalTab, setCreditModalTab] = useState<'credits' | 'services'>('credits');
  const [isLegalModalOpen, setIsLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab>('terms');
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState<{
    type: 'success' | 'cancelled';
    title: string;
    message: string;
    creditsAdded?: number;
  } | null>(null);

  const [isSubscriptionConfirmOpen, setIsSubscriptionConfirmOpen] = useState(false);
  const [isRestoreProfileOpen, setIsRestoreProfileOpen] = useState(false);
  const [pendingCheckoutUrl, setPendingCheckoutUrl] = useState<string | null>(null);

  const openLegalModal = (tab: LegalTab = 'terms') => {
    setLegalModalTab(tab);
    setIsLegalModalOpen(true);
  };

  const [pendingProvider, setPendingProvider] = useState<'paypal' | 'payphone'>('paypal');

  const openSubscriptionModal = (tab: 'credits' | 'services' = 'services') => {
    setCreditModalTab(tab);
    setIsCreditModalOpen(true);
  };

  const openSubscriptionConfirmModal = (
    checkoutUrl?: string | null,
    provider: 'paypal' | 'payphone' = 'paypal'
  ) => {
    setPendingCheckoutUrl(checkoutUrl || null);
    setPendingProvider(provider);
    setIsSubscriptionConfirmOpen(true);
  };

  // Detect PayPal / Payphone return & success redirect in URL params
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment') || params.get('status');
    const provider = params.get('provider') || 'paypal';
    const checkoutId =
      params.get('checkout_id') ||
      params.get('id') ||
      params.get('token') ||
      params.get('session_id') ||
      params.get('clientTransactionId');
    const plan = params.get('plan');
    const service = params.get('service');

    if (
      paymentStatus === 'success' ||
      params.has('paypal_success') ||
      (params.has('id') && params.has('clientTransactionId'))
    ) {
      const processedKey = `payment_processed_${checkoutId || 'success_tx'}`;
      const alreadyProcessed = checkoutId ? sessionStorage.getItem(processedKey) : null;

      let added = 0;
      let title = '¡Pago Procesado con Éxito!';
      const gatewayName = provider === 'payphone' ? 'Payphone' : 'PayPal';
      let message = `Tu transacción a través de ${gatewayName} se ha completado correctamente.`;

      const applyLocalPaymentNotice = (serverAdded?: number, serverBalance?: number) => {
        if (!alreadyProcessed) {
          if (typeof serverBalance === 'number') {
            setCreditBalanceFromServer(serverBalance);
            added = serverAdded || 0;
          } else if (plan === 'pack_single' || plan === 'single') {
            added = 1;
            addCredits(1, `Compra 1 Reporte de Trayectoria Vital vía ${gatewayName}`, 'purchase', provider as any, checkoutId || undefined);
            message = 'Se ha acreditado 1 informe de Trayectoria Vital a tu monedero.';
          } else if (plan === 'pack5' || plan === 'pack_family') {
            added = 5;
            addCredits(5, `Compra Pack 5 Reportes de Análisis vía ${gatewayName}`, 'purchase', provider as any, checkoutId || undefined);
            message = 'Se han acreditado 5 créditos para informes con IA a tu monedero.';
          } else if (plan === 'pack15' || plan === 'pack_professional') {
            added = 15;
            addCredits(15, `Compra Pack Profesional (15 Reportes) vía ${gatewayName}`, 'purchase', provider as any, checkoutId || undefined);
            message = 'Se han acreditado 15 créditos profesionales con licencia de uso a tu monedero.';
          } else if (service === 'faro_diario' || service === 'service_faro_diario') {
            title = '¡Suscripción a Faro Diario Activada!';
            message = `Tu suscripción mensual a los audios matutinos personalizados ha sido confirmada vía ${gatewayName}.`;
          } else if (service === 'rectificacion' || service === 'service_rectificacion') {
            title = '¡Solicitud de Rectificación Recibida!';
            message = 'Tu orden de Rectificación Biográfica ha sido recibida con éxito. El equipo iniciará la revisión con atacires en breve.';
          } else {
            message = `Tu pago vía ${gatewayName} ha sido verificado. Tus créditos están disponibles en tu cuenta.`;
          }

          if (checkoutId) {
            try {
              sessionStorage.setItem(processedKey, 'true');
            } catch (e) {
              // ignore
            }
          }
        }

        setPaymentNotice({
          type: 'success',
          title,
          message,
          creditsAdded: added > 0 ? added : undefined,
        });
      };

      const ppId = params.get('id');
      const ppClientTxId = params.get('clientTransactionId');
      const paypalOrderToken = params.get('token');

      if (!alreadyProcessed && provider === 'payphone' && ppId && ppClientTxId) {
        fetch('/api/payphone/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: ppId,
            clientTransactionId: ppClientTxId,
            planId: plan,
            serviceId: service,
          }),
        })
          .then((r) => r.json())
          .then((data) => {
            if (data?.success) {
              applyLocalPaymentNotice(data.creditsAdded, data.balance);
            } else {
              setPaymentNotice({
                type: 'cancelled',
                title: 'Verificación de Payphone Pendiente',
                message: data?.error || 'No se pudo confirmar la transacción con Payphone.',
              });
            }
          })
          .catch((err) => {
            console.warn('Payphone auto-confirm error:', err);
          });
      } else if (!alreadyProcessed && provider === 'paypal' && paypalOrderToken) {
        fetch('/api/paypal/capture-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: paypalOrderToken,
            planId: plan,
          }),
        })
          .then((r) => r.json())
          .then((data) => {
            if (data?.success) {
              applyLocalPaymentNotice(data.creditsAdded, data.balance);
            } else {
              setPaymentNotice({
                type: 'cancelled',
                title: 'Captura de PayPal Pendiente',
                message: data?.error || 'No se pudo confirmar el cobro en PayPal.',
              });
            }
          })
          .catch((err) => {
            console.warn('PayPal auto-capture error:', err);
          });
      } else {
        applyLocalPaymentNotice();
      }

      // Limpiar query params de la URL de forma limpia
      try {
        const cleanUrl = window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      } catch (e) {
        // ignore
      }
    } else if (paymentStatus === 'cancelled' || paymentStatus === 'cancel') {
      setPaymentNotice({
        type: 'cancelled',
        title: 'Proceso de Pago Cancelado',
        message: 'Has vuelto a Faro Biográfico sin completar el pago. No se realizó ningún cargo a tu tarjeta de crédito o débito.',
      });

      try {
        const cleanUrl = window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      } catch (e) {
        // ignore
      }
    }
  }, []);

  // Subscribe to credit balance changes and refresh server-backed credits if profileToken exists
  useEffect(() => {
    const unsubscribe = subscribeToCredits((newBalance) => {
      setCreditBalance(newBalance);
    });

    const token = getProfileToken();
    if (token && typeof window !== 'undefined') {
      fetch('/api/user/profile', {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then(async (res) => {
          if (res.status === 401) {
            clearProfileToken();
            return null;
          }
          return res.ok ? res.json() : null;
        })
        .then((data) => {
          if (data?.found && data.user) {
            if (data.profileToken) {
              setProfileToken(data.profileToken);
            }
            if (typeof data.user.credits === 'number') {
              setCreditBalanceFromServer(data.user.credits);
            }
          }
        })
        .catch(() => {
          // Silencioso si no hay conexión o backend DB aún sin configurar
        });
    }

    return unsubscribe;
  }, []);

  // Initialize with local calculation and update with Swiss Ephemeris
  const [calculationResult, setCalculationResult] = useState<NatalChartCalculationResult>(() => {
    return calculateCompleteChart(DEFAULT_BIRTH_DATA);
  });

  // Calculate high-precision Swiss Ephemeris whenever birthData changes
  useEffect(() => {
    let isMounted = true;
    setIsCalculating(true);

    calculateSwissChartAsync(birthData)
      .then((res) => {
        if (isMounted) {
          setCalculationResult(res);
          setIsSwissPrecision(true);
        }
      })
      .catch((err) => {
        console.warn('Fallback to local calculation:', err);
      })
      .finally(() => {
        if (isMounted) {
          setIsCalculating(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [birthData]);

  const handleCalculate = (newData: BirthData) => {
    setBirthData(newData);
  };

  const ascendantPlanet = calculationResult.planets.find((p) => p.id === 'ascendant');
  const midheavenPlanet = calculationResult.planets.find((p) => p.id === 'midheaven');

  const tabs: { id: ActiveTab; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: 'lunarNodes', label: 'Ciclo de Vida', icon: <Compass className="w-4 h-4" />, badge: calculationResult.lunarNodes.northNode.sign },
    { id: 'septenio', label: 'Septenio (7 Años)', icon: <Clock className="w-4 h-4" />, badge: `S${calculationResult.currentSeptenio.number}` },
    { id: 'yearOfLife', label: 'Ciclo Anual', icon: <SunMedium className="w-4 h-4" />, badge: `Año ${calculationResult.yearOfLife.currentYearOfLife}` },
    { id: 'transits', label: 'Ciclo Diario', icon: <Sparkles className="w-4 h-4" />, badge: 'Web Push • Correo' },
    { id: 'synthesis', label: 'Lectura Integral con IA', icon: <BookOpen className="w-4 h-4" />, badge: 'IA' },
    { id: 'overview', label: 'Tránsitos Planetarios', icon: <TableProperties className="w-4 h-4" /> },
  ];

  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const tabsSectionRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const updateTabScrollState = () => {
    const el = tabsScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 8);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  };

  useEffect(() => {
    updateTabScrollState();
    window.addEventListener('resize', updateTabScrollState);
    return () => window.removeEventListener('resize', updateTabScrollState);
  }, []);

  const scrollTabsBy = (delta: number) => {
    const el = tabsScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const currentTabIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTab));
  const prevTab = currentTabIndex > 0 ? tabs[currentTabIndex - 1] : null;
  const nextTab = currentTabIndex < tabs.length - 1 ? tabs[currentTabIndex + 1] : null;

  const goToTab = (tabId: ActiveTab) => {
    setActiveTab(tabId);
    tabsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      const btn = document.getElementById(`tab-${tabId}`);
      btn?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }, 60);
  };

  return (
    <div className="min-h-screen bg-stone-950 text-stone-100 flex flex-col font-sans selection:bg-amber-500/20 selection:text-amber-200">
      <Header
        hasCalculated={true}
        creditBalance={creditBalance}
        onOpenCreditsModal={() => openSubscriptionModal('credits')}
        onOpenLegal={() => openLegalModal('terms')}
        onOpenAbout={() => setIsAboutModalOpen(true)}
        onOpenRestoreProfile={() => setIsRestoreProfileOpen(true)}
      />

      {/* Top Banner de Anuncio: Faro Diario por WhatsApp */}
      <div className="bg-gradient-to-r from-emerald-950/80 via-stone-900 to-amber-950/80 border-b border-emerald-500/30 px-4 py-2.5 text-xs text-stone-300">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 relative shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 uppercase tracking-wide">
              Faro Diario
            </span>
            <p className="text-stone-200">
              <strong className="text-emerald-300">Web Push y Correo Matutino:</strong> Recibe cada mañana tu síntesis personalizada de tránsitos y acceso directo al audio del día.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('transits')}
              className="text-amber-400 hover:text-amber-300 font-semibold flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>Ver Ciclo Diario</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <span className="text-stone-700">|</span>
            <button
              type="button"
              onClick={() => openSubscriptionConfirmModal()}
              className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Headphones className="w-3 h-3 text-emerald-400" />
              <span>5 días gratis • $7.99/mes</span>
            </button>
          </div>
        </div>
      </div>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Formulario de Entrada */}
        <BirthDataForm
          initialData={birthData}
          onCalculate={handleCalculate}
          isLoading={isCalculating}
        />

        {/* Resumen Superior de Métricas */}
        <KeyMetricsBar calculation={calculationResult} />

        {/* Barra de Navegación de Pestañas - Notoria y Ergonómica */}
        <div ref={tabsSectionRef} className="space-y-2 scroll-mt-20">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400/90 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Ciclos y Ritmos del Análisis ({currentTabIndex + 1}/{tabs.length})
            </span>
            <span className="text-[11px] text-amber-300 font-medium flex items-center gap-1">
              <span>
                {canScrollRight
                  ? 'Desliza para ver más análisis →'
                  : canScrollLeft
                  ? '← Ver módulos anteriores'
                  : `${tabs.length} módulos disponibles`}
              </span>
            </span>
          </div>

          <div className="relative bg-stone-900/90 border border-stone-800 rounded-2xl p-2 shadow-xl backdrop-blur-sm">
            {canScrollLeft && (
              <button
                type="button"
                onClick={() => scrollTabsBy(-240)}
                aria-label="Ver análisis anteriores"
                className="hidden sm:flex absolute left-1.5 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-stone-900/95 border border-amber-500/50 text-amber-300 hover:bg-stone-800 items-center justify-center shadow-lg cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}

            <div
              ref={tabsScrollRef}
              onScroll={updateTabScrollState}
              className="flex items-center gap-2 overflow-x-auto pb-1 pt-0.5 px-1 sm:px-8 scrollbar-thin scrollbar-thumb-stone-700 scrollbar-track-transparent"
            >
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    id={`tab-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    className={`group flex items-center gap-2.5 px-4 py-2.5 sm:px-4.5 sm:py-3 rounded-xl text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 text-stone-950 font-bold border-2 border-amber-300 shadow-lg shadow-amber-500/25 ring-2 ring-amber-400/30 scale-[1.02]'
                        : 'bg-stone-950/90 text-stone-300 border border-stone-700/80 hover:border-amber-400/70 hover:bg-stone-850 hover:text-white shadow-sm'
                    }`}
                  >
                    <span className={isActive ? 'text-stone-950 stroke-[2.5]' : 'text-amber-400/90 group-hover:text-amber-300'}>
                      {tab.icon}
                    </span>
                    <span className={isActive ? 'text-stone-950 font-bold' : 'text-stone-200 group-hover:text-white'}>
                      {tab.label}
                    </span>
                    {tab.badge && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition-colors ${
                          isActive
                            ? 'bg-stone-950 text-amber-300 border border-amber-400/50 shadow-sm'
                            : 'bg-stone-850 text-amber-300/90 border border-stone-700 group-hover:border-amber-500/50'
                        }`}
                      >
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {canScrollRight && (
              <>
                <div className="pointer-events-none absolute right-2 top-2 bottom-2 w-12 bg-gradient-to-l from-stone-900 to-transparent rounded-r-xl" />
                <button
                  type="button"
                  onClick={() => scrollTabsBy(240)}
                  aria-label="Deslizar para ver más análisis"
                  className="hidden sm:flex absolute right-1.5 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-amber-400 text-stone-950 hover:bg-amber-300 items-center justify-center shadow-lg cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Tab Content Display */}
        <div className="space-y-6">
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* Banner de Verificación Astronómica con Efemérides Suizas */}
              <div className="bg-gradient-to-r from-stone-900 via-stone-900/90 to-stone-950 border border-amber-500/30 rounded-2xl p-5 sm:p-6 shadow-xl">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-stone-800/80">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        Motor Astronómico: Efemérides Suizas (Swiss Ephemeris)
                      </span>
                      {isCalculating && (
                        <span className="text-xs text-amber-400 animate-pulse">
                          Recalculando efemérides...
                        </span>
                      )}
                    </div>
                    <h2 className="font-serif text-xl sm:text-2xl font-bold text-stone-100">
                      Tránsitos Planetarios y Mapa Astronómico de {birthData.name}
                    </h2>
                    <p className="text-xs sm:text-sm text-stone-400 max-w-3xl leading-relaxed">
                      Base astronómica que sostiene los ritmos naturales de tu vida (ciclo vital, septenios, ciclo anual y pulso diario). Sistema de casas Plácidus, corrección de refracción aparente, tiempo sideral Greenwich y posiciones precisas de los 10 planetas, Quirón, Nodos Lunares, Ascendente y Medio Cielo.
                    </p>
                  </div>

                  {/* Badges de Coordenadas y Tiempo */}
                  <div className="flex flex-wrap lg:flex-col items-start lg:items-end gap-2 text-xs font-mono shrink-0">
                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-950 border border-stone-800 text-stone-300">
                      <Calendar className="w-3.5 h-3.5 text-amber-400" />
                      <span>{birthData.birthDate}</span>
                      <span className="text-stone-500">•</span>
                      <span>{birthData.birthTime}</span>
                      <span className="text-amber-400">
                        (UTC{birthData.timezoneOffset >= 0 ? `+${birthData.timezoneOffset}` : birthData.timezoneOffset})
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-950 border border-stone-800 text-stone-300">
                      <MapPin className="w-3.5 h-3.5 text-amber-400" />
                      <span>{birthData.placeName}</span>
                      <span className="text-stone-500">•</span>
                      <span>
                        {birthData.latitude.toFixed(2)}°N, {Math.abs(birthData.longitude).toFixed(2)}°{birthData.longitude >= 0 ? 'E' : 'O'}
                      </span>
                    </div>

                    {ascendantPlanet && midheavenPlanet && (
                      <div className="flex items-center gap-2 text-[11px] text-stone-400">
                        <span>
                          AC: <strong className="text-amber-300">{ascendantPlanet.sign} {ascendantPlanet.degreeInSign}°{ascendantPlanet.minuteInSign}&apos;</strong>
                        </span>
                        <span>•</span>
                        <span>
                          MC: <strong className="text-amber-300">{midheavenPlanet.sign} {midheavenPlanet.degreeInSign}°{midheavenPlanet.minuteInSign}&apos;</strong>
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Métricas clave resumidas de la persona */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 text-xs">
                  <div className="bg-stone-950/70 p-3 rounded-xl border border-stone-800/80">
                    <span className="text-[10px] text-stone-500 uppercase tracking-wider block">Sol Natal</span>
                    <div className="font-semibold text-stone-100 flex items-center gap-1.5 mt-0.5">
                      <span className="text-amber-400 font-bold">☉</span>
                      <span>{calculationResult.planets[0]?.sign} {calculationResult.planets[0]?.degreeInSign}°{calculationResult.planets[0]?.minuteInSign}&apos;</span>
                    </div>
                    <span className="text-[11px] text-stone-400 block mt-0.5">Casa {calculationResult.planets[0]?.house}</span>
                  </div>

                  <div className="bg-stone-950/70 p-3 rounded-xl border border-stone-800/80">
                    <span className="text-[10px] text-stone-500 uppercase tracking-wider block">Luna Natal</span>
                    <div className="font-semibold text-stone-100 flex items-center gap-1.5 mt-0.5">
                      <span className="text-indigo-300 font-bold">☽</span>
                      <span>{calculationResult.planets[1]?.sign} {calculationResult.planets[1]?.degreeInSign}°{calculationResult.planets[1]?.minuteInSign}&apos;</span>
                    </div>
                    <span className="text-[11px] text-stone-400 block mt-0.5">Casa {calculationResult.planets[1]?.house}</span>
                  </div>

                  <div className="bg-stone-950/70 p-3 rounded-xl border border-stone-800/80">
                    <span className="text-[10px] text-stone-500 uppercase tracking-wider block">Ascendente (AC)</span>
                    <div className="font-semibold text-stone-100 flex items-center gap-1.5 mt-0.5">
                      <span className="text-orange-400 font-bold">AC</span>
                      <span>{ascendantPlanet?.sign} {ascendantPlanet?.degreeInSign}°{ascendantPlanet?.minuteInSign}&apos;</span>
                    </div>
                    <span className="text-[11px] text-stone-400 block mt-0.5">Puerta de encarnación</span>
                  </div>

                  <div className="bg-stone-950/70 p-3 rounded-xl border border-stone-800/80">
                    <span className="text-[10px] text-stone-500 uppercase tracking-wider block">Nodo Norte (Dharma)</span>
                    <div className="font-semibold text-stone-100 flex items-center gap-1.5 mt-0.5">
                      <span className="text-emerald-400 font-bold">☊</span>
                      <span>{calculationResult.lunarNodes.northNode.sign} {calculationResult.lunarNodes.northNode.degreeInSign}°</span>
                    </div>
                    <span className="text-[11px] text-stone-400 block mt-0.5">Casa {calculationResult.lunarNodes.northNode.house}</span>
                  </div>
                </div>
              </div>

              {/* Gráficos Dinámicos: Ondas Sinusoidales y Diagrama de Cuerdas */}
              <TransitChartsSection
                natalPlanets={calculationResult.planets}
                transitDate={calculationResult.currentTransits.transitDate}
                activeTransits={calculationResult.currentTransits.activeTransits}
              />

              {/* Catálogo Completo de Posiciones Planetarias, Casas y Aspectario */}
              <PlanetaryTable
                planets={calculationResult.planets}
                houses={calculationResult.houses}
                aspects={calculationResult.aspects}
                birthData={calculationResult.birthData}
              />

              {/* 3 Tarjetas de Síntesis de Ciclos y Acceso Rápido */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* 1. Ciclo de Vida */}
                <div className="bg-stone-900/90 border border-stone-800 hover:border-emerald-500/40 rounded-2xl p-5 space-y-3 transition-all flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 flex items-center gap-1">
                        ☊ Ciclo de Vida
                      </span>
                      <span className="text-xs text-stone-500 font-mono">
                        Nacimiento ↔ Muerte
                      </span>
                    </div>
                    <h3 className="font-serif text-base font-bold text-stone-100">
                      De {calculationResult.lunarNodes.southNode.sign} a {calculationResult.lunarNodes.northNode.sign}
                    </h3>
                    <p className="text-xs text-stone-400">
                      Nodo Norte en Casa {calculationResult.lunarNodes.northNode.house} • Nodo Sur en Casa {calculationResult.lunarNodes.southNode.house}
                    </p>
                    <div className="pt-1">
                      <span className="text-[11px] font-semibold text-stone-400 block mb-1">
                        Dirección del ciclo vital:
                      </span>
                      <p className="text-xs text-stone-300 bg-stone-950 p-2.5 rounded-lg border border-stone-800 leading-relaxed">
                        {calculationResult.lunarNodes.northNode.dharmaDirection}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('lunarNodes')}
                    className="w-full mt-3 py-2 px-3 rounded-xl bg-stone-950 hover:bg-stone-800 border border-stone-800 hover:border-emerald-500/40 text-xs font-medium text-emerald-300 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <span>Explorar Ciclo de Vida</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* 2. Septenio Actual (7 Años) */}
                <div className="bg-stone-900/90 border border-stone-800 hover:border-amber-500/40 rounded-2xl p-5 space-y-3 transition-all flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-amber-500/20 text-amber-300">
                        Septenio {calculationResult.currentSeptenio.number}: {calculationResult.currentSeptenio.ageRange}
                      </span>
                      <span className="text-xs text-stone-500 font-mono">
                        {calculationResult.exactAge.formatted}
                      </span>
                    </div>
                    <h3 className="font-serif text-base font-bold text-stone-100">
                      {calculationResult.currentSeptenio.archetypalTitle}
                    </h3>
                    <p className="text-xs text-stone-400 italic">
                      &ldquo;{calculationResult.currentSeptenio.coreQuestion}&rdquo;
                    </p>
                    <div className="pt-1">
                      <span className="text-[11px] font-semibold text-stone-400 block mb-1">
                        Pulso de este período de 7 años:
                      </span>
                      <p className="text-xs text-stone-300 bg-stone-950 p-2.5 rounded-lg border border-stone-800 leading-relaxed">
                        {calculationResult.currentSeptenio.ageSpecificChallenges[0]}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('septenio')}
                    className="w-full mt-3 py-2 px-3 rounded-xl bg-stone-950 hover:bg-stone-800 border border-stone-800 hover:border-amber-500/40 text-xs font-medium text-amber-300 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <span>Explorar Septenio (7 Años)</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* 3. Ciclo Anual */}
                <div className="bg-stone-900/90 border border-stone-800 hover:border-purple-500/40 rounded-2xl p-5 space-y-3 transition-all flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-purple-500/20 text-purple-300">
                        Ciclo Anual • Año {calculationResult.yearOfLife.currentYearOfLife}
                      </span>
                      <span className="text-xs text-stone-500 font-mono">
                        Ritmo de 12 Meses
                      </span>
                    </div>
                    <h3 className="font-serif text-base font-bold text-stone-100">
                      {calculationResult.yearOfLife.annualCoreTheme}
                    </h3>
                    <p className="text-xs text-stone-400">
                      Regente del ciclo: <strong className="text-amber-300">{calculationResult.yearOfLife.lordOfYear}</strong> (Casa {calculationResult.yearOfLife.profectionHouse})
                    </p>
                    <div className="pt-1">
                      <span className="text-[11px] font-semibold text-stone-400 block mb-1">
                        Casa activada {calculationResult.yearOfLife.profectionHouse}:
                      </span>
                      <p className="text-xs text-stone-300 bg-stone-950 p-2.5 rounded-lg border border-stone-800 leading-relaxed">
                        {calculationResult.yearOfLife.activatedHouseTheme}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('yearOfLife')}
                    className="w-full mt-3 py-2 px-3 rounded-xl bg-stone-950 hover:bg-stone-800 border border-stone-800 hover:border-purple-500/40 text-xs font-medium text-purple-300 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <span>Explorar Ciclo Anual</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Catálogo de Lecturas y Servicios Biográficos Disponibles */}
              <div className="bg-stone-900/90 border border-stone-800 rounded-2xl p-6 shadow-xl space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-stone-800">
                  <div>
                    <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/30 inline-flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      Ecosistema Faro Biográfico
                    </span>
                    <h2 className="font-serif text-xl sm:text-2xl font-bold text-stone-100 mt-2">
                      Catálogo de Lecturas y Servicios Disponibles
                    </h2>
                    <p className="text-xs text-stone-400 mt-0.5">
                      Explora todas las formas de acceder a tu mapa vital: desde notificaciones diarias por Web Push y correo hasta reportes completos con IA y consultoría 1 a 1.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSubscriptionModal('credits')}
                    className="self-start sm:self-auto px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>Ver Planes & Monedero</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {/* 1. Faro Diario por WhatsApp */}
                  <div className="flex flex-col justify-between p-4.5 rounded-xl border border-emerald-500/30 bg-gradient-to-b from-emerald-950/20 to-stone-950 hover:border-emerald-500/60 transition-all space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          5 Días Gratis
                        </span>
                        <MessageSquare className="w-4 h-4 text-emerald-400" />
                      </div>
                      <h3 className="font-serif font-bold text-base text-stone-100">
                        Faro Diario (Web Push &amp; Correo)
                      </h3>
                      <p className="text-[11px] text-stone-400 leading-relaxed">
                        Tránsitos activos, aspectos benéficos y clima del día. Notificación directa en tu navegador y respaldo por correo cada mañana. Incluye 5 días de prueba sin costo y sin tarjeta.
                      </p>
                      <div className="text-emerald-300 font-bold text-sm pt-1">
                        $7.99 USD <span className="text-[11px] font-normal text-stone-400">/ mes tras prueba</span>
                      </div>
                    </div>
                    <div className="space-y-2 pt-2 border-t border-stone-800/80">
                      <button
                        type="button"
                        onClick={() => openSubscriptionModal('services')}
                        className="w-full py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-stone-950 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Headphones className="w-3.5 h-3.5" />
                        <span>Probar 5 días gratis</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('transits')}
                        className="w-full py-1.5 px-3 rounded-lg bg-stone-950 hover:bg-stone-800 border border-stone-800 text-[11px] text-stone-300 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      >
                        <span>Ver Ciclo Diario</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* 2. Informe Integral con IA */}
                  <div className="flex flex-col justify-between p-4.5 rounded-xl border border-stone-800 bg-stone-950 hover:border-stone-700 transition-all space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                          Pago por Reporte
                        </span>
                        <BookOpen className="w-4 h-4 text-purple-400" />
                      </div>
                      <h3 className="font-serif font-bold text-base text-stone-100">
                        Informe Integral de Trayectoria (IA)
                      </h3>
                      <p className="text-[11px] text-stone-400 leading-relaxed">
                        Los 5 puntos interpretativos completos: Eje Nodal, Septenios, Profeción Anual, Tránsitos y Síntesis del Alma con exportación a PDF.
                      </p>
                      <div className="text-purple-300 font-bold text-sm pt-1">
                        1 Crédito <span className="text-[11px] font-normal text-stone-400">(¡5 Gratis de bienvenida!)</span>
                      </div>
                    </div>
                    <div className="space-y-2 pt-2 border-t border-stone-800/80">
                      <button
                        type="button"
                        onClick={() => setActiveTab('synthesis')}
                        className="w-full py-2 px-3 rounded-lg bg-stone-850 hover:bg-stone-800 border border-stone-700 text-purple-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Generar con IA</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openSubscriptionModal('credits')}
                        className="w-full py-1.5 px-3 rounded-lg bg-stone-950 hover:bg-stone-800 border border-stone-800 text-[11px] text-stone-400 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      >
                        <span>Packs desde $1.99/u</span>
                      </button>
                    </div>
                  </div>

                  {/* 3. Rectificación Artesanal */}
                  <div className="flex flex-col justify-between p-4.5 rounded-xl border border-stone-800 bg-stone-950 hover:border-stone-700 transition-all space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          Servicio Artesanal
                        </span>
                        <Clock className="w-4 h-4 text-emerald-400" />
                      </div>
                      <h3 className="font-serif font-bold text-base text-stone-100">
                        Rectificación Biográfica de Carta Natal
                      </h3>
                      <p className="text-[11px] text-stone-400 leading-relaxed">
                        Determinación exacta al minuto de tu hora de nacimiento mediante técnica de atacires y eventos pasados. Entrega en 3 días.
                      </p>
                      <div className="text-emerald-300 font-bold text-sm pt-1">
                        $80.00 USD <span className="text-[11px] font-normal text-stone-400">(pago único)</span>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-stone-800/80">
                      <button
                        type="button"
                        onClick={() => openSubscriptionModal('services')}
                        className="w-full py-2 px-3 rounded-lg bg-stone-850 hover:bg-stone-800 border border-stone-700 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Solicitar Rectificación</span>
                      </button>
                    </div>
                  </div>

                  {/* 4. Consultas 1 a 1 */}
                  <div className="flex flex-col justify-between p-4.5 rounded-xl border border-stone-800 bg-stone-950 hover:border-stone-700 transition-all space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                          Sesión Individual
                        </span>
                        <MessageSquare className="w-4 h-4 text-cyan-400" />
                      </div>
                      <h3 className="font-serif font-bold text-base text-stone-100">
                        Consultas Privadas 1 a 1
                      </h3>
                      <p className="text-[11px] text-stone-400 leading-relaxed">
                        Sesión personalizada (60-90 min) de acompañamiento en crisis evolutivas, septenios, vocación y sentido vital con agenda previa.
                      </p>
                      <div className="text-emerald-400 font-bold text-sm pt-1">
                        Tarifa acordada <span className="text-[11px] font-normal text-stone-400">(coordinación por correo)</span>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-stone-800/80">
                      <a
                        href="mailto:joseluis@farobiografico.com?subject=Consulta%20Privada%20Individual%20-%20Faro%20Biogr%C3%A1fico"
                        className="w-full py-2 px-3 rounded-lg bg-stone-850 hover:bg-emerald-950/60 border border-stone-700 hover:border-emerald-500/50 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Solicitar por Correo</span>
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'septenio' && (
            <SeptenioTimeline
              currentSeptenio={calculationResult.currentSeptenio}
              allSeptenios={calculationResult.allSeptenios}
              exactAgeFormatted={calculationResult.exactAge.formatted}
              exactAgeYears={calculationResult.exactAge.years}
            />
          )}

          {activeTab === 'lunarNodes' && (
            <LunarNodeCompass
              lunarNodes={calculationResult.lunarNodes}
              septenioTitle={calculationResult.currentSeptenio.archetypalTitle}
            />
          )}

          {activeTab === 'yearOfLife' && (
            <YearOfLifeCard yearOfLife={calculationResult.yearOfLife} />
          )}

          {activeTab === 'transits' && (
            <TransitsPanel
              transitDate={calculationResult.currentTransits.transitDate}
              transitPlanets={calculationResult.currentTransits.transitPlanets}
              activeTransits={calculationResult.currentTransits.activeTransits}
              onOpenSubscriptionModal={() => openSubscriptionConfirmModal()}
            />
          )}

          {activeTab === 'synthesis' && (
            <DeepSynthesisCard
              calculation={calculationResult}
              onOpenCreditsModal={() => openSubscriptionModal('credits')}
              onOpenSubscriptionModal={() => openSubscriptionModal('services')}
            />
          )}

          {/* Navegación secuencial al final de cada página de análisis */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-stone-800/80">
            <div>
              {prevTab && (
                <button
                  type="button"
                  onClick={() => goToTab(prevTab.id)}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4 text-amber-400" />
                  <span>Anterior: {prevTab.label}</span>
                </button>
              )}
            </div>

            <span className="text-[11px] text-stone-400 text-center">
              Análisis {currentTabIndex + 1} de {tabs.length}
            </span>

            <div>
              {nextTab && (
                <button
                  type="button"
                  onClick={() => goToTab(nextTab.id)}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-stone-950 text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer"
                >
                  <span>Siguiente: {nextTab.label}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Modal de Monedero y Recarga de Créditos */}
      <CreditModal
        isOpen={isCreditModalOpen}
        onClose={() => setIsCreditModalOpen(false)}
        onCreditsUpdated={(newBal) => setCreditBalance(newBal)}
        onOpenLegal={openLegalModal}
        initialTab={creditModalTab}
        currentBirthData={birthData}
        onRequestSubscribeFaroDiario={(checkoutUrl, provider) => {
          setIsCreditModalOpen(false);
          openSubscriptionConfirmModal(checkoutUrl, provider);
        }}
      />

      {/* Modal de Confirmación de Datos Natales y WhatsApp para Faro Diario */}
      <SubscriptionConfirmModal
        isOpen={isSubscriptionConfirmOpen}
        onClose={() => setIsSubscriptionConfirmOpen(false)}
        currentBirthData={birthData}
        onApplyBirthData={(updatedData) => {
          setBirthData(updatedData);
        }}
        checkoutUrl={pendingCheckoutUrl}
        initialProvider={pendingProvider}
      />

      {/* Modal de Recuperación y Carga de Perfil en Dispositivos Nuevos */}
      <RestoreProfileModal
        isOpen={isRestoreProfileOpen}
        onClose={() => setIsRestoreProfileOpen(false)}
        onProfileRestored={(restoredData) => {
          setBirthData(restoredData);
        }}
      />

      {/* Modal de Centro Legal, Términos y Cumplimiento (Compliance / MoR) */}
      <LegalModal
        isOpen={isLegalModalOpen}
        onClose={() => setIsLegalModalOpen(false)}
        initialTab={legalModalTab}
      />

      {/* Modal Acerca de Faro Biográfico */}
      <AboutModal
        isOpen={isAboutModalOpen}
        onClose={() => setIsAboutModalOpen(false)}
        onOpenLegal={(tab) => openLegalModal(tab)}
      />

      {/* Modal / Toast de Notificación de Pago de Polar.sh */}
      {paymentNotice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-md bg-stone-900 border border-stone-800 rounded-2xl shadow-2xl p-6 overflow-hidden">
            <div className="flex items-start gap-4">
              <div
                className={`p-3 rounded-xl shrink-0 ${
                  paymentNotice.type === 'success'
                    ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400'
                    : 'bg-amber-500/10 border border-amber-500/20 text-amber-400'
                }`}
              >
                {paymentNotice.type === 'success' ? (
                  <CheckCircle2 className="w-6 h-6" />
                ) : (
                  <AlertCircle className="w-6 h-6" />
                )}
              </div>
              <div className="flex-1 space-y-1.5">
                <h3 className="font-serif font-bold text-lg text-stone-100">
                  {paymentNotice.title}
                </h3>
                <p className="text-sm text-stone-300 leading-relaxed">
                  {paymentNotice.message}
                </p>
                {paymentNotice.creditsAdded && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-semibold mt-2">
                    <Sparkles className="w-3.5 h-3.5" />
                    +{paymentNotice.creditsAdded} Créditos Acreditados
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setPaymentNotice(null)}
                className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-medium text-sm transition-colors text-center shadow-lg shadow-amber-500/20"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer con información de cumplimiento y enlaces legales exigidos por Polar.sh */}
      <footer className="border-t border-stone-800 bg-stone-900/70 py-8 text-xs text-stone-400">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="text-center md:text-left">
              <span className="font-serif font-bold text-stone-200 text-sm block">
                Faro Biográfico • Plataforma SaaS de Análisis de Desarrollo Personal
              </span>
              <p className="text-stone-400 text-[11px] mt-0.5 max-w-xl">
                Cálculos astronómicos de alta precisión, cronología de septenios (Steiner &amp; Lievegoed) e informes automatizados asistidos por IA. Herramienta de auto-observación y consultoría.
              </p>
            </div>

            {/* Enlaces legales obligatorios para aprobación de pasarela */}
            <div className="flex flex-wrap items-center justify-center md:justify-end gap-x-4 gap-y-2 text-stone-300 text-xs">
              <button
                type="button"
                onClick={() => setIsAboutModalOpen(true)}
                className="hover:text-amber-300 transition-colors cursor-pointer"
              >
                Acerca de
              </button>
              <span className="text-stone-700">•</span>
              <button
                type="button"
                onClick={() => openLegalModal('terms')}
                className="hover:text-purple-300 transition-colors cursor-pointer"
              >
                Términos de Servicio
              </button>
              <span className="text-stone-700">•</span>
              <button
                type="button"
                onClick={() => openLegalModal('refund')}
                className="hover:text-emerald-300 transition-colors cursor-pointer"
              >
                Política de Reembolso
              </button>
              <span className="text-stone-700">•</span>
              <button
                type="button"
                onClick={() => openLegalModal('privacy')}
                className="hover:text-blue-300 transition-colors cursor-pointer"
              >
                Privacidad y Datos
              </button>
              <span className="text-stone-700">•</span>
              <button
                type="button"
                onClick={() => openLegalModal('compliance')}
                className="hover:text-amber-300 transition-colors cursor-pointer"
              >
                Aviso Legal &amp; Compliance
              </button>
            </div>
          </div>

          <div className="border-t border-stone-800/80 pt-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] text-stone-500">
            <div>
              © {new Date().getFullYear()} Faro Biográfico. Pagos seguros procesados por <strong className="text-stone-400">PayPal Business</strong> y <strong className="text-stone-400">Payphone Ecuador</strong>.
            </div>
            <div className="flex items-center gap-3 text-stone-400">
              <span>Soporte: joseluis@farobiografico.com</span>
              <span>•</span>
              <span>Moneda: USD</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

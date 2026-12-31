import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { computeSwissEphemerisChart } from './swissEphemeris.js';
import { generateGuaranteedCompleteSynthesis } from './comprehensiveSynthesisFallback.js';
import {
  generateSynthesisReading,
  getResolvedApiKey,
  getResolvedDeepSeekApiKey,
} from './synthesisEngine.js';
import { reportDeveloperError, getDeveloperErrorRegistry } from '../lib/errorLogger.js';
import { analyzeBiographicalSeptenios } from '../lib/gemini.js';
import { analyzeBiographicalSeptenios as analyzeBiographicalSepteniosDeepSeek } from '../lib/deepseek.js';
import {
  upsertBiografia,
  getUserById,
  getUserByEmail,
  createUser,
  updateUser,
  upsertUserProfile,
  getUserByEmailOrWhatsApp,
  addUserCredits,
  consumeUserCredit,
  getSupabaseConfigDiagnostic,
} from '../lib/db.js';
import {
  upsertSubscription,
  cancelSubscription,
  checkAndSyncSubscriptionStatus,
  renewSubscriptionByExternalId,
  getUserSubscriptions,
} from '../lib/subscriptions.js';
import { getDailyAudio } from '../lib/dailyAudioCache.js';
import {
  upsertPushSubscription,
  removePushSubscription,
  getPushSubscriptionsForUser,
  getUserNotificationPrefs,
  updateUserNotificationPrefs,
} from '../lib/pushSubscriptions.js';
import { runDailyAudioGeneration } from './scheduler/dailyAudioScheduler.js';
import { computeDailyTransitsPoint4 } from './scheduler/dailyTransits.js';
import { generateDailyAudio } from './scheduler/audioGenerator.js';
import { getSignedAudioUrl } from './scheduler/audioStorage.js';
import {
  isWebPushConfigured,
  sendWebPushToSubscription,
} from './scheduler/webPushSender.js';
import { sendDailyFaroEmail } from './scheduler/emailSender.js';
import { computeAnnualTransits } from './scheduler/annualTransits.js';
import {
  getEgmContextForUser,
  applyEgmUserAction,
  recordDailyRead,
} from '../lib/egmStore.js';

dotenv.config();

const app = express();

function resolvePort(): number {
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    const cliPort = parseInt(process.argv[portArgIndex + 1], 10);
    if (!Number.isNaN(cliPort) && cliPort > 0 && cliPort !== 8080) {
      return cliPort;
    }
  }
  if (process.env.APP_PORT) {
    const p = parseInt(process.env.APP_PORT, 10);
    if (!Number.isNaN(p) && p > 0) return p;
  }
  if (process.env.DEFAULT_APP_PORT) {
    const p = parseInt(process.env.DEFAULT_APP_PORT, 10);
    if (!Number.isNaN(p) && p > 0) return p;
  }
  if (process.env.PORT && process.env.PORT !== '8080') {
    const p = parseInt(process.env.PORT, 10);
    if (!Number.isNaN(p) && p > 0) return p;
  }
  return 3000;
}

const PORT = resolvePort();

// Prevent express.json from hanging when run inside serverless environments (e.g. Vercel)
// where req.body has already been pre-parsed and the stream ended.
app.use((req, res, next) => {
  if (req.body && typeof req.body === 'object') {
    (req as any)._body = true;
  }
  next();
});

app.use(express.json({ limit: '5mb' }));

// Middleware to normalize rewritten paths from Vercel Serverless Function proxy
app.use((req, res, next) => {
  try {
    const rawUrl = req.url || '/';
    const parsed = new URL(rawUrl, 'http://localhost');
    const qPath = parsed.searchParams.get('__path') || (req.query?.__path as string | undefined);

    if (qPath) {
      parsed.searchParams.delete('__path');
      const remainingQs = parsed.searchParams.toString();
      const cleanPath = String(Array.isArray(qPath) ? qPath.join('/') : qPath).replace(/^\/+/, '');
      req.url = `/api/${cleanPath}${remainingQs ? `?${remainingQs}` : ''}`;
    } else {
      const matchedPath = (
        req.headers['x-vercel-matched-path'] ||
        req.headers['x-matched-path'] ||
        req.headers['x-forwarded-uri']
      ) as string | undefined;
      if (
        matchedPath &&
        matchedPath.startsWith('/api/') &&
        !matchedPath.startsWith('/api/index') &&
        !matchedPath.startsWith('/api/[')
      ) {
        req.url = matchedPath;
      }
    }
  } catch {}
  next();
});

// Lazy GoogleGenAI client
let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getResolvedApiKey();
  if (!apiKey) {
    return null;
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
    });
  }
  return geminiClient;
}

// Health check endpoint
app.get(['/api/health', '/health'], (req, res) => {
  res.json({
    status: 'ok',
    hasGeminiKey: Boolean(getResolvedApiKey()),
    hasDeepSeekKey: Boolean(getResolvedDeepSeekApiKey()),
    providers: {
      paypal: Boolean(
        process.env.PAYPAL_CLIENT_ID ||
        process.env.PAYPAL_CHECKOUT_URL_SINGLE ||
        process.env.PAYPAL_CHECKOUT_URL_PACK5 ||
        process.env.PAYPAL_CHECKOUT_URL_FARO_DIARIO
      ),
      payphone: Boolean(
        process.env.PAYPHONE_TOKEN ||
        process.env.PAYPHONE_URL_SINGLE ||
        process.env.PAYPHONE_URL_PACK5 ||
        process.env.PAYPHONE_URL_FARO_DIARIO
      ),
    },
    hasPayPal: Boolean(
      process.env.PAYPAL_CLIENT_ID ||
      process.env.PAYPAL_CHECKOUT_URL_SINGLE ||
      process.env.PAYPAL_CHECKOUT_URL_PACK5 ||
      process.env.PAYPAL_CHECKOUT_URL_FARO_DIARIO
    ),
    hasPayphone: Boolean(
      process.env.PAYPHONE_TOKEN ||
      process.env.PAYPHONE_URL_SINGLE ||
      process.env.PAYPHONE_URL_PACK5 ||
      process.env.PAYPHONE_URL_FARO_DIARIO
    ),
    supabase: getSupabaseConfigDiagnostic(),
    paypalMode: process.env.PAYPAL_MODE || 'live',
  });
});

// Billing, Products & Consulting Services Configuration endpoint (PayPal + Payphone)
app.get(['/api/billing/config', '/billing/config'], (req, res) => {
  const hasLivePayPal = Boolean(
    process.env.PAYPAL_CLIENT_ID ||
    process.env.PAYPAL_CHECKOUT_URL_SINGLE ||
    process.env.PAYPAL_CHECKOUT_URL_PACK5 ||
    process.env.PAYPAL_CHECKOUT_URL_FARO_DIARIO
  );

  const hasLivePayphone = Boolean(
    process.env.PAYPHONE_TOKEN ||
    process.env.PAYPHONE_URL_SINGLE ||
    process.env.PAYPHONE_URL_PACK5 ||
    process.env.PAYPHONE_URL_FARO_DIARIO
  );

  const rawFaroUrl = process.env.PAYPAL_CHECKOUT_URL_FARO_DIARIO || null;
  const extractedPlanFromUrl = rawFaroUrl?.match(/plan_id=([^&]+)/i)?.[1] || null;
  const rawPlanId = process.env.PAYPAL_PLAN_ID_FARO_DIARIO || '';
  const resolvedFaroPlanId =
    rawPlanId && !rawPlanId.startsWith('PROD-') ? rawPlanId : extractedPlanFromUrl || rawPlanId || null;

  res.json({
    primaryProvider: 'paypal',
    secondaryProvider: 'payphone',
    payphoneMode: hasLivePayphone ? 'auto' : 'manual',
    currency: 'USD',
    paypalClientId: process.env.PAYPAL_CLIENT_ID || null,
    paypalMode: process.env.PAYPAL_MODE || 'live',
    hasLivePayPal,
    hasLivePayphone,
    // 1. Paquetes de Créditos para "Faro Biográfico" (Reportes con IA)
    plans: [
      {
        id: 'pack_single',
        name: '1 Reporte de Trayectoria Vital',
        tagline: 'Ideal para autoconocimiento y análisis personal',
        type: 'one_time',
        typeLabel: 'Pago único (One-time purchase)',
        credits: 1,
        price: 3.99,
        netEstimateUsd: 3.49,
        checkoutUrl: process.env.PAYPAL_CHECKOUT_URL_SINGLE || null,
        paypalCheckoutUrl: process.env.PAYPAL_CHECKOUT_URL_SINGLE || null,
        payphoneCheckoutUrl: process.env.PAYPHONE_URL_SINGLE || null,
        features: [
          '1 Reporte de Análisis Biográfico completo con IA',
          'Desglose de ejes de crecimiento y potencial evolutivo',
          'Clima del septenio y dinámica de tránsitos temporales',
          'Exportación e impresión en PDF de alta calidad',
        ],
      },
      {
        id: 'pack_family',
        name: 'Pack 5 Reportes de Análisis',
        tagline: 'Más Popular • Para ti y tus vínculos cercanos',
        type: 'one_time',
        typeLabel: 'Pago único (One-time purchase)',
        credits: 5,
        price: 14.99,
        unitPriceUsd: 2.99,
        netEstimateUsd: 14.10,
        popular: true,
        savingsPercent: 25,
        checkoutUrl: process.env.PAYPAL_CHECKOUT_URL_PACK5 || null,
        paypalCheckoutUrl: process.env.PAYPAL_CHECKOUT_URL_PACK5 || null,
        payphoneCheckoutUrl: process.env.PAYPHONE_URL_PACK5 || null,
        features: [
          '5 Créditos sin fecha de caducidad',
          'Equivale a solo $2.99 USD por reporte (Ahorro 25%)',
          'Comparativa de ciclos vitales y tránsitos',
          'Soporte de cálculo y procesamiento prioritario',
        ],
      },
      {
        id: 'pack_professional',
        name: 'Pack Profesional (15 Reportes)',
        tagline: 'Para facilitadores, biógrafos y consultores',
        type: 'one_time',
        typeLabel: 'Pago único (One-time purchase)',
        credits: 15,
        price: 29.99,
        unitPriceUsd: 1.99,
        netEstimateUsd: 28.50,
        savingsPercent: 50,
        checkoutUrl: process.env.PAYPAL_CHECKOUT_URL_PACK15 || null,
        paypalCheckoutUrl: process.env.PAYPAL_CHECKOUT_URL_PACK15 || null,
        payphoneCheckoutUrl: process.env.PAYPHONE_URL_PACK15 || null,
        features: [
          '15 Créditos sin caducidad temporal',
          'Equivale a solo $1.99 USD por reporte (Ahorro 50%)',
          'Licencia de uso para consultoría de desarrollo',
          'Informes y comparativas para mentorías profesionales',
        ],
      },
    ],
    // 2. Servicios Continuos y Consultoría
    services: [
      {
        id: 'service_faro_diario',
        name: 'Faro Diario - Suscripción Audio WhatsApp & Web',
        tagline: 'Audio de sincronización vital matutino generado con IA (5 días gratis sin tarjeta)',
        type: 'subscription',
        typeLabel: '5 días gratis • Luego $7.99/mes',
        price: 7.99,
        billingInterval: 'mes',
        netEstimateUsd: 7.35,
        checkoutUrl: rawFaroUrl,
        paypalCheckoutUrl: rawFaroUrl,
        payphoneCheckoutUrl: process.env.PAYPHONE_URL_FARO_DIARIO || null,
        paypalPlanId: resolvedFaroPlanId,
        deliverable: 'Nota de voz matutina y reproductor web privado (Nodo Lunar + Septenio + Nodo Anual + Tránsitos del día)',
        features: [
          '5 días de prueba sin costo y sin ingresar tarjeta (válido para PayPal y Payphone)',
          'Síntesis matutina personalizada generada cada día con IA',
          'Entrega diaria por notificación Web Push, correo y reproductor web',
          'Pasados los 5 días, paga $7.99/mes vía PayPal o Payphone Ecuador para continuar',
        ],
      },
      {
        id: 'service_rectificacion',
        name: 'Rectificación Biográfica de Carta Natal (Artesanal)',
        tagline: 'Auditoría astronómica y verificación biográfica manual',
        type: 'one_time',
        typeLabel: 'Pago único (One-time purchase)',
        price: 80.00,
        netEstimateUsd: 76.50,
        deliverable: 'Entrega en 3 días laborables mediante revisión manual con atacires y formulario estructurado',
        checkoutUrl: process.env.PAYPAL_CHECKOUT_URL_RECTIFICACION || null,
        paypalCheckoutUrl: process.env.PAYPAL_CHECKOUT_URL_RECTIFICACION || null,
        payphoneCheckoutUrl: process.env.PAYPHONE_URL_RECTIFICACION || null,
        features: [
          'Revisión manual minuciosa y artesanal con técnica de atacires',
          'Formulario estructurado de eventos vitales e hitos pasados',
          'Ajuste y determinación exacta al minuto/segundo de nacimiento',
          'Entrega en 3 días laborables con informe y efemérides corregidas',
        ],
      },
      {
        id: 'service_consultas',
        name: 'Consultas Privadas Individuales',
        tagline: 'Sesión personalizada 1 a 1 de orientación y desarrollo',
        type: 'custom',
        typeLabel: 'Tarifa acordada / Contacto directo WhatsApp',
        price: null,
        deliverable: 'Coordinación directa por WhatsApp (+593 99 942 9478) para agendar tu sesión personalizada',
        checkoutUrl: null,
        paypalCheckoutUrl: null,
        payphoneCheckoutUrl: null,
        calendarUrl: 'https://wa.me/593999429478?text=Hola%2C%20me%20gustar%C3%ADa%20coordinar%20una%20Consulta%20Privada%20Individual%20de%20Biograf%C3%ADa%20Vital.',
        features: [
          'Sesión individual personalizada 1 a 1 (60 - 90 min)',
          'Profundización en septenios, crisis evolutivas y dirección vocacional',
          'Contacto directo vía WhatsApp (+593 99 942 9478)',
          'Horarios flexibles y atención personalizada',
        ],
      },
    ],
  });
});

// Helpers de sesión firmada para proteger perfiles de usuario y créditos
function getProfileTokenSecret(): string {
  return (
    process.env.PROFILE_TOKEN_SECRET ||
    process.env.SCHEDULER_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'faro-biografico-session-signing-key'
  );
}

function signProfileToken(userId: string, email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      email: email.toLowerCase(),
      exp: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30 días
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getProfileTokenSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyProfileToken(token?: string | null): { userId: string; email: string } | null {
  if (!token || typeof token !== 'string') return null;
  const clean = token.replace(/^Bearer\s+/i, '').trim();
  const parts = clean.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getProfileTokenSecret())
    .update(payload)
    .digest('base64url');
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded?.uid || !decoded?.email || (decoded.exp && Date.now() > decoded.exp)) {
      return null;
    }
    return { userId: String(decoded.uid), email: String(decoded.email).toLowerCase() };
  } catch {
    return null;
  }
}

function extractRequestProfileToken(req: express.Request): { userId: string; email: string } | null {
  const authHeader = (req.headers['authorization'] || req.headers['x-profile-token']) as string | undefined;
  return verifyProfileToken(authHeader);
}

// ========================================================
// PAYPAL BUSINESS INTEGRATION (API & WEBHOOKS)
// ========================================================
function getPayPalApiBase(): string {
  const mode = (process.env.PAYPAL_MODE || 'live').toLowerCase();
  return mode === 'sandbox'
    ? 'https://api-m.sandbox.paypal.com'
    : 'https://api-m.paypal.com';
}

async function getPayPalAccessToken(): Promise<string | null> {
  const clientId = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;

  try {
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await fetch(`${getPayPalApiBase()}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (!res.ok) {
      const errText = await res.text();
      console.error('[PayPal Auth] Error obtaining access token:', errText);
      return null;
    }
    const data = (await res.json()) as any;
    return data.access_token || null;
  } catch (err) {
    console.error('[PayPal Auth] Network error obtaining token:', err);
    return null;
  }
}

// Crear orden de cobro en PayPal (para paquetes de créditos o servicios únicos)
app.post(['/api/paypal/create-order', '/paypal/create-order'], async (req, res) => {
  try {
    const { planId, serviceId, email } = req.body || {};
    const accessToken = await getPayPalAccessToken();
    if (!accessToken) {
      return res.status(503).json({
        success: false,
        error: 'Las credenciales de PayPal (PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET) no están configuradas en el servidor.',
      });
    }

    let value = '3.99';
    let description = '1 Reporte de Trayectoria Vital';
    if (planId === 'pack_professional' || planId === 'pack15') {
      value = '29.99';
      description = 'Pack Profesional (15 Reportes Biográficos)';
    } else if (planId === 'pack_family' || planId === 'pack5') {
      value = '14.99';
      description = 'Pack 5 Reportes de Análisis Biográfico';
    } else if (serviceId === 'service_rectificacion') {
      value = '80.00';
      description = 'Rectificación Biográfica de Carta Natal (Artesanal)';
    }

    const appUrl = (process.env.APP_URL || 'https://www.farobiografico.com').replace(/\/+$/, '');
    const returnUrl = `${appUrl}/?payment=success&provider=paypal&plan=${planId || ''}&service=${serviceId || ''}`;
    const cancelUrl = `${appUrl}/?payment=cancelled&provider=paypal`;

    const orderPayload = {
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: `faro_${Date.now()}`,
          description,
          custom_id: email ? String(email).trim().toLowerCase() : undefined,
          amount: {
            currency_code: 'USD',
            value,
          },
        },
      ],
      application_context: {
        brand_name: 'Faro Biográfico',
        locale: 'es-ES',
        landing_page: 'BILLING',
        user_action: 'PAY_NOW',
        return_url: returnUrl,
        cancel_url: cancelUrl,
      },
    };

    const resp = await fetch(`${getPayPalApiBase()}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(orderPayload),
    });

    const data = (await resp.json()) as any;
    if (!resp.ok) {
      console.error('[PayPal Create Order Error]', data);
      return res.status(resp.status).json({ success: false, error: data.message || 'Error al crear orden en PayPal' });
    }

    const approvalUrl = data.links?.find((l: any) => l.rel === 'approve')?.href;
    return res.json({
      success: true,
      orderId: data.id,
      approvalUrl,
    });
  } catch (err: any) {
    console.error('Error creating PayPal order:', err);
    return res.status(500).json({ success: false, error: err.message || 'Error interno en PayPal' });
  }
});

// Capturar orden aprobada en PayPal y acreditar créditos
app.post(['/api/paypal/capture-order', '/paypal/capture-order'], async (req, res) => {
  try {
    const { orderId, planId, email } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ success: false, error: 'orderId es requerido' });
    }

    const accessToken = await getPayPalAccessToken();
    if (!accessToken) {
      return res.status(503).json({ success: false, error: 'Credenciales de PayPal no configuradas' });
    }

    const resp = await fetch(`${getPayPalApiBase()}/v2/checkout/orders/${orderId}/capture`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    const captureData = (await resp.json()) as any;
    if (!resp.ok || captureData.status !== 'COMPLETED') {
      console.error('[PayPal Capture Error]', captureData);
      return res.status(resp.status || 400).json({
        success: false,
        error: captureData?.message || 'No se pudo completar el cobro en PayPal.',
      });
    }

    const payerEmail = (
      email ||
      captureData.payer?.email_address ||
      captureData.purchase_units?.[0]?.custom_id ||
      ''
    )
      .trim()
      .toLowerCase();

    const amountVal = parseFloat(captureData.purchase_units?.[0]?.payments?.captures?.[0]?.amount?.value || '0');
    let creditsAdded = 0;
    if (amountVal >= 25) creditsAdded = 15;
    else if (amountVal >= 10) creditsAdded = 5;
    else if (amountVal >= 3) creditsAdded = 1;

    let newBalance: number | undefined;
    if (payerEmail && creditsAdded > 0) {
      try {
        let user = await getUserByEmail(payerEmail);
        if (!user) {
          user = await createUser({
            email: payerEmail,
            nombre: captureData.payer?.name?.given_name || payerEmail.split('@')[0],
            fecha_nacimiento: '1990-01-01',
            suscripcion_activa: false,
          });
        }
        if (user) {
          newBalance = await addUserCredits(user.id, creditsAdded);
          console.log(`[PayPal Capture] +${creditsAdded} créditos acreditados a ${payerEmail}. Balance: ${newBalance}`);
        }
      } catch (dbErr: any) {
        console.warn('[PayPal Capture] Advertencia al sincronizar en Supabase:', dbErr.message);
      }
    }

    return res.json({
      success: true,
      status: captureData.status,
      orderId: captureData.id,
      creditsAdded,
      balance: newBalance,
    });
  } catch (err: any) {
    console.error('Error capturing PayPal order:', err);
    return res.status(500).json({ success: false, error: err.message || 'Error capturando orden de PayPal' });
  }
});

// Receptor de Webhooks de PayPal (para suscripciones y pagos completados)
app.post(['/api/paypal/webhook', '/paypal/webhook'], async (req, res) => {
  try {
    const webhookId = process.env.PAYPAL_WEBHOOK_ID;
    if (webhookId) {
      const accessToken = await getPayPalAccessToken();
      const transmissionId = req.headers['paypal-transmission-id'] as string | undefined;
      const transmissionTime = req.headers['paypal-transmission-time'] as string | undefined;
      const certUrl = req.headers['paypal-cert-url'] as string | undefined;
      const authAlgo = req.headers['paypal-auth-algo'] as string | undefined;
      const transmissionSig = req.headers['paypal-transmission-sig'] as string | undefined;

      if (!accessToken || !transmissionId || !transmissionTime || !certUrl || !authAlgo || !transmissionSig) {
        return res.status(401).json({ error: 'Cabeceras de firma de PayPal ausentes' });
      }

      const verifyRes = await fetch(`${getPayPalApiBase()}/v1/notifications/verify-webhook-signature`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          auth_algo: authAlgo,
          cert_url: certUrl,
          transmission_id: transmissionId,
          transmission_sig: transmissionSig,
          transmission_time: transmissionTime,
          webhook_id: webhookId,
          webhook_event: req.body,
        }),
      });
      const verifyData = (await verifyRes.json()) as any;
      if (!verifyRes.ok || verifyData?.verification_status !== 'SUCCESS') {
        console.warn('[PayPal Webhook] Firma inválida rechazada:', verifyData);
        return res.status(401).json({ error: 'Firma de webhook PayPal inválida' });
      }
    }

    const eventType = String(req.body?.event_type || '');
    const resource = req.body?.resource || {};
    console.log(`[PayPal Webhook] Evento recibido: ${eventType}`, { id: resource?.id });

    const billingAgreementId = resource?.billing_agreement_id ? String(resource.billing_agreement_id) : null;
    if (eventType === 'PAYMENT.SALE.COMPLETED' && billingAgreementId) {
      try {
        let nextEnd: string | undefined;
        const accessToken = await getPayPalAccessToken();
        if (accessToken) {
          const subRes = await fetch(`${getPayPalApiBase()}/v1/billing/subscriptions/${billingAgreementId}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (subRes.ok) {
            const subData = (await subRes.json()) as any;
            nextEnd = subData?.billing_info?.next_billing_time || undefined;
          }
        }
        await renewSubscriptionByExternalId(billingAgreementId, nextEnd);
        console.log(`[PayPal Webhook] Renovación/cobro mensual aplicado a suscripción ${billingAgreementId}`);
      } catch (renewErr: any) {
        console.warn('[PayPal Webhook] Error renovando suscripción tras cobro:', renewErr?.message || renewErr);
      }
    }

    const customerEmail = String(
      resource?.subscriber?.email_address ||
      resource?.payer?.email_address ||
      resource?.custom_id ||
      ''
    )
      .trim()
      .toLowerCase();

    if (customerEmail) {
      try {
        let user = await getUserByEmail(customerEmail);
        if (!user && (eventType.includes('SUBSCRIPTION') || eventType.includes('PAYMENT'))) {
          user = await createUser({
            email: customerEmail,
            nombre: resource?.subscriber?.name?.given_name || customerEmail.split('@')[0],
            fecha_nacimiento: '1990-01-01',
            suscripcion_activa: false,
          });
        }

        if (user) {
          if (
            eventType === 'BILLING.SUBSCRIPTION.ACTIVATED' ||
            eventType === 'BILLING.SUBSCRIPTION.RE-ACTIVATED' ||
            ((eventType === 'BILLING.SUBSCRIPTION.CREATED' || eventType === 'BILLING.SUBSCRIPTION.UPDATED') &&
              String(resource?.status || '').toUpperCase() === 'ACTIVE')
          ) {
            const subId = String(resource?.id || `sub_pp_${user.id}`);
            const planId = String(resource?.plan_id || 'faro_diario_mensual');
            const startTime = resource?.start_time || new Date().toISOString();
            const nextBilling =
              resource?.billing_info?.next_billing_time ||
              new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString();

            await upsertSubscription({
              userId: user.id,
              subscriptionId: subId,
              planId,
              status: 'active',
              currentPeriodStart: startTime,
              currentPeriodEnd: nextBilling,
            });
            await checkAndSyncSubscriptionStatus(user.id);
            console.log(`[PayPal Webhook] Suscripción activada/actualizada para ${customerEmail}`);
          } else if (
            eventType === 'BILLING.SUBSCRIPTION.CANCELLED' ||
            eventType === 'BILLING.SUBSCRIPTION.EXPIRED' ||
            eventType === 'BILLING.SUBSCRIPTION.SUSPENDED'
          ) {
            if (resource?.id) {
              await cancelSubscription(String(resource.id));
              console.log(`[PayPal Webhook] Suscripción cancelada/suspendida: ${resource.id}`);
            }
          } else if (eventType === 'PAYMENT.CAPTURE.COMPLETED' || eventType === 'CHECKOUT.ORDER.APPROVED') {
            const amountVal = parseFloat(resource?.amount?.value || '0');
            let credits = 0;
            if (amountVal >= 25) credits = 15;
            else if (amountVal >= 10) credits = 5;
            else if (amountVal >= 3) credits = 1;
            if (credits > 0) {
              await addUserCredits(user.id, credits);
              console.log(`[PayPal Webhook] +${credits} créditos acreditados a ${customerEmail}`);
            }
          }
        }
      } catch (dbErr: any) {
        console.warn('[PayPal Webhook] Error al sincronizar Supabase:', dbErr.message);
      }
    }

    return res.json({ received: true, event: eventType, provider: 'paypal' });
  } catch (err: any) {
    console.error('Error in PayPal webhook:', err);
    return res.status(500).json({ error: 'Error procesando webhook PayPal' });
  }
});

// ========================================================
// PAYPHONE ECUADOR INTEGRATION (API, WEBHOOKS & MANUAL WHATSAPP)
// ========================================================

// Registrar solicitud manual de pago Payphone en Supabase y notificar por WhatsApp al administrador
app.post(['/api/payphone/request-manual', '/payphone/request-manual'], async (req, res) => {
  try {
    const {
      planId,
      serviceId,
      email,
      nombre,
      name,
      whatsapp,
      fecha_nacimiento,
      birthDate,
      hora_nacimiento,
      birthTime,
      lugar_nacimiento,
      placeName,
      latitude,
      longitude,
      timezone,
    } = req.body || {};

    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(nombre || name || '').trim();
    const cleanWhatsapp = String(whatsapp || '').trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return res.status(400).json({ success: false, error: 'Ingresa un correo electrónico válido.' });
    }
    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ success: false, error: 'Ingresa tu nombre completo.' });
    }
    if (!cleanWhatsapp || cleanWhatsapp.replace(/[^\d]/g, '').length < 8) {
      return res.status(400).json({
        success: false,
        error: 'Ingresa tu número de WhatsApp con código de país (ej. +593 99 942 9478).',
      });
    }

    let itemLabel = '1 Reporte de Trayectoria Vital (1 crédito)';
    let amountUsd = 3.99;
    if (planId === 'pack_professional' || planId === 'pack15') {
      itemLabel = 'Pack Profesional (15 Reportes / 15 créditos)';
      amountUsd = 29.99;
    } else if (planId === 'pack_family' || planId === 'pack5') {
      itemLabel = 'Pack 5 Reportes de Análisis (5 créditos)';
      amountUsd = 14.99;
    } else if (serviceId === 'service_faro_diario' || planId === 'faro_diario') {
      itemLabel = 'Faro Diario - Suscripción Mensual Audio WhatsApp & Web';
      amountUsd = 7.99;
    } else if (serviceId === 'service_rectificacion') {
      itemLabel = 'Rectificación Biográfica de Carta Natal (Artesanal)';
      amountUsd = 80.0;
    }

    let savedUser: any = null;
    let dbWarning: string | null = null;
    try {
      const tokenData = extractRequestProfileToken(req);
      const existing = await getUserByEmail(cleanEmail);
      const birthVal = String(fecha_nacimiento || birthDate || '').trim().slice(0, 10);

      if (!existing) {
        savedUser = await upsertUserProfile({
          email: cleanEmail,
          nombre: cleanName,
          fecha_nacimiento: birthVal || '1990-01-01',
          hora_nacimiento: hora_nacimiento || birthTime || '12:00',
          lugar_nacimiento: lugar_nacimiento || placeName || 'Ecuador',
          latitude: typeof latitude === 'number' ? latitude : null,
          longitude: typeof longitude === 'number' ? longitude : null,
          timezone: timezone || 'America/Guayaquil',
          whatsapp: cleanWhatsapp,
          credits: 5,
        });
      } else if (tokenData && tokenData.userId === existing.id) {
        savedUser = await upsertUserProfile({
          email: cleanEmail,
          nombre: cleanName,
          fecha_nacimiento: birthVal || existing.fecha_nacimiento || '1990-01-01',
          hora_nacimiento: hora_nacimiento || birthTime || existing.hora_nacimiento || '12:00',
          lugar_nacimiento: lugar_nacimiento || placeName || existing.lugar_nacimiento || 'Ecuador',
          latitude: typeof latitude === 'number' ? latitude : existing.latitude,
          longitude: typeof longitude === 'number' ? longitude : existing.longitude,
          timezone: timezone || existing.timezone || 'America/Guayaquil',
          whatsapp: cleanWhatsapp,
        });
      } else {
        // Usuario existente sin sesión verificada: actualizar WhatsApp solo si aún no tenía o coincide
        if (!existing.whatsapp) {
          savedUser = await updateUser(existing.id, {
            whatsapp: cleanWhatsapp.replace(/[\s\-\(\)]/g, ''),
            updated_at: new Date().toISOString(),
          });
        } else {
          savedUser = existing;
        }
      }
    } catch (dbErr: any) {
      dbWarning = dbErr?.message || String(dbErr);
      console.warn('[Payphone Manual] Error guardando usuario en Supabase:', dbWarning);
    }

    return res.json({
      success: true,
      mode: 'manual_email',
      itemLabel,
      amountUsd,
      userSaved: Boolean(savedUser),
      userId: savedUser?.id || null,
      warning: dbWarning,
    });
  } catch (err: any) {
    console.error('Error en /api/payphone/request-manual:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Error registrando solicitud de pago Payphone',
    });
  }
});

// Crear o preparar transacción en Payphone (vía API o Enlace directo)
app.post(['/api/payphone/create-payment', '/payphone/create-payment'], async (req, res) => {
  try {
    const { planId, serviceId, email, phoneNumber } = req.body || {};
    const token = process.env.PAYPHONE_TOKEN;

    let amountCents = 399; // $3.99 USD
    if (planId === 'pack_professional' || planId === 'pack15') amountCents = 2999;
    else if (planId === 'pack_family' || planId === 'pack5') amountCents = 1499;
    else if (serviceId === 'service_faro_diario') amountCents = 799;
    else if (serviceId === 'service_rectificacion') amountCents = 8000;

    const appUrl = (process.env.APP_URL || 'https://www.farobiografico.com').replace(/\/+$/, '');
    const clientTxId = `TX_${Date.now()}_${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

    // Si hay token de Payphone Developer configurado, invocar Button Prepare API
    if (token) {
      try {
        const cleanPhone = String(phoneNumber || '').replace(/[^\d]/g, '');
        const responseUrl = `${appUrl}/?payment=success&provider=payphone&plan=${planId || ''}&service=${serviceId || ''}`;
        const cancellationUrl = `${appUrl}/?payment=cancelled&provider=payphone`;

        const preparePayload: any = {
          responseUrl,
          cancellationUrl,
          amount: amountCents,
          amountWithoutTax: amountCents,
          amountWithTax: 0,
          tax: 0,
          service: 0,
          tip: 0,
          currency: 'USD',
          clientTransactionId: clientTxId,
          email: email ? String(email).trim().toLowerCase() : undefined,
        };

        if (cleanPhone) {
          preparePayload.phoneNumber = cleanPhone.startsWith('593') ? cleanPhone : `593${cleanPhone.replace(/^0+/, '')}`;
        }

        const payphoneRes = await fetch('https://pay.payphonetodoesposible.com/api/button/Prepare', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(preparePayload),
        });

        const prepData = (await payphoneRes.json()) as any;
        if (payphoneRes.ok && prepData.payWithCard) {
          return res.json({
            success: true,
            mode: 'api',
            paymentId: prepData.paymentId,
            payUrl: prepData.payWithCard,
            clientTransactionId: clientTxId,
          });
        } else {
          console.warn('[Payphone Prepare Fallback]', prepData);
        }
      } catch (apiErr: any) {
        console.warn('[Payphone Prepare Network Error]', apiErr.message);
      }
    }

    // Fallback a enlace directo configurado en variables de entorno
    let directUrl = process.env.PAYPHONE_URL_SINGLE || null;
    if (planId === 'pack_professional' || planId === 'pack15') directUrl = process.env.PAYPHONE_URL_PACK15 || directUrl;
    else if (planId === 'pack_family' || planId === 'pack5') directUrl = process.env.PAYPHONE_URL_PACK5 || directUrl;
    else if (serviceId === 'service_faro_diario') directUrl = process.env.PAYPHONE_URL_FARO_DIARIO || directUrl;
    else if (serviceId === 'service_rectificacion') directUrl = process.env.PAYPHONE_URL_RECTIFICACION || directUrl;

    return res.json({
      success: true,
      mode: 'link',
      payUrl: directUrl,
      clientTransactionId: clientTxId,
    });
  } catch (err: any) {
    console.error('Error creating Payphone payment:', err);
    return res.status(500).json({ success: false, error: err.message || 'Error en Payphone' });
  }
});

// Confirmar transacción de Payphone
app.post(['/api/payphone/confirm', '/payphone/confirm'], async (req, res) => {
  try {
    const { id, clientTransactionId, planId, serviceId, email } = req.body || {};
    const token = process.env.PAYPHONE_TOKEN;

    if (!id || !clientTransactionId) {
      return res.status(400).json({
        success: false,
        error: 'Se requieren id y clientTransactionId para confirmar el pago en Payphone.',
      });
    }

    if (!token) {
      return res.status(503).json({
        success: false,
        error: 'PAYPHONE_TOKEN no está configurado en el servidor para confirmar transacciones.',
      });
    }

    let isApproved = false;
    let confirmedAmountCents = 0;

    try {
      const confirmRes = await fetch('https://pay.payphonetodoesposible.com/api/button/Confirm', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: Number(id), clientTxId: String(clientTransactionId) }),
      });

      const confirmData = (await confirmRes.json()) as any;
      if (confirmRes.ok && (confirmData.transactionStatus === 'Approved' || confirmData.statusCode === 3)) {
        isApproved = true;
        confirmedAmountCents = Number(confirmData.amount || 0);
      } else {
        console.warn('[Payphone Confirm Failed]', confirmData);
      }
    } catch (err: any) {
      console.warn('[Payphone Confirm Error]', err.message);
    }

    if (!isApproved) {
      return res.status(400).json({ success: false, error: 'Transacción no aprobada por Payphone' });
    }

    let creditsAdded = 0;
    const isSubscription =
      (serviceId === 'service_faro_diario' || planId === 'faro_diario') &&
      confirmedAmountCents >= 700;

    if (!isSubscription) {
      if (confirmedAmountCents >= 2500) creditsAdded = 15;
      else if (confirmedAmountCents >= 1200) creditsAdded = 5;
      else if (confirmedAmountCents >= 300) creditsAdded = 1;
    }

    const userEmail = String(email || '').trim().toLowerCase();
    let newBalance: number | undefined;

    if (userEmail) {
      try {
        let user = await getUserByEmail(userEmail);
        if (!user) {
          user = await createUser({
            email: userEmail,
            nombre: userEmail.split('@')[0],
            fecha_nacimiento: '1990-01-01',
            suscripcion_activa: false,
          });
        }
        if (user) {
          if (isSubscription) {
            await upsertSubscription({
              userId: user.id,
              subscriptionId: `payphone_${clientTransactionId || id || Date.now()}`,
              planId: 'faro_diario_mensual',
              status: 'active',
              currentPeriodStart: new Date().toISOString(),
              currentPeriodEnd: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString(),
            });
            await checkAndSyncSubscriptionStatus(user.id);
            console.log(`[Payphone] Suscripción activada para ${userEmail}`);
          } else if (creditsAdded > 0) {
            newBalance = await addUserCredits(user.id, creditsAdded);
            console.log(`[Payphone] +${creditsAdded} créditos acreditados a ${userEmail}`);
          }
        }
      } catch (dbErr: any) {
        console.warn('[Payphone DB sync error]:', dbErr.message);
      }
    }

    return res.json({
      success: true,
      status: 'Approved',
      creditsAdded,
      balance: newBalance,
    });
  } catch (err: any) {
    console.error('Error confirming Payphone payment:', err);
    return res.status(500).json({ success: false, error: err.message || 'Error confirmando Payphone' });
  }
});

// Receptor Webhook de Payphone
app.post(['/api/payphone/webhook', '/payphone/webhook'], async (req, res) => {
  try {
    const { id, clientTxId, clientTransactionId, transactionStatus, email, optionalParameter } = req.body || {};
    const txId = clientTransactionId || clientTxId;
    console.log('[Payphone Webhook]', { id, txId, transactionStatus });

    const token = process.env.PAYPHONE_TOKEN;
    if (transactionStatus === 'Approved' && token && id && txId) {
      const confirmRes = await fetch('https://pay.payphonetodoesposible.com/api/button/Confirm', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: Number(id), clientTxId: String(txId) }),
      });
      const confirmData = (await confirmRes.json()) as any;
      if (confirmRes.ok && (confirmData.transactionStatus === 'Approved' || confirmData.statusCode === 3)) {
        const amountCents = Number(confirmData.amount || 0);
        let credits = 0;
        if (amountCents >= 2500) credits = 15;
        else if (amountCents >= 1200) credits = 5;
        else if (amountCents >= 300) credits = 1;

        const userEmail = String(email || confirmData.email || optionalParameter || '').trim().toLowerCase();
        if (userEmail && credits > 0) {
          const user = await getUserByEmail(userEmail);
          if (user) {
            await addUserCredits(user.id, credits);
          }
        }
      }
    }

    return res.json({ received: true, provider: 'payphone' });
  } catch (err: any) {
    console.error('Error in Payphone webhook:', err);
    return res.status(500).json({ error: 'Error procesando webhook Payphone' });
  }
});

// Guardar o actualizar perfil natal del usuario (protegido contra suplantación)
app.post(['/api/user/profile', '/user/profile'], async (req, res) => {
  try {
    const {
      email,
      nombre,
      name,
      fecha_nacimiento,
      birthDate,
      hora_nacimiento,
      birthTime,
      lugar_nacimiento,
      placeName,
      latitude,
      lat,
      longitude,
      lng,
      timezone,
      ianaTimeZone,
      whatsapp,
      clientCredits,
    } = req.body || {};

    const userEmail = String(email || '').trim().toLowerCase();
    if (!userEmail || !userEmail.includes('@')) {
      return res.status(400).json({ success: false, error: 'El correo electrónico es requerido para vincular tu suscripción.' });
    }

    const birthDateVal = String(fecha_nacimiento || birthDate || '').trim().slice(0, 10);
    if (!birthDateVal) {
      return res.status(400).json({ success: false, error: 'La fecha de nacimiento es requerida.' });
    }

    const tokenData = extractRequestProfileToken(req);
    const existing = await getUserByEmail(userEmail);

    if (existing) {
      const hasValidSession = tokenData && tokenData.userId === existing.id;
      const existingBirth = String(existing.fecha_nacimiento || '').slice(0, 10);
      const matchesBirth = existingBirth === birthDateVal || existingBirth === '1990-01-01';

      if (!hasValidSession && !matchesBirth) {
        return res.status(403).json({
          success: false,
          error:
            'Este correo ya tiene una ficha registrada. Recupera tu sesión desde el botón "Mi Perfil" verificando tu fecha de nacimiento actual para poder modificarla.',
        });
      }
    }

    const safeInitialCredits =
      existing
        ? undefined
        : typeof clientCredits === 'number' && clientCredits >= 0 && clientCredits <= 20
        ? Math.floor(clientCredits)
        : 5;

    const saved = await upsertUserProfile({
      email: userEmail,
      nombre: nombre || name || 'Suscriptor',
      fecha_nacimiento: birthDateVal,
      hora_nacimiento: hora_nacimiento || birthTime || '12:00',
      lugar_nacimiento: lugar_nacimiento || placeName || 'Desconocido',
      latitude: typeof latitude === 'number' ? latitude : (lat ? Number(lat) : null),
      longitude: typeof longitude === 'number' ? longitude : (lng ? Number(lng) : null),
      timezone: timezone || ianaTimeZone || 'America/Bogota',
      whatsapp: whatsapp || null,
      credits: safeInitialCredits,
    });

    const profileToken = signProfileToken(saved.id, saved.email);

    return res.json({
      success: true,
      profileToken,
      user: {
        id: saved.id,
        email: saved.email,
        nombre: saved.nombre,
        fecha_nacimiento: saved.fecha_nacimiento,
        hora_nacimiento: saved.hora_nacimiento,
        lugar_nacimiento: saved.lugar_nacimiento,
        latitude: saved.latitude,
        longitude: saved.longitude,
        timezone: saved.timezone,
        whatsapp: saved.whatsapp,
        credits: typeof saved.credits === 'number' ? saved.credits : 5,
        suscripcion_activa: Boolean(saved.suscripcion_activa),
      },
    });
  } catch (error: any) {
    console.error('Error al guardar perfil de usuario:', error);
    const rawMsg = error?.message || 'Error al guardar perfil';
    const friendlyMsg = rawMsg.includes('Invalid path specified in request URL')
      ? 'Error de configuración en SUPABASE_URL en Vercel: asegúrate de que sea únicamente https://TU_PROYECTO.supabase.co (sin rutas adicionales como /rest/v1 o /dashboard).'
      : rawMsg;
    return res.status(500).json({ success: false, error: friendlyMsg });
  }
});

// Recuperar perfil natal del usuario (exige token de sesión o verificación por fecha de nacimiento)
app.get(['/api/user/profile', '/user/profile'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    const query = (req.query.q || req.query.email || req.query.whatsapp || req.query.identifier) as string;
    const birthDateParam = (req.query.birthDate || req.query.fecha_nacimiento || '') as string;

    let user: any = null;

    if (tokenData) {
      user = await getUserById(tokenData.userId);
    } else {
      if (!query || query.trim().length < 3) {
        return res.status(400).json({ success: false, error: 'Ingresa un correo o número de WhatsApp válido.' });
      }
      if (!birthDateParam || birthDateParam.trim().length < 8) {
        return res.status(400).json({
          success: false,
          requiresVerification: true,
          error: 'Por seguridad, ingresa también tu fecha de nacimiento para verificar tu identidad.',
        });
      }

      user = await getUserByEmailOrWhatsApp(query);
      if (!user) {
        return res.json({ success: true, found: false, message: 'No se encontró un perfil registrado con esos datos.' });
      }

      const storedBirth = String(user.fecha_nacimiento || '').slice(0, 10);
      const providedBirth = birthDateParam.trim().slice(0, 10);
      if (storedBirth !== providedBirth && storedBirth !== '1990-01-01') {
        return res.status(403).json({
          success: false,
          error: 'La fecha de nacimiento no coincide con el perfil registrado. Verifica tus datos o escríbenos por WhatsApp.',
        });
      }
    }

    if (!user) {
      return res.json({ success: true, found: false, message: 'No se encontró un perfil registrado.' });
    }

    const profileToken = signProfileToken(user.id, user.email);

    return res.json({
      success: true,
      found: true,
      profileToken,
      user: {
        id: user.id,
        email: user.email,
        nombre: user.nombre,
        fecha_nacimiento: user.fecha_nacimiento,
        hora_nacimiento: user.hora_nacimiento,
        lugar_nacimiento: user.lugar_nacimiento,
        latitude: user.latitude,
        longitude: user.longitude,
        timezone: user.timezone,
        whatsapp: user.whatsapp,
        credits: typeof user.credits === 'number' ? user.credits : 5,
        suscripcion_activa: Boolean(user.suscripcion_activa),
      },
    });
  } catch (error: any) {
    console.error('Error al consultar perfil de usuario:', error);
    const rawMsg = error?.message || 'Error al buscar perfil';
    const friendlyMsg = rawMsg.includes('Invalid path specified in request URL')
      ? 'Error de configuración en SUPABASE_URL en Vercel: asegúrate de que sea únicamente https://TU_PROYECTO.supabase.co (sin rutas adicionales).'
      : rawMsg;
    return res.status(500).json({ success: false, error: friendlyMsg });
  }
});

// Sincronizar o consumir créditos persistentes del usuario autenticado por token
app.post(['/api/user/credits/consume', '/user/credits/consume'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    if (!tokenData) {
      return res.status(401).json({ success: false, error: 'Sesión de perfil no vinculada o expirada.' });
    }

    const result = await consumeUserCredit(tokenData.userId);
    return res.json({
      success: result.success,
      credits: result.credits,
    });
  } catch (error: any) {
    console.error('Error al consumir crédito en Supabase:', error);
    return res.status(500).json({ success: false, error: error.message || 'Error al actualizar créditos' });
  }
});

// Activar prueba gratuita propia de 5 días para Faro Diario (sin tarjeta, válida para PayPal y Payphone)
app.post(['/api/user/start-trial', '/user/start-trial'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    const {
      email,
      nombre,
      name,
      fecha_nacimiento,
      birthDate,
      hora_nacimiento,
      birthTime,
      lugar_nacimiento,
      placeName,
      latitude,
      longitude,
      timezone,
      ianaTimeZone,
    } = req.body || {};

    let user: any = null;
    if (tokenData) {
      user = await getUserById(tokenData.userId);
    }

    const userEmail = String(email || tokenData?.email || '').trim().toLowerCase();
    if (!user && (!userEmail || !userEmail.includes('@'))) {
      return res.status(400).json({ success: false, error: 'Ingresa un correo electrónico válido para iniciar tus 5 días gratis.' });
    }

    const birthDateVal = String(fecha_nacimiento || birthDate || '').trim();
    if (!user && !birthDateVal) {
      return res.status(400).json({ success: false, error: 'Ingresa tu fecha de nacimiento para personalizar Faro Diario.' });
    }

    if (!user) {
      const existing = await getUserByEmail(userEmail);
      if (existing) {
        const storedBirth = String(existing.fecha_nacimiento || '').slice(0, 10);
        const providedBirth = birthDateVal.slice(0, 10);
        if (storedBirth !== providedBirth && storedBirth !== '1990-01-01') {
          return res.status(403).json({
            success: false,
            error: 'Este correo ya tiene un perfil registrado. Recupera tu sesión en "Mi Perfil" verificando tu fecha de nacimiento.',
          });
        }
        user = existing;
      } else {
        user = await upsertUserProfile({
          email: userEmail,
          nombre: nombre || name || 'Suscriptor',
          fecha_nacimiento: birthDateVal,
          hora_nacimiento: hora_nacimiento || birthTime || '12:00',
          lugar_nacimiento: lugar_nacimiento || placeName || 'Desconocido',
          latitude: typeof latitude === 'number' ? latitude : null,
          longitude: typeof longitude === 'number' ? longitude : null,
          timezone: timezone || ianaTimeZone || 'America/Guayaquil',
          whatsapp: null,
        });
      }
    }

    const subs = await getUserSubscriptions(user.id);
    const nowMs = Date.now();
    const activeSub = subs.find(
      (s: any) =>
        s.status === 'active' &&
        s.current_period_end &&
        new Date(s.current_period_end).getTime() > nowMs,
    );

    const profileToken = signProfileToken(user.id, user.email);

    if (activeSub) {
      const isTrial =
        activeSub.plan_id === 'faro_diario_trial' ||
        String(activeSub.polar_subscription_id || '').startsWith('trial_5d_');
      return res.json({
        success: true,
        alreadyActive: true,
        isTrial,
        trialEndsAt: activeSub.current_period_end,
        profileToken,
        user: {
          id: user.id,
          email: user.email,
          nombre: user.nombre,
          credits: typeof user.credits === 'number' ? user.credits : 5,
          suscripcion_activa: true,
        },
        message: isTrial
          ? `Tu prueba gratuita ya está activa hasta el ${String(activeSub.current_period_end).slice(0, 10)}.`
          : 'Ya tienes una suscripción activa a Faro Diario.',
      });
    }

    const usedTrial = subs.some(
      (s: any) =>
        s.plan_id === 'faro_diario_trial' ||
        String(s.polar_subscription_id || '').startsWith('trial_5d_'),
    );
    if (usedTrial) {
      return res.status(409).json({
        success: false,
        trialExhausted: true,
        profileToken,
        error:
          'Ya utilizaste tu prueba gratuita de 5 días. Para continuar con Faro Diario ($7.99 USD/mes), realiza tu pago vía PayPal o Payphone.',
      });
    }

    const startIso = new Date(nowMs).toISOString();
    const endIso = new Date(nowMs + 5 * 24 * 60 * 60 * 1000).toISOString();
    await upsertSubscription({
      userId: user.id,
      subscriptionId: `trial_5d_${user.id}`,
      planId: 'faro_diario_trial',
      status: 'active',
      currentPeriodStart: startIso,
      currentPeriodEnd: endIso,
    });

    return res.json({
      success: true,
      alreadyActive: false,
      isTrial: true,
      trialEndsAt: endIso,
      profileToken,
      user: {
        id: user.id,
        email: user.email,
        nombre: user.nombre,
        credits: typeof user.credits === 'number' ? user.credits : 5,
        suscripcion_activa: true,
      },
      message: `¡Prueba gratuita de 5 días activada! Disfruta Faro Diario hasta el ${endIso.slice(0, 10)}. Luego podrás continuar pagando $7.99 USD/mes vía PayPal o Payphone.`,
    });
  } catch (error: any) {
    console.error('Error iniciando prueba gratuita de 5 días:', error);
    return res.status(500).json({
      success: false,
      error: error?.message || 'No se pudo activar la prueba gratuita de 5 días.',
    });
  }
});

// Obtener el audio matutino más reciente del suscriptor para el reproductor web
app.get(['/api/user/daily-audio', '/user/daily-audio'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    if (!tokenData) {
      return res.status(401).json({ success: false, error: 'Vincula tu perfil primero para escuchar tu audio diario.' });
    }

    const user = await getUserById(tokenData.userId);
    if (!user || !user.suscripcion_activa) {
      return res.status(403).json({ success: false, error: 'Requiere suscripción activa a Faro Diario.' });
    }

    const targetDate = String(req.query.date || new Date().toISOString().split('T')[0]);
    const cached = await getDailyAudio(user.id, targetDate);
    if (!cached || cached.status !== 'ready') {
      return res.json({ success: true, available: false });
    }

    const signedUrl = (await getSignedAudioUrl(user.id, targetDate)) || cached.audio_url;
    // Registrar lectura en la capa ligera Goldfish (sin bloquear la respuesta)
    recordDailyRead(user.id).catch(() => {});

    return res.json({
      success: true,
      available: true,
      fecha: cached.fecha,
      audioUrl: signedUrl,
      textoGenerado: cached.texto_generado,
    });
  } catch (error: any) {
    console.error('Error al obtener audio diario del usuario:', error);
    return res.status(500).json({ success: false, error: error.message || 'Error al obtener audio diario' });
  }
});

// Endpoint de prueba instantánea para generar y escuchar el audio diario con los datos del usuario
app.post(['/api/scheduler/test-audio', '/scheduler/test-audio'], async (req, res) => {
  try {
    const { nombre, fecha_nacimiento, hora_nacimiento, lugar_nacimiento, latitude, longitude, timezone } = req.body || {};

    const userForCalc = {
      id: 'test_user',
      nombre: nombre || 'Viajero de la Vida',
      fecha_nacimiento: fecha_nacimiento || '1990-05-15',
      hora_nacimiento: hora_nacimiento || '12:00',
      lugar_nacimiento: lugar_nacimiento || 'Madrid, España',
      latitude: typeof latitude === 'number' ? latitude : 40.4168,
      longitude: typeof longitude === 'number' ? longitude : -3.7038,
      timezone: timezone || 'Europe/Madrid',
    };

    const targetDate = new Date();
    // 1. Calcular tránsitos astronómicos del día con Swiss Ephemeris
    const transits = await computeDailyTransitsPoint4(userForCalc, targetDate);

    // 2. Generar el audio de voz con Gemini TTS
    const { audioBuffer, textoGenerado } = await generateDailyAudio(userForCalc, transits);

    // Convertir el buffer a Base64 para reproducción inmediata en el navegador
    const base64Audio = audioBuffer.toString('base64');
    const audioDataUrl = `data:audio/wav;base64,${base64Audio}`;

    return res.json({
      success: true,
      textoPunto4: transits.textoPunto4,
      textoGenerado,
      audioDataUrl,
      aspectosBeneficos: transits.aspectosBeneficos,
      aspectosConflictivos: transits.aspectosConflictivos,
      fecha: transits.fecha,
    });
  } catch (error: any) {
    console.error('Error en /api/scheduler/test-audio:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Error al generar audio de prueba',
    });
  }
});

// Online Geocoding endpoint using OpenStreetMap (Nominatim) & Open-Meteo for Timezone
app.get(['/api/geocode', '/geocode'], async (req, res) => {
  const query = req.query.q as string;
  if (!query || query.trim().length < 2) {
    return res.status(400).json({
      success: false,
      error: 'Debes proporcionar un nombre de ciudad o ubicación válido.',
    });
  }

  try {
    const encodedQuery = encodeURIComponent(query.trim());
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?q=${encodedQuery}&format=json&addressdetails=1&limit=1`;

    const geoRes = await fetch(nominatimUrl, {
      headers: {
        'User-Agent': 'CartaNatalAntroposofica/1.0 (https://ai.studio)',
        'Accept-Language': 'es,en',
      },
    });

    if (!geoRes.ok) {
      throw new Error(`Error en servicio de geocodificación: ${geoRes.statusText}`);
    }

    const geoData = (await geoRes.json()) as any[];
    if (!geoData || geoData.length === 0) {
      return res.json({
        success: false,
        found: false,
        error: `No se encontraron resultados en Internet para "${query}".`,
      });
    }

    const firstResult = geoData[0];
    const lat = parseFloat(firstResult.lat);
    const lng = parseFloat(firstResult.lon);
    const displayName = firstResult.display_name;

    // Get exact timezone offset via Open-Meteo
    let timezoneOffset = Math.round(lng / 15); // astronomical initial fallback
    let timezoneName = 'Aproximado por meridiano';

    try {
      const tzRes = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&timezone=auto`
      );
      if (tzRes.ok) {
        const tzData = (await tzRes.json()) as any;
        if (typeof tzData.utc_offset_seconds === 'number') {
          timezoneOffset = tzData.utc_offset_seconds / 3600;
          timezoneName = tzData.timezone || timezoneName;
        }
      }
    } catch (tzErr) {
      console.warn('Error fetching timezone from Open-Meteo, using longitude approximation:', tzErr);
    }

    return res.json({
      success: true,
      found: true,
      source: 'internet',
      name: displayName,
      lat,
      lng,
      timezoneOffset,
      timezoneName,
      ianaTimeZone: timezoneName,
      country: firstResult.address?.country,
      city: firstResult.address?.city || firstResult.address?.town || firstResult.address?.village,
    });
  } catch (error: any) {
    console.error('Error in /api/geocode:', error);
    return res.status(500).json({
      success: false,
      found: false,
      error: `Error al buscar la ubicación en Internet: ${error.message}`,
    });
  }
});

// Swiss Ephemeris Calculation Endpoint
app.post(['/api/astrology/calculate', '/astrology/calculate'], (req, res) => {
  try {
    const birthData = req.body;
    if (!birthData || !birthData.birthDate || !birthData.birthTime) {
      return res.status(400).json({
        success: false,
        error: 'Faltan datos de nacimiento requeridos (fecha y hora).',
      });
    }

    const result = computeSwissEphemerisChart(birthData);
    return res.json({
      success: true,
      data: result,
      source: 'Swiss Ephemeris / Engine de Precisión',
    });
  } catch (error: any) {
    console.error('Error in /api/astrology/calculate:', error);
    return res.status(500).json({
      success: false,
      error: `Error al calcular carta natal: ${error.message}`,
    });
  }
});

// Utility helper to apply strict timeout on async operations
function withTimeout<T>(promise: Promise<T>, ms: number, errorMsg: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(errorMsg)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

// Helper to validate that a generated reading is genuinely complete and not truncated
function isReadingComplete(text: string, finishReason?: string): { complete: boolean; reason?: string } {
  if (!text || typeof text !== 'string') {
    return { complete: false, reason: 'Texto vacío' };
  }
  const clean = text.trim();
  if (clean.length < 800) {
    return { complete: false, reason: `Longitud insuficiente (${clean.length} caracteres)` };
  }
  if (finishReason === 'MAX_TOKENS') {
    return { complete: false, reason: 'El modelo alcanzó el límite máximo de tokens (MAX_TOKENS)' };
  }

  const hasSec1 = clean.includes('1.') || clean.includes('Esencia Biográfica');
  const hasSec2 = clean.includes('2.') || clean.includes('Brújula') || clean.includes('Brujula');
  const hasSec3 = clean.includes('3.') || clean.includes('Clima Vital') || clean.includes('Año de Vida');
  const hasSec4 =
    clean.includes('4.') ||
    clean.includes('Cualidad') ||
    clean.includes('Beneficios') ||
    clean.includes('Clima Diario') ||
    clean.includes('Alquimia') ||
    clean.includes('Tránsitos') ||
    clean.includes('Transitos') ||
    clean.includes('Cápsula de Audio');

  if (!hasSec1 || !hasSec2 || !hasSec3 || !hasSec4) {
    return { complete: false, reason: 'Falta alguna de las 4 secciones estructurales' };
  }

  return { complete: true };
}

// Endpoint para evaluar un septenio biográfico con Gemini Structured Outputs y persistir en BD
app.post(['/api/biografia/evaluar', '/biografia/evaluar'], async (req, res) => {
  try {
    const { user_id, septenio_num, recuerdos, patrones_clave } = req.body;

    if (!user_id || typeof user_id !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'El campo user_id es obligatorio y debe ser un UUID válido.',
      });
    }

    const septenioNumber = Number(septenio_num);
    if (!Number.isInteger(septenioNumber) || septenioNumber < 1 || septenioNumber > 7) {
      return res.status(400).json({
        success: false,
        error: 'El campo septenio_num debe ser un número entero entre 1 y 7.',
      });
    }

    if (!recuerdos || typeof recuerdos !== 'string' || !recuerdos.trim()) {
      return res.status(400).json({
        success: false,
        error: 'El campo recuerdos es obligatorio y debe contener una descripción válida.',
      });
    }

    let userContext: any = null;
    try {
      userContext = await getUserById(user_id);
    } catch (err: any) {
      console.warn(`[evaluar] No se pudo recuperar usuario ${user_id} de BD:`, err?.message);
    }

    const entradaSeptenio = {
      septenio_num: septenioNumber,
      recuerdos: recuerdos.trim(),
      patrones_previos: patrones_clave || null,
    };

    const evaluatorOptions = {
      contextoAdicional: userContext
        ? {
            nombre: userContext.nombre,
            fecha_nacimiento: userContext.fecha_nacimiento,
            lugar_nacimiento: userContext.lugar_nacimiento,
          }
        : null,
    };

    let interpretacion: any;
    if (getResolvedApiKey()) {
      interpretacion = await analyzeBiographicalSeptenios(entradaSeptenio, evaluatorOptions);
    } else if (getResolvedDeepSeekApiKey()) {
      interpretacion = await analyzeBiographicalSepteniosDeepSeek(entradaSeptenio, evaluatorOptions);
    } else {
      interpretacion = await analyzeBiographicalSeptenios(entradaSeptenio, evaluatorOptions);
    }

    const patronesAGuardar =
      patrones_clave && patrones_clave.trim()
        ? `${patrones_clave.trim()}\n\n[Hilos Conductores IA]: ${interpretacion.hilos_conductores.join('; ')}`
        : interpretacion.hilos_conductores.join('\n');

    let biografiaGuardada: any = null;
    let dbPersisted = true;
    let dbWarning: string | null = null;

    try {
      biografiaGuardada = await upsertBiografia({
        user_id,
        septenio_num: septenioNumber,
        recuerdos: recuerdos.trim(),
        patrones_clave: patronesAGuardar,
      });
    } catch (dbErr: any) {
      console.error('[evaluar] Error al guardar en base de datos:', dbErr?.message || dbErr);
      dbPersisted = false;
      dbWarning = `Evaluación generada con éxito, pero la persistencia en BD falló: ${dbErr?.message || 'Error de BD'}`;
    }

    return res.status(200).json({
      success: true,
      persisted: dbPersisted,
      warning: dbWarning,
      data: {
        biografia_id: biografiaGuardada?.id || null,
        user_id,
        septenio_num: septenioNumber,
        recuerdos: recuerdos.trim(),
        patrones_clave: biografiaGuardada?.patrones_clave || patronesAGuardar,
        hilos_conductores: interpretacion.hilos_conductores,
        septenio_analizado: interpretacion.septenio_analizado,
        sintesis_salutogenica: interpretacion.sintesis_salutogenica,
        modelo_utilizado: interpretacion.modelo_utilizado,
        timestamp: biografiaGuardada?.timestamp || new Date().toISOString(),
      },
    });
  } catch (error: any) {
    console.error('Error en /api/biografia/evaluar:', error);
    return res.status(500).json({
      success: false,
      error: error?.message || 'Error al evaluar el septenio biográfico',
    });
  }
});

// Endpoint para consultar el registro de errores del desarrollador con estadísticas de tasa límite
app.get(['/api/developer/errors', '/developer/errors'], (req, res) => {
  res.json({
    status: 'ok',
    registry: getDeveloperErrorRegistry(),
  });
});

// Gemini Synthesis Endpoint for Anthroposophic Biography & Astrological Transit Reading
app.post(['/api/synthesis', '/synthesis'], async (req, res) => {
  try {
    const result = await generateSynthesisReading(req.body);
    if (!result.success) {
      return res.status(503).json(result);
    }
    return res.status(200).json(result);
  } catch (error: any) {
    console.error('Error general en /api/synthesis:', error);
    await reportDeveloperError({
      category: 'SERVER_HANDLER_EXCEPTION',
      error,
      customMessage: `Excepción en endpoint /api/synthesis: ${error?.message || error}`,
      context: { bodyConsultante: req.body?.name },
    }).catch(() => {});

    return res.status(503).json({
      success: false,
      error:
        'El servicio de Inteligencia Artificial no pudo completar la lectura en este momento (tiempo de espera o error de servidor). Tu crédito NO ha sido consumido y tu saldo permanece intacto. Por favor, reintenta en unos instantes.',
      creditConsumed: false,
    });
  }
});

// Endpoint para disparar manualmente (POST) o via Vercel Cron (GET) la generación de audio diario
app.all(['/api/scheduler/run-daily', '/scheduler/run-daily'], async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const secret = process.env.CRON_SECRET || process.env.SCHEDULER_SECRET;
  if (secret) {
    const authHeader = req.headers['authorization'];
    const valid =
      authHeader === `Bearer ${process.env.CRON_SECRET}` ||
      authHeader === `Bearer ${process.env.SCHEDULER_SECRET}`;
    if (!valid) {
      return res.status(403).json({ error: 'Unauthorized' });
    }
  }
  try {
    const targetDate = (req.body?.date || req.query?.date || undefined) as string | undefined;
    const result = await runDailyAudioGeneration(targetDate);
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// ========================================================
// WEB PUSH (VAPID) & PREFERENCIAS DE CANALES FARO DIARIO
// ========================================================

// 1. Obtener clave pública VAPID para suscribir el navegador (nunca expone la clave privada)
app.get(['/api/notifications/vapid-public-key', '/notifications/vapid-public-key'], (_req, res) => {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || null;
  return res.json({
    success: true,
    configured: isWebPushConfigured(),
    publicKey,
  });
});

// 2. Guardar o actualizar una suscripción Web Push del navegador
app.post(['/api/notifications/push/subscribe', '/notifications/push/subscribe'], async (req, res) => {
  try {
    const { subscription, email } = req.body || {};
    const endpoint = subscription?.endpoint;
    const p256dh = subscription?.keys?.p256dh;
    const auth = subscription?.keys?.auth;

    if (!endpoint || !p256dh || !auth) {
      return res.status(400).json({
        success: false,
        error: 'Suscripción Web Push incompleta (faltan endpoint o keys).',
      });
    }

    const tokenData = extractRequestProfileToken(req);
    const saved = await upsertPushSubscription({
      userId: tokenData?.userId || null,
      email: tokenData?.email || email || null,
      endpoint,
      p256dh,
      auth,
      userAgent: req.headers['user-agent'] || null,
    });

    if (tokenData?.userId) {
      await updateUserNotificationPrefs(tokenData.userId, { notify_web_push: true }).catch(() => {});
    }

    return res.json({ success: true, id: saved.id });
  } catch (err: any) {
    console.error('[Push Subscribe] Error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Error guardando suscripción push' });
  }
});

// 3. Eliminar / pausar una suscripción Web Push por endpoint
app.post(['/api/notifications/push/unsubscribe', '/notifications/push/unsubscribe'], async (req, res) => {
  try {
    const endpoint = req.body?.endpoint || req.body?.subscription?.endpoint;
    if (!endpoint) {
      return res.status(400).json({ success: false, error: 'Se requiere el endpoint de la suscripción.' });
    }

    await removePushSubscription(String(endpoint));

    const tokenData = extractRequestProfileToken(req);
    if (tokenData?.userId) {
      const remaining = await getPushSubscriptionsForUser(tokenData.userId).catch(() => []);
      if (remaining.length === 0) {
        await updateUserNotificationPrefs(tokenData.userId, { notify_web_push: false }).catch(() => {});
      }
    }

    return res.json({ success: true });
  } catch (err: any) {
    console.error('[Push Unsubscribe] Error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Error eliminando suscripción push' });
  }
});

// 4. Enviar notificación Web Push de prueba al dispositivo actual (o dispositivos del usuario)
app.post(['/api/notifications/push/test', '/notifications/push/test'], async (req, res) => {
  try {
    if (!isWebPushConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'VAPID_PUBLIC_KEY o VAPID_PRIVATE_KEY no están configuradas en el servidor.',
      });
    }

    const tokenData = extractRequestProfileToken(req);
    const { subscription } = req.body || {};

    const targets: Array<{ endpoint: string; p256dh: string; auth: string }> = [];
    if (subscription?.endpoint && subscription?.keys?.p256dh && subscription?.keys?.auth) {
      targets.push({
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      });
    } else if (tokenData?.userId) {
      const userSubs = await getPushSubscriptionsForUser(tokenData.userId);
      for (const s of userSubs) {
        targets.push({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth });
      }
    }

    if (targets.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No se encontró ninguna suscripción Web Push activa para probar.',
      });
    }

    const today = new Date().toISOString().split('T')[0];
    const results = await Promise.all(
      targets.map((sub) =>
        sendWebPushToSubscription(sub, {
          title: 'Faro Diario — Notificación de prueba',
          body: 'Tu navegador está listo para recibir cada mañana tu síntesis de tránsitos y enlace directo.',
          url: `/?tab=transits&date=${today}`,
          tag: 'faro-diario-test',
          icon: '/faro_biografico_logo.jpg',
        }),
      ),
    );

    const sentCount = results.filter((r) => r.ok).length;
    if (sentCount === 0) {
      return res.status(502).json({
        success: false,
        error: results[0]?.error || 'No se pudo entregar la notificación push.',
      });
    }

    return res.json({ success: true, sent: sentCount });
  } catch (err: any) {
    console.error('[Push Test] Error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Error enviando notificación de prueba' });
  }
});

// 5. Consultar y actualizar preferencias de canales (Web Push, Correo)
app.get(['/api/notifications/preferences', '/notifications/preferences'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    if (!tokenData) {
      return res.status(401).json({ success: false, error: 'Vincula tu perfil primero.' });
    }
    const prefs = await getUserNotificationPrefs(tokenData.userId);
    return res.json({ success: true, preferences: prefs });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Error consultando preferencias' });
  }
});

app.post(['/api/notifications/preferences', '/notifications/preferences'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    if (!tokenData) {
      return res.status(401).json({ success: false, error: 'Vincula tu perfil primero.' });
    }
    const { notify_web_push, notify_email } = req.body || {};
    const updated = await updateUserNotificationPrefs(tokenData.userId, {
      notify_web_push,
      notify_email,
    });
    return res.json({ success: true, preferences: updated });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Error actualizando preferencias' });
  }
});

// 5b. Enviar correo de prueba de Faro Diario y devolver diagnóstico real del proveedor (Resend / Brevo)
app.post(['/api/notifications/test-email', '/notifications/test-email'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    if (!tokenData) {
      return res.status(401).json({ success: false, error: 'Vincula tu perfil primero para probar el envío por correo.' });
    }
    const user = await getUserById(tokenData.userId);
    if (!user?.email) {
      return res.status(400).json({ success: false, error: 'Tu perfil no tiene un correo electrónico válido.' });
    }

    const appUrl = (process.env.APP_URL || 'https://www.farobiografico.com').replace(/\/+$/, '');
    const todayIso = new Date().toISOString().split('T')[0];
    const emailRes = await sendDailyFaroEmail({
      toEmail: user.email,
      userName: user.nombre || 'Viajero',
      fecha: todayIso,
      summaryText:
        'Este es un correo de verificación de Faro Diario. Si lo recibiste, tu respaldo diario por correo electrónico está funcionando correctamente.',
      appLink: `${appUrl}/?tab=transits`,
      audioUrl: null,
    });

    if (!emailRes.sent) {
      return res.status(502).json({
        success: false,
        provider: emailRes.provider || null,
        error: emailRes.reason || 'No se pudo enviar el correo de prueba.',
      });
    }

    return res.json({
      success: true,
      provider: emailRes.provider,
      to: user.email,
      messageId: emailRes.messageId,
    });
  } catch (err: any) {
    console.error('[Email Test] Error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Error enviando correo de prueba.',
    });
  }
});

// 6. Tránsitos anuales (Pequeños Múltiplos Ene–Dic) calculados en servidor con Swiss Ephemeris
app.post(['/api/transits/annual', '/transits/annual'], (req, res) => {
  try {
    const { planets, year, orbMax } = req.body || {};
    if (!Array.isArray(planets) || planets.length === 0) {
      return res.status(400).json({ success: false, error: 'Se requiere la lista de planetas natales.' });
    }
    const sanitized = planets
      .filter((p: any) => p && typeof p.id === 'string' && Number.isFinite(Number(p.longitude)))
      .map((p: any) => ({
        id: String(p.id),
        name: typeof p.name === 'string' ? p.name : undefined,
        longitude: Number(p.longitude),
      }));

    if (sanitized.length === 0) {
      return res.status(400).json({ success: false, error: 'Posiciones natales inválidas.' });
    }

    const result = computeAnnualTransits(
      sanitized,
      Number(year) || new Date().getUTCFullYear(),
      Number(orbMax) || 5,
    );
    return res.json(result);
  } catch (err: any) {
    console.error('[Annual Transits] Error:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Error calculando tránsitos anuales' });
  }
});

// 7. Estado ligero EGM (capa Goldfish + ancla biográfica opcional)
app.get(['/api/user/egm-state', '/user/egm-state'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    if (!tokenData) {
      return res.status(401).json({ success: false, error: 'Vincula tu perfil para sincronizar tu memoria.' });
    }
    const bundle = await getEgmContextForUser(tokenData.userId);
    return res.json({ success: true, ...bundle });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Error consultando memoria EGM' });
  }
});

app.patch(['/api/user/egm-state', '/user/egm-state'], async (req, res) => {
  try {
    const tokenData = extractRequestProfileToken(req);
    if (!tokenData) {
      return res.status(401).json({ success: false, error: 'Vincula tu perfil para actualizar tu memoria.' });
    }
    const bundle = await applyEgmUserAction(tokenData.userId, req.body || {});
    return res.json({ success: true, ...bundle });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Error actualizando memoria EGM' });
  }
});

// Attach Vite middleware in dev or static files in production onto an http.Server
export async function attachAppToServer(httpServer: http.Server) {
  const isProduction = process.env.NODE_ENV === 'production';
  const distPath = path.join(process.cwd(), 'dist');

  if (!isProduction) {
    console.log('Starting server in DEVELOPMENT mode with Vite middleware...');
    let viteInstance: any = null;

    const viteReadyPromise = (async () => {
      try {
        const vitePkg = 'vite';
        const { createServer: createViteServer } = await import(vitePkg);
        const disableHmr = process.env.DISABLE_HMR === 'true' || Boolean(process.env.DEFAULT_APP_PORT);
        viteInstance = await createViteServer({
          server: {
            middlewareMode: true,
            ws: disableHmr ? false : undefined,
            hmr: disableHmr ? false : { server: httpServer },
            watch: disableHmr
              ? null
              : { ignored: ['**/ephe/**', '**/dist/**', '**/scripts/**', '**/.git/**'] },
          },
          appType: 'custom',
        });
      } catch (err) {
        console.warn('Vite middleware could not be loaded in dev, falling back to static:', err);
      }
    })();

    app.use(async (req, res, next) => {
      if (req.path.startsWith('/api')) {
        return next();
      }
      await viteReadyPromise;
      if (viteInstance) {
        return viteInstance.middlewares(req, res, next);
      }
      return next();
    });

    if (fs.existsSync(distPath)) {
      app.use(async (req, res, next) => {
        await viteReadyPromise;
        if (!viteInstance) {
          return express.static(distPath)(req, res, next);
        }
        return next();
      });
    }

    // Handle root and client-side navigation in dev
    app.get('*', async (req, res, next) => {
      if (req.path.startsWith('/api')) {
        return next();
      }
      const ext = path.extname(req.path);
      if (ext && ext !== '.html') {
        return res.status(404).send('Not found');
      }
      await viteReadyPromise;
      try {
        const url = req.originalUrl;
        const rootIndex = path.join(process.cwd(), 'index.html');
        if (viteInstance && fs.existsSync(rootIndex)) {
          let template = fs.readFileSync(rootIndex, 'utf-8');
          template = await viteInstance.transformIndexHtml(url, template);
          return res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
        }
        const distIndex = path.join(distPath, 'index.html');
        if (fs.existsSync(distIndex)) {
          return res.sendFile(distIndex);
        }
        return next();
      } catch (e) {
        if (viteInstance) {
          viteInstance.ssrFixStacktrace(e as Error);
        }
        next(e);
      }
    });
  } else {
    console.log('Starting server in PRODUCTION mode...');
    let hasStaticDist = fs.existsSync(path.join(distPath, 'index.html'));

    if (!hasStaticDist) {
      try {
        console.log('dist/index.html not found in production. Attempting build...');
        const { execSync } = await import('child_process');
        execSync('npx vite build', { stdio: 'inherit' });
        hasStaticDist = fs.existsSync(path.join(distPath, 'index.html'));
      } catch (buildErr) {
        console.warn('Could not auto-build client assets on the fly:', buildErr);
      }
    }

    if (hasStaticDist) {
      app.use(express.static(distPath));
    }

    // SPA routing in production: serve dist/index.html only for HTML requests
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        return next();
      }
      const ext = path.extname(req.path);
      if (ext && ext !== '.html') {
        return res.status(404).send('Not found');
      }
      const indexPath = path.join(distPath, 'index.html');
      if (fs.existsSync(indexPath)) {
        return res.sendFile(indexPath);
      }
      const rootIndex = path.join(process.cwd(), 'index.html');
      if (fs.existsSync(rootIndex)) {
        return res.sendFile(rootIndex);
      }
      return res.status(200).type('html').send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Faro Biográfico</title></head><body><div id="root">Cargando aplicación...</div></body></html>`);
    });
  }
}

export async function startServer() {
  const httpServer = http.createServer(app);
  await attachAppToServer(httpServer);

  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Faro Biográfico server running on port ${PORT}`);
  });

  return httpServer;
}

export default app;

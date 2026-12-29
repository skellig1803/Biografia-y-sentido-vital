/**
 * @file webPushSender.ts
 * @description Envío de notificaciones Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
 * usando únicamente `node:crypto` y `fetch` nativos (sin dependencias externas).
 */

import crypto from 'node:crypto';
import {
  disablePushSubscription,
  getPushSubscriptionsForUser,
} from '../../lib/pushSubscriptions.js';

export interface WebPushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
}

export interface WebPushSendResult {
  sent: number;
  failed: number;
  skipped?: boolean;
  reason?: string;
  expiredCleaned?: number;
}

function toBase64Url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

export function isWebPushConfigured(): boolean {
  return Boolean(
    process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
  );
}

/**
 * Construye el JWT VAPID firmado con ES256 (P-256) según RFC 8292.
 */
function buildVapidAuthHeader(endpoint: string): string {
  const publicKeyStr = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKeyStr = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(
    process.env.VAPID_SUBJECT || 'mailto:joseluis@farobiografico.com',
  ).trim();

  const pubBuf = fromBase64Url(publicKeyStr);
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY inválida (debe ser clave P-256 sin comprimir de 65 bytes en base64url).');
  }

  const privBuf = fromBase64Url(privateKeyStr);
  if (privBuf.length !== 32) {
    throw new Error('VAPID_PRIVATE_KEY inválida (debe ser clave privada P-256 de 32 bytes en base64url).');
  }

  const x = toBase64Url(pubBuf.subarray(1, 33));
  const y = toBase64Url(pubBuf.subarray(33, 65));
  const d = toBase64Url(privBuf);

  const privateKey = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x, y, d },
    format: 'jwk',
  });

  const audience = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const headerB64 = toBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = toBase64Url(
    Buffer.from(JSON.stringify({ aud: audience, exp, sub: subject })),
  );

  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });

  const jwt = `${signingInput}.${toBase64Url(signature)}`;
  return `vapid t=${jwt}, k=${publicKeyStr}`;
}

/**
 * Cifra el payload JSON según RFC 8291 (Content-Encoding: aes128gcm).
 */
function encryptWebPushPayload(
  sub: WebPushSubscriptionRecord,
  payloadJson: string,
): Buffer {
  const uaPublicKey = fromBase64Url(sub.p256dh);
  const authSecret = fromBase64Url(sub.auth);

  if (uaPublicKey.length !== 65 || uaPublicKey[0] !== 0x04) {
    throw new Error('Clave p256dh de suscripción inválida.');
  }
  if (authSecret.length !== 16) {
    throw new Error('Secreto auth de suscripción inválido.');
  }

  const localEcdh = crypto.createECDH('prime256v1');
  localEcdh.generateKeys();
  const asPublicKey = localEcdh.getPublicKey();
  const ecdhSecret = localEcdh.computeSecret(uaPublicKey);

  const salt = crypto.randomBytes(16);

  // IKM = HKDF-SHA256(salt=authSecret, ikm=ecdhSecret, info="WebPush: info\0" || ua_public || as_public, L=32)
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'),
    uaPublicKey,
    asPublicKey,
  ]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));

  // CEK = HKDF-SHA256(salt=salt, ikm=ikm, info="Content-Encoding: aes128gcm\0", L=16)
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16),
  );

  // Nonce = HKDF-SHA256(salt=salt, ikm=ikm, info="Content-Encoding: nonce\0", L=12)
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12),
  );

  // Delimitador 0x02 de último registro (RFC 8188)
  const plaintext = Buffer.concat([Buffer.from(payloadJson, 'utf8'), Buffer.from([0x02])]);

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  // Cabecera aes128gcm: salt (16) || rs (4) || idlen (1) || keyid (65)
  const header = Buffer.alloc(16 + 4 + 1 + asPublicKey.length);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublicKey.length, 20);
  asPublicKey.copy(header, 21);

  return Buffer.concat([header, encrypted]);
}

/**
 * Envía una notificación Web Push a una suscripción concreta.
 */
export async function sendWebPushToSubscription(
  sub: WebPushSubscriptionRecord,
  payload: WebPushPayload,
): Promise<{ ok: boolean; status: number; expired?: boolean; error?: string }> {
  if (!isWebPushConfigured()) {
    return { ok: false, status: 0, error: 'VAPID_PUBLIC_KEY o VAPID_PRIVATE_KEY no configuradas.' };
  }

  const bodyBytes = encryptWebPushPayload(sub, JSON.stringify(payload));
  const authHeader = buildVapidAuthHeader(sub.endpoint);

  const response = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: '86400',
      Urgency: 'normal',
    },
    body: new Uint8Array(bodyBytes),
  });

  if (response.status === 404 || response.status === 410) {
    await disablePushSubscription(sub.endpoint).catch(() => {});
    return { ok: false, status: response.status, expired: true, error: 'Suscripción expirada (410/404).' };
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    return {
      ok: false,
      status: response.status,
      error: `Push service HTTP ${response.status}: ${errText.slice(0, 200)}`,
    };
  }

  return { ok: true, status: response.status };
}

/**
 * Envía el Faro Diario por Web Push a todos los dispositivos activos de un usuario.
 */
export async function sendDailyWebPushForUser(params: {
  userId: string;
  userName: string;
  fecha: string;
  summaryText: string;
  targetUrl: string;
}): Promise<WebPushSendResult> {
  if (!isWebPushConfigured()) {
    return {
      sent: 0,
      failed: 0,
      skipped: true,
      reason: 'VAPID_PUBLIC_KEY o VAPID_PRIVATE_KEY no configuradas.',
    };
  }

  const subscriptions = await getPushSubscriptionsForUser(params.userId);
  if (subscriptions.length === 0) {
    return {
      sent: 0,
      failed: 0,
      skipped: true,
      reason: 'El usuario no tiene dispositivos Web Push suscritos.',
    };
  }

  const cleanSnippet = params.summaryText.replace(/\s+/g, ' ').trim().slice(0, 160);
  const payload: WebPushPayload = {
    title: `Faro Diario — ${params.fecha}`,
    body: cleanSnippet || `Tu lectura de tránsitos de hoy ya está disponible, ${params.userName}.`,
    url: params.targetUrl,
    tag: `faro-diario-${params.fecha}`,
    icon: '/faro_biografico_logo.jpg',
  };

  let sent = 0;
  let failed = 0;
  let expiredCleaned = 0;

  for (const sub of subscriptions) {
    try {
      const res = await sendWebPushToSubscription(
        { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
        payload,
      );
      if (res.ok) {
        sent++;
      } else {
        failed++;
        if (res.expired) expiredCleaned++;
      }
    } catch {
      failed++;
    }
  }

  return { sent, failed, expiredCleaned };
}

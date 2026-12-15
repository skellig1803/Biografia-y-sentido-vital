import { getProfileToken } from './creditManager';

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isIosNonStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream;
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as any).standalone === true;
  return isIos && !isStandalone;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getProfileToken();
  if (token) {
    headers['x-profile-token'] = token;
  }
  return headers;
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export async function subscribeToFaroWebPush(): Promise<PushSubscription> {
  if (!isWebPushSupported()) {
    throw new Error('Tu navegador no soporta notificaciones Web Push.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Permiso de notificaciones denegado en el navegador.');
  }

  const keyRes = await fetch('/api/notifications/vapid-public-key');
  const keyData = await keyRes.json();
  if (!keyRes.ok || !keyData?.publicKey) {
    throw new Error('El servidor aún no tiene configurada la clave pública VAPID.');
  }

  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;

  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    const appServerKey = urlBase64ToUint8Array(keyData.publicKey);
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appServerKey.buffer as ArrayBuffer,
    });
  }

  const saveRes = await fetch('/api/notifications/push/subscribe', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });

  if (!saveRes.ok) {
    const err = await saveRes.json().catch(() => ({}));
    throw new Error(err?.error || 'No se pudo guardar la suscripción en el servidor.');
  }

  return subscription;
}

export async function unsubscribeFromFaroWebPush(): Promise<void> {
  const existing = await getExistingPushSubscription();
  if (!existing) return;

  const endpoint = existing.endpoint;
  await fetch('/api/notifications/push/unsubscribe', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ endpoint }),
  }).catch(() => {});

  await existing.unsubscribe();
}

export async function sendTestFaroWebPush(): Promise<void> {
  const existing = await getExistingPushSubscription();
  if (!existing) {
    throw new Error('Activa primero las notificaciones en este navegador.');
  }

  const res = await fetch('/api/notifications/push/test', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ subscription: existing.toJSON() }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'No se pudo enviar la notificación de prueba.');
  }
}

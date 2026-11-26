import { api } from './api';
import { urlBase64ToUint8Array } from '../utils/formatters';

/**
 * Sincroniza silenciosamente el token Push del dispositivo con el servidor.
 * Se ejecuta al iniciar sesión o cargar la app si el usuario ya concedió permisos previamente.
 */
export async function syncPushSubscriptionSilently(userId?: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg || !reg.pushManager) return false;

    const { publicKey } = await api.getVapidPublicKey();
    if (!publicKey) return false;

    let sub = await reg.pushManager.getSubscription();

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    if (sub) {
      await api.subscribePush(sub.toJSON(), userId);
      return true;
    }
  } catch (err) {
    console.warn('[PushSync] Sincronización en segundo plano omitida o no soportada:', err);
  }

  return false;
}

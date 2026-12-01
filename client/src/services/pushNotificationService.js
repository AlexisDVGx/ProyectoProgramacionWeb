import { apiRequest } from './api.js';

const ACTIVADAS_KEY = 'notificaciones_tanda_activadas';

const urlBase64ToUint8Array = (base64String) => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
};

export const obtenerClavesActivadasLocal = () => {
  try {
    return JSON.parse(localStorage.getItem(ACTIVADAS_KEY) || '[]');
  } catch {
    return [];
  }
};

export const guardarClaveActivadaLocal = (claveUnica) => {
  const actuales = obtenerClavesActivadasLocal();
  if (!actuales.includes(claveUnica)) {
    localStorage.setItem(ACTIVADAS_KEY, JSON.stringify([...actuales, claveUnica]));
  }
};

export const sincronizarClavesActivadasServidor = async () => {
  if (!navigator.onLine) return obtenerClavesActivadasLocal();
  try {
    const res = await apiRequest('/notificaciones/activas');
    const clavesServidor = (res.recordatorios || []).map((r) => r.clave_unica);
    const combinadas = Array.from(new Set([...obtenerClavesActivadasLocal(), ...clavesServidor]));
    localStorage.setItem(ACTIVADAS_KEY, JSON.stringify(combinadas));
    return combinadas;
  } catch {
    return obtenerClavesActivadasLocal();
  }
};

export const activarNotificacionRecordatorio = async ({
  tanda_id,
  clave_unica,
  titulo,
  cuerpo,
  url_destino = '/tandas',
  fecha_evento,
}) => {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    throw new Error('Tu navegador o dispositivo no soporta notificaciones push.');
  }

  if (!navigator.onLine) {
    throw new Error('Conéctate a internet para programar las notificaciones en tu celular.');
  }

  // Condicional: solo pregunta permiso si aún no ha sido concedido ('default')
  let permiso = Notification.permission;
  if (permiso === 'default') {
    permiso = await Notification.requestPermission();
  }

  if (permiso !== 'granted') {
    throw new Error(
      'Permiso denegado. Activa las notificaciones para este sitio en los ajustes de tu navegador.'
    );
  }

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();

  if (!subscription) {
    const keyRes = await apiRequest('/notificaciones/vapid-public-key');
    if (!keyRes.publicKey) {
      throw new Error('Falta configurar la llave pública VAPID en el servidor.');
    }

    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyRes.publicKey),
    });
  }

  await apiRequest('/notificaciones/activar', {
    method: 'POST',
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      tanda_id,
      clave_unica,
      titulo,
      cuerpo,
      url_destino,
      fecha_evento,
    }),
  });

  guardarClaveActivadaLocal(clave_unica);
  return true;
};
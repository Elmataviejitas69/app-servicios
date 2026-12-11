// Avisos al teléfono (notificaciones), aunque la app esté cerrada.
// El servidor (función "notificar") los manda: a la artesana cuando le asignan una pieza, y al administrador y a la supervisora
// cuando la artesana toca "Estoy enterada". Aquí: activarlos en este teléfono, renovarlos al entrar y quitarlos al salir.
'use strict';

const RECIBE_AVISOS = ['admin', 'supervisora', 'editor'];
const esIphone = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const appInstalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const bytesDeB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const mismosBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// El "trabajador" de la app (sw.js) es quien recibe los avisos. Solo existe en https.
async function registroSW() {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 4000))]);
}

// 'activo' | 'apagado' | 'bloqueado' | 'instalar' (iPhone: primero agregarla a inicio) | 'no' (este navegador no puede)
async function estadoAvisos() {
  if (!('PushManager' in window) || !('Notification' in window)) return esIphone() && !appInstalada() ? 'instalar' : 'no';
  const reg = await registroSW();
  if (!reg) return 'no';
  if (Notification.permission === 'denied') return 'bloqueado';
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'activo' : 'apagado';
}

async function activarAvisos() {
  if (!navigator.onLine) throw new Error('Necesitas internet para activar los avisos.');
  const permiso = await Notification.requestPermission();
  if (permiso !== 'granted') throw new Error('No se dio permiso. Si fue un error, actívalo en los ajustes del navegador (Notificaciones) para esta app.');
  const reg = await registroSW();
  if (!reg) throw new Error('Este navegador no puede recibir avisos.');
  const { llave } = await funcion('notificar', { accion: 'llave' });
  const bytes = bytesDeB64u(llave);
  let sub = await reg.pushManager.getSubscription();
  const anterior = sub?.options?.applicationServerKey;
  if (sub && anterior && !mismosBytes(new Uint8Array(anterior), bytes)) { await sub.unsubscribe(); sub = null; } // era de otra instalación
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  await funcion('notificar', { accion: 'suscribir', suscripcion: sub.toJSON() });
  await funcion('notificar', { accion: 'probar' }).catch(() => {}); // un aviso de muestra
}

// Al abrir la app: si este teléfono ya tiene avisos, se registran a nombre de quien entró (por si cambió de usuario).
async function renovarAvisos() {
  try {
    if (!RECIBE_AVISOS.includes(yo?.rol) || !navigator.onLine || !('Notification' in window) || Notification.permission !== 'granted') return;
    const sub = await (await registroSW())?.pushManager.getSubscription();
    if (sub) await funcion('notificar', { accion: 'suscribir', suscripcion: sub.toJSON() });
  } catch { /* se intenta la próxima vez */ }
}

// Al cerrar sesión: este teléfono deja de recibir los avisos de esa persona.
async function quitarAvisos() {
  try {
    const sub = await (await registroSW())?.pushManager.getSubscription();
    if (!sub) return;
    await funcion('notificar', { accion: 'quitar', endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  } catch { /* sin internet: el servidor lo limpia cuando ese teléfono deje de responder */ }
}

// Recuadro en el tablero para activar los avisos ("Ahora no" lo esconde 3 días).
const CLAVE_OCULTAR_AVISOS = () => APP_ID + '-avisos-oculto';
const CAMPANA = '<svg class="campana" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v3.6L4.4 15.4A1 1 0 0 0 5.3 17h13.4a1 1 0 0 0 .9-1.6L18 12.6V9a6 6 0 0 0-6-6zm-2 15a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
async function pintarPanelAvisos(caja) {
  if (!caja || !RECIBE_AVISOS.includes(yo?.rol)) return;
  if (Number(localStorage.getItem(CLAVE_OCULTAR_AVISOS()) || 0) > Date.now()) return;
  const estado = await estadoAvisos();
  const para = yo.rol === 'editor' ? 'cuando te asignen una pieza nueva'
    : yo.rol === 'lector' ? 'cuando una pieza pase control de calidad y esté lista para entregar'
    : yo.rol === 'supervisora' ? 'cuando una artesana confirme que recibió una pieza o termine una'
    : 'cuando una artesana confirme que recibió una pieza';
  const textos = {
    apagado: `<b>Activa los avisos en este teléfono</b> para que te llegue una notificación ${para}, aunque la app esté cerrada.`,
    instalar: '<b>Para recibir avisos en iPhone</b>, primero agrega la app a tu pantalla de inicio: toca <b>Compartir</b> y luego <b>«Agregar a inicio»</b>. Después ábrela desde ese icono y aquí te saldrá el botón para activarlos.',
    bloqueado: '<b>Los avisos están bloqueados</b> para esta app. Actívalos en los ajustes del navegador del teléfono (Notificaciones) y vuelve a abrir la app.',
  };
  if (!textos[estado]) { caja.innerHTML = ''; return; }
  caja.innerHTML = `<div class="panel-avisos">${CAMPANA}<div class="texto">${textos[estado]}</div>
    <div class="fila">${estado === 'apagado' ? '<button type="button" class="boton primario" data-activar>Activar avisos</button>' : ''}<button type="button" class="boton" data-ocultar>Ahora no</button></div></div>`;
  caja.querySelector('[data-ocultar]').onclick = () => { localStorage.setItem(CLAVE_OCULTAR_AVISOS(), String(Date.now() + 3 * 864e5)); caja.innerHTML = ''; };
  const b = caja.querySelector('[data-activar]');
  if (b) b.onclick = async () => {
    b.disabled = true; b.textContent = 'Activando…';
    try { await activarAvisos(); caja.innerHTML = ''; aviso('Listo: los avisos quedaron activados en este teléfono.', 'ok'); }
    catch (e) { aviso(e.message, 'roja'); b.disabled = false; b.textContent = 'Activar avisos'; }
  };
}

// Al llegar un aviso con la app abierta: bajar ya lo nuevo. Si justo había una sincronización a medio camino
// (empezó antes de que el servidor guardara la pieza), se espera a que acabe y se baja otra vez.
async function sincronizarPorAviso() {
  if (typeof sincronizar !== 'function') return;
  const yaIba = estadoSync.sincronizando;
  await sincronizar();
  if (yaIba) await sincronizar();
}

// Mensajes del trabajador: al tocar un aviso con la app abierta, ir a la pieza; al llegar un aviso, sincronizar.
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.ruta) location.hash = e.data.ruta;
  if (e.data?.aviso && !document.hidden && typeof aviso === 'function') aviso(e.data.aviso, 'ok');
  if (e.data?.sincronizar) sincronizarPorAviso();
});

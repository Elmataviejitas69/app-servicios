// App de servicios con usuarios (Supabase): inicio de sesión, menú, rutas y panel de administrador.
// Aquí solo viven la dirección del proyecto y la llave pública ("publishable"); la llave de servicio y el
// token de Google están únicamente en las funciones del servidor.
'use strict';
// Blindaje: la app no se deja mostrar dentro de otra página (un sitio falso que la "enmarque" para engañar).
if (window.top !== window.self) { try { window.top.location.replace(location.href); } catch { document.documentElement.textContent = ''; } }
const { url: SB, llave: LLAVE } = window.TALLER_NUBE || {};
const app = document.getElementById('app');
const CLAVE_SESION = APP_ID + '-sesion';
const CLAVE_PERFIL = APP_ID + '-perfil'; // para abrir sin internet
const CLAVE_ACTIVIDAD = APP_ID + '-actividad'; // última vez que se usó la app (cierre automático)

// ---------- utilidades ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fechaHora = (v) => (v ? new Date(v).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const ROL_TXT = { admin: 'Administrador', supervisora: 'Supervisora', editor: 'Artesana / técnico', lector: 'Recepción' };
const ROL_AYUDA = {
  admin: 'Todo: piezas, clientes, cobros, usuarios.',
  supervisora: 'Ve todas las piezas y los datos del cliente; asigna piezas, registra avances, sube fotos y corrige datos. No ve precios ni pagos.',
  editor: 'Solo ve las piezas que tiene asignadas: confirma con «Estoy enterada» cada pieza nueva, cambia estatus, sube fotos y escribe notas. No ve precios ni datos del cliente.',
  lector: 'Recibe piezas (cliente, precio, anticipo y nota), sube fotos, registra la entrega y cobra saldos. No asigna ni corrige precios.',
};
function aviso(texto, tipo = '') {
  document.querySelectorAll('.alerta.flotante').forEach((x) => x.remove()); // uno a la vez (antes se encimaban)
  const d = document.createElement('div');
  d.className = `alerta flotante ${tipo}`;
  d.setAttribute('role', 'status');
  d.textContent = texto;
  document.body.append(d);
  setTimeout(() => d.remove(), 5000);
}

// ---------- sesión (Supabase Auth por HTTP, sin librerías) ----------
let sesion = null;
try { sesion = JSON.parse(localStorage.getItem(CLAVE_SESION)); } catch { sesion = null; }
function guardarSesion(s) {
  sesion = s ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + Number(s.expires_in || 3600), user: s.user || sesion?.user } : null;
  if (sesion) localStorage.setItem(CLAVE_SESION, JSON.stringify(sesion));
  else localStorage.removeItem(CLAVE_SESION);
}
async function authHttp(metodo, ruta, cuerpo, token) {
  const r = await fetch(`${SB}/auth/v1${ruta}`, {
    method: metodo,
    headers: { apikey: LLAVE, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(traducirAuth(d.error_code || d.code, d.msg || d.error_description || d.message)), { status: r.status });
  return d;
}
function traducirAuth(codigo, msg) {
  const t = {
    invalid_credentials: 'Correo o contraseña incorrectos.',
    user_banned: 'Tu usuario está desactivado. Pide al administrador que lo active.',
    weak_password: 'La contraseña es muy débil. Usa al menos 8 caracteres con letras y números.',
    same_password: 'La nueva contraseña debe ser distinta a la anterior.',
    over_email_send_rate_limit: 'Se mandaron muchos correos. Espera unos minutos.',
    email_not_confirmed: 'Abre primero el enlace que llegó a tu correo.',
    mfa_verification_failed: 'Código incorrecto. Escribe el que aparece ahora en tu app de códigos.',
    mfa_challenge_expired: 'El código venció. Escribe el que aparece ahora.',
    insufficient_aal: 'Primero escribe tu código de verificación.',
    mfa_totp_enroll_not_enabled: 'La verificación en dos pasos no está encendida en Supabase (Authentication → Multi-Factor → TOTP).',
    mfa_totp_verify_not_enabled: 'La verificación en dos pasos no está encendida en Supabase (Authentication → Multi-Factor → TOTP).',
    too_many_enrolled_mfa_factors: 'Hay demasiados intentos de activación. Pide al administrador que quite tu verificación y vuelve a empezar.',
  };
  return t[codigo] || msg || 'No se pudo completar. Revisa tu conexión.';
}
let renovandoToken = null;
async function token() {
  if (!sesion) return null;
  if (sesion.expires_at - 60 > Date.now() / 1000) return sesion.access_token;
  // Una sola renovación a la vez: el token de renovación solo sirve una vez, y dos pedidos al mismo tiempo (la sincronización y
  // una acción del usuario) hacían que el segundo fallara y la app tratara de cerrar la sesión.
  renovandoToken ||= renovarToken().finally(() => { renovandoToken = null; });
  return renovandoToken;
}
async function renovarToken() {
  let r;
  try {
    r = await conTiempo(`${SB}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: { apikey: LLAVE, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: sesion.refresh_token }),
    }, 20_000);
  } catch {
    throw new Error('Sin conexión'); // sin internet: se sigue trabajando con lo del teléfono
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    // Sesión revocada, usuario desactivado o vencida: se cierra y se borran los datos del teléfono.
    const e = new Error(traducirAuth(d.error_code || d.code, 'Tu sesión terminó. Vuelve a iniciar sesión.'));
    e.sesionTerminada = true;
    throw e;
  }
  guardarSesion(d);
  return sesion.access_token;
}
async function sesionTerminada(mensaje) {
  // También se avisa al servidor (si hay internet) para que esa sesión ya no sirva en ningún lado.
  if (sesion?.access_token) fetch(`${SB}/auth/v1/logout`, { method: 'POST', headers: { apikey: LLAVE, Authorization: `Bearer ${sesion.access_token}` } }).catch(() => {});
  localStorage.removeItem(CLAVE_ACTIVIDAD);
  guardarSesion(null);
  localStorage.removeItem(CLAVE_PERFIL);
  yo = null;
  await borrarLocal();
  pantallaLogin(mensaje);
}
const MUY_LENTO = 'La conexión tardó demasiado. Revisa tu señal e intenta de nuevo.';
async function rest(ruta, opciones = {}) {
  const tk = await token();
  const r = await conTiempo(`${SB}/rest/v1${ruta}`, { ...opciones, headers: { apikey: LLAVE, Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json', ...(opciones.headers || {}) } }, 30_000)
    .catch(() => { throw new Error(MUY_LENTO); });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || `Error ${r.status}`);
  return d;
}
async function funcion(nombre, cuerpo) {
  const tk = await token();
  const r = await conTiempo(`${SB}/functions/v1/${nombre}`, {
    method: 'POST', headers: { apikey: LLAVE, Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
  }, 45_000).catch(() => { throw new Error(MUY_LENTO); });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
  return d;
}

// ---------- verificación en dos pasos (código de 6 números de una app como Google Authenticator) ----------
// La oficina (administrador, recepción, supervisora) la necesita: sin ella el servidor no le entrega datos (mi_rol()).
// La artesana no ve datos del cliente: para ella es opcional (si la activó, también se le pide).
const ROLES_DOS_PASOS = ['admin', 'lector', 'supervisora'];
function nivelSesion() {
  try {
    const b64 = sesion.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))).aal || '';
  } catch { return ''; }
}
// true: puede seguir. false: ya se pintó la pantalla que falta (código, activar o sin internet).
// Interruptor temporal (config 'dos_pasos' = 'no'; se apaga y enciende en Supabase, sin publicar). Con la verificación
// encendida no existe esa fila (y sin código tampoco se puede leer config): se pide el código como siempre.
async function dosPasosApagado() {
  try { return (await rest('/config?select=valor&clave=eq.dos_pasos'))?.[0]?.valor === 'no'; } catch { return false; }
}
async function dosPasosListo(rol, alTerminar) {
  if (nivelSesion() === 'aal2') return true;
  if (await dosPasosApagado()) return true;
  const obligatoria = !!rol && ROLES_DOS_PASOS.includes(rol);
  let usuario;
  try { usuario = await authHttp('GET', '/user', null, await token()); } catch (e) {
    if (e.sesionTerminada || e.status === 401 || e.status === 403) throw e;
    if (!obligatoria) return true; // sin internet: la artesana sigue con lo de su teléfono
    pintarBarra(null);
    app.innerHTML = '<p class="alerta roja">Sin conexión. Para entrar necesitas internet y tu código de verificación.</p><button class="boton separa" data-recargar>Reintentar</button>';
    return false;
  }
  const factor = (usuario.factors || []).find((f) => f.status === 'verified' && f.factor_type === 'totp');
  if (factor) { pantallaCodigo(factor, alTerminar); return false; }
  if (obligatoria) { pantallaActivarDosPasos(usuario, alTerminar); return false; }
  return true;
}
async function verificarCodigo(factorId, codigo) {
  const reto = await authHttp('POST', `/factors/${factorId}/challenge`, {}, await token());
  const d = await authHttp('POST', `/factors/${factorId}/verify`, { challenge_id: reto.id, code: codigo }, await token());
  guardarSesion(d);
}
// Supabase manda el QR como "data:image/svg+xml;utf-8,<svg…>" sin codificar: un "#" dentro lo rompe en algunos navegadores.
function urlQr(qr) {
  const m = /^data:image\/svg\+xml;([^,]*),(<.*)$/s.exec(qr || '');
  if (!m || /base64/.test(m[1])) return qr || ''; // ya viene codificado
  m[1] = m[2];
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(m[1]);
}
function campoCodigo() {
  return '<label>Código de 6 números <input name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required class="codigo-6"></label>';
}
function pantallaCodigo(factor, alTerminar) {
  pintarBarra(null);
  app.innerHTML = `
    <section class="panel acceso">
      <h1>Código de verificación</h1>
      <p class="tenue">Abre tu app de códigos (Google Authenticator o Microsoft Authenticator) y escribe el código de 6 números de esta app. Cambia cada 30 segundos.</p>
      <form id="f-codigo" class="pila">${campoCodigo()}<button class="boton primario grande">Entrar</button></form>
      <p class="tenue chica separa">¿Perdiste o cambiaste de teléfono? Pide al administrador que quite tu verificación en Administración → Usuarios; al entrar la activas otra vez.</p>
      <button class="boton chico enlace" data-salir>Entrar con otra cuenta</button>
    </section>`;
  const f = app.querySelector('#f-codigo');
  f.codigo.focus();
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = f.querySelector('button'); b.disabled = true;
    try { await verificarCodigo(factor.id, f.codigo.value.trim()); alTerminar(); } catch (e) {
      aviso(e.status === 422 || e.status === 400 ? 'Código incorrecto o vencido. Escribe el que aparece ahora.' : e.message, 'roja');
      b.disabled = false; f.codigo.select();
    }
  });
}
async function pantallaActivarDosPasos(usuario, alTerminar) {
  pintarBarra(null);
  app.innerHTML = `
    <section class="panel acceso">
      <h1>Protege tu cuenta</h1>
      <p>Como ves datos de clientes, tu cuenta necesita <b>verificación en dos pasos</b>: además de la contraseña, al entrar escribes un código de 6 números que cambia cada 30 segundos. Si alguien roba tu contraseña, sin tu teléfono no puede entrar.</p>
      <ol class="pasos-dos">
        <li>Instala en tu teléfono <b>Google Authenticator</b> o <b>Microsoft Authenticator</b> (gratis).</li>
        <li>Toca «Empezar» y agrega esta app en la de códigos.</li>
        <li>Escribe aquí el código que te muestre.</li>
      </ol>
      <button class="boton primario grande" id="empezar">Empezar</button>
      <div id="activar"></div>
      <button class="boton chico enlace separa" data-salir>Entrar con otra cuenta</button>
    </section>`;
  app.querySelector('#empezar').addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    try {
      // Intentos anteriores que no se terminaron estorban: se borran.
      for (const f of (usuario.factors || []).filter((x) => x.status !== 'verified')) await authHttp('DELETE', `/factors/${f.id}`, null, await token()).catch(() => {});
      const nombre = (document.title || 'App') + ' · ' + new Date().toLocaleDateString('es-MX');
      const d = await authHttp('POST', '/factors', { factor_type: 'totp', friendly_name: nombre, issuer: document.title || 'App' }, await token());
      ev.target.hidden = true;
      const caja = app.querySelector('#activar');
      caja.innerHTML = `
        <p class="separa"><b>Si estás en otro aparato</b> (computadora), escanea este código con la app de códigos:</p>
        <img class="qr-dos" alt="Código QR para la app de códigos" src="${esc(urlQr(d.totp.qr_code))}">
        <p><b>Si estás en este mismo teléfono:</b> <a class="boton chico" href="${esc(d.totp.uri)}">Abrir en la app de códigos</a></p>
        <p class="tenue chica">¿No abre? En la app de códigos elige «Ingresar clave de configuración» y copia esta clave:<br>
          <span class="mono clave-dos">${esc(d.totp.secret)}</span> <button type="button" class="boton chico" id="copiar">Copiar</button></p>
        <form id="f-activar" class="pila separa">${campoCodigo()}<button class="boton primario grande">Activar y entrar</button></form>`;
      caja.querySelector('#copiar').onclick = () => navigator.clipboard?.writeText(d.totp.secret).then(() => aviso('Clave copiada.', 'ok'));
      const f = caja.querySelector('#f-activar');
      f.addEventListener('submit', async (e2) => {
        e2.preventDefault();
        const b = f.querySelector('button'); b.disabled = true;
        try { await verificarCodigo(d.id, f.codigo.value.trim()); aviso('Verificación en dos pasos activada.', 'ok'); alTerminar(); } catch (err) {
          aviso(err.status === 422 || err.status === 400 ? 'Código incorrecto. Escribe el que aparece ahora en la app de códigos.' : err.message, 'roja');
          b.disabled = false; f.codigo.select();
        }
      });
    } catch (e) { aviso(e.message, 'roja'); ev.target.disabled = false; }
  });
}

// ---------- llegada desde un correo (invitación o recuperar contraseña) ----------
function leerEnlaceCorreo() {
  const h = location.hash.replace(/^#/, '');
  if (!/(^|&)(access_token|error)=/.test(h)) return null;
  const p = new URLSearchParams(h);
  history.replaceState(null, '', location.pathname + location.search);
  if (p.get('error')) return { error: p.get('error_code') === 'otp_expired' ? 'El enlace del correo ya venció o ya se usó. Pide al administrador que te lo reenvíe.' : (p.get('error_description') || 'El enlace no es válido.') };
  guardarSesion({ access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), expires_in: p.get('expires_in'), expires_at: Number(p.get('expires_at')) || undefined });
  return { tipo: p.get('type') };
}

// ---------- pantallas ----------
function pantallaLogin(mensaje = '') {
  pintarBarra(null);
  app.innerHTML = `
    <section class="panel acceso">
      <h1>Iniciar sesión</h1>
      <p class="tenue">Solo entran los usuarios que da de alta el administrador.</p>
      ${mensaje ? `<p class="alerta roja">${esc(mensaje)}</p>` : ''}
      <form id="f-login" class="pila">
        <label>Correo <input name="correo" type="email" autocomplete="username" required inputmode="email"></label>
        <label>Contraseña <input name="clave" type="password" autocomplete="current-password" required></label>
        <button class="boton primario grande">Entrar</button>
      </form>
      <button id="olvide" class="boton chico enlace">Olvidé mi contraseña</button>
    </section>`;
  const f = app.querySelector('#f-login');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = f.querySelector('button');
    b.disabled = true; b.textContent = 'Entrando…';
    try {
      guardarSesion(await authHttp('POST', '/token?grant_type=password', { email: f.correo.value.trim(), password: f.clave.value }));
      iniciar();
    } catch (e) {
      pantallaLogin(e.message);
    }
  });
  app.querySelector('#olvide').addEventListener('click', async () => {
    const correo = f.correo.value.trim();
    if (!correo) { aviso('Escribe tu correo primero.', 'roja'); f.correo.focus(); return; }
    try {
      await authHttp('POST', `/recover?redirect_to=${encodeURIComponent(location.origin + location.pathname)}`, { email: correo });
      aviso('Si el correo está registrado, te llegó un enlace para crear una contraseña nueva.', 'ok');
    } catch (e) { aviso(e.message, 'roja'); }
  });
}

function pantallaNuevaClave(tipo) {
  pintarBarra(null);
  app.innerHTML = `
    <section class="panel acceso">
      <h1>${tipo === 'invite' ? 'Bienvenido: crea tu contraseña' : 'Crea tu contraseña nueva'}</h1>
      <p class="tenue">Mínimo 8 caracteres. Guárdala en un lugar seguro; nadie más la conoce.</p>
      <form id="f-clave" class="pila">
        <label>Contraseña nueva <input name="c1" type="password" autocomplete="new-password" minlength="8" required></label>
        <label>Repítela <input name="c2" type="password" autocomplete="new-password" minlength="8" required></label>
        <button class="boton primario grande">Guardar contraseña</button>
      </form>
    </section>`;
  const f = app.querySelector('#f-clave');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (f.c1.value !== f.c2.value) { aviso('Las contraseñas no coinciden.', 'roja'); return; }
    try {
      await authHttp('PUT', '/user', { password: f.c1.value }, await token());
      aviso('Contraseña guardada.', 'ok');
      iniciar();
    } catch (e) { aviso(e.message, 'roja'); }
  });
}

let yo = null;
function pintarBarra(perfil) {
  document.getElementById('quien').textContent = perfil ? `${perfil.nombre || perfil.correo} · ${ROL_TXT[perfil.rol]}` : '';
  const menu = document.getElementById('menu');
  menu.hidden = !perfil;
  menu.innerHTML = perfil ? [
    ['#/', 'tablero', perfil.rol === 'editor' ? 'Mis trabajos' : 'Tablero'], ['#/piezas', 'piezas', 'Piezas'],
    ['#/terminadas', 'terminadas', perfil.rol === 'editor' ? 'Mis terminadas' : 'Terminadas'],
    ...(['supervisora', 'lector'].includes(perfil.rol) ? [['#/notificaciones', 'notificaciones', 'Notificaciones']] : []),
    ...(['admin', 'lector'].includes(perfil.rol) ? [['#/cobros', 'cobros', 'Por cobrar'], ['#/entregadas', 'entregadas', 'Entregadas'], ['#/compras', 'compras', 'Compras']] : []),
    ...(perfil.rol === 'admin' ? [['#/config', 'config', 'Configuración'], ['#/admin', 'admin', 'Administración']] : []),
    ['#/perfil', 'perfil', 'Mi perfil'],
  ].map(([h, r, t]) => `<a href="${h}" data-ruta="${r}">${t}</a>`).join('') : '';
  pintarTabs(perfil, [...menu.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.dataset.ruta, a.textContent]));
  document.getElementById('sync').hidden = !perfil;
  const salir = document.getElementById('salir');
  salir.hidden = !perfil;
  salir.onclick = async () => {
    if (estadoSync.pendientes && !confirm(`Hay ${estadoSync.pendientes} cambio(s) sin subir. Si cierras sesión se pierden. ¿Cerrar de todos modos?`)) return;
    await quitarAvisos(); // este teléfono deja de recibir los avisos de esta persona
    try { await authHttp('POST', '/logout', null, sesion?.access_token); } catch { /* sin red: igual se borra aquí */ }
    await sesionTerminada();
  };
}

// ---------- Celular: barra de pestañas abajo (con botón central para recibir) y hoja «Más» con lo demás ----------
// Los íconos son dibujos de líneas propios (SVG en el HTML; no son código, el blindaje los permite).
const ICONOS = {
  tablero: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  piezas: '<path d="M5 8.5h14l-1.1 11.6a1 1 0 0 1-1 .9H7.1a1 1 0 0 1-1-.9z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
  terminadas: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>',
  cobros: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 9.5v5M17.5 9.5v5"/>',
  entregadas: '<path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z"/><path d="M4 8.5 12 13l8-4.5M12 13v7"/>',
  compras: '<path d="M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3z"/><path d="M9 8.5h6M9 12h6"/>',
  config: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  admin: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M15.5 5.8a3 3 0 0 1 0 5.4M17.5 19a5.5 5.5 0 0 0-2.3-4.4"/>',
  mas: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
  mas_activo: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  nueva: '<path d="M12 5v14M5 12h14"/>',
  salir: '<path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 8l-4 4 4 4M6 12h9"/>',
  notificaciones: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  perfil: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  buscar: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
};
const icono = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONOS[n] || ''}</svg>`;
const RUTAS_PRINCIPALES = ['tablero', 'piezas', 'terminadas', 'notificaciones'];
function pintarTabs(perfil, items) {
  const tabs = document.getElementById('tabs');
  const hoja = document.getElementById('hoja-mas');
  tabs.hidden = !perfil;
  if (!perfil) { tabs.innerHTML = ''; return; }
  const corto = { tablero: 'Inicio', piezas: 'Piezas', terminadas: 'Terminadas', notificaciones: 'Avisos' };
  const principales = items.filter(([, r]) => RUTAS_PRINCIPALES.includes(r));
  const resto = items.filter(([, r]) => !RUTAS_PRINCIPALES.includes(r));
  const tab = ([h, r]) => `<a href="${h}" data-ruta="${r}">${icono(r)}<span>${corto[r]}</span></a>`;
  const centro = puede('recibir') ? `<a href="#/nueva" class="tab-nueva" data-ruta="nueva" aria-label="Recibir pieza">${icono('nueva')}</a>` : '';
  tabs.innerHTML = principales.slice(0, 2).map(tab).join('') + centro + principales.slice(2).map(tab).join('')
    + `<button type="button" data-ruta="mas" data-abrir-mas>${icono('mas')}<span>Más</span></button>`;
  hoja.innerHTML = `<div class="hoja-asa"></div>
    <a href="#/perfil" class="hoja-perfil" data-ruta="perfil-foto">${fotoPerfil(perfil, 'avatar')}<div><b>${esc(perfil.nombre || perfil.correo)}</b><div class="tenue chica">${esc(ROL_TXT[perfil.rol])} · Mi perfil ›</div></div></a>
    ${resto.length ? `<nav class="hoja-lista">${resto.map(([h, r, t]) => `<a href="${h}" data-ruta="${r}">${icono(r)}<span>${esc(t)}</span><i>›</i></a>`).join('')}</nav>` : ''}
    <button type="button" class="hoja-salir" data-salir-hoja>${icono('salir')}<span>Cerrar sesión</span></button>`;
}
document.getElementById('tabs').addEventListener('click', (e) => {
  if (!e.target.closest('[data-abrir-mas]')) return;
  const hoja = document.getElementById('hoja-mas');
  if (!hoja.open) hoja.showModal();
});
document.getElementById('hoja-mas').addEventListener('click', (e) => {
  const hoja = e.currentTarget;
  if (e.target === hoja || e.target.closest('.hoja-lista a, .hoja-perfil')) hoja.close(); // tocar fuera o elegir una opción
  if (e.target.closest('[data-salir-hoja]')) { hoja.close(); document.getElementById('salir').click(); }
});
function marcarTab(ruta) {
  document.querySelectorAll('#tabs [data-ruta], #hoja-mas [data-ruta]').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === ruta));
  const enMas = !!document.querySelector(`#hoja-mas [data-ruta="${ruta}"]`);
  const mas = document.querySelector('#tabs [data-abrir-mas]');
  if (mas) { mas.classList.toggle('activo', enMas); mas.querySelector('.ico').innerHTML = ICONOS[enMas ? 'mas_activo' : 'mas']; }
}

// Indicador de sincronización (arriba): tocarlo sincroniza ahora.
function pintarSync(e = estadoSync) {
  const b = document.getElementById('sync');
  const txt = !e.enLinea ? `Sin internet${e.pendientes ? ` · ${e.pendientes} por subir` : ''}`
    : e.sincronizando ? 'Sincronizando…'
    : e.error ? 'Error al sincronizar'
    : e.pendientes ? `${e.pendientes} por subir` : 'Al día';
  b.textContent = txt;
  b.className = 'sync ' + (!e.enLinea ? 'fuera' : e.error ? 'error' : e.pendientes || e.sincronizando ? 'pend' : 'ok');
  b.title = (e.error ? e.error + ' · ' : '') + (e.ultima ? 'Última sincronización: ' + fechaHora(e.ultima) : 'Sin sincronizar');
  if (e.rechazados.length) {
    const r = e.rechazados.splice(0);
    const motivo = /row-level security|permission denied|42501/i.test(r[0].motivo) ? 'tu usuario no tiene permiso para ese cambio' : r[0].motivo;
    aviso(`El servidor no aceptó ${r.length} cambio(s): ${motivo}. Se dejó como está en el servidor.`, 'roja');
  }
}
alCambiarSync.add(pintarSync);

async function pantallaAdmin() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const google = params.get('google');
  if (google) history.replaceState(null, '', location.pathname + '#/admin');
  const MENSAJES_GOOGLE = {
    ok: ['ok', 'Google Drive quedó autorizado. Las fotos se guardarán en tu Drive, en una carpeta privada.'],
    cancelado: ['roja', 'Cancelaste la autorización de Google. Puedes intentarlo otra vez.'],
    vencido: ['roja', 'La autorización tardó demasiado. Presiona "Autorizar Google" otra vez.'],
    'sin-drive': ['roja', 'No marcaste el permiso de Google Drive. Vuelve a autorizar y deja marcada la casilla de Drive.'],
    'sin-permiso': ['roja', 'Solo el administrador puede autorizar Google.'],
    error: ['roja', 'Google no completó la autorización. Intenta de nuevo.'],
  };
  app.innerHTML = `
    <div class="entre"><div><h1>Administración</h1><p class="tenue">Usuarios, permisos, Google Drive y bitácora de cambios.</p></div></div>
    ${google && MENSAJES_GOOGLE[google] ? `<p class="alerta ${MENSAJES_GOOGLE[google][0]} separa">${esc(MENSAJES_GOOGLE[google][1])}</p>` : ''}
    <div id="avisos"></div>
    <section class="panel separa" id="p-google"><h2>Google Drive (fotos)</h2><p class="tenue">Revisando…</p></section>
    <section class="panel" id="p-respaldo"><h2>Respaldo semanal</h2><p class="tenue">Revisando…</p></section>
    <section class="panel" id="p-usuarios"><h2>Usuarios</h2><p class="tenue">Cargando…</p></section>
    <section class="panel" id="p-bitacora"><h2>Bitácora de cambios</h2><p class="tenue">Cargando…</p></section>`;
  pintarAvisos();
  pintarGoogle();
  pintarRespaldo();
  pintarUsuarios();
  pintarBitacora();
}

async function pintarAvisos() {
  try {
    const lista = await rest('/avisos?resuelto=eq.false&order=creado_en.desc&select=id,tipo,mensaje,creado_en');
    document.getElementById('avisos').innerHTML = lista.map((a) => `<p class="alerta roja separa"><strong>Aviso:</strong> ${esc(a.mensaje)} <span class="tenue">(${fechaHora(a.creado_en)})</span></p>`).join('');
  } catch { /* sin avisos */ }
}

// Respaldo semanal a Drive: cuándo fue el último y botón para hacer uno al momento.
async function pintarRespaldo() {
  const p = document.getElementById('p-respaldo');
  if (!p) return;
  let e;
  try { e = await funcion('respaldo', { accion: 'estado' }); } catch (err) {
    p.innerHTML = `<h2>Respaldo semanal</h2><p class="alerta roja">${esc(/preparar/.test(err.message) ? 'Falta activar el respaldo: pega supabase/004_respaldo.sql en Supabase → SQL Editor → Run.' : 'No se pudo revisar: ' + err.message)}</p>`;
    return;
  }
  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  p.innerHTML = `<h2>Respaldo semanal</h2>
    <p class="tenue chica">Cada domingo a las 3 a. m. se guarda una copia de toda la información (sin las fotos, que ya están en Drive) en tu Drive, carpeta privada de respaldos. Se guardan las últimas ${e.guardar}.</p>
    <dl class="datos">
      <div><dt>Programado</dt><dd>${e.programado ? 'Sí, cada domingo' : '<span class="pastilla venc">No</span>'}</dd></div>
      <div><dt>Último respaldo</dt><dd>${e.ultimo ? `${fechaHora(e.ultimo)} · ${kb(e.tamano || 0)}` : 'Todavía ninguno'}</dd></div>
      ${e.error ? `<div><dt>Último error</dt><dd class="rojo">${esc(e.error)}</dd></div>` : ''}
    </dl>
    <button class="boton separa" id="respaldar">Respaldar ahora</button>`;
  p.querySelector('#respaldar').addEventListener('click', async (ev) => {
    ev.target.disabled = true; ev.target.textContent = 'Respaldando…';
    try {
      const r = await funcion('respaldo', { accion: 'ahora' });
      aviso(`Respaldo guardado en Drive (${kb(r.tamano)}).`, 'ok');
    } catch (err) { aviso('No se pudo respaldar: ' + err.message, 'roja'); }
    pintarRespaldo();
  });
}

async function pintarGoogle() {
  const p = document.getElementById('p-google');
  let e;
  try { e = await funcion('google-auth', { accion: 'estado' }); } catch (err) {
    p.innerHTML = `<h2>Google Drive (fotos)</h2><p class="alerta roja">No se pudo consultar: ${esc(err.message)}</p>`;
    return;
  }
  p.innerHTML = `
    <h2>Google Drive (fotos)</h2>
    ${e.conectado
      ? `<p><span class="pastilla si">Conectado</span> ${e.correo ? `con <strong>${esc(e.correo)}</strong>` : ''} <span class="tenue">desde ${fechaHora(e.actualizado_en)}</span></p>
         <p class="tenue">Las fotos se guardan privadas en tu Drive (carpeta privada de fotos), sin enlaces públicos. El permiso de Google solo vive en el servidor, nunca en el teléfono.</p>`
      : `<p><span class="pastilla venc">Sin autorizar</span></p>
         <p class="tenue">Autoriza una vez con tu cuenta de Google. La app solo podrá ver los archivos que ella misma suba (no el resto de tu Drive).</p>`}
    <button id="autorizar" class="boton ${e.conectado ? '' : 'primario'}">${e.conectado ? 'Volver a autorizar Google' : 'Autorizar Google'}</button>`;
  p.querySelector('#autorizar').addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    try {
      const { url } = await funcion('google-auth', { accion: 'iniciar' });
      location.href = url;
    } catch (err) { aviso(err.message, 'roja'); ev.target.disabled = false; }
  });
}

async function pintarUsuarios() {
  const p = document.getElementById('p-usuarios');
  let lista;
  try { lista = await funcion('admin-usuarios', { accion: 'listar' }); } catch (err) {
    p.innerHTML = `<h2>Usuarios</h2><p class="alerta roja">No se pudo cargar: ${esc(err.message)}</p>`;
    return;
  }
  const opcionesRol = (actual) => Object.keys(ROL_TXT).map((r) => `<option value="${r}" ${r === actual ? 'selected' : ''}>${ROL_TXT[r]}</option>`).join('');
  p.innerHTML = `
    <h2>Usuarios</h2>
    <form id="f-nuevo" class="form-usuario">
      <label>Correo <input name="correo" type="email" required inputmode="email"></label>
      <label>Nombre <input name="nombre" maxlength="60"></label>
      <label>Permiso <select name="rol">${opcionesRol('lector')}</select></label>
      <button class="boton primario">Dar de alta</button>
    </form>
    <p class="tenue chica">Le llega un correo para que cree su propia contraseña. ${Object.entries(ROL_AYUDA).map(([r, t]) => `<strong>${ROL_TXT[r]}:</strong> ${t}`).join(' ')}</p>
    <div class="tabla-caja separa"><table>
      <thead><tr><th>Usuario</th><th>Permiso</th><th>Último acceso</th><th>Dos pasos</th><th>Estado</th><th></th></tr></thead>
      <tbody>${lista.map((u) => `
        <tr data-id="${esc(u.id)}">
          <td><strong>${esc(u.nombre || '')}</strong> <span class="${u.nombre ? 'tenue' : ''}">${esc(u.correo)}</span>${u.yo ? ' <span class="pastilla no">tú</span>' : ''}</td>
          <td><select class="rol" ${u.yo ? 'disabled' : ''} aria-label="Permiso de ${esc(u.correo)}">${opcionesRol(u.rol)}</select></td>
          <td>${u.ultimo_acceso ? fechaHora(u.ultimo_acceso) : '<span class="pastilla pend">No ha entrado</span>'}</td>
          <td>${u.dos_pasos ? '<span class="pastilla si">Activa</span>' : ROLES_DOS_PASOS.includes(u.rol) ? '<span class="pastilla pend">La activa al entrar</span>' : '<span class="tenue chica">No la necesita</span>'}</td>
          <td>${u.activo ? '<span class="pastilla si">Activo</span>' : '<span class="pastilla venc">Desactivado</span>'}</td>
          <td class="derecha">${u.yo ? '' : `<div class="botones-usuario">
            ${u.activo ? '<button class="boton chico reenviar">Reenviar invitación</button>' : ''}
            ${u.dos_pasos ? '<button class="boton chico quitar-dos">Quitar dos pasos</button>' : ''}
            <button class="boton chico ${u.activo ? 'peligro' : ''} activo">${u.activo ? 'Desactivar' : 'Activar'}</button>
            <button class="boton chico peligro eliminar">Eliminar</button></div>`}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;

  const f = p.querySelector('#f-nuevo');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await funcion('admin-usuarios', { accion: 'crear', correo: f.correo.value, nombre: f.nombre.value, rol: f.rol.value });
      aviso(`Listo: se mandó la invitación a ${f.correo.value}.`, 'ok');
      pintarUsuarios(); pintarBitacora();
    } catch (err) { aviso(err.message, 'roja'); }
  });
  p.querySelectorAll('tr[data-id]').forEach((tr) => {
    const id = tr.dataset.id;
    const u = lista.find((x) => x.id === id);
    tr.querySelector('.rol')?.addEventListener('change', async (ev) => {
      try {
        await funcion('admin-usuarios', { accion: 'rol', id, rol: ev.target.value });
        aviso(`${u.correo} ahora es ${ROL_TXT[ev.target.value]}.`, 'ok');
        pintarBitacora();
      } catch (err) { aviso(err.message, 'roja'); ev.target.value = u.rol; }
    });
    tr.querySelector('.activo')?.addEventListener('click', async () => {
      if (u.activo && !confirm(`¿Desactivar a ${u.correo}? Ya no podrá entrar hasta que lo actives otra vez.`)) return;
      try {
        await funcion('admin-usuarios', { accion: 'activo', id, activo: !u.activo });
        aviso(u.activo ? `${u.correo} quedó desactivado.` : `${u.correo} quedó activo.`, 'ok');
        pintarUsuarios(); pintarBitacora();
      } catch (err) { aviso(err.message, 'roja'); }
    });
    tr.querySelector('.quitar-dos')?.addEventListener('click', async () => {
      if (!confirm(`¿Quitar la verificación en dos pasos de ${u.correo}? Úsalo si perdió o cambió de teléfono. Se cierran sus sesiones abiertas y, al volver a entrar, la activa con su teléfono nuevo.`)) return;
      try {
        await funcion('admin-usuarios', { accion: 'quitar_dos_pasos', id });
        aviso(`Listo: ${u.correo} la activará de nuevo al entrar.`, 'ok');
        pintarUsuarios(); pintarBitacora();
      } catch (err) { aviso(err.message, 'roja'); }
    });
    tr.querySelector('.reenviar')?.addEventListener('click', async (ev) => {
      const b = ev.currentTarget;
      if (b.disabled) return;
      b.disabled = true; b.textContent = 'Enviando…';
      try {
        const r = await funcion('admin-usuarios', { accion: 'reenviar', id });
        // El botón mismo dice que ya se mandó y se queda bloqueado 1 minuto (para no mandarla varias veces).
        b.textContent = '✓ Enviada'; b.classList.add('enviada');
        setTimeout(() => { b.disabled = false; b.textContent = 'Reenviar invitación'; b.classList.remove('enviada'); }, 60000);
        aviso(r.tipo === 'invitacion' ? `Se reenvió la invitación a ${u.correo}.`
          : `Se mandó a ${u.correo} un correo para crear su contraseña (ya había usado la invitación).`, 'ok');
      } catch (err) { b.disabled = false; b.textContent = 'Reenviar invitación'; aviso(err.message, 'roja'); }
    });
    tr.querySelector('.eliminar')?.addEventListener('click', () => eliminarUsuario(u, lista));
  });
}

// Eliminar usuario: su acceso se borra; sus piezas en proceso pasan a otra persona o quedan sin asignar
// (para dárselas después a la nueva). Su historial y lo que ya terminó se quedan con su nombre.
function eliminarUsuario(u, lista) {
  const nombre = u.nombre || u.correo;
  const enProceso = vivos('unidades').filter((x) => x.asignado_a === u.id && !x.archivada
    && !['bunker', 'lista', 'entregada'].includes(D.estatus.get(x.estatus_id)?.tipo)).length;
  const destinos = lista.filter((x) => x.id !== u.id && x.activo && x.rol !== 'lector')
    .map((x) => `<option value="${esc(x.id)}">${esc(x.nombre || x.correo)} (${esc(ROL_TXT[x.rol] || x.rol)})</option>`).join('');
  const m = abrirModal(`<h2>Eliminar a ${esc(nombre)}</h2>
    <p>Ya no podrá entrar a la app. <b>No se borra nada de lo que hizo</b>: su historial y las piezas que ya terminó o se entregaron se quedan con su nombre.</p>
    ${enProceso ? `<label class="separa"><span>Tiene <b>${enProceso} pieza${enProceso === 1 ? '' : 's'} en proceso</b>. Pásalas a:</span>
      <select id="eu-pasar"><option value="">— Dejarlas sin asignar (para dárselas a alguien nuevo) —</option>${destinos}</select></label>
      <p class="tenue chica">Si va a entrar una chica nueva, puedes darla de alta primero y elegirla aquí, o dejarlas sin asignar y asignárselas después.</p>`
      : '<p class="tenue">No tiene piezas en proceso.</p>'}
    <p class="tenue chica">Si regresa, la puedes volver a dar de alta con su correo.</p>
    <div class="fila fin separa"><button type="button" class="boton" id="eu-no">Cancelar</button>
      <button type="button" class="boton primario" id="eu-si" style="background:#9b2c2c;border-color:#9b2c2c">Eliminar usuario</button></div>`);
  $('#eu-no', m).onclick = cerrarModal;
  $('#eu-si', m).onclick = async (ev) => {
    if (!navigator.onLine) return aviso('Eliminar un usuario necesita internet.', 'roja');
    const pasar = $('#eu-pasar', m)?.value || null;
    ev.target.disabled = true; ev.target.textContent = 'Eliminando…';
    try {
      await sincronizar(); // primero sube lo pendiente (por si se acaba de asignar algo)
      const r = await funcion('admin-usuarios', { accion: 'eliminar_usuario', id: u.id, pasar_a: pasar });
      await sincronizar(); await cargarEquipo();
      cerrarModal();
      const destino = pasar ? (lista.find((x) => x.id === pasar)?.nombre || 'la persona elegida') : null;
      aviso(`${nombre} quedó eliminada.${r.piezas ? ` ${r.piezas} pieza${r.piezas === 1 ? '' : 's'} ${destino ? `pasaron a ${destino}` : 'quedaron sin asignar'}.` : ''}`, 'ok');
      pintarUsuarios(); pintarBitacora();
    } catch (err) { aviso(err.message, 'roja'); ev.target.disabled = false; ev.target.textContent = 'Eliminar usuario'; }
  };
}

const NOMBRE_TABLA = { unidades: 'Unidad', historial: 'Avance', facturas: 'Facturación', fotos: 'Foto', perfiles: 'Usuario', piezas: 'Pieza', tickets: 'Compra', ordenes: 'Particular', agencias: 'Agencia', estatus: 'Estatus', config: 'Configuración', google: 'Google Drive' };
const NOMBRE_ACCION = { INSERT: 'Alta', UPDATE: 'Cambio', DELETE: 'Eliminado', BORRADO: 'Borrado', AUTORIZAR: 'Autorización', DOS_PASOS: 'Quitó dos pasos', ELIMINAR_USUARIO: 'Usuario eliminado' };
const IGNORAR = new Set(['version', 'actualizado_en', 'actualizado_por', 'creado_en', 'creado_por']);
function cambios(a) {
  if (a.accion === 'AUTORIZAR') return `Cuenta: ${esc(a.despues?.cuenta_google || '—')}`;
  if (a.accion === 'DOS_PASOS') return `De: ${esc(a.despues?.de || '—')}`;
  if (a.accion === 'ELIMINAR_USUARIO') return `De: ${esc(a.despues?.de || '—')} · piezas pasadas: ${esc(String(a.despues?.piezas_pasadas ?? 0))}`;
  if (!a.antes || !a.despues) {
    const f = a.despues || a.antes || {};
    return esc(f.folio || f.placa || f.correo || f.comentario || f.nombre || f.descripcion || '');
  }
  return Object.keys(a.despues).filter((k) => !IGNORAR.has(k) && JSON.stringify(a.antes[k]) !== JSON.stringify(a.despues[k]))
    .map((k) => `<span class="mono">${esc(k)}</span>: ${esc(a.antes[k] ?? '—')} → <strong>${esc(a.despues[k] ?? '—')}</strong>`).join('<br>') || '<span class="tenue">sin cambios visibles</span>';
}
let ultimoId = null;
async function pintarBitacora(mas = false) {
  const p = document.getElementById('p-bitacora');
  let filas;
  try { filas = await funcion('admin-usuarios', { accion: 'bitacora', limite: 50, antes: mas ? ultimoId : undefined }); } catch (err) {
    p.innerHTML = `<h2>Bitácora de cambios</h2><p class="alerta roja">No se pudo cargar: ${esc(err.message)}</p>`;
    return;
  }
  const html = filas.map((a) => `<tr><td>${fechaHora(a.cuando)}</td><td>${esc(a.correo || (a.correo === null ? 'Sistema / migración' : ''))}</td><td>${esc(NOMBRE_ACCION[a.accion] || a.accion)} · ${esc(NOMBRE_TABLA[a.tabla] || a.tabla)}</td><td class="cambios">${cambios(a)}</td></tr>`).join('');
  if (filas.length) ultimoId = filas[filas.length - 1].id;
  if (mas) {
    p.querySelector('tbody').insertAdjacentHTML('beforeend', html);
  } else {
    p.innerHTML = `<h2>Bitácora de cambios</h2>
      <p class="tenue chica">Cada alta, cambio o borrado queda registrado con quién y cuándo. Nadie puede editar la bitácora.</p>
      <div class="tabla-caja"><table><thead><tr><th>Cuándo</th><th>Quién</th><th>Qué</th><th>Detalle</th></tr></thead><tbody>${html || '<tr><td colspan="4" class="tenue">Sin cambios todavía.</td></tr>'}</tbody></table></div>
      <button id="mas-bitacora" class="boton chico separa">Ver más</button>`;
    p.querySelector('#mas-bitacora').addEventListener('click', () => pintarBitacora(true));
  }
  p.querySelector('#mas-bitacora').hidden = filas.length < 50;
}

// ---------- Mi perfil (todas las cuentas): su nombre y su foto ----------
// La foto se recorta cuadrada y se achica en el teléfono (256 px) antes de subirla; se guarda en su perfil.
function fotoPerfil(p, clase = 'foto-perfil') {
  const inicial = String(p?.nombre || p?.correo || '?').trim().charAt(0).toUpperCase();
  return p?.foto && /^data:image\/(jpeg|webp);base64,/.test(p.foto)
    ? `<span class="${clase} con-foto"><img src="${esc(p.foto)}" alt=""></span>`
    : `<span class="${clase}">${esc(inicial)}</span>`;
}
function achicarFoto(archivo, lado = 256) {
  return new Promise((ok, mal) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => {
      const m = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = c.height = lado;
      c.getContext('2d').drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, 0, 0, lado, lado);
      URL.revokeObjectURL(url);
      let calidad = 0.85, datos = c.toDataURL('image/jpeg', calidad);
      while (datos.length > 140000 && calidad > 0.4) { calidad -= 0.15; datos = c.toDataURL('image/jpeg', calidad); }
      ok(datos);
    };
    img.onerror = () => { URL.revokeObjectURL(url); mal(new Error('No se pudo leer la foto. Prueba con otra.')); };
    img.src = url;
  });
}
function vistaPerfil() {
  let foto = null; // null = sin cambio; '' = quitar; 'data:…' = nueva
  const pinta = () => {
    const vista = { ...yo, foto: foto === null ? yo.foto : foto || null };
    $('#pf-foto').innerHTML = fotoPerfil(vista, 'perfil-grande');
    $('#pf-quitar').hidden = !vista.foto;
  };
  app.innerHTML = `<div id="mi-perfil" class="panel perfil-caja">
    <h1>Mi perfil</h1>
    <p class="tenue">Tu nombre y tu foto salen en Inicio y en el menú. Los demás datos de tu cuenta los cambia el administrador.</p>
    <div class="perfil-foto-fila">
      <div id="pf-foto"></div>
      <div class="fila">
        <label class="boton">Elegir foto<input type="file" id="pf-archivo" accept="image/*" hidden></label>
        <button type="button" class="boton peligro" id="pf-quitar">Quitar foto</button>
      </div>
    </div>
    <form id="pf-form" class="separa">
      <label>Tu nombre<input id="pf-nombre" required minlength="2" maxlength="60" autocomplete="name" value="${esc(yo.nombre || '')}" placeholder="Cómo quieres que te saluden"></label>
      <p class="tenue chica separa">Correo: ${esc(yo.correo || '')} · Permiso: ${esc(ROL_TXT[yo.rol] || yo.rol)}</p>
      <div class="fila fin separa"><button class="boton primario" id="pf-guardar">Guardar</button></div>
    </form></div>`;
  pinta();
  $('#pf-archivo').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { foto = await achicarFoto(f); pinta(); aviso('Foto lista. Toca «Guardar» para quedarte con ella.'); } catch (err) { aviso(err.message, 'roja'); }
  });
  $('#pf-quitar').addEventListener('click', () => { foto = ''; pinta(); });
  $('#pf-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!navigator.onLine) return aviso('Para cambiar tu perfil necesitas internet.', 'roja');
    const b = $('#pf-guardar');
    b.disabled = true; b.textContent = 'Guardando…';
    try {
      const r = await rest('/rpc/actualizar_mi_perfil', { method: 'POST', body: JSON.stringify({ p_nombre: $('#pf-nombre').value, p_foto: foto }) });
      yo = { ...yo, nombre: r.nombre, foto: r.foto };
      localStorage.setItem(CLAVE_PERFIL, JSON.stringify(yo));
      equipo.set(yo.id, { ...(equipo.get(yo.id) || {}), id: yo.id, nombre: r.nombre });
      pintarBarra(yo); marcarTab('perfil');
      document.querySelectorAll('#menu a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === 'perfil'));
      foto = null;
      aviso('Listo, se guardó tu perfil.', 'ok');
      vistaPerfil();
    } catch (err) { aviso(err.message, 'roja'); b.disabled = false; b.textContent = 'Guardar'; }
  });
  return null; // no se repinta sola (para no borrar lo que está escribiendo)
}

// ---------- rutas ----------
let repintar = null; // vista actual: se vuelve a pintar al llegar datos nuevos
function navegar() {
  if (!yo) return;
  const camino = (location.hash.slice(1) || '/').split('?')[0];
  const rutas = [
    [/^\/$/, () => vistaTablero(), 'tablero'],
    [/^\/pieza\/([\w-]+)$/, (m) => vistaPieza(m[1]), 'piezas'],
    [/^\/nueva$/, () => (puede('recibir') ? vistaNuevaPieza() : (location.hash = '#/')), 'tablero'],
    [/^\/piezas$/, () => vistaPiezas(), 'piezas'],
    [/^\/(terminadas|bunker)$/, () => vistaTerminadas(), 'terminadas'],
    [/^\/cobros$/, () => (puede('dinero') ? vistaCobros() : (location.hash = '#/')), 'cobros'],
    [/^\/entregadas$/, () => (puede('dinero') ? vistaEntregadas() : (location.hash = '#/')), 'entregadas'],
    [/^\/compras$/, () => (puede('dinero') ? vistaCompras() : (location.hash = '#/')), 'compras'],
    [/^\/config$/, () => (yo.rol === 'admin' ? vistaConfig() : (location.hash = '#/')), 'config'],
    [/^\/admin$/, () => (yo.rol === 'admin' ? pantallaAdmin() : (location.hash = '#/')), 'admin'],
    [/^\/perfil$/, () => vistaPerfil(), 'perfil'],
    [/^\/notificaciones$/, () => (['supervisora', 'lector'].includes(yo.rol) ? vistaNotificaciones() : (location.hash = '#/')), 'notificaciones'],
  ];
  cerrarModal();
  for (const [re, fn, menu] of rutas) {
    const m = camino.match(re);
    if (!m) continue;
    document.querySelectorAll('#menu a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === menu));
    marcarTab(/^\/nueva$/.test(camino) ? 'nueva' : menu);
    const hoja = document.getElementById('hoja-mas');
    if (hoja.open) hoja.close();
    try { const r = fn(m); repintar = menu === 'admin' ? null : r; } catch (e) { app.innerHTML = `<p class="alerta roja">No se pudo mostrar: ${esc(e.message)}</p>`; }
    pintarContadorAvisos();
    return;
  }
  location.hash = '#/';
}
// Entrada suave al cambiar de pantalla (solo opacidad/movimiento: no hace más lenta la app; se apaga si el teléfono pide menos movimiento).
const sinMovimiento = matchMedia('(prefers-reduced-motion: reduce)');
window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  navegar();
  if (!sinMovimiento.matches && app.animate) app.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'ease-out' });
});
// Pantalla fija (sin zoom) en celulares y tablets. Pero si el navegador está en "Sitio de escritorio"
// (pasa en tablets Android), la página se dibuja más ancha que la pantalla: fijarla la cortaría a la derecha,
// así que en ese caso se deja el zoom libre y se avisa cómo quitar ese modo. (Igual que en la app de MS.)
(() => {
  if (!(navigator.maxTouchPoints > 0)) return; // computadora con mouse: nada cambia
  const vertical = matchMedia('(orientation: portrait)').matches;
  const anchoPantalla = vertical ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
  // Dos señales: la página es más ancha que la pantalla, o una tablet Android que se presenta como computadora Linux.
  const comoPC = /X11|Linux x86_64/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
  const modoEscritorio = document.documentElement.clientWidth > anchoPantalla + 20 || comoPC;
  if (!modoEscritorio) {
    const meta = document.querySelector('meta[name=viewport]');
    meta.content = meta.content.replace('initial-scale=1,', 'initial-scale=1, maximum-scale=1, user-scalable=no,');
    // El iPhone ignora "user-scalable=no", así que el pellizco se bloquea aquí.
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    return;
  }
  const a = document.createElement('div');
  a.className = 'alerta aviso-escritorio';
  a.innerHTML = '<b>El navegador está en "Sitio de escritorio"</b> y por eso la app se ve chica, cortada o con zoom. ' +
    'Abre el menú del navegador (⋮ o ☰), quita la palomita de <b>"Sitio de escritorio"</b> (puede decir <b>"Versión de escritorio"</b> o <b>"Modo escritorio"</b>) y vuelve a abrir la app. ' +
    '<button type="button" class="boton chico">Entendido</button>';
  a.querySelector('button').onclick = () => a.remove();
  document.querySelector('header').after(a);
})();
// Celular: al abrir el teclado, el campo tocado se acomoda a media pantalla (no queda debajo del teclado).
if (matchMedia('(pointer: coarse)').matches) {
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=date]), textarea')) return;
    setTimeout(() => { if (document.activeElement === t) t.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 350);
  });
}
// Barra de abajo (celular): se esconde al bajar con el dedo y vuelve al subir un poco. También se esconde mientras
// se escribe en un campo (teclado abierto), con una ventana abierta o con la cámara, y regresa al terminar.
(() => {
  const cuerpo = document.body;
  let ultimaY = window.scrollY, porBajar = false;
  const CAMPO = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]):not([type=range]), textarea, select, [contenteditable="true"]';
  const escribiendo = () => !!document.activeElement?.matches?.(CAMPO);
  const conTeclado = () => { const v = window.visualViewport; return !!v && v.scale <= 1.01 && v.height < window.innerHeight * 0.75; };
  const conVentana = () => !!document.querySelector('dialog[open]') || cuerpo.classList.contains('con-camara');
  const aplicar = () => cuerpo.classList.toggle('tabs-escondida', porBajar || escribiendo() || conTeclado() || conVentana());
  window.addEventListener('scroll', () => {
    const y = window.scrollY, d = y - ultimaY;
    if (y < 40) { porBajar = false; ultimaY = y; } else if (Math.abs(d) > 10) { porBajar = d > 0; ultimaY = y; }
    aplicar();
  }, { passive: true });
  document.addEventListener('focusin', aplicar);
  document.addEventListener('focusout', () => setTimeout(aplicar, 150));
  window.visualViewport?.addEventListener('resize', aplicar);
  new MutationObserver(aplicar).observe(cuerpo, { subtree: true, attributes: true, attributeFilter: ['open'] });
  new MutationObserver(aplicar).observe(cuerpo, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('hashchange', () => { porBajar = false; ultimaY = 0; aplicar(); });
})();
// Botón de Excel (aparece en varias pantallas).
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-excel]');
  if (b) exportarExcel(b);
});
// Al terminar de sincronizar, se refresca la pantalla (si no hay una ventana abierta).
let ultimaPintada = null;
alCambiarSync.add((e) => {
  if (!e.sincronizando && e.ultima !== ultimaPintada) { aplicarLogo(); pintarContadorAvisos(); }
  if (!e.sincronizando && e.ultima !== ultimaPintada && repintar && !document.getElementById('modal').open && !document.activeElement?.matches('input,textarea,select')) {
    ultimaPintada = e.ultima;
    repintar();
  }
});

// ---------- cierre automático por inactividad ----------
// Si el aparato no usa la app durante las horas elegidas en Configuración → Seguridad, se cierra la sesión y se
// borra la copia de los datos (por si el teléfono se pierde). Lo que falte por subir se sube antes; sin internet
// y con cambios pendientes se espera a poder subirlos, para no perderlos.
let marcadaEn = 0;
function marcarActividad() {
  if (!yo || Date.now() - marcadaEn < 60e3) return;
  marcadaEn = Date.now();
  try { localStorage.setItem(CLAVE_ACTIVIDAD, String(marcadaEn)); } catch { /* sin espacio */ }
}
async function cerroPorInactividad() {
  if (!sesion) return false;
  const horas = Number(localStorage.getItem('cierre-horas')) || HORAS_CIERRE_OMISION;
  const ultima = Number(localStorage.getItem(CLAVE_ACTIVIDAD) || 0);
  if (!ultima || Date.now() - ultima < horas * 3600e3) return false;
  if (await contarPendientes().catch(() => 0)) {
    // Al abrir la app todavía no se puede subir (falta el perfil): sigue, y se vuelve a revisar en 5 minutos.
    if (!yo) return false;
    try { await sincronizar(); } catch { /* sin internet */ }
    if (await contarPendientes().catch(() => 0)) return false;
  }
  await sesionTerminada(`Por seguridad se cerró la sesión: la app no se usó en ${horas === 1 ? '1 hora' : horas + ' horas'}. Vuelve a entrar.`);
  return true;
}
['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, marcarActividad, { passive: true }));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cerroPorInactividad(); });
setInterval(cerroPorInactividad, 5 * 60e3);

// Errores que nadie atrapó (antes pasaban en silencio y la pantalla parecía «pegada»): ahora se avisan en pantalla.
window.addEventListener('unhandledrejection', (ev) => {
  const r = ev.reason;
  const m = String(r?.message || r || '');
  if (!m || r?.sesionTerminada || m === 'Sin conexión') return;
  console.error(r);
  try { aviso('No se pudo completar: ' + m.slice(0, 140) + '. Intenta de nuevo.', 'roja'); } catch { /* todavía no hay pantalla */ }
});

// Botones de las pantallas de entrada (sin código en línea: lo prohíbe el blindaje de la página, ver index.html).
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-recargar]')) return location.reload();
  if (e.target.closest('[data-salir]')) {
    await sesionTerminada();
  }
});

// ---------- arranque ----------
async function iniciar(enlace = leerEnlaceCorreo()) {
  if (!SB || !LLAVE) { app.innerHTML = '<p class="alerta roja">Falta la configuración de Supabase (nube/config.js).</p>'; return; }
  if (enlace?.error) return pantallaLogin(enlace.error);
  if (!sesion) return pantallaLogin();
  if (await cerroPorInactividad()) return;
  // Si la persona ya activó la verificación en dos pasos, el código va antes que todo (también antes de cambiar contraseña).
  try { if (!(await dosPasosListo(null, () => iniciar(enlace)))) return; } catch (e) {
    return sesionTerminada(e.sesionTerminada ? e.message : 'Tu sesión terminó. Vuelve a iniciar sesión.');
  }
  if (enlace && ['invite', 'recovery'].includes(enlace.tipo)) return pantallaNuevaClave(enlace.tipo);

  // Perfil: del servidor si hay internet; si no, el último guardado en el teléfono.
  let perfil = null;
  try {
    const usuario = await authHttp('GET', '/user', null, await token());
    [perfil] = await rest(`/perfiles?id=eq.${usuario.id}&select=id,correo,nombre,rol,activo,foto`);
    if (!perfil || !perfil.activo) return sesionTerminada('Tu usuario no está activo. Pide al administrador que lo active.');
    const anterior = JSON.parse(localStorage.getItem(CLAVE_PERFIL) || 'null');
    if (anterior && anterior.id !== perfil.id) await borrarLocal(); // otro usuario en este teléfono
    else if (anterior && anterior.rol !== perfil.rol) {
      // Le cambiaron el rol: primero sube lo pendiente y luego borra la copia (podía tener datos que ya no le tocan, p. ej. precios).
      try { await sincronizar(); } catch { /* lo que no suba se pierde, igual que al cerrar sesión */ }
      await borrarLocal();
    }
    localStorage.setItem(CLAVE_PERFIL, JSON.stringify(perfil));
  } catch (e) {
    // El servidor respondió que la sesión no vale (no es falta de internet): se cierra.
    if (e.sesionTerminada || e.status === 401 || e.status === 403) return sesionTerminada(e.sesionTerminada ? e.message : 'Tu sesión terminó. Vuelve a iniciar sesión.');
    perfil = JSON.parse(localStorage.getItem(CLAVE_PERFIL) || 'null');
    if (!perfil) { app.innerHTML = `<p class="alerta roja">Sin conexión. La primera vez se necesita internet para descargar los datos.</p><button class="boton separa" data-recargar>Reintentar</button>`; return; }
  }
  // La oficina necesita la verificación en dos pasos: sin ella el servidor no le da datos y aquí no se muestra la copia del teléfono.
  try { if (!(await dosPasosListo(perfil.rol, () => iniciar()))) return; } catch (e) {
    return sesionTerminada(e.sesionTerminada ? e.message : 'Tu sesión terminó. Vuelve a iniciar sesión.');
  }
  yo = perfil;
  pintarBarra(perfil);
  cargarEquipo(); // nombres de las artesanas (para asignar y mostrar)
  await cargarLocal();
  aplicarLogo();
  pintarSync();
  if (!(await hayDatosLocales())) {
    app.innerHTML = '<p class="tenue">Descargando los datos al teléfono (solo la primera vez)…</p>';
    await sincronizar();
    if (!(await hayDatosLocales())) { app.innerHTML = `<p class="alerta roja">No se pudieron descargar los datos: ${esc(estadoSync.error || 'sin conexión')}.</p><button class="boton separa" data-recargar>Reintentar</button>`; return; }
  } else sincronizar();
  navegar();
  renovarAvisos();
  if (!localStorage.getItem(CLAVE_ACTIVIDAD)) marcarActividad(); // empieza a contar (después cuenta cada toque)
}
document.getElementById('sync').addEventListener('click', () => sincronizar());
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
iniciar();

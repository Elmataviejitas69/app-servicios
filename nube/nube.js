// App de servicios con usuarios (Supabase): inicio de sesión, menú, rutas y panel de administrador.
// Aquí solo viven la dirección del proyecto y la llave pública ("publishable"); la llave de servicio y el
// token de Google están únicamente en las funciones del servidor.
'use strict';
const { url: SB, llave: LLAVE } = window.TALLER_NUBE || {};
const app = document.getElementById('app');
const CLAVE_SESION = APP_ID + '-sesion';
const CLAVE_PERFIL = APP_ID + '-perfil'; // para abrir sin internet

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
  };
  return t[codigo] || msg || 'No se pudo completar. Revisa tu conexión.';
}
async function token() {
  if (!sesion) return null;
  if (sesion.expires_at - 60 > Date.now() / 1000) return sesion.access_token;
  let r;
  try {
    r = await fetch(`${SB}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: { apikey: LLAVE, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: sesion.refresh_token }),
    });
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
  guardarSesion(null);
  localStorage.removeItem(CLAVE_PERFIL);
  yo = null;
  await borrarLocal();
  pantallaLogin(mensaje);
}
async function rest(ruta, opciones = {}) {
  const r = await fetch(`${SB}/rest/v1${ruta}`, { ...opciones, headers: { apikey: LLAVE, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', ...(opciones.headers || {}) } });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || `Error ${r.status}`);
  return d;
}
async function funcion(nombre, cuerpo) {
  const r = await fetch(`${SB}/functions/v1/${nombre}`, {
    method: 'POST', headers: { apikey: LLAVE, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
  return d;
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
    ...(['admin', 'lector'].includes(perfil.rol) ? [['#/cobros', 'cobros', 'Por cobrar'], ['#/entregadas', 'entregadas', 'Entregadas'], ['#/compras', 'compras', 'Compras']] : []),
    ...(perfil.rol === 'admin' ? [['#/config', 'config', 'Configuración'], ['#/admin', 'admin', 'Administración']] : []),
  ].map(([h, r, t]) => `<a href="${h}" data-ruta="${r}">${t}</a>`).join('') : '';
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
      <thead><tr><th>Usuario</th><th>Permiso</th><th>Último acceso</th><th>Estado</th><th></th></tr></thead>
      <tbody>${lista.map((u) => `
        <tr data-id="${esc(u.id)}">
          <td><strong>${esc(u.nombre || '')}</strong> <span class="${u.nombre ? 'tenue' : ''}">${esc(u.correo)}</span>${u.yo ? ' <span class="pastilla no">tú</span>' : ''}</td>
          <td><select class="rol" ${u.yo ? 'disabled' : ''} aria-label="Permiso de ${esc(u.correo)}">${opcionesRol(u.rol)}</select></td>
          <td>${u.ultimo_acceso ? fechaHora(u.ultimo_acceso) : '<span class="pastilla pend">No ha entrado</span>'}</td>
          <td>${u.activo ? '<span class="pastilla si">Activo</span>' : '<span class="pastilla venc">Desactivado</span>'}</td>
          <td class="derecha">${u.yo ? '' : `
            ${u.activo && !u.ultimo_acceso ? '<button class="boton chico reenviar">Reenviar correo</button>' : ''}
            <button class="boton chico ${u.activo ? 'peligro' : ''} activo">${u.activo ? 'Desactivar' : 'Activar'}</button>`}</td>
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
    tr.querySelector('.reenviar')?.addEventListener('click', async () => {
      try {
        await funcion('admin-usuarios', { accion: 'reenviar', id });
        aviso(`Se reenvió el correo a ${u.correo}.`, 'ok');
      } catch (err) { aviso(err.message, 'roja'); }
    });
  });
}

const NOMBRE_TABLA = { unidades: 'Unidad', historial: 'Avance', facturas: 'Facturación', fotos: 'Foto', perfiles: 'Usuario', piezas: 'Pieza', tickets: 'Compra', ordenes: 'Particular', agencias: 'Agencia', estatus: 'Estatus', config: 'Configuración', google: 'Google Drive' };
const NOMBRE_ACCION = { INSERT: 'Alta', UPDATE: 'Cambio', DELETE: 'Eliminado', BORRADO: 'Borrado', AUTORIZAR: 'Autorización' };
const IGNORAR = new Set(['version', 'actualizado_en', 'actualizado_por', 'creado_en', 'creado_por']);
function cambios(a) {
  if (a.accion === 'AUTORIZAR') return `Cuenta: ${esc(a.despues?.cuenta_google || '—')}`;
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
  ];
  cerrarModal();
  for (const [re, fn, menu] of rutas) {
    const m = camino.match(re);
    if (!m) continue;
    document.querySelectorAll('#menu a').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === menu));
    try { const r = fn(m); repintar = menu === 'admin' ? null : r; } catch (e) { app.innerHTML = `<p class="alerta roja">No se pudo mostrar: ${esc(e.message)}</p>`; }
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
// Botón de Excel (aparece en varias pantallas).
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-excel]');
  if (b) exportarExcel(b);
});
// Al terminar de sincronizar, se refresca la pantalla (si no hay una ventana abierta).
let ultimaPintada = null;
alCambiarSync.add((e) => {
  if (!e.sincronizando && e.ultima !== ultimaPintada) aplicarLogo();
  if (!e.sincronizando && e.ultima !== ultimaPintada && repintar && !document.getElementById('modal').open && !document.activeElement?.matches('input,textarea,select')) {
    ultimaPintada = e.ultima;
    repintar();
  }
});

// ---------- arranque ----------
async function iniciar() {
  if (!SB || !LLAVE) { app.innerHTML = '<p class="alerta roja">Falta la configuración de Supabase (nube/config.js).</p>'; return; }
  const enlace = leerEnlaceCorreo();
  if (enlace?.error) return pantallaLogin(enlace.error);
  if (!sesion) return pantallaLogin();
  if (enlace && ['invite', 'recovery'].includes(enlace.tipo)) return pantallaNuevaClave(enlace.tipo);

  // Perfil: del servidor si hay internet; si no, el último guardado en el teléfono.
  let perfil = null;
  try {
    const usuario = await authHttp('GET', '/user', null, await token());
    [perfil] = await rest(`/perfiles?id=eq.${usuario.id}&select=id,correo,nombre,rol,activo`);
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
    if (!perfil) { app.innerHTML = `<p class="alerta roja">Sin conexión. La primera vez se necesita internet para descargar los datos.</p><button class="boton separa" onclick="location.reload()">Reintentar</button>`; return; }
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
    if (!(await hayDatosLocales())) { app.innerHTML = `<p class="alerta roja">No se pudieron descargar los datos: ${esc(estadoSync.error || 'sin conexión')}.</p><button class="boton separa" onclick="location.reload()">Reintentar</button>`; return; }
  } else sincronizar();
  navegar();
  renovarAvisos();
}
document.getElementById('sync').addEventListener('click', () => sincronizar());
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
iniciar();

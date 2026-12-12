// Utilidades y ventanas compartidas (avances, compartir, eliminar). Las pantallas del negocio están en piezas.js.
// Lee de la base del teléfono (D, de local.js) y escribe con guardar()/guardarFoto().
// Permisos en pantalla = los mismos que aplica el servidor (RLS): admin todo, editor solo avances, lector solo ve.
'use strict';

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const fFecha = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const fDinero = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }));
const dias = (desde, hasta) => (desde ? Math.round((new Date((hasta || hoyISO()) + 'T00:00:00') - new Date(String(desde).slice(0, 10) + 'T00:00:00')) / 864e5) : null);
const sumarDias = (iso, n) => { if (!iso) return null; const d = new Date(String(iso).slice(0, 10) + 'T12:00:00'); d.setDate(d.getDate() + Number(n || 0)); return d.toISOString().slice(0, 10); };
const nivelDias = (d) => (d == null ? 'gris' : d <= 7 ? 'verde' : d <= 15 ? 'ambar' : d <= 30 ? 'naranja' : 'rojo');
const pildoraDias = (d) => (d == null ? '' : `<span class="dias dias-${nivelDias(d)}" title="Días desde que ingresó"><b>${d}</b> día${d === 1 ? '' : 's'}</span>`);
const etiquetaEstatus = (e) => (e ? `<span class="etiqueta-est" style="--c:${esc(e.color || '#a99d8b')}">${esc(e.nombre)}</span>` : '<span class="tenue">Sin estatus</span>');
// Descripción corta de la pieza (tipo, marca, modelo, color).
const vehiculo = (u) => [u.tipo, u.marca, u.modelo, u.color].filter(Boolean).map(esc).join(' ');
const vivos = (t) => [...D[t].values()].filter((f) => !f.borrado);
// Qué ve y hace cada rol en pantalla (la seguridad real la pone el servidor: RLS y triggers en instalar.sql).
//   lector = Recepción · editor = Artesana · supervisora = asigna y corrige, sin dinero.
const PERMISOS = {
  avance: ['admin', 'supervisora', 'editor', 'lector'], // lector: solo estatus de inicio o entrega (o una nota)
  fotos: ['admin', 'supervisora', 'editor', 'lector'],
  recibir: ['admin', 'lector'],            // dar de alta piezas nuevas
  asignar: ['admin', 'supervisora'],       // escoger o cambiar artesana
  corregir: ['admin', 'supervisora'],      // corregir datos de la pieza (nunca dinero)
  cliente: ['admin', 'supervisora', 'lector'], // nombre, teléfono y correo del cliente
  dinero: ['admin', 'lector'],             // precios, anticipos, saldos, compras
  cobrar: ['admin', 'lector'],             // liquidar saldos
  editar: ['admin'],                       // cobro completo, archivar, eliminar, compras, configuración
  garantia: ['admin', 'lector'],           // registrar que una pieza entregada regresó por garantía (decidir si cubre: solo admin)
};
const puede = (accion) => (PERMISOS[accion] || []).includes(yo?.rol);
const pendiente = (f) => (f?._pendiente ? ' <span class="pastilla pend" title="Se sube cuando haya internet">por subir</span>' : '');

const estatusOrdenados = () => vivos('estatus').sort((a, b) => (a.orden || 0) - (b.orden || 0));
const estatusDe = (u) => D.estatus.get(u.estatus_id);
const agenciaDe = (u) => D.agencias.get(u.agencia_id);
const enTaller = (u) => !u.borrado && !u.archivada && estatusDe(u)?.tipo !== 'entregada';
const fotosDe = (id) => vivos('fotos').filter((f) => f.unidad_id === id).sort((a, b) => String(a.creado_en).localeCompare(String(b.creado_en)));
// Apartados de fotos: ingreso (cómo llegó), avance (del trabajo) y entrega. Sin apartado cuenta como avance.
const ETAPAS_FOTO = [
  { e: 'ingreso', titulo: 'Fotos de ingreso', vacio: 'Sin fotos de cómo llegó.' },
  { e: 'avance', titulo: 'Fotos de avance', vacio: 'Todavía sin fotos del trabajo.' },
  { e: 'entrega', titulo: 'Fotos de entrega', vacio: 'Se toman al entregar la pieza.' },
  { e: 'garantia', titulo: 'Fotos de garantía', vacio: 'Se toman cuando la pieza regresa por garantía.' },
];
const fotosDeEtapa = (id, etapa) => fotosDe(id).filter((f) => (f.etapa || 'avance') === etapa);
const opcionesAgencias = (sel) => vivos('agencias').filter((a) => a.activa !== false || a.id === sel).sort((a, b) => a.nombre.localeCompare(b.nombre))
  .map((a) => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.nombre)}</option>`).join('');
const opcionesEstatus = (sel, filtro = () => true) => estatusOrdenados().filter((e) => (e.activo !== false || e.id === sel) && filtro(e))
  .map((e) => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('');
function siguienteEstatus(id) {
  const l = estatusOrdenados().filter((e) => e.activo !== false);
  const i = l.findIndex((e) => e.id === id);
  return (l[i + 1] || l[i] || l[0])?.id;
}
function normalizarFolio(folio, prefijo, digitos) {
  const f = String(folio ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const p = String(prefijo ?? '').toUpperCase();
  if (!f || !p) return f;
  let resto;
  if (f.startsWith(p)) resto = f.slice(p.length);
  else if (/^\d/.test(f)) resto = f;
  else { const letras = p.replace(/[^A-Z]/g, ''); if (letras && f.startsWith(letras)) resto = f.slice(letras.length).replace(/^-/, ''); else return f; }
  const m = resto.match(/^(\d+)(.*)$/);
  if (!m) return f;
  return p + (digitos > 0 ? m[1].replace(/^0+(?=\d)/, '').padStart(digitos, '0') : m[1]) + m[2];
}
const normalizarPlaca = (p) => String(p ?? '').trim().toUpperCase().replace(/[\s-]+/g, '');
const datosForm = (f) => Object.fromEntries([...f.elements].filter((e) => e.name).map((e) => [e.name, e.type === 'checkbox' ? e.checked : e.value.trim()]));
// Solo los campos que cambiaron (para no pisar cambios de otros en campos distintos).
function cambiosDe(antes, nuevos) {
  const c = {};
  for (const [k, v] of Object.entries(nuevos)) {
    const viejo = antes?.[k] ?? (typeof v === 'boolean' ? false : '');
    if (String(viejo ?? '') !== String(v ?? '')) c[k] = v === '' ? null : v;
  }
  return c;
}

const modal = () => document.getElementById('modal');
function abrirModal(html) {
  const m = modal();
  m.innerHTML = `<div class="modal-caja"><button type="button" class="cerrar-x" aria-label="Cerrar">✕</button>${html}</div>`;
  $('.cerrar-x', m).onclick = cerrarModal;
  if (!m.open) m.showModal();
  return m;
}
const cerrarModal = () => { if (modal().open) modal().close(); };

async function reducirImagen(archivo, max = 1600, calidad = 0.82) {
  const img = await createImageBitmap(archivo, { imageOrientation: 'from-image' }).catch(() => null);
  if (!img) throw new Error(`No se pudo leer ${archivo.name}. Usa JPG o PNG.`);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', calidad));
}

// Cámara dentro de la app: se queda abierta para tomar varias fotos seguidas y regresa la lista (File[]).
// La cámara del teléfono (input "capture") solo deja una foto por vez. Si el navegador no da permiso de cámara,
// se usa esa como respaldo, repitiendo una por una dentro de la misma lista. Cancelar regresa [] (no guarda nada).
function tomarVariasFotos() {
  return new Promise((listo) => {
    const caja = document.createElement('div');
    caja.className = 'camara';
    caja.innerHTML = `<video playsinline muted autoplay></video><div class="camara-destello"></div>
      <div class="camara-arriba"><button type="button" class="boton" data-cancelar>Cancelar</button><span class="camara-cuenta">0 fotos</span></div>
      <div class="camara-tiras"></div>
      <div class="camara-abajo"><span></span><button type="button" class="camara-disparo" aria-label="Tomar foto"></button>
        <button type="button" class="boton primario" data-listo disabled>Listo</button></div>`;
    document.body.append(caja);
    document.body.classList.add('con-camara');
    const video = caja.querySelector('video');
    const fotos = [];
    let flujo = null;
    const cerrar = (resultado) => {
      flujo?.getTracks().forEach((t) => t.stop());
      fotos.forEach((f) => URL.revokeObjectURL(f.url));
      caja.remove();
      document.body.classList.remove('con-camara');
      listo(resultado);
    };
    const pintar = () => {
      caja.querySelector('.camara-cuenta').textContent = `${fotos.length} foto${fotos.length === 1 ? '' : 's'}`;
      caja.querySelector('[data-listo]').disabled = !fotos.length;
      caja.querySelector('[data-listo]').textContent = fotos.length ? `Listo (${fotos.length})` : 'Listo';
      caja.querySelector('.camara-tiras').innerHTML = fotos.map((f, i) => `<button type="button" data-quitar="${i}" aria-label="Quitar foto ${i + 1}"><img src="${f.url}" alt=""><span>×</span></button>`).join('');
    };
    caja.addEventListener('click', async (e) => {
      if (e.target.closest('[data-cancelar]')) {
        if (fotos.length && !confirm(`¿Descartar las ${fotos.length} foto(s) tomadas?`)) return;
        return cerrar([]);
      }
      if (e.target.closest('[data-listo]')) return cerrar(fotos.map((f) => f.archivo));
      const q = e.target.closest('[data-quitar]');
      if (q) { URL.revokeObjectURL(fotos[q.dataset.quitar].url); fotos.splice(Number(q.dataset.quitar), 1); return pintar(); }
      if (e.target.closest('.camara-disparo') && video.videoWidth) {
        const c = document.createElement('canvas');
        c.width = video.videoWidth; c.height = video.videoHeight;
        c.getContext('2d').drawImage(video, 0, 0);
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
        if (!blob) return;
        const archivo = new File([blob], `foto-${Date.now()}.jpg`, { type: 'image/jpeg' });
        fotos.push({ archivo, url: URL.createObjectURL(blob) });
        caja.querySelector('.camara-destello').animate?.([{ opacity: 0.8 }, { opacity: 0 }], { duration: 180 });
        navigator.vibrate?.(30);
        pintar();
      }
    });
    // Sin permiso o sin cámara: se usa la del teléfono, una foto por vez, pero sin salir de aquí:
    // cada foto se suma a la lista y se puede tomar otra hasta tocar «Listo». Necesita un toque para abrirse.
    const respaldo = () => {
      caja.innerHTML = `<div class="camara-arriba"><button type="button" class="boton" data-cancelar>Cancelar</button><span class="camara-cuenta">0 fotos</span></div>
        <div class="camara-error"><p>No se pudo abrir la cámara dentro de la app (revisa el permiso de cámara en el candado o en los ajustes del teléfono).
          Puedes usar la cámara del teléfono: toma una foto, regresa aquí y toma la siguiente.</p>
          <button type="button" class="boton primario" data-nativa>Tomar foto con la cámara del teléfono</button></div>
        <div class="camara-tiras"></div>
        <div class="camara-abajo"><span></span><span></span><button type="button" class="boton primario" data-listo disabled>Listo</button></div>`;
      caja.querySelector('[data-nativa]').onclick = async (e) => {
        for (const archivo of await fotoNativa()) fotos.push({ archivo, url: URL.createObjectURL(archivo) });
        if (fotos.length) e.target.textContent = 'Tomar otra foto';
        pintar();
      };
    };
    if (!navigator.mediaDevices?.getUserMedia) return respaldo();
    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } })
      .then((s) => { flujo = s; video.srcObject = s; })
      .catch(respaldo);
  });
}
function fotoNativa() {
  return new Promise((listo) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    i.setAttribute('capture', 'environment');
    i.addEventListener('change', () => listo([...i.files]));
    i.addEventListener('cancel', () => listo([]));
    i.click();
  });
}

// Fotos privadas: se cargan cuando la tarjeta se ve en pantalla.
const observador = 'IntersectionObserver' in window ? new IntersectionObserver((entradas) => {
  for (const e of entradas) if (e.isIntersecting) { observador.unobserve(e.target); cargarImg(e.target); }
}, { rootMargin: '200px' }) : null;
async function cargarImg(img) {
  const url = await urlFoto(img.dataset.foto, img.dataset.tipo || 'id');
  if (url) img.src = url; else img.replaceWith(Object.assign(document.createElement('div'), { className: img.className + ' sin', textContent: navigator.onLine ? 'sin foto' : 'sin conexión' }));
}
function activarFotos(el) { $$('img[data-foto]', el).forEach((i) => (observador ? observador.observe(i) : cargarImg(i))); }

// ---------- avance (cambio de estatus) ----------
// Qué estatus puede poner cada quien (el servidor revisa lo mismo). La artesana llega hasta «terminada» (tipo 'bunker');
// "Lista para entregar" (recoger la terminada) y "Entregada" son de la oficina.
// Recepción ya no pone «Lista para entregar»: eso es aprobar la calidad (supervisora o administrador).
const TIPOS_POR_ROL = { lector: ['inicio', 'entregada'], editor: ['inicio', 'proceso', 'bunker'] };
const yaLaRecogieron = (u) => ['lista', 'entregada'].includes(estatusDe(u)?.tipo);
function estatusPermitido(e, u) {
  if (e.tipo === 'garantia') return false; // «Garantía» solo se pone con el botón «Regresó por garantía» (piezas.js)
  const tipos = TIPOS_POR_ROL[yo?.rol];
  if (!tipos) return true;
  if (yo.rol === 'editor' && yaLaRecogieron(u)) return false;
  return tipos.includes(e.tipo);
}
async function registrarAvance(u, estatusId, fecha, comentario) {
  const e = D.estatus.get(estatusId);
  await guardar('historial', { id: crypto.randomUUID(), unidad_id: u.id, estatus_id: estatusId || null, estatus_nombre: e?.nombre || null, fecha, comentario: comentario || null, borrado: false }, 'avance');
  // Lo mismo que hace el servidor al recibir el avance (para verlo ya, sin internet).
  if (e) await reflejarLocal('unidades', {
    id: u.id, estatus_id: e.id,
    fecha_terminacion: ['bunker', 'lista', 'entregada'].includes(e.tipo) ? (u.fecha_terminacion || fecha) : u.fecha_terminacion,
    fecha_entrega: e.tipo === 'entregada' ? (u.fecha_entrega || fecha) : u.fecha_entrega,
  });
}
function moverEstatus(u, alTerminar) {
  const sigue = D.estatus.get(siguienteEstatus(u.estatus_id));
  const porDefecto = yo.rol !== 'lector' && sigue && estatusPermitido(sigue, u) ? sigue.id : null;
  const opciones = opcionesEstatus(porDefecto, (e) => estatusPermitido(e, u));
  const nota = yo.rol !== 'editor' ? ''
    : yaLaRecogieron(u) ? '<p class="alerta separa">La oficina ya recogió esta pieza terminada: solo puedes agregar una nota.</p>'
    : '<p class="tenue chica">Cuando la termines, ponle el estatus de <b>terminada</b> (control de calidad). «Lista para entregar» y «Entregada» los pone la oficina. Al ponerla terminada le llega un aviso a la supervisora para que revise la calidad.</p>';
  const m = abrirModal(`<h2>Cambiar estatus o agregar nota</h2>
    <p class="tenue"><span class="mono">${esc(u.folio || '')}</span> · ${vehiculo(u)} · ahora: ${etiquetaEstatus(estatusDe(u))}</p>${nota}
    <form id="f-mover" class="rejilla">
      <label>Nuevo estatus<select name="estatus_id"><option value="">— Igual (solo nota) —</option>${opciones}</select></label>
      <label>Fecha<input type="date" name="fecha" value="${hoyISO()}" required></label>
      <label class="ancho">Comentario (opcional)<textarea name="comentario" placeholder="Ej. Ya se cosió la correa; falta tintura"></textarea></label>
      <div class="fila fin ancho"><button type="button" class="boton" data-cancelar>Cancelar</button><button class="boton primario">Guardar</button></div>
    </form>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#f-mover', m).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(ev.target);
    if (!d.estatus_id && !d.comentario) return aviso('Elige un estatus o escribe una nota.', 'roja');
    try {
      const yaTerminada = estatusDe(u)?.tipo === 'bunker'; // antes de guardar (al guardar cambia)
      await registrarAvance(u, d.estatus_id, d.fecha, d.comentario);
      cerrarModal();
      const avisaSupervisora = yo.rol === 'editor' && D.estatus.get(d.estatus_id)?.tipo === 'bunker' && !yaTerminada;
      aviso(avisaSupervisora
        ? (navigator.onLine ? 'Listo. La supervisora recibe un aviso para revisar la calidad.' : 'Guardado en el teléfono. A la supervisora le llega el aviso cuando haya internet.')
        : (navigator.onLine ? 'Estatus actualizado.' : 'Guardado en el teléfono. Se sube cuando haya internet.'), 'ok');
      alTerminar?.();
    } catch (e) { aviso(e.message, 'roja'); }
  });
}

// ---------- eliminar para siempre (solo admin, con internet) ----------
function eliminarUnidad(u, nFotos, nAvances) {
  const clave = u.folio || 'ELIMINAR';
  const cb = D.cobros.get(u.id);
  const tickets = vivos('tickets').filter((t) => t.unidad_id === u.id).length;
  const m = abrirModal(`<h2>Eliminar definitivamente</h2>
    <p><b class="mono">${esc(u.folio || 'Sin folio')}</b> · ${vehiculo(u)}</p>
    <div class="alerta roja separa"><b>No se puede deshacer.</b> Se borra de la app, de todos los celulares y de tu Drive:
      <ul style="margin:.4rem 0 0">
        <li>${nFotos} foto${nFotos === 1 ? '' : 's'} (se quitan de Google Drive)</li>
        <li>${nAvances} avance${nAvances === 1 ? '' : 's'} del historial</li>
        ${cb ? `<li>Los datos del cliente y el cobro${cb.cliente ? ` (${esc(cb.cliente)})` : ''}</li>` : ''}
      </ul></div>
    ${tickets ? `<p class="tenue chica">Sus ${tickets} ticket(s) de compra se conservan en Compras (sin pieza).</p>` : ''}
    <p class="tenue chica">Si solo quieres que no estorbe en el tablero, usa <b>Archivar</b>: no borra nada.</p>
    <label class="separa">Para confirmar escribe <b class="mono">${esc(clave)}</b><input id="e-clave" class="mayus mono" autocomplete="off"></label>
    <div class="fila fin separa"><button type="button" class="boton" id="e-no">Cancelar</button>
      <button type="button" class="boton primario" id="e-si" disabled style="background:#9b2c2c;border-color:#9b2c2c">Eliminar para siempre</button></div>`);
  const si = $('#e-si', m);
  $('#e-clave', m).addEventListener('input', (e) => { si.disabled = normalizarPlaca(e.target.value) !== normalizarPlaca(clave); });
  $('#e-no', m).onclick = cerrarModal;
  si.onclick = async () => {
    if (!navigator.onLine) return aviso('Eliminar necesita internet (también se borra de Drive).', 'roja');
    si.disabled = true; si.textContent = 'Eliminando…';
    try {
      await sincronizar(); // primero sube lo pendiente de esta pieza
      const r = await funcion('admin-usuarios', { accion: 'eliminar_unidad', id: u.id });
      await sincronizar(); // trae la marca de eliminada y limpia la copia del teléfono
      cerrarModal();
      aviso(`Pieza eliminada${r.fotos ? ` (${r.fotos} foto${r.fotos === 1 ? '' : 's'} quitada${r.fotos === 1 ? '' : 's'} de Drive)` : ''}.`, 'ok');
      location.hash = '#/piezas';
    } catch (e) {
      aviso(e.message, 'roja');
      si.disabled = false; si.textContent = 'Eliminar para siempre';
    }
  };
  setTimeout(() => $('#e-clave', m).focus(), 50);
}

// ---------- compartir avance (WhatsApp / correo) ----------
function textoAvance(u, avances, { todos, vin }) {
  const est = estatusDe(u);
  const cb = D.cobros.get(u.id);
  const l = [`*${cfg('nombre_taller') || ''}* — Avance de tu pieza`, ''];
  if (cb?.cliente) l.push(`Hola ${cb.cliente.split(' ')[0]}, te compartimos cómo va tu pieza:`, '');
  l.push(`Folio: ${u.folio || 'por asignar'}`, `Pieza: ${[u.tipo, u.marca, u.modelo, u.color].filter(Boolean).join(' ')}`);
  if (vin && u.vin) l.push(`No. de serie: ${u.vin}`);
  l.push(`Recibida: ${fFecha(u.fecha_ingreso)}`);
  if (u.fecha_promesa && !u.fecha_entrega) l.push(`Entrega estimada: ${fFecha(u.fecha_promesa)}`);
  l.push('');
  const ultimo = avances.find((h) => h.estatus_id);
  l.push(`*Estatus: ${est?.nombre || 'Recibida'}*${ultimo ? ` (desde ${fFecha(ultimo.fecha)})` : ''}`);
  const hist = todos ? avances : avances.slice(0, 3);
  if (hist.length) {
    l.push('', todos ? 'Avances:' : 'Últimos avances:');
    for (const h of [...hist].reverse()) l.push(`• ${fFecha(h.fecha)} — ${D.estatus.get(h.estatus_id)?.nombre || h.estatus_nombre || 'Nota'}${h.comentario ? ': ' + h.comentario : ''}`);
  }
  if (cb && Number(cb.precio) > 0 && !cb.liquidado) {
    const saldo = Number(cb.precio || 0) - Number(cb.anticipo || 0);
    if (saldo > 0) l.push('', `Saldo pendiente: ${fDinero(saldo)}`);
  }
  if (u.fecha_entrega) l.push('', `Entregada el ${fFecha(u.fecha_entrega)}. ¡Gracias por tu confianza!`);
  if (cfg('telefono_taller')) l.push('', `Dudas: ${cfg('telefono_taller')}`);
  return l.join('\n');
}
// Mensaje al recibir la pieza (al registrar), para el cliente.
function textoAlta(u, { vin }) {
  const cb = D.cobros.get(u.id);
  const l = [`*${cfg('nombre_taller') || ''}* — Recibimos tu pieza`, ''];
  if (cb?.cliente) l.push(`Hola ${cb.cliente.split(' ')[0]}, ya tenemos tu pieza:`, '');
  l.push(`Folio: ${u.folio || 'por asignar'}`, `Pieza: ${[u.tipo, u.marca, u.modelo, u.color].filter(Boolean).join(' ')}`);
  if (vin && u.vin) l.push(`No. de serie: ${u.vin}`);
  if (u.trabajo) l.push(`Trabajo: ${u.trabajo}`);
  l.push(`Recibida: ${fFecha(u.fecha_ingreso)}`);
  if (u.fecha_promesa) l.push(`Entrega estimada: ${fFecha(u.fecha_promesa)}`);
  if (cb && Number(cb.precio) > 0) {
    l.push('', `Precio: ${fDinero(cb.precio)}`);
    if (Number(cb.anticipo) > 0) l.push(`Anticipo: ${fDinero(cb.anticipo)}`, `Saldo: ${fDinero(Number(cb.precio) - Number(cb.anticipo))}`);
  }
  l.push('', 'Te avisamos cada avance por aquí.');
  return l.join('\n');
}
function compartirAvance(u, avances, fotos, { alta = false, archivos = [] } = {}) {
  const cb = D.cobros.get(u.id);
  const ag = { whatsapp: cb?.telefono, correo: cb?.correo }; // se le manda al cliente de la pieza
  if (alta) fotos = archivos.map((b, i) => ({ blob: b, url: URL.createObjectURL(b), i }));
  const puedeArchivos = !!navigator.canShare?.({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] });
  const m = abrirModal(`<h2>${alta ? 'Avisar al cliente que se recibió' : 'Compartir avance'}</h2>
    <div class="fila">${alta ? '' : '<label class="check"><input type="checkbox" id="c-todos"> Incluir todos los avances</label>'}
      <label class="check"><input type="checkbox" id="c-vin" ${alta ? '' : 'checked'}> Incluir no. de serie</label></div>
    ${fotos.length ? `<div class="separa"><b>Fotos</b> <span class="tenue chica">(toca para quitar o agregar)</span>
      <div class="galeria-wa">${fotos.map((x, i) => `<label class="foto-wa"><input type="checkbox" data-fwa="${i}" ${alta || i < 6 ? 'checked' : ''}>${alta ? `<img src="${x.url}" alt="">` : `<img data-foto="${x.id}" alt="">`}</label>`).join('')}</div></div>` : ''}
    ${fotos.length && !puedeArchivos ? '<div class="alerta separa">Desde aquí solo se manda el texto. Para mandar también las fotos abre la app en el celular con la dirección https.</div>' : ''}
    <label class="separa">Mensaje (puedes editarlo)<textarea id="c-texto" class="mensaje-compartir"></textarea></label>
    <div class="rejilla separa">
      <label>WhatsApp (número)<input id="c-wa" type="tel" placeholder="Ej. 8112345678" value="${esc(ag?.whatsapp || '')}"></label>
      <label>Correo<input id="c-correo" type="email" placeholder="correo@cliente.com" value="${esc(ag?.correo || '')}"></label></div>
    <p class="tenue chica">Si dejas el número vacío, WhatsApp te deja elegir el contacto o grupo. Se toman de los datos del cliente de la pieza.</p>
    <div class="fila fin separa">
      <button class="boton" id="c-copiar">Copiar</button>
      ${alta ? '<button class="boton" id="c-cerrar">Ahora no</button>' : '<button class="boton" id="c-mail">Correo</button>'}
      <button class="boton ${puedeArchivos && fotos.length ? '' : 'verde'}" id="c-whats">${puedeArchivos && fotos.length ? 'Solo texto' : 'Abrir WhatsApp'}</button>
      ${puedeArchivos ? '<button class="boton verde" id="c-compartir">Enviar con fotos</button>' : ''}</div>`);
  activarFotos(m);
  const ta = $('#c-texto', m);
  const generar = () => (ta.value = alta ? textoAlta(u, { vin: $('#c-vin', m).checked }) : textoAvance(u, avances, { todos: $('#c-todos', m).checked, vin: $('#c-vin', m).checked }));
  generar();
  if ($('#c-todos', m)) $('#c-todos', m).onchange = generar;
  if (alta) {
    $('#c-cerrar', m).onclick = cerrarModal;
    m.addEventListener('close', () => fotos.forEach((x) => URL.revokeObjectURL(x.url)), { once: true });
  }
  $('#c-vin', m).onchange = generar;
  // Las fotos se preparan al abrir, para que el menú de compartir salga al primer toque.
  const listas = new Map();
  const cargar = (i) => {
    if (alta) return Promise.resolve(new File([fotos[i].blob], `foto${i + 1}.jpg`, { type: 'image/jpeg' }));
    if (!listas.has(i)) listas.set(i, urlFoto(fotos[i].id).then((url) => url && fetch(url).then((r) => r.blob()))
      .then((b) => (b ? new File([b], `foto${i + 1}.jpg`, { type: b.type || 'image/jpeg' }) : null)).catch(() => null));
    return listas.get(i);
  };
  if (puedeArchivos) $$('[data-fwa]', m).forEach((x) => x.checked && cargar(+x.dataset.fwa));
  m.addEventListener('change', (e) => { if (puedeArchivos && e.target.matches('[data-fwa]') && e.target.checked) cargar(+e.target.dataset.fwa); });
  $('#c-compartir', m)?.addEventListener('click', async (ev) => {
    const files = (await Promise.all($$('[data-fwa]', m).filter((x) => x.checked).map((x) => cargar(+x.dataset.fwa)))).filter(Boolean);
    try {
      await navigator.share({ text: ta.value, ...(files.length ? { files } : {}) });
      cerrarModal();
    } catch (err) {
      if (err.name === 'AbortError') return; // cerró el menú
      if (err.name === 'NotAllowedError') { ev.target.textContent = 'Toca otra vez para enviar'; return; } // tardaron las fotos
      aviso('No se pudo abrir el menú de compartir: ' + err.message, 'roja');
    }
  });
  $('#c-copiar', m).onclick = async () => {
    try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); }
    aviso('Mensaje copiado. Pégalo en WhatsApp o en el correo.', 'ok');
  };
  $('#c-whats', m).onclick = () => {
    let num = $('#c-wa', m).value.replace(/\D/g, '');
    if (num.length === 10) num = '52' + num;
    window.open(`https://wa.me/${num}?text=${encodeURIComponent(ta.value)}`, '_blank', 'noopener');
  };
  if ($('#c-mail', m)) $('#c-mail', m).onclick = () => {
    const asunto = `Avance de tu pieza ${u.folio || ''} — ${cfg('nombre_taller') || ''}`.replace(/\s+/g, ' ').trim();
    location.href = `mailto:${encodeURIComponent($('#c-correo', m).value.trim())}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(ta.value.replace(/\*/g, ''))}`;
  };
}

// Pantallas del negocio (piezas): tablero / "Mis trabajos", nueva pieza, ficha, lista, por cobrar, Excel y nota de recepción en PDF.
// La artesana (editor) solo recibe del servidor SUS piezas (RLS) y nunca la tabla cobros; además aquí no se le pinta cliente ni precio.
// La supervisora recibe en D.cobros solo nombre/teléfono/correo (vista clientes_pieza, sin dinero). Permisos: PERMISOS en taller.js.
'use strict';

const TIPOS_PIEZA = ['Bolsa', 'Zapato', 'Cartera', 'Cinturón', 'Maleta', 'Otro'];
const FORMAS_COBRO = ['Efectivo', 'Tarjeta', 'Transferencia'];

// ---------- equipo (nombres de las artesanas) ----------
const equipo = new Map();
async function cargarEquipo() {
  try { ((await metaLeer('equipo')) || []).forEach((p) => equipo.set(p.id, p)); } catch { /* primera vez */ }
  if (!navigator.onLine) return;
  try {
    // La artesana no lee perfiles: solo los nombres (para "Se reasignó a …").
    const l = await rest(yo?.rol === 'editor' ? '/nombres_equipo?select=id,nombre' : '/perfiles?select=id,nombre,correo,rol,activo');
    equipo.clear();
    l.forEach((p) => equipo.set(p.id, p));
    await metaPoner('equipo', l);
  } catch { /* sin internet: se queda lo guardado */ }
}
const nombrePersona = (id) => { const p = equipo.get(id); return p ? p.nombre || String(p.correo || '').split('@')[0] : ''; };
const opcionesArtesanas = (sel) => '<option value="">— Sin asignar —</option>' + [...equipo.values()]
  .filter((p) => (p.activo !== false && p.rol !== 'lector') || p.id === sel)
  .sort((a, b) => nombrePersona(a.id).localeCompare(nombrePersona(b.id)))
  .map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(nombrePersona(p.id))}${p.rol === 'admin' ? ' (admin)' : ''}</option>`).join('');

// ---------- cobro ----------
const saldoDe = (cb) => (!cb || cb.liquidado ? 0 : Math.max(0, Number(cb.precio || 0) - Number(cb.anticipo || 0)));
function estadoCobro(cb) {
  if (!cb || !(Number(cb.precio) > 0)) return '<span class="pastilla no">Sin precio</span>';
  if (cb.liquidado) return `<span class="pastilla si">Liquidado${cb.fecha_liquidado ? ' ' + fFecha(cb.fecha_liquidado) : ''}</span>`;
  const s = saldoDe(cb);
  return s > 0 ? `<span class="pastilla pend">Saldo ${fDinero(s)}</span>` : '<span class="pastilla si">Pagado</span>';
}
const numOnull = (v) => (v === '' || v == null ? null : Number(String(v).replace(/[$,\s]/g, '')));

// ---------- fecha de entrega ----------
// Urgencia: 'roja' si faltan 2 días o menos (o ya se pasó), 'amarilla' si la oficina la marcó urgente y va en tiempo.
// Ya terminada (por la artesana, lista o entregada) deja de ser urgente para la artesana.
const DIAS_SEM = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
function urgenciaDe(u) {
  if (u.fecha_entrega || ['bunker', 'lista', 'entregada'].includes(estatusDe(u)?.tipo)) return '';
  const faltan = u.fecha_promesa ? dias(hoyISO(), u.fecha_promesa) : null;
  if (faltan != null && faltan <= 2) return 'roja';
  return u.urgente ? 'amarilla' : '';
}
// "mié 10/12 (en 2 días)"
function cuandoEntrega(u) {
  if (!u.fecha_promesa) return 'sin fecha de entrega';
  const [y, m, d] = u.fecha_promesa.split('-').map(Number);
  const faltan = dias(hoyISO(), u.fecha_promesa);
  const cuando = faltan < 0 ? `ya se pasó por ${-faltan} día${faltan === -1 ? '' : 's'}` : faltan === 0 ? 'es hoy' : faltan === 1 ? 'mañana' : `en ${faltan} días`;
  return `${DIAS_SEM[new Date(y, m - 1, d).getDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')} (${cuando})`;
}
function pildoraEntrega(u) {
  if (u.fecha_entrega) return '';
  const tipo = estatusDe(u)?.tipo;
  const t = u.fecha_promesa ? `title="Entrega prometida ${fFecha(u.fecha_promesa)}"` : '';
  if (tipo === 'lista') return u.fecha_promesa ? `<span class="dias dias-verde" ${t}>Lista</span>` : '';
  if (tipo === 'bunker') return u.fecha_promesa ? `<span class="dias dias-verde" ${t}>Terminada</span>` : '';
  const urg = u.urgente ? 'Urgente · ' : '';
  if (!u.fecha_promesa) return u.urgente ? '<span class="dias dias-amarillo">Urgente</span>' : '';
  const faltan = dias(hoyISO(), u.fecha_promesa);
  if (faltan < 0) return `<span class="dias dias-rojo" ${t}>${urg}Atrasada ${-faltan} d</span>`;
  const txt = faltan === 0 ? 'Entrega hoy' : faltan === 1 ? 'Entrega mañana' : `Entrega ${fFecha(u.fecha_promesa).slice(0, 5)}`;
  return `<span class="dias dias-${faltan <= 2 ? 'rojo' : u.urgente ? 'amarillo' : 'gris'}" ${t}>${faltan <= 2 && !urg ? '¡' + txt + '!' : urg + txt}</span>`;
}
// ---------- asignación confirmada ("Estoy enterada") ----------
// enterada_en lo pone el servidor cuando llega el renglón "Enterada" de la artesana asignada; al reasignar se borra.
const esNuevaParaMi = (u) => yo?.rol === 'editor' && u.asignado_a === yo.id && !u.enterada_en;
const sinConfirmar = (u) => !!u.asignado_a && !u.enterada_en;
// Pieza urgente: antes de confirmar, la artesana marca que leyó la urgencia y la fecha de entrega.
function preguntarUrgencia(u) {
  const roja = urgenciaDe(u) === 'roja';
  return new Promise((listo) => {
    let hecho = false;
    const m = abrirModal(`<h2>${roja ? '¡Pieza con entrega muy cercana!' : 'Pieza urgente'}</h2>
      <div class="caja-urgencia urg-${roja ? 'roja' : 'amarilla'}">
        <div><b>${esc(u.folio || 'Sin folio')} · ${vehiculo(u) || 'Pieza'}</b></div>
        ${u.urgente ? '<div class="urg-titulo">URGENTE</div>' : ''}
        <div>Entrega: <b>${esc(cuandoEntrega(u))}</b></div></div>
      <label class="check separa"><input type="checkbox" id="c-urg"> Sí, leí que es urgente y la fecha de entrega.</label>
      <div class="fila fin separa"><button type="button" class="boton" data-no>Cancelar</button><button type="button" class="boton primario" data-si disabled>Estoy enterada</button></div>`);
    m.addEventListener('close', () => { if (!hecho) listo(false); }, { once: true });
    $('#c-urg', m).addEventListener('change', (e) => ($('[data-si]', m).disabled = !e.target.checked));
    $('[data-no]', m).onclick = cerrarModal;
    $('[data-si]', m).onclick = () => { hecho = true; cerrarModal(); listo(true); };
  });
}
async function confirmarEnterada(u) {
  let nota = 'Confirmó que recibió la pieza';
  if (urgenciaDe(u)) {
    if (!(await preguntarUrgencia(u))) return false;
    nota += `. Leyó que es urgente. Entrega: ${cuandoEntrega(u)}`;
  }
  await guardar('historial', { id: crypto.randomUUID(), unidad_id: u.id, estatus_id: null, estatus_nombre: 'Enterada', fecha: hoyISO(),
    comentario: nota, borrado: false }, 'avance');
  await reflejarLocal('unidades', { id: u.id, enterada_en: new Date().toISOString() }); // para verlo ya, aun sin internet
  actualizarPuntoMenu();
  aviso(navigator.onLine ? 'Listo. El administrador y la supervisora ya saben que la recibiste.' : 'Listo. Se les avisa en cuanto haya internet.', 'ok');
  return true;
}
// ---------- pieza que se le quitó a la artesana (reasignada o sin asignar) ----------
// El servidor se la sigue mandando (en gris, sin poder cambiarla) hasta que toque «Enterada»; luego deja de verla.
const esRetiradaParaMi = (u) => yo?.rol === 'editor' && !u.borrado && u.asignado_a !== yo.id && u.asignado_antes === yo.id && !u.retiro_visto_en;
const esMiaArtesana = (u) => yo?.rol !== 'editor' || u.asignado_a === yo.id;
const textoRetiro = (u) => (u.asignado_a ? `Se reasignó a ${nombrePersona(u.asignado_a) || 'otra artesana'}` : 'Se te quitó la asignación');
async function confirmarRetiro(u) {
  await guardar('historial', { id: crypto.randomUUID(), unidad_id: u.id, estatus_id: null, estatus_nombre: 'Retirada', fecha: hoyISO(),
    comentario: u.asignado_a ? `Supo que la pieza se reasignó a ${nombrePersona(u.asignado_a) || 'otra artesana'}` : 'Supo que se le quitó la pieza', borrado: false }, 'avance');
  await reflejarLocal('unidades', { id: u.id, retiro_visto_en: new Date().toISOString() });
  actualizarPuntoMenu();
  aviso('Listo. Esta pieza ya no aparecerá en tus trabajos.', 'ok');
}
// Puntito rojo en "Mis trabajos" (y número en el icono de la app, si el teléfono lo permite).
function actualizarPuntoMenu() {
  if (yo?.rol !== 'editor') return;
  const n = vivos('unidades').filter((u) => (enTaller(u) && esNuevaParaMi(u)) || esRetiradaParaMi(u)).length;
  document.querySelectorAll('#menu a[data-ruta="tablero"], #tabs a[data-ruta="tablero"]').forEach((a) => a.classList.toggle('con-punto', n > 0));
  try { if (n) navigator.setAppBadge?.(n); else navigator.clearAppBadge?.(); } catch { /* no soportado */ }
}
alCambiarSync.add((e) => { if (!e.sincronizando) actualizarPuntoMenu(); });
const estadoConfirmacion = (u) => (!u.asignado_a ? '' : u.enterada_en
  ? `<span class="pastilla si" title="La artesana confirmó que la recibió">✓ Enterada ${esc(horaRegistro(u.enterada_en))}</span>`
  : '<span class="pastilla pend" title="La artesana todavía no toca «Estoy enterada»">Sin confirmar</span>');

const buscable = (u) => [u.folio, u.vin, u.tipo, u.marca, u.modelo, u.color, u.material, u.trabajo, D.cobros.get(u.id)?.cliente, D.cobros.get(u.id)?.telefono, nombrePersona(u.asignado_a)];
const coincide = (u, q) => !q || buscable(u).some((v) => String(v || '').toLowerCase().includes(q));

function tarjetaPieza(u, conEstatus) {
  const foto = fotosDe(u.id)[0];
  const img = foto ? `<img class="miniatura" data-foto="${foto.id}" alt="">` : '<div class="miniatura sin">sin foto</div>';
  if (esRetiradaParaMi(u)) {
    return `<article class="tarjeta-u retirada" data-id="${u.id}">${img}
      <div class="tu-cab"><span class="mono tu-folio">${esc(u.folio || '—')}</span></div>
      <div class="tu-veh">${vehiculo(u) || 'Pieza'}</div>
      <div class="tu-sub"><b>${esc(textoRetiro(u))}.</b> Ya no puedes cambiarle el estatus.</div>
      <div class="tu-pie"><span class="pastilla no">Ya no es tuya</span><button class="boton chico" data-retiro="${u.id}">Enterada</button></div>
    </article>`;
  }
  const cb = puede('cliente') ? D.cobros.get(u.id) : null;
  const quien = yo.rol === 'editor' ? '' : (u.asignado_a ? esc(nombrePersona(u.asignado_a)) : '<span class="tenue">Sin asignar</span>');
  const nueva = esNuevaParaMi(u);
  const urg = urgenciaDe(u);
  const reasignada = yo.rol === 'editor' && u.asignado_antes && u.asignado_antes !== yo.id;
  return `<article class="tarjeta-u${nueva ? ' nueva' : ''}${urg ? ' urg-' + urg : ''}" data-id="${u.id}">
    ${img}
    <div class="tu-cab">${nueva ? '<span class="punto-rojo" title="Pieza nueva"></span>' : ''}<span class="mono tu-folio">${esc(u.folio || '—')}</span><span class="tu-ag">${quien}</span>${pildoraDias(dias(u.fecha_ingreso))}</div>
    <div class="tu-veh">${vehiculo(u) || '<span class="tenue">Sin descripción</span>'}</div>
    <div class="tu-sub">${esc((u.trabajo || '').slice(0, 70))}${cb?.cliente ? ` · ${esc(cb.cliente)}` : ''}${pendiente(u)}</div>
    <div class="tu-pie">${nueva ? '<span class="etiqueta-nueva">Nueva</span>' : ''}${reasignada && nueva ? '<span class="pastilla pend" title="Antes la tenía otra artesana">Reasignada</span>' : ''}${yo.rol !== 'editor' && sinConfirmar(u) ? '<span class="pastilla pend" title="La artesana todavía no confirma que la recibió">Sin confirmar</span>' : ''}${conEstatus ? etiquetaEstatus(estatusDe(u)) : ''}${pildoraEntrega(u)}
      ${nueva ? `<button class="boton chico primario" data-enterada="${u.id}">Estoy enterada</button>` : puede('avance') ? `<button class="boton chico" data-mover="${u.id}">Avance</button>` : ''}</div>
  </article>`;
}

// ================= TABLERO / MIS TRABAJOS =================
function vistaTablero() {
  const p = new URLSearchParams(location.hash.split('?')[1] || '');
  const artesana = yo.rol === 'editor';
  // La vista elegida se recuerda en este teléfono (la artesana no tiene la lista agrupada: en el celular van tarjetas).
  const pedida = p.get('vista') || localStorage.getItem('vista-tablero');
  const vista = ['entrega', 'lista'].includes(pedida) && !(artesana && pedida === 'lista') ? pedida : 'estatus';
  if (p.get('vista')) localStorage.setItem('vista-tablero', vista);
  const h = new Date().getHours();
  const saludo = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  const nombre = String(yo.nombre || '').trim();
  const hoy = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
  app.innerHTML = `
    <section class="portada">
      <div class="portada-cab">
        <a href="#/perfil" class="portada-yo" aria-label="Mi perfil">${fotoPerfil(yo, 'portada-avatar')}</a>
        <div class="portada-texto"><p class="portada-saludo">${esc(saludo)}${nombre ? ', ' + esc(nombre) : ''}</p><p class="portada-fecha">${esc(hoy)}</p></div>
        ${puede('recibir') ? '<a class="boton portada-recibir" href="#/nueva">+ Recibir pieza</a>' : ''}
      </div>
      <h1>${artesana ? 'Mis trabajos' : 'Piezas en proceso'} <span id="cuantas"></span></h1>
      <div class="portada-cifras" id="t-cifras"></div>
      <label class="portada-buscar">${icono('buscar')}<input type="search" id="t-buscar" aria-label="Buscar" placeholder="Buscar folio, marca, trabajo${artesana ? '' : ', cliente'}…" value="${esc(p.get('q') || '')}"></label>
    </section>
    <div id="t-avisos"></div><div id="panel-avisos"></div>
    <div class="barra-filtros">
      ${artesana ? '' : `<select id="t-artesana"><option value="">Todas las artesanas</option><option value="-">Sin asignar</option>${opcionesArtesanas(p.get('a')).replace('<option value="">— Sin asignar —</option>', '')}</select>`}
      <span style="margin-left:auto" class="fila">
        ${artesana ? '' : `<a class="chip ${vista === 'lista' ? 'activo' : ''}" href="#/?vista=lista">Lista</a>`}
        <a class="chip ${vista === 'estatus' ? 'activo' : ''}" href="#/?vista=estatus">${artesana ? 'Por estatus' : 'Tablero'}</a>
        <a class="chip ${vista === 'entrega' ? 'activo' : ''}" href="#/?vista=entrega">Por entrega</a>
      </span>
    </div>
    <div class="leyenda leyenda-dias">Días desde que se recibió: ${pildoraDias(3)} hasta 7 ${pildoraDias(10)} 8 a 15 ${pildoraDias(20)} 16 a 30 ${pildoraDias(45)} más de 30</div>
    <div id="tablero"></div>`;
  const caja = $('#tablero');
  const pintar = () => {
    const q = $('#t-buscar').value.trim().toLowerCase();
    const a = $('#t-artesana')?.value || '';
    const rango = (u) => ({ roja: 2, amarilla: 1 })[urgenciaDe(u)] || 0;
    const lista = vivos('unidades').filter(enTaller).filter(esMiaArtesana)
      .filter((u) => !a || (a === '-' ? !u.asignado_a : u.asignado_a === a))
      .filter((u) => coincide(u, q))
      .sort(vista === 'entrega'
        ? (x, y) => String(x.fecha_promesa || '9999').localeCompare(String(y.fecha_promesa || '9999'))
        : (x, y) => rango(y) - rango(x) || (dias(y.fecha_ingreso) ?? -1) - (dias(x.fecha_ingreso) ?? -1))
      .sort((x, y) => esNuevaParaMi(y) - esNuevaParaMi(x)); // las nuevas de la artesana, primero
    // Artesana: las piezas que le quitaron, en gris arriba, hasta que toque «Enterada».
    const retiradas = artesana ? vivos('unidades').filter(esRetiradaParaMi) : [];
    const arriba = retiradas.length ? `<section class="panel retiradas"><h2>Se reasignaron (${retiradas.length})</h2>
      <p class="tenue chica">Estas piezas ya no son tuyas: no puedes cambiarles el estatus. Toca «Enterada» para quitarlas de tu lista.</p>
      <div class="rejilla-tarjetas">${retiradas.map((u) => tarjetaPieza(u)).join('')}</div></section>` : '';
    $('#cuantas').textContent = `(${lista.length})`;
    // Cifras de la portada: de todas las piezas en proceso (sin los filtros de búsqueda).
    const todas = vivos('unidades').filter(enTaller).filter(esMiaArtesana);
    const semana = todas.filter((u) => { const f = u.fecha_promesa ? dias(hoyISO(), u.fecha_promesa) : null; return f != null && f >= 0 && f <= 7; }).length;
    const urgentes = todas.filter((u) => urgenciaDe(u)).length;
    const nuevas = artesana ? todas.filter(esNuevaParaMi).length : todas.filter((u) => !u.asignado_a).length;
    $('#t-cifras').innerHTML = [[todas.length, 'en proceso'], [urgentes, urgentes === 1 ? 'urgente' : 'urgentes'], [semana, 'entregan esta semana'], [nuevas, artesana ? (nuevas === 1 ? 'nueva' : 'nuevas') : 'sin asignar']]
      .map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join('');
    pintarAvisosTablero(artesana);
    actualizarPuntoMenu();
    if (!lista.length) {
      caja.innerHTML = `${arriba}<div class="panel vacio">${q || a ? 'No hay piezas con esos filtros.' : artesana ? 'No tienes piezas asignadas por ahora.' : 'No hay piezas en proceso.'}</div>`;
      activarFotos(caja);
      return;
    }
    if (vista === 'entrega') caja.innerHTML = `${arriba}<div class="rejilla-tarjetas">${lista.map((u) => tarjetaPieza(u, true)).join('')}</div>`;
    else if (vista === 'lista') caja.innerHTML = arriba + listaAgrupada(lista);
    else {
      const columnas = estatusOrdenados().filter((e) => e.tipo !== 'entregada' && (e.activo !== false || lista.some((u) => u.estatus_id === e.id))
        && (e.tipo !== 'garantia' || lista.some((u) => u.estatus_id === e.id))); // la columna «Garantía» solo sale si hay piezas en garantía
      const sin = lista.filter((u) => !columnas.some((e) => e.id === u.estatus_id));
      caja.innerHTML = `${arriba}<div class="tablero">${columnas.map((e) => {
        const de = lista.filter((u) => u.estatus_id === e.id);
        return `<section class="columna" style="--c:${esc(e.color)}"><header>${esc(e.nombre)}<span class="cuenta">${de.length}</span></header>${de.length ? de.map((u) => tarjetaPieza(u, false)).join('') : '<div class="vacia">—</div>'}</section>`;
      }).join('')}${sin.length ? `<section class="columna"><header>Sin estatus<span class="cuenta">${sin.length}</span></header>${sin.map((u) => tarjetaPieza(u, true)).join('')}</section>` : ''}</div>`;
    }
    activarFotos(caja);
  };
  caja.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mover]');
    if (b) { e.stopPropagation(); return moverEstatus(D.unidades.get(b.dataset.mover), pintar); }
    const ent = e.target.closest('[data-enterada]');
    if (ent) { e.stopPropagation(); ent.disabled = true; return confirmarEnterada(D.unidades.get(ent.dataset.enterada)).then(pintar, (err) => { aviso(err.message, 'roja'); ent.disabled = false; }); }
    const ret = e.target.closest('[data-retiro]');
    if (ret) { e.stopPropagation(); ret.disabled = true; return confirmarRetiro(D.unidades.get(ret.dataset.retiro)).then(pintar, (err) => { aviso(err.message, 'roja'); ret.disabled = false; }); }
    const t = e.target.closest('.tarjeta-u, tr[data-id]');
    if (t) location.hash = `#/pieza/${t.dataset.id}`;
  });
  $('#t-buscar').addEventListener('input', pintar);
  $('#t-artesana')?.addEventListener('change', pintar);
  pintar();
  pintarPanelAvisos($('#panel-avisos'));
  return pintar;
}
// Arriba del tablero: a la artesana, sus piezas nuevas; a administrador/supervisora, cuántas asignadas siguen sin confirmar.
function pintarAvisosTablero(artesana) {
  const caja = $('#t-avisos');
  if (!caja) return;
  const enProceso = vivos('unidades').filter(enTaller);
  if (artesana) {
    const n = enProceso.filter(esNuevaParaMi).length;
    caja.innerHTML = n ? `<div class="aviso-nuevas"><span class="punto-rojo"></span><div><b>${n === 1 ? 'Tienes 1 pieza nueva asignada.' : `Tienes ${n} piezas nuevas asignadas.`}</b> Revísala${n === 1 ? '' : 's'} y toca «Estoy enterada» para que el administrador y la supervisora sepan que la recibiste.</div></div>` : '';
    return;
  }
  const n = puede('asignar') ? enProceso.filter(sinConfirmar).length : 0;
  caja.innerHTML = n ? `<p class="alerta separa">${n === 1 ? '1 pieza asignada todavía no la confirma su artesana' : `${n} piezas asignadas todavía no las confirma su artesana`} (dicen «Sin confirmar»).</p>` : '';
}

// Vista "Lista" (oficina): renglones agrupados por estatus, cada grupo se puede plegar.
function listaAgrupada(lista) {
  const grupos = estatusOrdenados().filter((e) => e.tipo !== 'entregada').map((e) => ({ e, l: lista.filter((u) => u.estatus_id === e.id) }))
    .filter((g) => g.e.tipo !== 'garantia' || g.l.length);
  const sin = lista.filter((u) => !grupos.some((g) => g.e.id === u.estatus_id));
  if (sin.length) grupos.push({ e: { nombre: 'Sin estatus', color: '#999999' }, l: sin });
  const cliente = puede('cliente');
  const fila = (u) => {
    const foto = fotosDe(u.id)[0], cb = cliente ? D.cobros.get(u.id) : null, urg = urgenciaDe(u);
    return `<tr data-id="${u.id}" class="clic${urg ? ' urg-' + urg : ''}">
      <td class="lg-foto">${foto ? `<img class="mini" data-foto="${foto.id}" alt="">` : '<div class="mini sin"></div>'}</td>
      <td class="mono">${esc(u.folio || '—')}</td>
      <td><b>${vehiculo(u) || 'Pieza'}</b>${pendiente(u)}<div class="tenue chica">${esc((u.trabajo || '').slice(0, 60))}</div></td>
      ${cliente ? `<td>${esc(cb?.cliente || '')}</td>` : ''}
      <td>${u.asignado_a ? esc(nombrePersona(u.asignado_a)) : '<span class="tenue">Sin asignar</span>'}${sinConfirmar(u) ? '<div><span class="pastilla pend">Sin confirmar</span></div>' : ''}</td>
      <td>${pildoraDias(dias(u.fecha_ingreso))}</td>
      <td>${pildoraEntrega(u)}</td>
      <td class="derecha">${puede('avance') ? `<button class="boton chico" data-mover="${u.id}">Avance</button>` : ''}</td></tr>`;
  };
  return grupos.filter((g) => g.l.length).map(({ e, l }) => `<details class="grupo-estatus" open style="--c:${esc(e.color || '#999999')}">
    <summary><span class="punto-grupo"></span>${esc(e.nombre)} <span class="cuenta">${l.length}</span></summary>
    <div class="tabla-caja"><table class="tabla-piezas"><thead><tr><th class="c-foto"></th><th class="c-folio">Folio</th><th>Pieza</th>${cliente ? '<th class="c-cliente">Cliente</th>' : ''}<th class="c-artesana">Artesana</th><th class="c-dias">Días</th><th class="c-entrega">Entrega</th><th class="c-boton"></th></tr></thead>
    <tbody>${l.map(fila).join('')}</tbody></table></div></details>`).join('');
}

// ================= RECIBIR PIEZA (admin y recepción; recepción no asigna ni escoge otro estatus) =================
function vistaNuevaPieza() {
  const inicial = estatusOrdenados().find((e) => e.tipo === 'inicio' && e.activo !== false) || estatusOrdenados()[0];
  const promesa = sumarDias(hoyISO(), Number(cfg('dias_entrega')) || 15);
  app.innerHTML = `<a href="#/" class="tenue">← Tablero</a><h1 class="separa">Recibir pieza</h1>
    <form id="f-nueva" novalidate>
      <section class="panel rejilla"><h2 class="ancho">Cliente</h2>
        <label>Nombre *<input name="cliente" autocomplete="off"></label>
        <label>Teléfono (WhatsApp)<input name="telefono" inputmode="tel" autocomplete="off"></label>
        <label>Correo<input name="correo" type="email" autocomplete="off"></label>
        <div id="previa" class="ancho"></div></section>
      <section class="panel rejilla separa"><h2 class="ancho">Pieza</h2>
        <label>Tipo<select name="tipo">${TIPOS_PIEZA.map((t) => `<option>${t}</option>`).join('')}</select></label>
        <label>Marca<input name="marca" placeholder="Ej. Louis Vuitton"></label>
        <label>Modelo<input name="modelo" placeholder="Ej. Speedy 30"></label>
        <label>Color<input name="color"></label>
        <label>Material<input name="material" placeholder="Piel, lona, gamuza…"></label>
        <label>No. de serie / código<input name="vin" class="mayus" autocomplete="off"></label>
        <label class="ancho">Trabajo a realizar *<textarea name="trabajo" placeholder="Ej. Limpieza profunda, tintura de asas y cambio de cierre"></textarea></label>
        <label class="ancho">Cómo llega (detalles, rayones, faltantes)<textarea name="notas"></textarea></label>
        <div class="ancho campo-fotos"><span class="etiqueta-campo">Fotos de ingreso (cómo llega)</span>
          <span class="tenue chica">La cámara se queda abierta: toma todas las que necesites y toca «Listo».</span>
          <div class="fila"><button type="button" class="boton" id="np-camara">Tomar fotos</button>
            <label class="boton">Elegir de la galería<input type="file" id="np-galeria" accept="image/*" multiple hidden></label></div>
          <div class="miniaturas-nuevas" id="np-fotos"></div></div></section>
      <section class="panel rejilla separa"><h2 class="ancho">Entrega</h2>
        <label>Fecha de recepción<input type="date" name="fecha_ingreso" value="${hoyISO()}" required></label>
        <label>Fecha de entrega<input type="date" name="fecha_promesa" value="${promesa}"></label>
        <label class="check casilla-urgente"><input type="checkbox" name="urgente"> Urgente <span class="tenue chica">(la artesana lo verá en amarillo y en el aviso)</span></label>
        ${puede('asignar') ? `<label>Artesana<select name="asignado_a">${opcionesArtesanas('')}</select></label>` : ''}
        ${puede('editar') ? `<label>Estatus inicial<select name="estatus_id">${opcionesEstatus(inicial?.id)}</select></label>`
          : `<input type="hidden" name="estatus_id" value="${esc(inicial?.id || '')}">`}</section>
      <section class="panel rejilla separa"><h2 class="ancho">Cobro</h2>
        <label>Precio<input name="precio" inputmode="decimal" placeholder="0.00"></label>
        <label>Anticipo<input name="anticipo" inputmode="decimal" placeholder="0.00"></label>
        <label>Forma de pago del anticipo<select name="forma_pago"><option value=""></option>${FORMAS_COBRO.map((f) => `<option>${f}</option>`).join('')}</select></label>
        <p class="tenue ancho" id="saldo-previo"></p></section>
      <div class="fila fin separa"><button class="boton primario grande">Guardar pieza</button></div>
    </form>`;
  const f = $('#f-nueva');
  const saldo = () => {
    const pr = numOnull(f.precio.value) || 0, an = numOnull(f.anticipo.value) || 0;
    $('#saldo-previo').textContent = pr ? `Saldo al entregar: ${fDinero(Math.max(0, pr - an))}` : '';
  };
  f.precio.addEventListener('input', saldo); f.anticipo.addEventListener('input', saldo);
  // Fotos de cómo llega: varias con la cámara de la app y/o de la galería; se pueden quitar antes de guardar.
  const fotosNuevas = [];
  const pintarFotos = () => {
    fotosNuevas.forEach((x) => { x.url ||= URL.createObjectURL(x.archivo); });
    $('#np-fotos').innerHTML = fotosNuevas.length ? fotosNuevas.map((x, i) => `<button type="button" data-quitar-foto="${i}" aria-label="Quitar foto ${i + 1}"><img src="${x.url}" alt=""><span>×</span></button>`).join('')
      + `<span class="tenue chica">${fotosNuevas.length} foto${fotosNuevas.length === 1 ? '' : 's'}</span>` : '';
  };
  $('#np-camara').addEventListener('click', async () => { for (const a of await tomarVariasFotos()) fotosNuevas.push({ archivo: a }); pintarFotos(); });
  $('#np-galeria').addEventListener('change', (e) => { for (const a of e.target.files) fotosNuevas.push({ archivo: a }); e.target.value = ''; pintarFotos(); });
  $('#np-fotos').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quitar-foto]');
    if (!b) return;
    const [x] = fotosNuevas.splice(Number(b.dataset.quitarFoto), 1);
    if (x?.url) URL.revokeObjectURL(x.url);
    pintarFotos();
  });
  f.addEventListener('input', (e) => e.target.classList.remove('falta'));
  // Cliente que ya vino: se ofrecen sus datos.
  f.telefono.addEventListener('change', () => {
    const tel = f.telefono.value.replace(/\D/g, '').slice(-10);
    const previo = tel.length === 10 && vivos('cobros').find((c) => String(c.telefono || '').replace(/\D/g, '').endsWith(tel));
    $('#previa').innerHTML = previo ? `<div class="alerta">Este teléfono ya es de <b>${esc(previo.cliente || '')}</b>. <button type="button" class="boton chico" id="copiar">Usar sus datos</button></div>` : '';
    $('#copiar')?.addEventListener('click', () => { for (const k of ['cliente', 'correo']) if (previo[k] && !f[k].value) f[k].value = previo[k]; $('#previa').innerHTML = ''; });
  });
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(f);
    const faltan = [['cliente', 'Nombre del cliente'], ['trabajo', 'Trabajo a realizar']].filter(([n]) => !d[n]);
    $$('.falta', f).forEach((x) => x.classList.remove('falta'));
    if (faltan.length) {
      faltan.forEach(([n]) => f[n].classList.add('falta'));
      f[faltan[0][0]].focus();
      return aviso(`Falta: ${faltan.map(([, t]) => t).join(' y ')}.`, 'roja');
    }
    const precio = numOnull(d.precio), anticipo = numOnull(d.anticipo);
    if ([precio, anticipo].some((n) => n != null && !(n >= 0))) return aviso('Precio y anticipo van en números, por ejemplo 1500.', 'roja');
    if (precio != null && anticipo > precio) return aviso('El anticipo es mayor que el precio.', 'roja');
    if (f.dataset.guardando) return;
    const u = {
      id: crypto.randomUUID(), folio: null, tipo: d.tipo, marca: d.marca || null, modelo: d.modelo || null, color: d.color || null,
      material: d.material || null, vin: d.vin.toUpperCase() || null, trabajo: d.trabajo, notas: d.notas || null,
      fecha_ingreso: d.fecha_ingreso || hoyISO(), fecha_promesa: d.fecha_promesa || null, asignado_a: (puede('asignar') && d.asignado_a) || null,
      estatus_id: d.estatus_id || null, urgente: !!d.urgente, origen: 'app', archivada: false, borrado: false,
    };
    const cb = {
      unidad_id: u.id, cliente: d.cliente, telefono: d.telefono || null, correo: d.correo || null, precio, anticipo,
      fecha_anticipo: anticipo ? u.fecha_ingreso : null, forma_pago: d.forma_pago || null, liquidado: false, borrado: false,
    };
    if (!(await confirmarPieza(u, cb, fotosNuevas.length))) return;
    f.dataset.guardando = '1';
    $$('button', f).forEach((b) => (b.disabled = true));
    try {
      await guardar('unidades', u, 'nuevo');
      await guardar('cobros', cb, 'nuevo');
      await registrarAvance(u, u.estatus_id, u.fecha_ingreso, null);
      const reducidas = [];
      for (const { archivo: a } of fotosNuevas) {
        const b = await reducirImagen(a);
        reducidas.push(b);
        await guardarFoto(u.id, b, a.name.replace(/\.\w+$/, '') + '.jpg', 'ingreso');
      }
      aviso(navigator.onLine ? 'Pieza registrada.' : 'Pieza guardada en el teléfono. Se sube cuando haya internet.', 'ok');
      // La ventana se abre ya en la ficha (al cambiar de pantalla se cierran las ventanas).
      window.addEventListener('hashchange', () => despuesDeRecibir(u.id, reducidas), { once: true });
      location.hash = `#/pieza/${u.id}`;
    } catch (e) { aviso(e.message, 'roja'); delete f.dataset.guardando; $$('button', f).forEach((b) => (b.disabled = false)); }
  });
}

function confirmarPieza(u, cb, nFotos) {
  return new Promise((listo) => {
    const fila = (t, v) => (v ? `<div><dt>${t}</dt><dd>${v}</dd></div>` : '');
    const m = abrirModal(`<h2>Verifica que la información esté correcta</h2>
      <dl class="datos separa">
        ${fila('Cliente', esc([cb.cliente, cb.telefono, cb.correo].filter(Boolean).join(' · ')))}
        ${fila('Pieza', vehiculo(u))}${fila('Material', esc(u.material))}${fila('No. de serie', u.vin && `<span class="mono">${esc(u.vin)}</span>`)}
        ${fila('Trabajo', esc(u.trabajo))}${fila('Cómo llega', esc(u.notas))}${fila('Fotos', nFotos ? String(nFotos) : '')}
        ${fila('Recibida', fFecha(u.fecha_ingreso))}${fila('Entrega', fFecha(u.fecha_promesa) + (u.urgente ? ' <span class="dias dias-amarillo">Urgente</span>' : ''))}
        ${puede('asignar') ? fila('Artesana', esc(nombrePersona(u.asignado_a)) || 'Sin asignar') : ''}${fila('Estatus', esc(D.estatus.get(u.estatus_id)?.nombre || ''))}
        ${fila('Precio', fDinero(cb.precio))}${fila('Anticipo', fDinero(cb.anticipo))}
        ${cb.precio ? fila('Saldo', `<b>${fDinero(Math.max(0, (cb.precio || 0) - (cb.anticipo || 0)))}</b>`) : ''}
      </dl>
      <div class="fila fin separa"><button type="button" class="boton grande" id="ci-editar">Editar</button>
        <button type="button" class="boton primario grande" id="ci-listo">Listo</button></div>`);
    let hecho = false;
    const alCerrar = () => { if (!m.open) fin(false); };
    const fin = (v) => { if (hecho) return; hecho = true; m.removeEventListener('close', alCerrar); listo(v); };
    $('#ci-editar', m).onclick = () => { fin(false); cerrarModal(); };
    $('#ci-listo', m).onclick = () => { fin(true); cerrarModal(); };
    m.addEventListener('close', alCerrar);
    $('#ci-editar', m).focus();
  });
}

// Recién recibida: nota de recepción y aviso al cliente.
function despuesDeRecibir(id, reducidas) {
  const u = D.unidades.get(id);
  if (!u) return;
  const m = abrirModal(`<h2>Pieza recibida</h2>
    <p class="tenue">${vehiculo(u)} · ${esc(D.cobros.get(id)?.cliente || '')}</p>
    <div class="fila separa">
      <button class="boton primario grande" id="dr-nota">Nota de recepción (PDF)</button>
      <button class="boton verde grande" id="dr-wa">Avisar al cliente</button>
      <button class="boton" id="dr-listo">Listo</button></div>`);
  $('#dr-nota', m).onclick = () => notaRecepcion(id);
  $('#dr-wa', m).onclick = () => compartirAvance(D.unidades.get(id) || u, [], [], { alta: true, archivos: reducidas });
  $('#dr-listo', m).onclick = cerrarModal;
}

// ================= FICHA DE LA PIEZA =================
// Un renglón del historial: qué pasó, fecha del avance, quién lo registró y a qué hora (la hora la pone el servidor).
const horaRegistro = (iso) => (iso ? new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const tituloHistorial = (h) => (!h.estatus_id && h.estatus_nombre === 'Enterada' ? '✓ Enterada'
  : !h.estatus_id && h.estatus_nombre === 'Retirada' ? '✓ Supo que ya no es suya'
  : !h.estatus_id && h.estatus_nombre === 'Calidad enterada' ? '✓ Supervisora enterada (revisar calidad)'
  : !h.estatus_id && h.estatus_nombre === 'Entrega enterada' ? '✓ Recepción enterada (lista para entregar)'
  : !h.estatus_id && h.estatus_nombre === 'Urgencia' ? '⚠ Urgencia'
  : !h.estatus_id && h.estatus_nombre === 'Garantía cubierta' ? '✓ Garantía cubierta'
  : !h.estatus_id && h.estatus_nombre === 'Garantía no cubierta' ? '✗ Garantía no cubierta'
  : !h.estatus_id && h.estatus_nombre === 'Garantía asignada' ? '✓ Garantía asignada'
  : D.estatus.get(h.estatus_id)?.tipo === 'garantia' ? '↩ Regresó por garantía'
  : D.estatus.get(h.estatus_id)?.nombre || h.estatus_nombre || 'Nota');
const quienHistorial = (h) => (!h.creado_por ? '' : h.creado_por === yo.id ? 'tú' : yo.rol === 'editor' ? '' : nombrePersona(h.creado_por));
// El cambio más reciente de la pieza (estatus, nota, asignación, corrección…), para la lista de Piezas.
function ultimoCambio(u) {
  return vivos('historial').filter((h) => h.unidad_id === u.id)
    .sort((a, b) => String(b.creado_en || '9').localeCompare(String(a.creado_en || '9')) || String(b.fecha).localeCompare(String(a.fecha)))[0] || null;
}
function renglonHistorial(h) {
  const titulo = tituloHistorial(h);
  const sistema = !h.estatus_id && ['Asignación', 'Corrección de datos'].includes(h.estatus_nombre);
  const quien = quienHistorial(h);
  return `<li${sistema ? ' class="tenue"' : ''}><div><strong>${esc(titulo)}</strong> <span class="tenue">${fFecha(h.fecha)}${quien ? ' · ' + esc(quien) : ''}</span>${pendiente(h)}</div>
    ${h.comentario ? `<div>${esc(h.comentario)}</div>` : ''}
    ${h.creado_en && !h._pendiente ? `<div class="tenue chica">Registrado ${esc(horaRegistro(h.creado_en))}</div>` : ''}</li>`;
}

// ---------- Garantía: una pieza ENTREGADA regresa ----------
// Recepción (o el administrador) toca «Regresó por garantía» (motivo y fotos): pasa al estatus «Garantía», sin tocar el cobro.
// El administrador decide si la cubre. No cubre: vuelve a «Entregada» con el motivo. Sí cubre: la supervisora la asigna
// (a la misma artesana u otra) y sigue el flujo normal. Sin plazo por fecha. El servidor revisa lo mismo (proteger_garantia).
const enGarantia = (u) => estatusDe(u)?.tipo === 'garantia';
const ultimaGarantia = (u) => vivos('historial').filter((h) => h.unidad_id === u.id && D.estatus.get(h.estatus_id)?.tipo === 'garantia')
  .sort((a, b) => String(b.creado_en || '9').localeCompare(String(a.creado_en || '9')))[0] || null;
// ¿Está en garantía y el administrador todavía no dice si la cubre? (igual que garantia_pendiente en el servidor)
function garantiaPendiente(u) {
  if (!enGarantia(u)) return false;
  const g = ultimaGarantia(u);
  const desde = String(g?.creado_en || '9999');
  return !vivos('historial').some((h) => h.unidad_id === u.id && !h.estatus_id && h.estatus_nombre === 'Garantía cubierta'
    && String(h.creado_en || '9999') >= desde);
}
function bloqueGarantia(u) {
  if (!enGarantia(u)) return '';
  const g = ultimaGarantia(u), pend = garantiaPendiente(u), admin = puede('editar');
  const motivo = g?.comentario ? `<div>${esc(g.comentario)}</div>` : '';
  const cuando = g ? `<div class="tenue chica">Regresó el ${esc(fFecha(g.fecha))}${g.creado_por && yo.rol !== 'editor' ? ' · registró ' + esc(nombrePersona(g.creado_por)) : ''}</div>` : '';
  let accion;
  if (pend) {
    accion = admin ? '<div class="fila separa"><button type="button" class="boton verde" id="g-cubre">Sí cubre la garantía</button><button type="button" class="boton peligro" id="g-no-cubre">No cubre</button></div>'
      : '<p class="tenue chica separa">Esperando la decisión del administrador sobre si la garantía cubre.</p>';
  } else if (puede('asignar')) {
    accion = `<div class="fila separa"><label>La garantía sí cubre. Asignar a<select id="g-artesana">${opcionesArtesanas(u.asignado_a)}</select></label>
      <button type="button" class="boton primario" id="g-asignar">Asignar para la garantía</button></div>
      <p class="tenue chica">Puede ser la misma artesana u otra. Le llega el aviso y confirma con «Estoy enterada».</p>`;
  } else {
    accion = `<p class="tenue chica separa">La garantía sí cubre. ${yo.rol === 'editor' ? 'Corrige lo que dice el motivo y avánzala como siempre.' : 'La supervisora la asigna a una artesana.'}</p>`;
  }
  return `<div class="alerta separa"><b>↩ Pieza en garantía</b>${motivo}${cuando}${accion}</div>`;
}
function registrarGarantia(u, alTerminar) {
  const g = estatusOrdenados().find((e) => e.tipo === 'garantia' && e.activo !== false);
  if (!g) return aviso('No hay un estatus de tipo «Garantía». Pídele al administrador que lo cree en Configuración.', 'roja');
  const fotos = [];
  const m = abrirModal(`<h2>Regresó por garantía</h2>
    <p><b class="mono">${esc(u.folio || 'Sin folio')}</b> · ${vehiculo(u)}</p>
    <p class="tenue chica">La pieza pasa a ${etiquetaEstatus(g)}. El precio y el cobro no cambian. Se le avisa al administrador y a la supervisora.</p>
    <form id="f-gar" class="rejilla">
      <label class="ancho">Motivo *<textarea name="motivo" placeholder="Ej. Se despegó el asa a los 10 días"></textarea></label>
      <div class="ancho campo-fotos"><span class="etiqueta-campo">Fotos de cómo regresa</span>
        <div class="fila"><button type="button" class="boton" id="g-camara">Tomar fotos</button>
          <label class="boton">Elegir de la galería<input type="file" id="g-galeria" accept="image/*" multiple hidden></label></div>
        <div class="miniaturas-nuevas" id="g-fotos"></div></div>
      <div class="fila fin ancho"><button type="button" class="boton" data-cancelar>Cancelar</button><button class="boton primario">Registrar garantía</button></div>
    </form>`);
  const pintarFotos = () => {
    fotos.forEach((x) => { x.url ||= URL.createObjectURL(x.archivo); });
    $('#g-fotos', m).innerHTML = fotos.length ? fotos.map((x, i) => `<button type="button" data-quitar-foto="${i}" aria-label="Quitar foto ${i + 1}"><img src="${x.url}" alt=""><span>×</span></button>`).join('')
      + `<span class="tenue chica">${fotos.length} foto${fotos.length === 1 ? '' : 's'}</span>` : '';
  };
  $('#g-camara', m).addEventListener('click', async () => { for (const a of await tomarVariasFotos()) fotos.push({ archivo: a }); pintarFotos(); });
  $('#g-galeria', m).addEventListener('change', (e) => { for (const a of e.target.files) fotos.push({ archivo: a }); e.target.value = ''; pintarFotos(); });
  $('#g-fotos', m).addEventListener('click', (e) => {
    const b = e.target.closest('[data-quitar-foto]');
    if (!b) return;
    const [x] = fotos.splice(Number(b.dataset.quitarFoto), 1);
    if (x?.url) URL.revokeObjectURL(x.url);
    pintarFotos();
  });
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#f-gar', m).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const motivo = f.motivo.value.trim();
    if (!motivo) { f.motivo.classList.add('falta'); f.motivo.focus(); return aviso('Escribe el motivo de la garantía.', 'roja'); }
    if (!fotos.length && !confirm('No tomaste fotos de cómo regresa la pieza. ¿Registrar la garantía sin fotos?')) return;
    if (f.dataset.guardando) return;
    f.dataset.guardando = '1';
    $$('button', f).forEach((b) => (b.disabled = true));
    try {
      await registrarAvance(u, g.id, hoyISO(), 'Motivo: ' + motivo);
      for (const { archivo: a } of fotos) {
        try { await guardarFoto(u.id, await reducirImagen(a), a.name.replace(/\.\w+$/, '') + '.jpg', 'garantia'); } catch (e) { aviso(e.message, 'roja'); }
      }
      fotos.forEach((x) => x.url && URL.revokeObjectURL(x.url));
      cerrarModal();
      aviso(navigator.onLine ? 'Garantía registrada. El administrador y la supervisora reciben el aviso.' : 'Guardada en el teléfono. Los avisos salen cuando haya internet.', 'ok');
      alTerminar?.();
    } catch (e) { aviso(e.message, 'roja'); delete f.dataset.guardando; $$('button', f).forEach((b) => (b.disabled = false)); }
  });
}
// Administrador: ¿la garantía cubre o no?
function decidirGarantia(u, cubre, alTerminar) {
  const entregada = estatusOrdenados().find((e) => e.tipo === 'entregada' && e.activo !== false);
  if (!cubre && !entregada) return aviso('No hay un estatus de tipo «Entregada» para regresarla.', 'roja');
  const m = abrirModal(`<h2>${cubre ? 'La garantía sí cubre' : 'La garantía no cubre'}</h2>
    <p><b class="mono">${esc(u.folio || 'Sin folio')}</b> · ${vehiculo(u)}</p>
    <p>${cubre ? 'La supervisora recibe el aviso para asignarla a una artesana (la misma u otra). No se cobra de nuevo.'
      : `La pieza regresa a ${etiquetaEstatus(entregada)} y queda registrado el motivo en el historial.`}</p>
    <label class="separa">${cubre ? 'Nota (opcional)' : 'Motivo *'}<textarea id="dg-nota" placeholder="${cubre ? 'Ej. Defecto de mano de obra' : 'Ej. Daño por mal uso'}"></textarea></label>
    <div class="fila fin separa"><button type="button" class="boton" data-cancelar>Cancelar</button><button type="button" class="boton primario" id="dg-si">${cubre ? 'Sí, cubrir' : 'Sí, no cubre'}</button></div>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#dg-si', m).onclick = async () => {
    const nota = $('#dg-nota', m).value.trim();
    if (!cubre && !nota) return aviso('Escribe el motivo de que no cubra.', 'roja');
    $('#dg-si', m).disabled = true;
    try {
      await guardar('historial', { id: crypto.randomUUID(), unidad_id: u.id, estatus_id: null, estatus_nombre: cubre ? 'Garantía cubierta' : 'Garantía no cubierta',
        fecha: hoyISO(), comentario: nota || 'El administrador aprobó la garantía', borrado: false }, 'avance');
      if (!cubre) await registrarAvance(u, entregada.id, hoyISO(), 'Regresa a Entregada: la garantía no cubre');
      cerrarModal();
      aviso(cubre ? (navigator.onLine ? 'Garantía cubierta. La supervisora recibe el aviso para asignarla.' : 'Guardado en el teléfono. El aviso sale cuando haya internet.') : 'La pieza regresó a Entregada y quedó el motivo.', 'ok');
      alTerminar?.();
    } catch (e) { aviso(e.message, 'roja'); $('#dg-si', m).disabled = false; }
  };
}
// Supervisora (o administrador): asignar la garantía ya aprobada a la misma artesana o a otra.
function asignarGarantia(u, nueva, alTerminar) {
  if (!nueva) return aviso('Elige a la artesana.', 'roja');
  const misma = nueva === u.asignado_a;
  const m = abrirModal(`<h2>Confirmar asignación de la garantía</h2>
    <p>¿Asignar la garantía de <b>${esc(u.folio || 'Sin folio')} · ${vehiculo(u) || 'Pieza'}</b> a <b>${esc(nombrePersona(nueva))}</b>${misma ? ' (la misma artesana que la tenía)' : ''}?</p>
    <p class="tenue chica">Le llegará un aviso y tendrá que tocar «Estoy enterada».</p>
    <div class="fila fin separa"><button type="button" class="boton" data-cancelar>Cancelar</button><button type="button" class="boton primario" id="ag-si">Sí, asignar</button></div>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#ag-si', m).onclick = async () => {
    $('#ag-si', m).disabled = true;
    try {
      if (misma) {
        await guardar('historial', { id: crypto.randomUUID(), unidad_id: u.id, estatus_id: null, estatus_nombre: 'Garantía asignada', fecha: hoyISO(),
          comentario: `Se asignó a ${nombrePersona(nueva)} para atender la garantía`, borrado: false }, 'avance');
      } else {
        await guardar('unidades', { id: u.id, asignado_a: nueva });
      }
      await reflejarLocal('unidades', { id: u.id, enterada_en: null }); // el servidor también la deja "sin confirmar"
      cerrarModal();
      aviso(`Asignada a ${nombrePersona(nueva)}. Le llegará el aviso.`, 'ok');
      alTerminar?.();
    } catch (e) { aviso(e.message, 'roja'); $('#ag-si', m).disabled = false; }
  };
}

let piezaBuscada = null; // pieza que se fue a buscar al servidor (solo una vez por visita)
function vistaPieza(id) {
  const u = D.unidades.get(id);
  if (!u || u.borrado) {
    // Recién asignada (se tocó el aviso): puede que aún no baje al teléfono. Se sincroniza una vez y se vuelve a buscar;
    // si el servidor no la manda (no es tuya o se borró), sale el mensaje. Los permisos los pone el servidor.
    if (!u && navigator.onLine && piezaBuscada !== id) {
      piezaBuscada = id;
      app.innerHTML = '<p class="tenue">Buscando la pieza…</p>';
      sincronizar().catch(() => {}).finally(() => { if (location.hash === '#/pieza/' + id) navegar(); });
      return () => vistaPieza(id);
    }
    app.innerHTML = `<div class="panel vacio">${yo.rol === 'editor' ? 'Esta pieza no está asignada a ti.' : 'La pieza no existe en este teléfono.'} <a href="#/">Regresar</a></div>`;
    return () => vistaPieza(id);
  }
  piezaBuscada = null;
  const est = estatusDe(u);
  const cb = puede('cliente') ? D.cobros.get(id) : null; // supervisora: solo nombre/teléfono/correo (sin dinero)
  const admin = puede('editar');
  const avances = vivos('historial').filter((h) => h.unidad_id === id)
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.creado_en || '').localeCompare(String(a.creado_en || '')));
  const fotos = fotosDe(id);
  const dato = (t, v) => (v ? `<div><dt>${t}</dt><dd>${v}</dd></div>` : '');
  const retirada = esRetiradaParaMi(u), urg = urgenciaDe(u);
  const mia = esMiaArtesana(u); // la artesana solo trabaja en las suyas
  app.innerHTML = `
    <a href="#/" class="tenue">← ${yo.rol === 'editor' ? 'Mis trabajos' : 'Tablero'}</a>
    ${retirada ? `<div class="aviso-retirada separa"><div><b>${esc(textoRetiro(u))}.</b> Ya no es tuya: no puedes cambiarle el estatus, ni agregar notas o fotos. Toca «Enterada» para quitarla de tu lista.</div><button type="button" class="boton" id="b-retiro">Enterada</button></div>` : ''}
    ${esNuevaParaMi(u) ? `<div class="aviso-nuevas separa${urg ? ' urg-' + urg : ''}"><span class="punto-rojo"></span><div><b>${u.asignado_antes && u.asignado_antes !== yo.id ? 'Te reasignaron esta pieza.' : 'Te asignaron esta pieza.'}</b>${urg ? ` <b>${u.urgente ? 'Es URGENTE.' : 'Entrega muy cercana.'}</b> Entrega: ${esc(cuandoEntrega(u))}.` : ''} Revisa el trabajo y las fotos, y confirma que estás enterada.</div><button type="button" class="boton primario" id="b-enterada">Estoy enterada</button></div>` : ''}
    ${yo.rol === 'editor' && !retirada && u.asignado_antes && u.asignado_antes !== yo.id ? `<p class="alerta separa">Esta pieza se te reasignó${nombrePersona(u.asignado_antes) ? `: antes la tenía <b>${esc(nombrePersona(u.asignado_antes))}</b>` : ''}. Revisa el historial para ver lo que ya se hizo.</p>` : ''}
    ${u.archivada ? '<p class="alerta separa">Pieza archivada: no aparece en el tablero.</p>' : ''}
    ${bloqueGarantia(u)}
    <div class="entre separa">
      <div><h1><span class="mono">${esc(u.folio || 'Sin folio')}</span> · ${vehiculo(u) || 'Pieza'}${pendiente(u)}</h1>
        <p>${etiquetaEstatus(est)} ${pildoraDias(dias(u.fecha_ingreso, u.fecha_entrega || undefined))} ${pildoraEntrega(u)}</p></div>
      <div class="fila">
        ${puede('avance') && mia ? '<button class="boton primario" id="b-mover">Avance / nota</button>' : ''}
        ${puede('garantia') && est?.tipo === 'entregada' && !u.archivada ? '<button class="boton" id="b-garantia">Regresó por garantía</button>' : ''}
        ${puede('dinero') ? '<button class="boton" id="b-nota">Nota de recepción</button><button class="boton verde" id="b-compartir">Compartir avance</button>' : ''}
        ${puede('corregir') ? '<button class="boton" id="b-editar">Editar</button>' : ''}
        ${admin ? `<button class="boton" id="b-archivar">${u.archivada ? 'Desarchivar' : 'Archivar'}</button>
          <button class="boton peligro" id="b-eliminar">Eliminar</button>` : ''}
      </div>
    </div>
    <div class="columnas separa">
      <div>
        <section class="panel"><h2>Pieza</h2><dl class="datos">
          ${dato('Tipo', esc(u.tipo))}${dato('Marca', esc(u.marca))}${dato('Modelo', esc(u.modelo))}${dato('Color', esc(u.color))}${dato('Material', esc(u.material))}
          ${dato('No. de serie', u.vin && `<span class="mono">${esc(u.vin)}</span>`)}
          ${dato('Trabajo', esc(u.trabajo))}${dato('Cómo llegó', esc(u.notas))}
          ${dato('Recibida', fFecha(u.fecha_ingreso))}${dato('Entrega prometida', fFecha(u.fecha_promesa))}${dato('Terminada', fFecha(u.fecha_terminacion))}${dato('Entregada', fFecha(u.fecha_entrega))}
          ${yo.rol === 'editor' ? '' : `<div><dt>Artesana</dt><dd>${puede('asignar') ? `<select id="s-artesana"${garantiaPendiente(u) ? ' disabled title="La garantía espera la decisión del administrador"' : ''}>${opcionesArtesanas(u.asignado_a)}</select>` : esc(nombrePersona(u.asignado_a)) || 'Sin asignar'}<div class="confirmacion">${estadoConfirmacion(u)}</div>${u.asignado_antes && u.asignado_antes !== u.asignado_a && !u.retiro_visto_en && nombrePersona(u.asignado_antes) ? `<div class="tenue chica">${esc(nombrePersona(u.asignado_antes))} todavía no ve que se le quitó.</div>` : ''}</dd></div>`}
        </dl></section>
        <section class="panel"><h2>Fotos (${fotos.length})</h2>
          ${ETAPAS_FOTO.filter((x) => x.e !== 'garantia' || fotosDeEtapa(id, 'garantia').length || enGarantia(u)).map(({ e, titulo, vacio }) => {
            const lista = fotosDeEtapa(id, e);
            // La artesana solo agrega fotos de avance; ingreso y entrega los suben la oficina y la supervisora.
            const sube = puede('fotos') && mia && (e === 'avance' || yo.rol !== 'editor');
            return `<div class="etapa-fotos">
              <div class="entre"><h3>${titulo} <span class="tenue">(${lista.length})</span></h3>
                ${sube ? `<div class="fila"><button type="button" class="boton chico" data-camara="${e}">Tomar fotos</button><label class="boton chico">Galería<input type="file" data-galeria="${e}" accept="image/*" multiple hidden></label></div>` : ''}</div>
              ${lista.length ? `<div class="galeria">${lista.map((x) => `<a href="#" data-ver="${x.id}"><img data-foto="${x.id}" alt="Foto"></a>`).join('')}</div>` : `<p class="tenue chica">${vacio}</p>`}
            </div>`;
          }).join('')}
          <p class="tenue chica">Las fotos se guardan privadas en el Drive del negocio.</p></section>
      </div>
      <div>
        <section class="panel"><h2>Historial</h2>
          <p class="tenue chica">Cada estatus, nota, asignación y corrección queda aquí con quién la hizo y cuándo. Nadie más que el administrador puede cambiarlo.</p>
          ${avances.length ? `<ol class="linea-tiempo">${avances.map(renglonHistorial).join('')}</ol>` : '<p class="tenue">Sin movimientos.</p>'}
        </section>
        ${!puede('dinero') && puede('cliente') ? `<section class="panel"><h2>Cliente</h2><dl class="datos">
          ${dato('Cliente', esc(cb?.cliente))}${dato('Teléfono', esc(cb?.telefono))}${dato('Correo', esc(cb?.correo))}</dl></section>` : ''}
        ${puede('dinero') ? `<section class="panel"><div class="entre"><h2>Cliente y cobro</h2>${admin ? '<button class="boton chico" id="b-cobro">Editar</button>' : ''}</div>
          <p>${estadoCobro(cb)}${pendiente(cb)}</p>
          <dl class="datos">${dato('Cliente', esc(cb?.cliente))}${dato('Teléfono', esc(cb?.telefono))}${dato('Correo', esc(cb?.correo))}
            ${dato('Precio', fDinero(cb?.precio))}${dato('Anticipo', cb?.anticipo ? `${fDinero(cb.anticipo)} <span class="tenue">${fFecha(cb.fecha_anticipo)} ${esc(cb.forma_pago || '')}</span>` : '')}
            ${dato('Saldo', cb?.precio ? `<b>${fDinero(saldoDe(cb))}</b>` : '')}${dato('Notas', esc(cb?.notas))}</dl>
          ${puede('cobrar') && cb && !cb.liquidado && saldoDe(cb) > 0 ? '<button class="boton verde separa" id="b-liquidar">Liquidar saldo</button>' : ''}
        </section>` : ''}
        ${puede('dinero') ? panelComprasUnidad(u) : ''}
      </div>
    </div>`;
  activarFotos(app);
  const repintar = () => vistaPieza(id);
  $('#b-mover')?.addEventListener('click', () => moverEstatus(u, repintar));
  $('#b-nota')?.addEventListener('click', () => notaRecepcion(id));
  // Al cliente se le mandan primero las de entrega y avance (salen marcadas); las de ingreso quedan al final.
  $('#b-compartir')?.addEventListener('click', () => compartirAvance(u, avances,
    ['entrega', 'avance', 'ingreso'].flatMap((e) => fotosDeEtapa(id, e).slice().reverse())));
  $('#b-eliminar')?.addEventListener('click', () => eliminarUnidad(u, fotos.length, avances.length));
  $('#b-editar')?.addEventListener('click', () => editarPieza(u, repintar));
  $('#b-cobro')?.addEventListener('click', () => editarCobro(u, repintar));
  $('#b-liquidar')?.addEventListener('click', () => liquidar(u, repintar));
  $('#b-garantia')?.addEventListener('click', () => registrarGarantia(u, repintar));
  $('#g-cubre')?.addEventListener('click', () => decidirGarantia(u, true, repintar));
  $('#g-no-cubre')?.addEventListener('click', () => decidirGarantia(u, false, repintar));
  $('#g-asignar')?.addEventListener('click', () => asignarGarantia(u, $('#g-artesana').value || null, repintar));
  if (puede('dinero')) activarComprasUnidad(u, repintar);
  // Si algo falla, el botón se vuelve a activar y se avisa (antes se quedaba desactivado y la pantalla parecía pegada).
  $('#b-enterada')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { await confirmarEnterada(u); } catch (err) { aviso(err.message, 'roja'); e.target.disabled = false; return; }
    repintar();
  });
  $('#b-retiro')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { await confirmarRetiro(u); } catch (err) { aviso(err.message, 'roja'); e.target.disabled = false; return; }
    location.hash = '#/';
  });
  // Asignar o quitar la artesana: siempre se confirma en una ventana (si se cancela, el selector regresa a como estaba).
  $('#s-artesana')?.addEventListener('change', (e) => {
    const sel = e.target, nueva = sel.value || null;
    const antes = u.asignado_a ? nombrePersona(u.asignado_a) : '';
    const pieza = `<b>${esc(u.folio || 'Sin folio')} · ${vehiculo(u) || 'Pieza'}</b>`;
    let hecho = false;
    const m = abrirModal(`<h2>${nueva ? 'Confirmar asignación' : 'Quitar asignación'}</h2>
      <p>${nueva ? `¿Asignar la pieza ${pieza} a <b>${esc(nombrePersona(nueva))}</b>?` : `¿Quitarle la pieza ${pieza} a <b>${esc(antes)}</b> y dejarla sin asignar?`}</p>
      ${antes ? `<p class="tenue">Se le quitará a ${esc(antes)}: la verá en gris («${nueva ? 'Se reasignó' : 'Se te quitó'}») hasta que toque «Enterada», sin poder cambiarla.</p>` : ''}
      ${nueva ? `<label class="check casilla-urgente"><input type="checkbox" data-urg ${u.urgente ? 'checked' : ''}> Es urgente</label>
        <p class="tenue chica">Le llegará un aviso${u.fecha_promesa ? ` con la fecha de entrega (${esc(cuandoEntrega(u))})` : ''} y tendrá que tocar «Estoy enterada». Aquí verás cuándo lo haga.</p>` : ''}
      <div class="fila fin separa"><button type="button" class="boton" data-no>Cancelar</button><button type="button" class="boton primario" data-si>${nueva ? 'Sí, asignar' : 'Sí, quitar'}</button></div>`);
    m.addEventListener('close', () => { if (!hecho) sel.value = u.asignado_a || ''; }, { once: true });
    $('[data-no]', m).onclick = cerrarModal;
    $('[data-si]', m).onclick = async () => {
      hecho = true;
      const urgente = nueva ? !!$('[data-urg]', m)?.checked : !!u.urgente;
      cerrarModal();
      await guardar('unidades', { id, asignado_a: nueva, ...(urgente !== !!u.urgente ? { urgente } : {}) });
      await reflejarLocal('unidades', { id, enterada_en: null }); // el servidor también la deja "sin confirmar"
      aviso(nueva ? `Asignada a ${nombrePersona(nueva)}. Le llegará el aviso.` : 'Pieza sin asignar.', 'ok');
      repintar();
    };
  });
  $('#b-archivar')?.addEventListener('click', async () => {
    await guardar('unidades', { id, archivada: !u.archivada });
    aviso(u.archivada ? 'Pieza de regreso en el tablero.' : 'Pieza archivada.', 'ok');
    repintar();
  });
  const guardarFotos = async (archivos, etapa) => {
    if (!archivos.length) return;
    for (const a of archivos) {
      try { await guardarFoto(id, await reducirImagen(a), a.name.replace(/\.\w+$/, '') + '.jpg', etapa); } catch (e) { aviso(e.message, 'roja'); }
    }
    const donde = ETAPAS_FOTO.find((x) => x.e === etapa)?.titulo.toLowerCase() || 'fotos';
    aviso(navigator.onLine ? `${archivos.length} foto(s) guardada(s) en ${donde}; subiendo…` : `Guardadas en ${donde} en el teléfono. Se suben cuando haya internet.`, 'ok');
    repintar();
  };
  app.querySelectorAll('[data-galeria]').forEach((i) => i.addEventListener('change', (ev) => guardarFotos([...ev.target.files], i.dataset.galeria)));
  app.querySelectorAll('[data-camara]').forEach((b) => b.addEventListener('click', async () => guardarFotos(await tomarVariasFotos(), b.dataset.camara)));
  app.querySelectorAll('[data-ver]').forEach((a) => a.addEventListener('click', async (ev) => {
    ev.preventDefault();
    const url = await urlFoto(a.dataset.ver);
    if (url) abrirModal(`<img src="${url}" alt="Foto" class="foto-grande">`);
  }));
  return repintar;
}

function editarPieza(u, alTerminar) {
  const campo = (n, t, extra = '') => `<label>${t}<input name="${n}" value="${esc(u[n] ?? '')}" ${extra}></label>`;
  const fecha = (n, t) => `<label>${t}<input type="date" name="${n}" value="${esc(u[n] || '')}"></label>`;
  const tipos = TIPOS_PIEZA.includes(u.tipo) || !u.tipo ? TIPOS_PIEZA : [u.tipo, ...TIPOS_PIEZA];
  const admin = puede('editar'); // la supervisora no cambia folio ni fechas de recepción/entrega (el servidor tampoco la deja)
  const m = abrirModal(`<h2>Editar pieza</h2><p class="tenue chica">Cada corrección queda en el historial de la pieza.</p><form id="f-ed" class="rejilla">
    ${admin ? campo('folio', 'Folio', 'class="mono"') : ''}
    <label>Tipo<select name="tipo">${tipos.map((t) => `<option ${t === u.tipo ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    ${campo('marca', 'Marca')}${campo('modelo', 'Modelo')}${campo('color', 'Color')}${campo('material', 'Material')}${campo('vin', 'No. de serie', 'class="mayus"')}
    ${admin ? fecha('fecha_ingreso', 'Recibida') : ''}${fecha('fecha_promesa', 'Entrega prometida')}${admin ? fecha('fecha_entrega', 'Entregada') : ''}
    <label class="check casilla-urgente"><input type="checkbox" name="urgente" ${u.urgente ? 'checked' : ''}> Urgente <span class="tenue chica">(si la marcas, la artesana tiene que volver a confirmar)</span></label>
    <label class="ancho">Trabajo<textarea name="trabajo">${esc(u.trabajo || '')}</textarea></label>
    <label class="ancho">Cómo llegó<textarea name="notas">${esc(u.notas || '')}</textarea></label>
    <div class="fila fin ancho"><button type="button" class="boton" data-cancelar>Cancelar</button><button class="boton primario">Guardar</button></div></form>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#f-ed', m).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(ev.target);
    d.vin = d.vin.toUpperCase();
    const c = cambiosDe(u, d);
    if (!Object.keys(c).length) return cerrarModal();
    await guardar('unidades', { id: u.id, ...c });
    if (c.urgente === true && u.asignado_a) await reflejarLocal('unidades', { id: u.id, enterada_en: null }); // el servidor pide que la vuelva a confirmar
    cerrarModal(); aviso(c.urgente === true && u.asignado_a ? 'Marcada urgente. A la artesana le llega el aviso.' : 'Datos guardados.', 'ok'); alTerminar?.();
  });
}

function editarCobro(u, alTerminar) {
  const cb = D.cobros.get(u.id);
  const v = (k) => esc(cb?.[k] ?? '');
  const m = abrirModal(`<h2>Cliente y cobro</h2><p class="tenue"><span class="mono">${esc(u.folio || '')}</span> · ${vehiculo(u)}</p><form id="f-cb" class="rejilla">
    <label>Cliente<input name="cliente" value="${v('cliente')}"></label>
    <label>Teléfono<input name="telefono" inputmode="tel" value="${v('telefono')}"></label>
    <label>Correo<input name="correo" type="email" value="${v('correo')}"></label>
    <label>Precio<input name="precio" inputmode="decimal" value="${v('precio')}"></label>
    <label>Anticipo<input name="anticipo" inputmode="decimal" value="${v('anticipo')}"></label>
    <label>Fecha del anticipo<input type="date" name="fecha_anticipo" value="${v('fecha_anticipo')}"></label>
    <label>Forma de pago<select name="forma_pago"><option value=""></option>${FORMAS_COBRO.map((f) => `<option ${cb?.forma_pago === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" name="liquidado" ${cb?.liquidado ? 'checked' : ''}> Liquidado</label>
    <label>Fecha de liquidación<input type="date" name="fecha_liquidado" value="${v('fecha_liquidado')}"></label>
    <label class="ancho">Notas<textarea name="notas">${v('notas')}</textarea></label>
    <div class="fila fin ancho"><button type="button" class="boton" data-cancelar>Cancelar</button><button class="boton primario">Guardar</button></div></form>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#f-cb', m).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(ev.target);
    d.precio = numOnull(d.precio); d.anticipo = numOnull(d.anticipo);
    if ([d.precio, d.anticipo].some((n) => n != null && !(n >= 0))) return aviso('Precio y anticipo van en números.', 'roja');
    if (d.liquidado && !d.fecha_liquidado) d.fecha_liquidado = hoyISO();
    if (cb) {
      const c = cambiosDe(cb, d);
      if (Object.keys(c).length) await guardar('cobros', { unidad_id: u.id, ...c });
    } else await guardar('cobros', { unidad_id: u.id, ...Object.fromEntries(Object.entries(d).map(([k, x]) => [k, x === '' ? null : x])), borrado: false }, 'nuevo');
    cerrarModal(); aviso('Cobro guardado.', 'ok'); alTerminar?.();
  });
}

function liquidar(u, alTerminar) {
  const cb = D.cobros.get(u.id);
  const m = abrirModal(`<h2>Liquidar saldo</h2>
    <p><span class="mono">${esc(u.folio || '')}</span> · ${vehiculo(u)} · ${esc(cb?.cliente || '')}</p>
    <p class="grande-txt separa">Saldo: <b>${fDinero(saldoDe(cb))}</b></p>
    <form id="f-liq" class="rejilla separa">
      <label>Fecha<input type="date" name="fecha" value="${hoyISO()}"></label>
      <label>Forma de pago<select name="forma">${FORMAS_COBRO.map((f) => `<option>${f}</option>`).join('')}</select></label>
      <div class="fila fin ancho"><button type="button" class="boton" data-cancelar>Cancelar</button><button class="boton verde">Marcar liquidado</button></div></form>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#f-liq', m).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(ev.target);
    const nota = `Liquidó ${fDinero(saldoDe(cb))} (${d.forma}) el ${fFecha(d.fecha)}`;
    await guardar('cobros', { unidad_id: u.id, liquidado: true, fecha_liquidado: d.fecha || hoyISO(), notas: [cb?.notas, nota].filter(Boolean).join('\n') });
    cerrarModal(); aviso('Saldo liquidado.', 'ok'); alTerminar?.();
  });
}

// ================= TERMINADAS =================
// Piezas que las artesanas ya acabaron (estatus de tipo 'bunker': «Control de calidad (terminada)»; el nombre interno
// 'bunker' se quedó así). La supervisora (o el administrador) aprueba la calidad (pasan a Lista para entregar) y luego se entregan.
const enTerminadas = (u) => !u.borrado && !u.archivada && estatusDe(u)?.tipo === 'bunker';
const enListas = (u) => !u.borrado && !u.archivada && estatusDe(u)?.tipo === 'lista';
function fechaTerminada(u) {
  const h = vivos('historial').filter((x) => x.unidad_id === u.id && D.estatus.get(x.estatus_id)?.tipo === 'bunker')
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.creado_en).localeCompare(String(a.creado_en)))[0];
  return h?.fecha || u.fecha_terminacion || null;
}
function vistaTerminadas() {
  const artesana = yo.rol === 'editor';
  const terminada = estatusOrdenados().find((e) => e.tipo === 'bunker');
  const lista = estatusOrdenados().find((e) => e.tipo === 'lista' && e.activo !== false);
  const aprueba = ['supervisora', 'admin'].includes(yo.rol) && !!lista; // recepción ya no recoge: espera la aprobación
  const hace = (f) => { const n = f ? dias(f, hoyISO()) : null; return n == null ? '' : n === 0 ? 'hoy' : n === 1 ? 'hace 1 día' : `hace ${n} días`; };
  const piezas = vivos('unidades').filter(esMiaArtesana).filter(enTerminadas).map((u) => ({ u, desde: fechaTerminada(u) }))
    .sort((a, b) => String(a.desde || '').localeCompare(String(b.desde || '')));
  const listas = vivos('unidades').filter(esMiaArtesana).filter(enListas)
    .sort((a, b) => String(a.fecha_promesa || '9').localeCompare(String(b.fecha_promesa || '9')));
  const grupos = new Map();
  for (const p of piezas) { const k = p.u.asignado_a || ''; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(p); }
  const nombre = (k) => (k ? nombrePersona(k) || 'Artesana' : 'Sin artesana');
  const orden = [...grupos.keys()].sort((a, b) => nombre(a).localeCompare(nombre(b)));
  const fila = ({ u, desde }) => `<tr class="clic" data-id="${u.id}"><td class="mono">${esc(u.folio || '—')}</td><td>${vehiculo(u)}</td><td>${esc((u.trabajo || '').slice(0, 60))}</td>
      <td>${desde ? fFecha(desde) : ''} <span class="tenue chica">${hace(desde)}</span></td><td>${fFecha(u.fecha_promesa)} ${u.urgente ? '<span class="dias dias-amarillo">Urgente</span>' : ''}</td>
      ${artesana ? '' : `<td class="derecha">${aprueba ? `<button class="boton chico primario" data-aprobar="${u.id}">Aprobar calidad</button>` : '<span class="pastilla pend">Esperando revisión de calidad</span>'}</td>`}</tr>`;
  const filaLista = (u) => `<tr class="clic" data-id="${u.id}"><td class="mono">${esc(u.folio || '—')}</td><td>${vehiculo(u)}</td>
      ${artesana ? '' : `<td>${esc(nombrePersona(u.asignado_a))}</td>`}<td>${fFecha(fechaTerminada(u))}</td><td>${fFecha(u.fecha_promesa)}</td></tr>`;
  app.innerHTML = `<div id="terminadas"><div class="entre"><h1>${artesana ? 'Mis terminadas' : 'Piezas terminadas'} <span class="tenue">(${piezas.length})</span></h1></div>
    <p class="tenue">${artesana
      ? `Las piezas que ya acabaste. Cuando termines una, ponle el estatus <b>${esc(terminada?.nombre || 'de terminada')}</b> y aparece aquí. La supervisora revisa la calidad y la aprueba para entregarse.`
      : aprueba ? `Piezas que las artesanas ya acabaron. Revisa la calidad y toca <b>Aprobar calidad</b>: pasa a «${esc(lista?.nombre || 'Lista para entregar')}» y a recepción le llega el aviso.`
      : 'Piezas que las artesanas ya acabaron y esperan que la supervisora revise la calidad. Cuando la apruebe te llega el aviso y aparecen abajo, listas para entregar.'}</p>
    ${!terminada ? '<div class="alerta">No hay un estatus de tipo «Terminada por la artesana». ' + (yo.rol === 'admin' ? 'Créalo en Configuración → Estatus.' : 'Pídele al administrador que lo cree.') + '</div>' : ''}
    ${!piezas.length ? `<div class="panel vacio separa">${artesana ? 'Todavía no tienes piezas terminadas.' : 'No hay piezas terminadas por recoger.'}</div>` : orden.map((k) => `
      ${artesana ? '' : `<h2 class="separa">${esc(nombre(k))} <span class="tenue">· ${grupos.get(k).length}</span></h2>`}
      <div class="tabla-caja"><table><thead><tr><th>Folio</th><th>Pieza</th><th>Trabajo</th><th>Terminada</th><th>Entrega</th>${artesana ? '' : '<th></th>'}</tr></thead>
      <tbody>${grupos.get(k).map(fila).join('')}</tbody></table></div>`).join('')}
    ${listas.length ? `<h2 class="separa">${esc(lista?.nombre || 'Listas para entregar')} <span class="tenue">· ${listas.length}</span></h2>
      <p class="tenue chica">Ya pasaron control de calidad; esperan a que el cliente pase por ellas.</p>
      <div class="tabla-caja"><table><thead><tr><th>Folio</th><th>Pieza</th>${artesana ? '' : '<th>Artesana</th>'}<th>Terminada</th><th>Entrega</th></tr></thead>
      <tbody>${listas.map(filaLista).join('')}</tbody></table></div>` : ''}</div>`;
  $('#terminadas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-aprobar]');
    if (b) { e.stopPropagation(); return aprobarCalidad(D.unidades.get(b.dataset.aprobar), vistaTerminadas); }
    const tr = e.target.closest('tr[data-id]');
    if (tr) location.hash = `#/pieza/${tr.dataset.id}`;
  });
  return vistaTerminadas;
}

// ================= NOTIFICACIONES (supervisora y recepción) =================
// Lo mismo que les llega como aviso al teléfono, pero dentro de la app (sale aunque el aviso no llegue):
// · Supervisora: piezas que las artesanas pusieron «terminada» → revisa y toca «Aprobar calidad» (pasa a «Lista para entregar»).
// · Recepción: piezas que la supervisora aprobó → ya se pueden entregar.
// Un solo toque por persona: la supervisora toca «Aprobar calidad» (aquí o en Piezas terminadas); recepción toca
// «Estoy enterada» (queda en el historial de la pieza, así el administrador lo ve). Lo ya hecho se pone gris y se quita solo
// a los 3 días. Deslizar (opcional): izquierda = borrar de su lista (ya hecha); derecha = fijar arriba.
// Borradas y fijadas se guardan en este teléfono.
const AVISOS_ROL = {
  supervisora: { tipo: 'bunker', de: ['editor'], confirma: false, marca: 'Calidad enterada', nota: 'La supervisora recibió el aviso para revisar la calidad',
    intro: 'Bolsas y zapatos que las artesanas marcaron como terminados. Revisa la pieza y, si está bien, toca <b>Aprobar calidad</b> (aquí o en Piezas terminadas): pasa a «Lista para entregar» y a recepción le llega el aviso.',
    verbo: 'terminó', vacio: 'Todavía no hay piezas terminadas por las artesanas.' },
  lector: { tipo: 'lista', de: ['supervisora', 'admin'], marca: 'Entrega enterada', nota: 'Recepción vio que ya está lista para entregar',
    intro: 'Bolsas y zapatos que ya pasaron control de calidad (la supervisora los aprobó) y están listos para entregar. Toca <b>Estoy enterada</b> para confirmar que ya los viste.',
    verbo: 'aprobó la calidad de', vacio: 'Todavía no hay piezas aprobadas para entregar.' },
};
const confAvisos = () => AVISOS_ROL[yo?.rol];
const claveAvisos = (q) => `avisos-${q}-${yo?.id || ''}`;
const leerSet = (q) => { try { return new Set(JSON.parse(localStorage.getItem(claveAvisos(q)) || '[]')); } catch { return new Set(); } };
const guardarSet = (q, s) => localStorage.setItem(claveAvisos(q), JSON.stringify([...s].slice(-500)));
const sigueEnAviso = (u) => !u.borrado && !u.archivada && estatusDe(u)?.tipo === confAvisos()?.tipo;
function avisoEnterado(h) {
  const marca = confAvisos().marca;
  return vivos('historial').some((x) => x.unidad_id === h.unidad_id && !x.estatus_id && x.estatus_nombre === marca
    && (!x.creado_por || x.creado_por === yo.id) && String(x.creado_en || '9999') >= String(h.creado_en || ''));
}
function avisosTerminadas() {
  const c = confAvisos();
  if (!c) return [];
  const desde = new Date(Date.now() - 30 * 864e5).toISOString();
  const borrados = leerSet('borrados');
  const porPieza = new Map(); // una tarjeta por pieza: la última vez
  for (const h of vivos('historial')) {
    if (D.estatus.get(h.estatus_id)?.tipo !== c.tipo || String(h.creado_en || '') < desde) continue;
    if (!c.de.includes(equipo.get(h.creado_por)?.rol)) continue; // supervisora: lo que marcó una artesana; recepción: lo que aprobó la supervisora (o el administrador)
    const u = D.unidades.get(h.unidad_id);
    if (!u || u.borrado) continue;
    const prev = porPieza.get(u.id);
    if (!prev || String(h.creado_en) > String(prev.h.creado_en)) porPieza.set(u.id, { h, u });
  }
  const limpiar = new Date(Date.now() - 3 * 864e5).toISOString();
  return [...porPieza.values()].filter((a) => !borrados.has(a.h.id))
    .map((a) => ({ ...a, enterada: c.confirma === false ? !sigueEnAviso(a.u) : avisoEnterado(a.h) }))
    .filter((a) => !(a.enterada && !sigueEnAviso(a.u) && ultimoMovimiento(a.u.id, a.h) < limpiar)) // ya hecha hace 3 días: se quita sola
    .sort((a, b) => String(b.h.creado_en).localeCompare(String(a.h.creado_en)));
}
// Cuándo pasó lo último de la pieza después del aviso (aprobada, entregada…), para saber desde cuándo está hecha.
function ultimoMovimiento(unidadId, h) {
  let ultimo = String(h.creado_en || '');
  for (const x of vivos('historial')) if (x.unidad_id === unidadId && String(x.creado_en || '') > ultimo) ultimo = String(x.creado_en);
  return ultimo;
}
function avisosNuevos() {
  if (!confAvisos()) return 0;
  return avisosTerminadas().filter((a) => !a.enterada && sigueEnAviso(a.u)).length;
}
function pintarContadorAvisos() {
  const n = avisosNuevos();
  document.querySelectorAll('[data-ruta="notificaciones"]').forEach((a) => {
    let c = a.querySelector('.contador-avisos');
    if (!n) { c?.remove(); return; }
    if (!c) { c = document.createElement('b'); c.className = 'contador-avisos'; a.append(c); }
    c.textContent = n > 9 ? '9+' : String(n);
    c.setAttribute('aria-label', `${n} sin confirmar`);
  });
}
async function marcarAvisoEnterado(u) {
  const c = confAvisos();
  await guardar('historial', { id: crypto.randomUUID(), unidad_id: u.id, estatus_id: null, estatus_nombre: c.marca, fecha: hoyISO(),
    comentario: c.nota, borrado: false }, 'avance');
}
// Supervisora: aprobar la calidad = poner la pieza en «Lista para entregar» (el servidor le avisa a recepción).
function aprobarCalidad(u, alTerminar) {
  const lista = estatusOrdenados().find((e) => e.tipo === 'lista' && e.activo !== false);
  if (!lista) return aviso('No hay un estatus de tipo «Lista para entregar». Pídele al administrador que lo cree en Configuración.', 'roja');
  const m = abrirModal(`<h2>Aprobar calidad</h2>
    <p><b class="mono">${esc(u.folio || 'Sin folio')}</b> · ${vehiculo(u)}${u.asignado_a ? ` · de <b>${esc(nombrePersona(u.asignado_a))}</b>` : ''}</p>
    <p>Pasa a ${etiquetaEstatus(lista)} y <b>a recepción le llega el aviso</b> de que ya se puede entregar.</p>
    <label class="separa">Nota (opcional)<input id="ac-nota" placeholder="Ej. Costuras y color bien"></label>
    <div class="fila fin separa"><button type="button" class="boton" data-cancelar>Cancelar</button><button type="button" class="boton primario" id="ac-si">Sí, aprobar</button></div>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#ac-si', m).onclick = async () => {
    $('#ac-si', m).disabled = true;
    try {
      const nota = $('#ac-nota', m).value.trim();
      await registrarAvance(u, lista.id, hoyISO(), 'Calidad aprobada' + (nota ? ': ' + nota : ''));
      cerrarModal();
      aviso(navigator.onLine ? 'Calidad aprobada. Recepción recibe el aviso para entregarla.' : 'Guardado en el teléfono. A recepción le llega el aviso cuando haya internet.', 'ok');
      alTerminar?.();
    } catch (e) { aviso(e.message, 'roja'); $('#ac-si', m).disabled = false; }
  };
}
function vistaNotificaciones() {
  const c = confAvisos();
  const supervisora = yo.rol === 'supervisora';
  const fijados = leerSet('fijados');
  const avisos = avisosTerminadas();
  const hace = (iso) => {
    const min = Math.round((Date.now() - new Date(iso)) / 60000);
    return min < 1 ? 'hace un momento' : min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : fechaHora(iso);
  };
  const orden = [...avisos.filter((a) => fijados.has(a.h.id)), ...avisos.filter((a) => !fijados.has(a.h.id))];
  const sinConfirmar = avisos.filter((a) => !a.enterada && sigueEnAviso(a.u)).length;
  const estado = (u) => {
    const tipo = estatusDe(u)?.tipo;
    if (sigueEnAviso(u)) return supervisora ? '<span class="pastilla pend">Revisar calidad</span>' : '<span class="pastilla pend">Lista para entregar</span>';
    if (supervisora && ['lista', 'entregada'].includes(tipo)) return '<span class="pastilla si">✓ Calidad aprobada</span>';
    if (tipo === 'entregada') return '<span class="pastilla si">✓ Ya se entregó</span>';
    return `<span class="pastilla si">Ahora: ${esc(estatusDe(u)?.nombre || '')}</span>`;
  };
  const tarjeta = ({ h, u, enterada }) => {
    const pendiente = sigueEnAviso(u);
    const fijo = fijados.has(h.id);
    return `<li class="aviso-desliza" data-h="${h.id}">
      <div class="aviso-fondo"><span class="fondo-fijar">📌 ${fijo ? 'Soltar' : 'Fijar'}</span><span class="fondo-borrar">Borrar 🗑</span></div>
      <div class="aviso-item ${enterada ? '' : 'nuevo'} ${pendiente ? '' : 'hecho'} ${fijo ? 'fijo' : ''}" data-id="${u.id}" tabindex="0" role="link">
        <div>${fijo ? '<span class="chica fijo-txt">📌 Fijada</span> ' : ''}<b>${esc(nombrePersona(h.creado_por) || (supervisora ? 'Una artesana' : 'La supervisora'))}</b> ${c.verbo} <b class="mono">${esc(u.folio || '—')}</b> · ${vehiculo(u)}
          ${u.trabajo ? `<div class="tenue chica">${esc(String(u.trabajo).slice(0, 80))}</div>` : ''}
          ${!supervisora && u.fecha_promesa ? `<div class="chica">Entrega prometida: <b>${fFecha(u.fecha_promesa)}</b></div>` : ''}
          ${h.comentario ? `<div class="chica">“${esc(String(h.comentario).slice(0, 120))}”</div>` : ''}</div>
        <div class="aviso-lado"><span class="tenue chica">${hace(h.creado_en)}</span>
          ${estado(u)}
          ${supervisora ? (pendiente ? '<button type="button" class="boton chico primario" data-aprobar>Aprobar calidad</button>' : '')
            : enterada ? '<span class="pastilla si">✓ Enterada</span>' : '<button type="button" class="boton chico primario" data-enterada>Estoy enterada</button>'}
          <span class="aviso-acciones"><button type="button" class="boton chico" data-fijar>${fijo ? 'Soltar' : 'Fijar'}</button>${enterada ? '<button type="button" class="boton chico peligro" data-borrar>Borrar</button>' : ''}</span></div>
      </div></li>`;
  };
  app.innerHTML = `<div id="notificaciones"><h1>Notificaciones <span class="tenue">(${sinConfirmar} sin confirmar)</span></h1>
    <p class="tenue">${c.intro} Toca la tarjeta para abrir la pieza (últimos 30 días).
Lo ya hecho se quita solo a los 3 días.
    <span class="solo-tactil">Si quieres, desliza a la <b>izquierda</b> para borrarla (ya hecha) o a la <b>derecha</b> para fijarla arriba.</span></p>
    ${orden.length ? `<ul class="lista-avisos">${orden.map(tarjeta).join('')}</ul>` : `<div class="panel vacio separa">${c.vacio}</div>`}</div>`;

  const porH = new Map(avisos.map((a) => [a.h.id, a]));
  const fijar = (hid) => {
    const s = leerSet('fijados');
    if (s.has(hid)) { s.delete(hid); aviso('Ya no está fijada.'); } else { s.add(hid); aviso('Fijada arriba.', 'ok'); }
    guardarSet('fijados', s); vistaNotificaciones();
  };
  const borrar = (hid) => {
    const a = porH.get(hid);
    if (a && !a.enterada) { aviso(supervisora ? 'Primero aprueba la calidad de esta pieza.' : 'Primero toca «Estoy enterada» para aceptarla.', 'roja'); return false; }
    const s = leerSet('borrados'); s.add(hid); guardarSet('borrados', s);
    const f = leerSet('fijados'); f.delete(hid); guardarSet('fijados', f);
    aviso('Notificación borrada. La pieza y su historial no cambian.', 'ok');
    vistaNotificaciones(); return true;
  };
  const caja = $('#notificaciones');
  caja.addEventListener('click', async (e) => {
    const li = e.target.closest('li[data-h]');
    if (!li || li.dataset.deslizo) { if (li) delete li.dataset.deslizo; return; }
    const a = porH.get(li.dataset.h);
    if (e.target.closest('[data-enterada]')) {
      e.target.disabled = true;
      try { await marcarAvisoEnterado(a.u); aviso('Listo: quedó anotado que estás enterada.', 'ok'); } catch (err) { aviso(err.message, 'roja'); }
      return vistaNotificaciones();
    }
    if (e.target.closest('[data-aprobar]')) return aprobarCalidad(a.u, vistaNotificaciones);
    if (e.target.closest('[data-fijar]')) return fijar(li.dataset.h);
    if (e.target.closest('[data-borrar]')) return borrar(li.dataset.h);
    location.hash = `#/pieza/${a.u.id}`;
  });
  caja.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.aviso-item')) location.hash = `#/pieza/${e.target.dataset.id}`; });

  // Deslizar con el dedo (o arrastrar con el ratón): izquierda = borrar, derecha = fijar.
  caja.querySelectorAll('li[data-h]').forEach((li) => {
    const carta = li.querySelector('.aviso-item');
    let x0 = null, y0 = 0, dx = 0, horizontal = null;
    li.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; horizontal = null;
    });
    li.addEventListener('pointermove', (e) => {
      if (x0 == null) return;
      dx = e.clientX - x0;
      if (horizontal == null && (Math.abs(dx) > 8 || Math.abs(e.clientY - y0) > 8)) {
        horizontal = Math.abs(dx) > Math.abs(e.clientY - y0);
        if (horizontal) { try { li.setPointerCapture(e.pointerId); } catch { /* nada */ } }
        else { x0 = null; return; }
      }
      if (!horizontal) return;
      carta.style.transition = 'none';
      carta.style.transform = `translateX(${dx}px)`;
      li.classList.toggle('a-izquierda', dx < 0);
    });
    const volver = () => { carta.getAnimations().forEach((a) => a.cancel()); carta.style.transition = 'none'; carta.style.transform = ''; li.classList.remove('a-izquierda'); };
    const soltar = () => {
      if (x0 == null) return;
      x0 = null;
      carta.style.transition = '';
      const limite = Math.min(110, li.offsetWidth * 0.3);
      if (horizontal && Math.abs(dx) > 8) li.dataset.deslizo = '1'; // que no cuente como toque
      if (horizontal && dx <= -limite) {
        carta.style.transform = 'translateX(-110%)';
        setTimeout(() => { if (!borrar(li.dataset.h)) volver(); }, 180);
      } else if (horizontal && dx >= limite) {
        volver();
        fijar(li.dataset.h);
      } else volver();
    };
    li.addEventListener('pointerup', soltar);
    li.addEventListener('pointercancel', () => { volver(); x0 = null; });
  });
  pintarContadorAvisos();
  return vistaNotificaciones;
}

// ================= LISTA DE PIEZAS =================
// "Por terminar": recibidas que la artesana todavía no acaba (las terminadas tienen su propio apartado).
const porTerminar = (u) => enTaller(u) && !['bunker', 'lista'].includes(estatusDe(u)?.tipo);
function celdaCambio(u) {
  const h = ultimoCambio(u);
  if (!h) return '<span class="tenue">—</span>';
  const quien = quienHistorial(h);
  return `<div class="cambio"><b>${esc(tituloHistorial(h))}</b> <span class="tenue chica">${fFecha(h.fecha)}${quien ? ' · ' + esc(quien) : ''}</span>
    ${h.comentario ? `<div class="tenue chica">${esc(String(h.comentario).slice(0, 70))}</div>` : ''}</div>`;
}
function vistaPiezas() {
  const p = new URLSearchParams(location.hash.split('?')[1] || '');
  const artesana = yo.rol === 'editor';
  const dinero = puede('dinero');
  const cliente = puede('cliente');
  app.innerHTML = `<div class="entre"><h1>Piezas</h1>${dinero ? '<button class="boton chico" data-excel>Descargar Excel</button>' : ''}</div>
    <div class="barra-filtros">
      <input type="search" id="u-buscar" placeholder="Buscar folio, marca, trabajo${artesana ? '' : ', cliente, teléfono'}…" value="${esc(p.get('q') || '')}">
      ${artesana ? '' : `<select id="u-artesana"><option value="">Todas las artesanas</option><option value="-">Sin asignar</option>${opcionesArtesanas().replace('<option value="">— Sin asignar —</option>', '')}</select>`}
      <select id="u-estado"><option value="proceso">Por terminar</option><option value="terminadas">Terminadas (sin entregar)</option><option value="entregadas">Entregadas</option><option value="archivadas">Archivadas</option><option value="todas">Todas</option></select>
    </div><p class="conteo" id="u-conteo"></p><div class="tabla-caja"><table class="responsiva tabla-lista"><thead><tr>
      <th>Folio</th><th>Pieza</th>${cliente ? '<th>Cliente</th>' : ''}<th>Trabajo</th>${artesana ? '' : '<th>Artesana</th>'}<th>Recibida</th><th>Entrega</th><th>Estatus</th><th>Último cambio</th>${dinero ? '<th>Cobro</th>' : ''}</tr></thead><tbody id="u-filas"></tbody></table></div>`;
  const pintar = () => {
    const q = $('#u-buscar').value.trim().toLowerCase();
    const a = $('#u-artesana')?.value || '';
    const est = $('#u-estado').value;
    const l = vivos('unidades').filter(esMiaArtesana)
      .filter((u) => est === 'todas' || (est === 'archivadas' ? u.archivada : !u.archivada && (est === 'proceso' ? porTerminar(u) : est === 'terminadas' ? enTerminadas(u) || enListas(u) : estatusDe(u)?.tipo === 'entregada')))
      .filter((u) => !a || (a === '-' ? !u.asignado_a : u.asignado_a === a))
      .filter((u) => coincide(u, q))
      .sort((x, y) => String(y.fecha_ingreso || '').localeCompare(String(x.fecha_ingreso || '')) || String(y.folio || '').localeCompare(String(x.folio || '')));
    $('#u-conteo').textContent = `${l.length} pieza${l.length === 1 ? '' : 's'}${l.length > 300 ? ' (se muestran 300; usa la búsqueda)' : ''}`;
    const cols = 7 + (dinero ? 1 : 0) + (cliente ? 1 : 0) + (artesana ? 0 : 1);
    $('#u-filas').innerHTML = l.slice(0, 300).map((u) => `<tr class="clic" data-id="${u.id}"><td class="mono folio-l" data-t="Folio">${esc(u.folio || '—')}</td><td class="principal" data-t="Pieza">${vehiculo(u)}</td>
      ${cliente ? `<td data-t="Cliente">${esc(D.cobros.get(u.id)?.cliente || '')}</td>` : ''}<td data-t="Trabajo">${esc((u.trabajo || '').slice(0, 60))}</td>
      ${artesana ? '' : `<td data-t="Artesana">${u.asignado_a ? esc(nombrePersona(u.asignado_a)) : '<span class="tenue">Sin asignar</span>'}${u.asignado_antes && u.asignado_antes !== u.asignado_a ? `<div class="tenue chica">antes: ${esc(nombrePersona(u.asignado_antes))}</div>` : ''}</td>`}<td data-t="Recibida">${fFecha(u.fecha_ingreso)}</td><td data-t="Entrega">${fFecha(u.fecha_entrega || u.fecha_promesa)} ${pildoraEntrega(u)}</td>
      <td data-t="Estatus">${etiquetaEstatus(estatusDe(u))}</td><td data-t="Último cambio">${celdaCambio(u)}</td>${dinero ? `<td data-t="Cobro">${estadoCobro(D.cobros.get(u.id))}</td>` : ''}</tr>`).join('')
      || `<tr><td colspan="${cols}" class="tenue">Sin resultados.</td></tr>`;
  };
  $('#u-filas').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = `#/pieza/${tr.dataset.id}`; });
  $('#u-buscar').addEventListener('input', pintar);
  $('#u-artesana')?.addEventListener('change', pintar);
  $('#u-estado').addEventListener('change', pintar);
  pintar();
  return pintar;
}

// ================= POR COBRAR =================
function piezasConSaldo() {
  return vivos('cobros').filter((c) => saldoDe(c) > 0).map((cb) => ({ cb, u: D.unidades.get(cb.unidad_id) })).filter((x) => x.u && !x.u.borrado)
    .sort((a, b) => (estatusDe(b.u)?.tipo === 'lista') - (estatusDe(a.u)?.tipo === 'lista') || String(a.u.fecha_promesa || '9').localeCompare(String(b.u.fecha_promesa || '9')));
}
function vistaCobros() {
  const filas = piezasConSaldo();
  const total = filas.reduce((s, x) => s + saldoDe(x.cb), 0);
  const listas = filas.filter((x) => ['lista', 'entregada'].includes(estatusDe(x.u)?.tipo));
  const totalListas = listas.reduce((s, x) => s + saldoDe(x.cb), 0);
  const mes = hoyISO().slice(0, 7);
  const anticiposMes = vivos('cobros').filter((c) => String(c.fecha_anticipo || '').startsWith(mes)).reduce((s, c) => s + Number(c.anticipo || 0), 0);
  app.innerHTML = `<div class="entre"><h1>Por cobrar</h1><button class="boton chico" data-excel>Descargar Excel</button></div>
    <div class="tarjetas separa">
      <div class="tarjeta"><div class="cifra">${fDinero(total)}</div><div class="etiqueta">Saldo por cobrar (${filas.length})</div></div>
      <div class="tarjeta"><div class="cifra">${fDinero(totalListas)}</div><div class="etiqueta">De piezas ya listas (${listas.length})</div></div>
      <div class="tarjeta"><div class="cifra">${fDinero(anticiposMes)}</div><div class="etiqueta">Anticipos de este mes</div></div>
    </div>
    <div class="tabla-caja separa"><table><thead><tr><th>Folio</th><th>Cliente</th><th>Pieza</th><th>Estatus</th><th class="derecha">Precio</th><th class="derecha">Anticipo</th><th class="derecha">Saldo</th><th></th></tr></thead><tbody>
    ${filas.map(({ u, cb }) => `<tr class="clic" data-id="${u.id}"><td class="mono">${esc(u.folio || '')}</td><td>${esc(cb.cliente || '')}<div class="tenue chica">${esc(cb.telefono || '')}</div></td>
      <td>${vehiculo(u)}</td><td>${etiquetaEstatus(estatusDe(u))} ${pildoraEntrega(u)}</td><td class="derecha">${fDinero(cb.precio)}</td><td class="derecha">${fDinero(cb.anticipo)}</td>
      <td class="derecha"><b>${fDinero(saldoDe(cb))}</b></td><td>${puede('cobrar') ? `<button class="boton chico" data-liquidar="${u.id}">Liquidar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="tenue">No hay saldos pendientes.</td></tr>'}
    </tbody></table></div>`;
  app.querySelector('tbody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-liquidar]');
    if (b) { e.stopPropagation(); return liquidar(D.unidades.get(b.dataset.liquidar), vistaCobros); }
    const tr = e.target.closest('tr[data-id]');
    if (tr) location.hash = `#/pieza/${tr.dataset.id}`;
  });
  return vistaCobros;
}

// ================= ENTREGADAS Y COBRADO POR MES =================
// "Entregadas" = piezas con fecha de entrega en ese mes. "Cobrado" = dinero que entró ese mes:
// anticipos (por su fecha de anticipo) + saldos liquidados (por su fecha de liquidación; el saldo es precio − anticipo).
// nombreMes y moverMes vienen de compras.js (se carga antes).
const tituloMes = (m) => { const t = nombreMes(m); return t[0].toUpperCase() + t.slice(1); };
const mesDe = (f) => String(f || '').slice(0, 7);
const saldoLiquidado = (c) => Math.max(0, Number(c.precio || 0) - Number(c.anticipo || 0));
function entregadasDelMes(m) {
  return vivos('unidades').filter((u) => u.fecha_entrega && mesDe(u.fecha_entrega) === m)
    .sort((a, b) => String(a.fecha_entrega).localeCompare(String(b.fecha_entrega)) || String(a.folio || '').localeCompare(String(b.folio || '')))
    .map((u) => ({ u, cb: D.cobros.get(u.id) || {} }));
}
// Cada pago que entró en el mes (para ver de dónde sale la suma).
function pagosDelMes(m) {
  const l = [];
  for (const c of vivos('cobros')) {
    const u = D.unidades.get(c.unidad_id);
    if (!u || u.borrado) continue;
    if (Number(c.anticipo) > 0 && mesDe(c.fecha_anticipo) === m) l.push({ fecha: c.fecha_anticipo, u, c, concepto: 'Anticipo', monto: Number(c.anticipo) });
    if (c.liquidado && mesDe(c.fecha_liquidado) === m && saldoLiquidado(c) > 0) l.push({ fecha: c.fecha_liquidado, u, c, concepto: 'Liquidación', monto: saldoLiquidado(c) });
  }
  return l.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}
function resumenMes(m) {
  const ent = entregadasDelMes(m);
  const pagos = pagosDelMes(m);
  const suma = (l, f) => l.reduce((s, x) => s + f(x), 0);
  const pendiente = ent.filter((x) => saldoDe(x.cb) > 0);
  return {
    mes: m, ent, pagos, pendiente,
    piezas: ent.length,
    valor: suma(ent, (x) => Number(x.cb.precio || 0)),
    anticipos: suma(pagos.filter((p) => p.concepto === 'Anticipo'), (p) => p.monto),
    liquidaciones: suma(pagos.filter((p) => p.concepto === 'Liquidación'), (p) => p.monto),
    cobrado: suma(pagos, (p) => p.monto),
    debe: suma(pendiente, (x) => saldoDe(x.cb)),
  };
}
// Meses con movimiento (entregas o pagos), del más reciente al más viejo; siempre incluye el mes actual.
function mesesConDatos() {
  const s = new Set([hoyISO().slice(0, 7)]);
  for (const u of vivos('unidades')) if (u.fecha_entrega) s.add(mesDe(u.fecha_entrega));
  for (const c of vivos('cobros')) { if (Number(c.anticipo) > 0 && c.fecha_anticipo) s.add(mesDe(c.fecha_anticipo)); if (c.liquidado && c.fecha_liquidado) s.add(mesDe(c.fecha_liquidado)); }
  return [...s].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
}

let mesEntregadas = null;
function vistaEntregadas() {
  const p = new URLSearchParams(location.hash.split('?')[1] || '');
  const actual = hoyISO().slice(0, 7);
  const m = /^\d{4}-\d{2}$/.test(p.get('mes') || '') ? p.get('mes') : mesEntregadas || actual;
  mesEntregadas = m;
  const r = resumenMes(m);
  const meses = mesesConDatos().map(resumenMes);
  const ir = (mes) => { mesEntregadas = mes; location.hash = `#/entregadas?mes=${mes}`; };
  const mesTxt = esc(tituloMes(m).toLowerCase());
  app.innerHTML = `<div id="entregadas"><div class="entre"><h1>Entregadas y cobrado</h1>
      <button class="boton chico" data-excel="entregadas" data-mes="${m}">Descargar Excel</button></div>
    <div class="fila separa selector-mes">
      <button class="boton chico" data-mes-ir="${moverMes(m, -1)}" aria-label="Mes anterior">‹</button>
      <input type="month" id="e-mes" value="${m}" max="${actual}">
      <button class="boton chico" data-mes-ir="${moverMes(m, 1)}" aria-label="Mes siguiente" ${m >= actual ? 'disabled' : ''}>›</button>
      <b class="mes-titulo">${esc(tituloMes(m))}</b>
    </div>
    <div class="tarjetas separa">
      <div class="tarjeta"><div class="cifra">${r.piezas}</div><div class="etiqueta">Piezas entregadas</div></div>
      <div class="tarjeta"><div class="cifra dinero">${fDinero(r.valor)}</div><div class="etiqueta">Valor de lo entregado</div></div>
      <div class="tarjeta"><div class="cifra dinero">${fDinero(r.cobrado)}</div><div class="etiqueta">Cobrado en el mes</div>
        <div class="tenue chica">Anticipos ${fDinero(r.anticipos)} · Liquidaciones ${fDinero(r.liquidaciones)}</div></div>
      <div class="tarjeta"><div class="cifra dinero">${fDinero(r.debe)}</div><div class="etiqueta">Entregadas que aún deben (${r.pendiente.length})</div></div>
    </div>
    <h2 class="separa">Piezas entregadas en ${mesTxt}</h2>
    <div class="tabla-caja"><table><thead><tr><th>Entregada</th><th>Folio</th><th>Pieza</th><th>Cliente</th><th>Artesana</th>
      <th class="derecha">Precio</th><th class="derecha">Anticipo</th><th class="derecha">Saldo</th></tr></thead><tbody>
      ${r.ent.map(({ u, cb }) => `<tr class="clic" data-id="${u.id}"><td>${fFecha(u.fecha_entrega)}</td><td class="mono">${esc(u.folio || '—')}</td><td>${vehiculo(u)}</td>
        <td>${esc(cb.cliente || '')}<div class="tenue chica">${esc(cb.telefono || '')}</div></td><td>${esc(nombrePersona(u.asignado_a))}</td>
        <td class="derecha">${fDinero(cb.precio)}</td><td class="derecha">${fDinero(cb.anticipo)}</td>
        <td class="derecha">${saldoDe(cb) > 0 ? `<b class="texto-rojo">${fDinero(saldoDe(cb))}</b>` : '<span class="tenue">Pagado</span>'}</td></tr>`).join('')
        || '<tr><td colspan="8" class="tenue">No se entregó ninguna pieza este mes.</td></tr>'}
      ${r.ent.length ? `<tr class="total"><td colspan="5"><b>Total (${r.piezas})</b></td><td class="derecha"><b>${fDinero(r.valor)}</b></td><td></td>
        <td class="derecha"><b>${fDinero(r.debe)}</b></td></tr>` : ''}
    </tbody></table></div>
    <h2 class="separa">Pagos recibidos en ${mesTxt}</h2>
    <div class="tabla-caja"><table><thead><tr><th>Fecha</th><th>Folio</th><th>Cliente</th><th>Concepto</th><th>Forma de pago</th><th class="derecha">Monto</th></tr></thead><tbody>
      ${r.pagos.map((x) => `<tr class="clic" data-id="${x.u.id}"><td>${fFecha(x.fecha)}</td><td class="mono">${esc(x.u.folio || '—')}</td><td>${esc(x.c.cliente || '')}</td>
        <td>${x.concepto}</td><td>${x.concepto === 'Anticipo' ? esc(x.c.forma_pago || '') : ''}</td><td class="derecha">${fDinero(x.monto)}</td></tr>`).join('')
        || '<tr><td colspan="6" class="tenue">No entró dinero este mes.</td></tr>'}
      ${r.pagos.length ? `<tr class="total"><td colspan="5"><b>Total cobrado</b></td><td class="derecha"><b>${fDinero(r.cobrado)}</b></td></tr>` : ''}
    </tbody></table></div>
    <h2 class="separa">Resumen por mes</h2>
    <div class="tabla-caja"><table><thead><tr><th>Mes</th><th class="derecha">Entregadas</th><th class="derecha">Valor entregado</th>
      <th class="derecha">Anticipos</th><th class="derecha">Liquidaciones</th><th class="derecha">Total cobrado</th></tr></thead><tbody>
      ${meses.map((x) => `<tr class="clic${x.mes === m ? ' elegido' : ''}" data-mes-ir="${x.mes}"><td>${esc(tituloMes(x.mes))}</td><td class="derecha">${x.piezas}</td>
        <td class="derecha">${fDinero(x.valor)}</td><td class="derecha">${fDinero(x.anticipos)}</td><td class="derecha">${fDinero(x.liquidaciones)}</td>
        <td class="derecha"><b>${fDinero(x.cobrado)}</b></td></tr>`).join('')}
    </tbody></table></div>
    <p class="tenue chica separa">"Cobrado" suma los anticipos por la fecha en que se recibieron y los saldos por la fecha en que se liquidaron.</p></div>`;
  const caja = $('#entregadas');
  $('#e-mes', caja).addEventListener('change', (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) ir(e.target.value); });
  caja.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mes-ir]');
    if (b && !b.disabled) return ir(b.dataset.mesIr);
    const tr = e.target.closest('tr[data-id]');
    if (tr) location.hash = `#/pieza/${tr.dataset.id}`;
  });
  return vistaEntregadas;
}

// ================= EXCEL =================
const encX = (titulos) => titulos.map((t) => ({ v: t, s: 'encabezado' }));
const dinX = (v) => ({ v: v === '' || v == null ? null : Number(v), s: 'dinero' });
const fecX = (v) => ({ v: v || null, s: 'fecha' });
const filtroX = (n, filas) => `A1:${letraCol(n - 1)}${Math.max(1, filas)}`;
function hojasDelTaller() {
  const piezas = vivos('unidades').sort((a, b) => String(b.fecha_ingreso || '').localeCompare(String(a.fecha_ingreso || '')));
  const tP = ['Folio', 'Tipo', 'Marca', 'Modelo', 'Color', 'Material', 'No. de serie', 'Trabajo', 'Artesana', 'Cliente', 'Teléfono', 'Recibida', 'Entrega prometida',
    'Estatus', 'Entregada', 'Archivada', 'Precio', 'Anticipo', 'Saldo', 'Liquidado'];
  const filasP = piezas.map((u) => {
    const c = D.cobros.get(u.id) || {};
    return [u.folio, u.tipo, u.marca, u.modelo, u.color, u.material, u.vin, u.trabajo, nombrePersona(u.asignado_a), c.cliente, c.telefono,
      fecX(u.fecha_ingreso), fecX(u.fecha_promesa), estatusDe(u)?.nombre || '', fecX(u.fecha_entrega), u.archivada ? 'Sí' : '',
      dinX(c.precio), dinX(c.anticipo), c.precio ? dinX(saldoDe(c)) : '', c.liquidado ? 'Sí' : ''];
  });
  const conSaldo = piezasConSaldo();
  const tC = ['Folio', 'Cliente', 'Teléfono', 'Pieza', 'Estatus', 'Entrega prometida', 'Precio', 'Anticipo', 'Saldo'];
  const filasC = conSaldo.map(({ u, cb }) => [u.folio, cb.cliente, cb.telefono, [u.tipo, u.marca, u.modelo, u.color].filter(Boolean).join(' '), estatusDe(u)?.nombre || '',
    fecX(u.fecha_promesa), dinX(cb.precio), dinX(cb.anticipo), dinX(saldoDe(cb))]);
  const totalC = conSaldo.reduce((s, x) => s + saldoDe(x.cb), 0);
  const tickets = vivos('tickets').sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  const tT = ['Fecha', 'Proveedor', 'Folio', 'Categoría', 'Descripción', 'Pieza', 'Forma de pago', 'Con factura', 'Total', 'Notas'];
  const filasT = tickets.map((t) => { const u = D.unidades.get(t.unidad_id); return [fecX(t.fecha), t.proveedor, t.folio, t.categoria, t.descripcion,
    u ? [u.folio, u.marca, u.modelo].filter(Boolean).join(' · ') : '', t.forma_pago, t.con_factura ? 'Sí' : '', dinX(t.total), t.notas]; });
  return [
    { nombre: 'Piezas', anchos: [8, 10, 14, 14, 10, 12, 14, 36, 16, 22, 13, 11, 11, 18, 11, 9, 12, 12, 12, 9],
      filas: [encX(tP), ...filasP], congelar: 1, filtro: filtroX(tP.length, filasP.length + 1) },
    { nombre: 'Por cobrar', anchos: [8, 22, 13, 30, 18, 12, 12, 12, 12],
      filas: [encX(tC), ...filasC, [], ['', '', '', '', '', '', '', { v: 'Total', s: 'negrita' }, { v: totalC, s: 'dineroNegrita' }]], congelar: 1, filtro: filtroX(tC.length, filasC.length + 1) },
    { nombre: 'Compras', anchos: [12, 22, 10, 16, 36, 16, 14, 10, 13, 30], filas: [encX(tT), ...filasT], congelar: 1, filtro: filtroX(tT.length, filasT.length + 1) },
  ];
}

// ================= NOTA DE RECEPCIÓN (PDF) =================
// Se dibuja en un canvas (tamaño carta, crece si el texto es largo) y se convierte a PDF de una página.
function dibujarNota(g, n, img) {
  const X = 12, ANCHO = 191.9;
  const px = (v) => v * 0.2646;
  const fuente = (v, b = false) => `${b ? '700 ' : ''}${px(v)}px Jost, Arial, Helvetica, sans-serif`;
  const texto = (t, x, y, { s = 11, b = false, color = '#111', al = 'left' } = {}) => { g.font = fuente(s, b); g.fillStyle = color; g.textAlign = al; g.textBaseline = 'middle'; g.fillText(String(t ?? ''), x, y); };
  const lineas = (t, w, s, b = false) => {
    g.font = fuente(s, b);
    const out = [];
    for (const parrafo of String(t ?? '').split(/\r?\n/)) {
      let l = '';
      for (const p of parrafo.split(/\s+/)) { const prueba = l ? l + ' ' + p : p; if (g.measureText(prueba).width > w && l) { out.push(l); l = p; } else l = prueba; }
      out.push(l);
    }
    return out;
  };
  const parrafo = (t, x, y, w, s = 10.5, alto = 4.6, opc = {}) => { const ls = lineas(t, w, s, opc.b); ls.forEach((l, i) => texto(l, x, y + i * alto, { s, ...opc })); return y + ls.length * alto; };
  const titulo = (t, y) => { g.fillStyle = '#3a3a3a'; g.fillRect(X, y, ANCHO, 6.5); texto(t, X + 2.5, y + 3.3, { s: 10.5, b: true, color: '#fff' }); return y + 10; };
  const par = (et, v, x, y, w) => { texto(et, x, y, { s: 9, color: '#555' }); return parrafo(v || '—', x, y + 4.4, w, 11, 4.8, { b: true }); };

  // Encabezado
  let y = 12;
  let xNombre = X;
  if (img.logo) {
    const k = Math.min(42 / img.logo.width, 22 / img.logo.height);
    g.drawImage(img.logo, X, y, img.logo.width * k, img.logo.height * k);
    xNombre = X + img.logo.width * k + 5;
  }
  texto(n.negocio, xNombre, y + 4, { s: 16, b: true });
  let yd = y + 10;
  for (const l of [...String(n.direccion || '').split(/\r?\n/), n.telefono ? 'Tel. ' + n.telefono : ''].filter(Boolean).slice(0, 4)) { texto(l, xNombre, yd, { s: 9.5, color: '#444' }); yd += 4.2; }
  texto('NOTA DE RECEPCIÓN', X + ANCHO, y + 3, { s: 13, b: true, al: 'right' });
  texto(`Folio ${n.folio}`, X + ANCHO, y + 11, { s: 18, b: true, al: 'right', color: '#151515' });
  texto(`Fecha: ${n.fecha}`, X + ANCHO, y + 18, { s: 10, al: 'right' });
  y = Math.max(y + 26, yd + 3);

  // Cliente
  y = titulo('CLIENTE', y);
  const w3 = (ANCHO - 8) / 3;
  y = Math.max(par('Nombre', n.cliente, X + 2, y, w3), par('Teléfono', n.tel, X + 2 + w3 + 4, y, w3), par('Correo', n.correo, X + 2 + 2 * (w3 + 4), y, w3)) + 3;

  // Pieza
  y = titulo('PIEZA', y);
  y = Math.max(par('Pieza', n.pieza, X + 2, y, w3), par('Material', n.material, X + 2 + w3 + 4, y, w3), par('No. de serie / código', n.serie, X + 2 + 2 * (w3 + 4), y, w3)) + 2;
  y = par('Trabajo a realizar', n.trabajo, X + 2, y, ANCHO - 4) + 2;
  y = par('Cómo se recibe', n.estado, X + 2, y, ANCHO - 4) + 3;

  // Fotos de cómo llega
  if (img.fotos.length) {
    const lado = 40, sep = (ANCHO - lado * 4) / 3;
    img.fotos.slice(0, 4).forEach((f, i) => {
      const k = Math.max(lado / f.width, lado / f.height); // recorte cuadrado al centro
      const sw = lado / k, sh = lado / k;
      g.drawImage(f, (f.width - sw) / 2, (f.height - sh) / 2, sw, sh, X + i * (lado + sep), y, lado, lado);
      g.strokeStyle = '#999'; g.lineWidth = 0.2; g.strokeRect(X + i * (lado + sep), y, lado, lado);
    });
    y += lado + 5;
  }

  // Entrega y cobro
  y = titulo('ENTREGA Y PAGO', y);
  const w4 = (ANCHO - 12) / 4;
  const cajas = [['Entrega estimada', n.entrega], ['Precio', n.precio], ['Anticipo', n.anticipo], ['Saldo al entregar', n.saldo]];
  cajas.forEach(([et, v], i) => {
    const x = X + i * (w4 + 4);
    g.strokeStyle = '#333'; g.lineWidth = 0.3; g.strokeRect(x, y, w4, 14);
    texto(et, x + w4 / 2, y + 4, { s: 9, color: '#555', al: 'center' });
    texto(v || '—', x + w4 / 2, y + 10, { s: i === 3 ? 14 : 12.5, b: true, al: 'center' });
  });
  y += 20;

  // Condiciones
  if (n.condiciones) {
    texto('Condiciones', X, y, { s: 9.5, b: true });
    y = parrafo(n.condiciones, X, y + 4.5, ANCHO, 9, 3.9, { color: '#333' }) + 4;
  }

  // Firmas
  y += 16;
  g.strokeStyle = '#111'; g.lineWidth = 0.3;
  for (const [i, t] of ['Firma del cliente', 'Recibió'].entries()) {
    const x = X + 10 + i * (ANCHO / 2);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + ANCHO / 2 - 20, y); g.stroke();
    texto(t, x + (ANCHO / 2 - 20) / 2, y + 4, { s: 9.5, al: 'center' });
  }
  return y + 8;
}

async function crearPdfNota(u) {
  const cb = D.cobros.get(u.id) || {};
  const fotos = [];
  for (const f of fotosDeEtapa(u.id, 'ingreso').slice(0, 4)) { // la nota muestra cómo llegó
    const url = await urlFoto(f.id);
    const i = url && (await cargarImagen(url));
    if (i) fotos.push(i);
  }
  const img = { logo: cfg('logo') ? await cargarImagen(cfg('logo')) : null, fotos };
  // La nota usa la letra de la app (Jost); se espera a que esté lista para que no salga con otra.
  try { await Promise.all([document.fonts.load('400 16px Jost'), document.fonts.load('700 16px Jost')]); } catch { /* sin Jost usa Arial */ }
  const precio = Number(cb.precio) > 0;
  const n = {
    negocio: cfg('nombre_taller') || '', direccion: cfg('direccion_taller'), telefono: cfg('telefono_taller'),
    folio: u.folio, fecha: fFecha(u.fecha_ingreso), cliente: cb.cliente, tel: cb.telefono, correo: cb.correo,
    pieza: [u.tipo, u.marca, u.modelo, u.color].filter(Boolean).join(' '), material: u.material, serie: u.vin, trabajo: u.trabajo, estado: u.notas,
    entrega: fFecha(u.fecha_promesa), precio: precio ? fDinero(cb.precio) : '', anticipo: Number(cb.anticipo) > 0 ? fDinero(cb.anticipo) : '',
    saldo: precio ? fDinero(Math.max(0, Number(cb.precio) - Number(cb.anticipo || 0))) : '', condiciones: cfg('condiciones_recepcion'),
  };
  const ANCHO = 215.9, CARTA = 279.4, K = 150 / 25.4;
  const medir = document.createElement('canvas').getContext('2d');
  const alto = Math.max(CARTA, dibujarNota(medir, n, img) + 8);
  const c = document.createElement('canvas');
  c.width = Math.round(ANCHO * K); c.height = Math.round(alto * K);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.scale(K, K);
  dibujarNota(g, n, img);
  return pdfDeCanvas(c, ANCHO, alto);
}

async function notaRecepcion(id) {
  let u = D.unidades.get(id);
  if (!u) return;
  if (!u.folio && navigator.onLine) {
    // Se sube ya para que el servidor le dé folio.
    aviso('Asignando folio…');
    for (let i = 0; i < 2 && !D.unidades.get(id)?.folio; i++) await sincronizar();
    u = D.unidades.get(id) || u;
    document.querySelectorAll('.alerta.flotante').forEach((x) => x.remove());
  }
  if (!u.folio) return aviso('Guardada en el teléfono. La nota sale cuando haya internet y el servidor le dé folio.', 'roja');
  const cliente = D.cobros.get(id)?.cliente || '';
  const nombre = `Nota ${u.folio} ${cliente}`.replace(/[\\/:*?"<>|]+/g, '').trim() + '.pdf';
  aviso('Preparando la nota…');
  let blob;
  try { blob = await crearPdfNota(u); } catch (e) { return aviso('No se pudo crear el PDF: ' + e.message, 'roja'); }
  document.querySelectorAll('.alerta.flotante').forEach((x) => x.remove());
  const archivo = new File([blob], nombre, { type: 'application/pdf' });
  const texto = `Nota de recepción ${u.folio} — ${cfg('nombre_taller') || ''}`;
  const url = URL.createObjectURL(blob);
  const puedeCompartir = !!navigator.canShare?.({ files: [archivo] });
  const m = abrirModal(`<h2>Nota de recepción ${esc(u.folio)}</h2>
    <p class="tenue">${esc(cliente)} · ${vehiculo(u)}</p>
    <div class="fila separa">
      ${puedeCompartir ? '<button class="boton verde grande" id="pdf-compartir">Enviar por WhatsApp…</button>' : ''}
      <a class="boton grande" href="${url}" download="${esc(nombre)}">Descargar PDF</a>
      <a class="boton" href="${url}" target="_blank" rel="noopener">Ver</a>
    </div>
    ${puedeCompartir ? '' : '<p class="tenue chica separa">Para mandarla directo por WhatsApp abre la app desde el celular.</p>'}`);
  $('#pdf-compartir', m)?.addEventListener('click', async () => {
    try { await navigator.share({ files: [archivo], text: texto }); cerrarModal(); } catch (e) { if (e.name !== 'AbortError') aviso('No se pudo compartir: ' + e.message, 'roja'); }
  });
  m.addEventListener('close', () => setTimeout(() => URL.revokeObjectURL(url), 60_000), { once: true });
}

// Excel del reporte "Entregadas y cobrado": el mes elegido (piezas y pagos) más el resumen de todos los meses.
function hojasEntregadas(m) {
  const r = resumenMes(m);
  const tE = ['Entregada', 'Folio', 'Tipo', 'Marca', 'Modelo', 'Trabajo', 'Cliente', 'Teléfono', 'Artesana', 'Precio', 'Anticipo', 'Saldo', 'Liquidado'];
  const filasE = r.ent.map(({ u, cb }) => [fecX(u.fecha_entrega), u.folio, u.tipo, u.marca, u.modelo, u.trabajo, cb.cliente, cb.telefono, nombrePersona(u.asignado_a),
    dinX(cb.precio), dinX(cb.anticipo), dinX(saldoDe(cb)), cb.liquidado ? 'Sí' : '']);
  const tP = ['Fecha', 'Folio', 'Cliente', 'Pieza', 'Concepto', 'Forma de pago', 'Monto'];
  const filasP = r.pagos.map((x) => [fecX(x.fecha), x.u.folio, x.c.cliente, [x.u.tipo, x.u.marca, x.u.modelo].filter(Boolean).join(' '), x.concepto,
    x.concepto === 'Anticipo' ? x.c.forma_pago : '', dinX(x.monto)]);
  const tR = ['Mes', 'Piezas entregadas', 'Valor entregado', 'Anticipos', 'Liquidaciones', 'Total cobrado'];
  const filasR = mesesConDatos().map(resumenMes).map((x) => [tituloMes(x.mes), { v: x.piezas, s: 'entero' }, dinX(x.valor), dinX(x.anticipos), dinX(x.liquidaciones), dinX(x.cobrado)]);
  const neg = (v) => ({ v, s: 'negrita' });
  const dneg = (v) => ({ v, s: 'dineroNegrita' });
  return [
    { nombre: `Entregadas ${m}`, anchos: [11, 8, 10, 14, 14, 36, 22, 13, 16, 12, 12, 12, 9],
      filas: [encX(tE), ...filasE, [], [neg(`Total (${r.piezas})`), '', '', '', '', '', '', '', '', dneg(r.valor), '', dneg(r.debe)]],
      congelar: 1, filtro: filtroX(tE.length, filasE.length + 1) },
    { nombre: `Pagos ${m}`, anchos: [11, 8, 22, 30, 12, 14, 13],
      filas: [encX(tP), ...filasP, [], ['', '', '', '', '', neg('Total cobrado'), dneg(r.cobrado)]],
      congelar: 1, filtro: filtroX(tP.length, filasP.length + 1) },
    { nombre: 'Resumen por mes', anchos: [18, 16, 16, 14, 14, 15], filas: [encX(tR), ...filasR], congelar: 1 },
  ];
}

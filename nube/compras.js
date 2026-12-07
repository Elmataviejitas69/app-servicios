// Compras de materiales (tickets): control interno de gastos, por mes, categoría y unidad.
// Funciona sin internet: el ticket y su foto se guardan en el teléfono y se suben solos.
'use strict';

const CATEGORIAS_BASE = ['Pintura', 'Materiales de hojalatería', 'Lijas y abrasivos', 'Refacciones', 'Herramienta', 'Consumibles', 'Limpieza', 'Servicios (luz, agua, renta)', 'Otros'];
const FORMAS_PAGO = ['Efectivo', 'Tarjeta', 'Transferencia', 'Crédito'];
const nombreMes = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }); };
const moverMes = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const unicos = (l) => [...new Set(l.filter(Boolean).map((x) => String(x).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const textoUnidad = (u) => (u ? [agenciaDe(u)?.nombre, u.folio, u.modelo, u.placa].filter(Boolean).join(' · ') : '');
const tieneFotoTicket = (t) => !!(t.foto_drive_id || t._foto_local);

// ================= LISTA DEL MES =================
function vistaCompras() {
  const p = new URLSearchParams(location.hash.split('?')[1] || '');
  const mes = /^\d{4}-\d{2}$/.test(p.get('mes') || '') ? p.get('mes') : hoyISO().slice(0, 7);
  const categoria = p.get('categoria') || '';
  const q = (p.get('q') || '').toLowerCase();
  const ir = (cambios) => {
    const n = new URLSearchParams({ mes, ...(categoria ? { categoria } : {}), ...(q ? { q } : {}), ...cambios });
    for (const [k, v] of [...n]) if (!v) n.delete(k);
    location.hash = '#/compras?' + n.toString();
  };
  const delMes = vivos('tickets').filter((t) => String(t.fecha || '').startsWith(mes));
  const lista = delMes
    .filter((t) => !categoria || (t.categoria || 'Sin categoría') === categoria)
    .filter((t) => !q || [t.proveedor, t.folio, t.descripcion, t.categoria, t.notas, D.unidades.get(t.unidad_id)?.placa, D.unidades.get(t.unidad_id)?.folio]
      .some((v) => String(v || '').toLowerCase().includes(q)))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  const suma = (l) => l.reduce((s, t) => s + (Number(t.total) || 0), 0);
  const agrupar = (campo) => Object.entries(lista.reduce((m, t) => { const k = t[campo] || 'Sin ' + (campo === 'categoria' ? 'categoría' : 'proveedor'); m[k] = (m[k] || { n: 0, total: 0 }); m[k].n++; m[k].total += Number(t.total) || 0; return m; }, {}))
    .map(([nombre, v]) => ({ nombre, ...v })).sort((a, b) => b.total - a.total);
  const porCat = agrupar('categoria'), porProv = agrupar('proveedor');
  const maxCat = Math.max(1, ...porCat.map((c) => c.total));
  const cats = unicos([...CATEGORIAS_BASE, ...vivos('tickets').map((t) => t.categoria)]);

  app.innerHTML = `
    <div class="entre"><div><h1>Compras de materiales</h1><p class="tenue" style="margin:0">Tickets de compra para control interno.</p></div>
      <div class="fila"><button class="boton chico" data-excel>Descargar Excel</button>${puede('editar') ? '<button class="boton primario grande" id="nuevo-ticket">+ Registrar ticket</button>' : ''}</div></div>
    <div class="barra-filtros separa">
      <span class="fila"><button class="boton chico" id="mes-ant" aria-label="Mes anterior">‹</button>
        <input type="month" id="mes" value="${mes}" style="width:auto"><button class="boton chico" id="mes-sig" aria-label="Mes siguiente">›</button></span>
      <select id="f-cat"><option value="">Todas las categorías</option>${cats.map((c) => `<option ${c === categoria ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <input type="search" id="f-q" placeholder="Buscar proveedor, ticket, descripción, placa…" value="${esc(p.get('q') || '')}">
    </div>
    <div class="columnas separa">
      <div class="tarjetas" style="align-content:start">
        <div class="tarjeta"><div class="cifra">${fDinero(suma(lista))}</div><div class="etiqueta">Gastado en ${esc(nombreMes(mes))}</div></div>
        <div class="tarjeta"><div class="cifra">${lista.length}</div><div class="etiqueta">Tickets</div></div>
        <div class="tarjeta"><div class="cifra">${fDinero(suma(lista.filter((t) => t.con_factura)))}</div><div class="etiqueta">Con factura</div></div>
      </div>
      <section class="panel"><h2>Por categoría</h2>${porCat.length ? `<div class="barras">${porCat.map((c) => `<div class="barra-cat"><a href="#" data-cat="${esc(c.nombre)}">${esc(c.nombre)}</a><div class="pista"><span style="width:${(c.total / maxCat) * 100}%"></span></div><b>${fDinero(c.total)}</b></div>`).join('')}</div>` : '<p class="tenue">Sin compras en este periodo.</p>'}
        ${porProv.length ? `<h2 class="separa">Principales proveedores</h2><div class="barras">${porProv.slice(0, 5).map((c) => `<div class="entre chica"><span>${esc(c.nombre)} <span class="tenue">(${c.n})</span></span><b>${fDinero(c.total)}</b></div>`).join('')}</div>` : ''}</section>
    </div>
    <div class="tabla-caja separa"><table><thead><tr><th>Fecha</th><th>Proveedor</th><th>Categoría</th><th>Descripción</th><th>Unidad</th><th>Pago</th><th class="derecha">Total</th></tr></thead><tbody id="t-tickets">
      ${lista.map((t) => { const u = D.unidades.get(t.unidad_id); return `<tr class="clic" data-ticket="${t.id}">
        <td>${fFecha(t.fecha)} ${t.folio ? `<span class="tenue mono">#${esc(t.folio)}</span>` : ''}${pendiente(t)}</td><td>${esc(t.proveedor || '')}</td><td>${esc(t.categoria || '')}</td>
        <td>${esc((t.descripcion || '').slice(0, 70))}</td><td>${u ? `<a href="#/unidad/${u.id}">${esc([u.folio, u.placa].filter(Boolean).join(' · ') || 'Ver')}</a>` : ''}</td>
        <td>${esc(t.forma_pago || '')}${t.con_factura ? ' <span class="pastilla si">factura</span>' : ''}${tieneFotoTicket(t) ? ' 📷' : ''}</td>
        <td class="derecha"><b>${fDinero(t.total)}</b></td></tr>`; }).join('')
        || `<tr><td colspan="7" class="tenue">No hay tickets ${q || categoria ? 'con esos filtros' : 'en ' + esc(nombreMes(mes))}.</td></tr>`}
    </tbody></table></div>`;

  $('#nuevo-ticket')?.addEventListener('click', () => editarTicket(null, { alGuardar: vistaCompras }));
  $('#mes').onchange = (e) => e.target.value && ir({ mes: e.target.value });
  $('#mes-ant').onclick = () => ir({ mes: moverMes(mes, -1) });
  $('#mes-sig').onclick = () => ir({ mes: moverMes(mes, 1) });
  $('#f-cat').onchange = (e) => ir({ categoria: e.target.value });
  let tm;
  $('#f-q').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => ir({ q: e.target.value.trim() }), 400); });
  $$('[data-cat]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); ir({ categoria: a.dataset.cat }); }));
  $('#t-tickets').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const tr = e.target.closest('[data-ticket]');
    if (tr) editarTicket(D.tickets.get(tr.dataset.ticket), { alGuardar: vistaCompras });
  });
  if (q) { const f = $('#f-q'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  return vistaCompras;
}

// ================= COMPRAS DE UNA UNIDAD (en su ficha) =================
function panelComprasUnidad(u) {
  const l = vivos('tickets').filter((t) => t.unidad_id === u.id).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  const total = l.reduce((s, t) => s + (Number(t.total) || 0), 0);
  return `<section class="panel" id="panel-compras"><div class="entre"><h2>Compras de materiales</h2>
      ${puede('editar') ? '<button class="boton chico" id="ticket-u">+ Registrar compra</button>' : ''}</div>
    ${l.length ? `<ul class="lista-piezas">${l.map((t) => `<li data-ticket="${t.id}" class="clic"><div><b>${esc(t.proveedor || 'Sin proveedor')}</b> <span class="tenue">· ${esc(t.categoria || '')}</span>
        <div class="tenue chica">${fFecha(t.fecha)} ${esc((t.descripcion || '').slice(0, 60))}${pendiente(t)}</div></div><b>${fDinero(t.total)}</b></li>`).join('')}</ul>
      <p class="derecha">Total: <b>${fDinero(total)}</b></p>` : '<p class="tenue">No hay tickets ligados a esta unidad.</p>'}</section>`;
}
function activarComprasUnidad(u, repintar) {
  const p = $('#panel-compras');
  if (!p) return;
  $('#ticket-u', p)?.addEventListener('click', () => editarTicket(null, { unidad: u, alGuardar: repintar }));
  p.addEventListener('click', (e) => { const li = e.target.closest('[data-ticket]'); if (li) editarTicket(D.tickets.get(li.dataset.ticket), { unidad: u, alGuardar: repintar }); });
}

// ================= ALTA / EDICIÓN =================
async function editarTicket(t, { unidad = null, alGuardar } = {}) {
  const editable = puede('editar');
  let unidadSel = t?.unidad_id ? D.unidades.get(t.unidad_id) : unidad;
  let imagen = null; // Blob nuevo
  let quitarFoto = false;
  const fotoLocal = t ? await fotoTicketPendiente(t.id) : false;
  const tieneFoto = t && (t.foto_drive_id || fotoLocal);
  const dis = editable ? '' : 'disabled';
  const provs = unicos(vivos('tickets').map((x) => x.proveedor));
  const cats = unicos([...CATEGORIAS_BASE, ...vivos('tickets').map((x) => x.categoria)]);
  const m = abrirModal(`<h2>${t ? (editable ? 'Editar ticket' : 'Ticket de compra') : 'Registrar ticket de compra'}</h2>
    <form id="f-ticket" class="rejilla" autocomplete="off" novalidate>
      <label>Fecha<input type="date" name="fecha" value="${esc(t?.fecha || hoyISO())}" ${dis}></label>
      <label>Total pagado *<input name="total" inputmode="decimal" class="grande" placeholder="$0.00" value="${t?.total ?? ''}" ${dis}></label>
      <label>Proveedor<input name="proveedor" list="dl-prov" value="${esc(t?.proveedor || '')}" placeholder="Ej. Pinturas Rivera" ${dis}></label>
      <label>Categoría<input name="categoria" list="dl-cat" value="${esc(t?.categoria || '')}" placeholder="Pintura, lijas…" ${dis}></label>
      <label>N. de ticket<input name="folio" value="${esc(t?.folio || '')}" ${dis}></label>
      <label>Forma de pago<select name="forma_pago" ${dis}><option value=""></option>${FORMAS_PAGO.map((f) => `<option ${t?.forma_pago === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" name="con_factura" ${t?.con_factura ? 'checked' : ''} ${dis}> Se pidió factura</label>
      <label class="ancho">¿Qué se compró?<textarea name="descripcion" placeholder="Ej. 1 galón de transparente, 2 lijas 400, masilla" ${dis}>${esc(t?.descripcion || '')}</textarea></label>
      <div class="ancho">
        <label>Para qué unidad (opcional)<input id="buscar-unidad-t" placeholder="Buscar por placa, folio o modelo…" ${unidadSel || !editable ? 'hidden' : ''}></label>
        <div id="unidad-elegida" class="fila" ${unidadSel ? '' : 'hidden'}><span class="pastilla pend" id="unidad-texto">${esc(textoUnidad(unidadSel))}</span>
          ${editable ? '<button type="button" class="boton chico" id="quitar-unidad">Quitar</button>' : ''}</div>
        <div class="resultados-u" id="res-unidad" hidden></div>
      </div>
      <div class="ancho"><b class="chica">Foto del ticket</b>
        <div class="fila separa">
          ${editable ? `<label class="boton">Tomar foto<input type="file" accept="image/*" capture="environment" hidden class="foto-ticket"></label>
          <label class="boton">Elegir archivo<input type="file" accept="image/*" hidden class="foto-ticket"></label>` : ''}
          <span id="foto-estado" class="tenue">${tieneFoto ? `${editable ? '<a href="#" id="quitar-foto">Quitar foto</a>' : ''}` : (editable ? '' : 'Sin foto')}</span>
        </div>
        <img id="foto-previa" alt="Foto del ticket" class="foto-ticket-previa" hidden>
      </div>
      <label class="ancho">Notas<input name="notas" value="${esc(t?.notas || '')}" ${dis}></label>
      <datalist id="dl-prov">${provs.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="dl-cat">${cats.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      ${editable ? `<div class="fila fin ancho">
        ${t ? '<button type="button" class="boton peligro" id="borrar-t" style="margin-right:auto">Borrar</button>' : ''}
        <button type="button" class="boton" id="cancelar">Cancelar</button>
        ${t ? '' : '<button class="boton" data-otro="1">Guardar y otro</button>'}
        <button class="boton primario">Guardar</button></div>` : ''}
    </form>`);
  const f = $('#f-ticket', m);
  const previa = $('#foto-previa', m);
  if (tieneFoto) urlFoto(t.id, 'ticket').then((url) => { if (url && !imagen && !quitarFoto) { previa.src = url; previa.hidden = false; } });
  if (!t) setTimeout(() => f.total.focus(), 50);
  if (!editable) return;
  $('#cancelar', m).onclick = cerrarModal;

  // Unidad: búsqueda en lo que ya está en el teléfono (sin internet también)
  const buscador = $('#buscar-unidad-t', m), res = $('#res-unidad', m);
  const pintarUnidad = () => {
    buscador.hidden = !!unidadSel;
    $('#unidad-elegida', m).hidden = !unidadSel;
    $('#unidad-texto', m).textContent = textoUnidad(unidadSel);
    res.hidden = true;
  };
  buscador.addEventListener('input', () => {
    const q = buscador.value.trim().toLowerCase();
    if (q.length < 2) { res.hidden = true; return; }
    const l = vivos('unidades').filter((u) => [u.placa, u.folio, u.modelo, u.vin, u.cliente].some((v) => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => Number(enTaller(b)) - Number(enTaller(a)) || String(b.fecha_ingreso).localeCompare(String(a.fecha_ingreso))).slice(0, 8);
    res.hidden = false;
    res.innerHTML = l.map((u) => `<button type="button" data-u="${u.id}">${esc(textoUnidad(u))} <span class="tenue">${esc(estatusDe(u)?.nombre || '')}</span></button>`).join('') || '<div class="tenue">Sin resultados</div>';
  });
  res.addEventListener('click', (e) => { const b = e.target.closest('[data-u]'); if (!b) return; unidadSel = D.unidades.get(b.dataset.u); buscador.value = ''; pintarUnidad(); });
  $('#quitar-unidad', m).onclick = () => { unidadSel = null; pintarUnidad(); buscador.focus(); };

  // Foto
  $$('.foto-ticket', m).forEach((inp) => inp.addEventListener('change', async () => {
    const a = inp.files[0];
    inp.value = '';
    if (!a) return;
    try {
      imagen = await reducirImagen(a, 1800, 0.8);
      quitarFoto = false;
      previa.src = URL.createObjectURL(imagen); previa.hidden = false;
      $('#foto-estado', m).textContent = 'Foto lista';
    } catch (err) { aviso(err.message, 'roja'); }
  }));
  $('#quitar-foto', m)?.addEventListener('click', (e) => {
    e.preventDefault();
    quitarFoto = true; imagen = null; previa.hidden = true;
    $('#foto-estado', m).textContent = 'Se quitará la foto al guardar';
  });

  $('#borrar-t', m)?.addEventListener('click', async () => {
    if (!confirm('¿Borrar este ticket?')) return;
    await guardar('tickets', { id: t.id, borrado: true });
    cerrarModal(); aviso('Ticket borrado.', 'ok'); alGuardar?.();
  });

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const otro = e.submitter?.dataset.otro === '1';
    const d = datosForm(f);
    const total = Number(String(d.total).replace(/[$,\s]/g, ''));
    if (!String(d.total).trim() || !Number.isFinite(total)) { f.total.classList.add('falta'); f.total.focus(); return aviso('Escribe el total del ticket (solo números).', 'roja'); }
    if (f.dataset.guardando) return;
    f.dataset.guardando = '1';
    $$('button', f).forEach((b) => (b.disabled = true));
    const fila = {
      fecha: d.fecha || hoyISO(), total: Math.round(total * 100) / 100, proveedor: d.proveedor || null, categoria: d.categoria || null,
      folio: d.folio || null, forma_pago: d.forma_pago || null, con_factura: d.con_factura, descripcion: d.descripcion || null,
      notas: d.notas || null, unidad_id: unidadSel?.id || null,
    };
    try {
      const id = t?.id || crypto.randomUUID();
      // Foto nueva o quitada: se limpia la anterior primero (la función no reemplaza una que ya existe).
      if (t && (imagen || quitarFoto) && t.foto_drive_id) Object.assign(fila, { foto_drive_id: null, foto: null });
      if (t) {
        const c = Object.fromEntries(Object.entries(fila).filter(([k, v]) => JSON.stringify(t[k] ?? null) !== JSON.stringify(v ?? null)));
        if (Object.keys(c).length) await guardar('tickets', { id, ...c });
      } else await guardar('tickets', { id, ...fila, borrado: false }, 'nuevo');
      if (imagen) await guardarFotoTicket(id, imagen);
      else if (quitarFoto && fotoLocal) await imagenQuitar('pend:t:' + id);
      aviso(navigator.onLine ? 'Ticket guardado.' : 'Ticket guardado en el teléfono. Se sube cuando haya internet.', 'ok');
      if (otro) { await alGuardar?.(); editarTicket(null, { unidad, alGuardar }); } else { cerrarModal(); alGuardar?.(); }
    } catch (err) {
      aviso(err.message, 'roja');
      delete f.dataset.guardando;
      $$('button', f).forEach((b) => (b.disabled = false));
    }
  });
}

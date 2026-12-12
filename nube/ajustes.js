// Configuración (solo administrador): datos del negocio, nota de recepción, logotipo y estatus.
// Todo se guarda primero en el teléfono y se sincroniza; el logotipo vive en la tabla config (sale en todos los celulares y en los PDF).
'use strict';

const cfg = (clave) => { const c = D.config.get(clave); return c && !c.borrado ? c.valor : null; };
async function guardarConfig(clave, valor) {
  if ((cfg(clave) ?? '') === (valor ?? '')) return false;
  await guardar('config', { clave, valor: valor === '' ? null : valor, borrado: false }, 'nuevo');
  return true;
}

// Color de la marca (barra de arriba y botones principales). Lo elige el administrador; empieza en guindo.
const COLOR_MARCA = '#7a1f2b';
const HORAS_CIERRE_OMISION = 8; // cierre automático por inactividad (Configuración → Seguridad)
const COLORES_MARCA = [['Guindo', '#7a1f2b'], ['Negro', '#151515'], ['Olivo', '#4f5d3f'], ['Camel', '#7d5a2c'], ['Azul marino', '#1f2f4f'], ['Café', '#4a3426']];
// Luminancia: el texto va en blanco, así que el color debe ser oscuro (contraste 4.5 o más).
function colorLegible(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return false;
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5;
}
function ponerColor(c) {
  const color = colorLegible(c) ? c : COLOR_MARCA;
  document.documentElement.style.setProperty('--marca', color);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  try { localStorage.setItem('color-marca', color); } catch { /* sin espacio */ }
}
try { ponerColor(localStorage.getItem('color-marca')); } catch { /* sin localStorage */ } // al abrir, antes de leer los datos

// Logotipo, nombre y color en la barra de arriba.
function aplicarLogo() {
  ponerColor(cfg('color_marca'));
  try { localStorage.setItem('cierre-horas', cfg('cierre_horas') || ''); } catch { /* sin espacio */ } // lo usa el cierre automático (nube.js)
  const marca = document.querySelector('.barra .marca');
  if (!marca) return;
  const img = marca.querySelector('img');
  const logo = cfg('logo');
  const nombre = cfg('nombre_taller') || 'Mi negocio';
  if (img.getAttribute('src') !== (logo || '../icono.svg')) img.src = logo || '../icono.svg';
  img.classList.toggle('logo-empresa', !!logo);
  marca.querySelector('span').textContent = logo ? '' : nombre;
  marca.title = nombre;
  document.title = nombre;
}

// Reduce el logotipo para que pese poco (se descarga en cada celular). PNG si tiene transparencia.
async function reducirLogo(archivo) {
  const img = await createImageBitmap(archivo).catch(() => null);
  if (!img) throw new Error('No se pudo leer la imagen. Usa PNG o JPG.');
  const k = Math.min(1, 600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  const pixeles = g.getImageData(0, 0, c.width, c.height).data;
  let transparente = false;
  for (let i = 3; i < pixeles.length; i += 4 * 7) if (pixeles[i] < 250) { transparente = true; break; }
  const url = transparente || archivo.type === 'image/png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9);
  return url.length > 450_000 ? c.toDataURL('image/jpeg', 0.85) : url;
}

function vistaConfig() {
  if (!puede('editar')) { app.innerHTML = '<div class="panel vacio">Solo el administrador puede cambiar la configuración.</div>'; return; }
  const logo = cfg('logo');
  const agencias = vivos('agencias').sort((a, b) => a.nombre.localeCompare(b.nombre));
  const estatus = estatusOrdenados();
  const TIPOS_EST = { inicio: 'Ingreso', proceso: 'En proceso', bunker: 'Terminada por la artesana', lista: 'Lista para entregar', entregada: 'Entregada', garantia: 'Garantía' };
  app.innerHTML = `<h1>Configuración</h1>
    <section class="panel separa"><h2>Datos del negocio</h2>
      <form id="f-taller" class="rejilla">
        <label>Nombre del negocio<input name="nombre_taller" value="${esc(cfg('nombre_taller') || '')}"></label>
        <label>Teléfono<input name="telefono_taller" inputmode="tel" value="${esc(cfg('telefono_taller') || '')}"></label>
        <label>Folio inicial de piezas<input name="folio_inicio" inputmode="numeric" value="${esc(cfg('folio_inicio') || '')}" placeholder="sigue el consecutivo"></label>
        <label>Días de entrega (por omisión)<input name="dias_entrega" inputmode="numeric" value="${esc(cfg('dias_entrega') || '15')}"></label>
        <label class="ancho">Dirección (sale en la nota; una línea por renglón)<textarea name="direccion_taller" rows="3">${esc(cfg('direccion_taller') || '')}</textarea></label>
        <label class="ancho">Condiciones de la nota de recepción<textarea name="condiciones_recepcion" rows="4" placeholder="Ej. Después de 30 días de avisada la entrega no nos hacemos responsables…">${esc(cfg('condiciones_recepcion') || '')}</textarea></label>
        <div class="fila fin ancho"><button class="boton primario">Guardar datos</button></div>
      </form></section>
    <section class="panel"><h2>Logotipo</h2>
      <div class="fila">
        <div class="logo-prev">${logo ? `<img src="${logo}" alt="Logotipo">` : '<span class="tenue">Sin logotipo</span>'}</div>
        <div><p class="tenue chica">Aparece arriba en la app y en la nota de recepción. PNG o JPG.</p>
          <div class="fila"><label class="boton primario">Elegir imagen<input type="file" id="i-logo" accept="image/png,image/jpeg,image/webp" hidden></label>
          ${logo ? '<button class="boton peligro" id="b-sin-logo">Quitar</button>' : ''}</div></div>
      </div></section>
    <section class="panel"><h2>Color de la app</h2>
      <p class="tenue chica">El de la barra de arriba y los botones principales, en todos los teléfonos. Puede ser el de tu logotipo.</p>
      <div class="fila colores-marca">${COLORES_MARCA.map(([n, c]) => `<button type="button" class="muestra-color${(cfg('color_marca') || COLOR_MARCA).toLowerCase() === c ? ' elegido' : ''}" data-color="${c}" style="--m:${c}"><span></span>${n}</button>`).join('')}
        <label class="muestra-color otro">Otro<input type="color" id="i-color" value="${esc(cfg('color_marca') || COLOR_MARCA)}"></label></div></section>
    <section class="panel"><h2>Seguridad</h2>
      <p class="tenue chica">Si un teléfono o computadora no usa la app durante este tiempo, la sesión se cierra sola y se borra la copia de los datos de ese aparato (por si se pierde o lo agarra alguien más). Al volver se pide contraseña y código.</p>
      <label>Cerrar la sesión tras<select id="s-cierre">${[[1, '1 hora'], [4, '4 horas'], [8, '8 horas (recomendado)'], [12, '12 horas'], [24, '1 día'], [72, '3 días']]
        .map(([h, t]) => `<option value="${h}"${String(cfg('cierre_horas') || HORAS_CIERRE_OMISION) === String(h) ? ' selected' : ''}>${t} sin usarla</option>`).join('')}</select></label></section>
    <section class="panel" hidden><div class="entre"><h2>Agencias</h2><button class="boton chico" id="b-agencia">+ Agregar agencia</button></div>
      <div class="tabla-caja"><table><thead><tr><th>Agencia</th><th>RFC</th><th>Folio</th><th>Crédito</th><th></th></tr></thead><tbody id="t-agencias">
      ${agencias.map((a) => `<tr class="clic" data-ag="${a.id}"><td><strong>${esc(a.nombre)}</strong>${a.activa === false ? ' <span class="pastilla no">inactiva</span>' : ''}${pendiente(a)}</td>
        <td class="mono">${esc(a.rfc || '')}</td><td class="mono">${a.prefijo_folio ? esc(a.prefijo_folio) + '1'.padStart(Math.max(1, a.digitos_folio || 0), '0') : '—'}</td>
        <td>${a.dias_credito ?? 30} días</td><td class="derecha"><span class="tenue">Editar ›</span></td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="panel"><div class="entre"><h2>Estatus de las piezas</h2><button class="boton chico" id="b-estatus">+ Agregar estatus</button></div>
      <p class="tenue chica">El orden es el de las columnas del tablero. "Entregada" la quita del tablero.</p>
      <ul class="lista-est">${estatus.map((e, i) => `<li>
        <span class="etiqueta-est" style="--c:${esc(e.color)}">${esc(e.nombre)}</span> <span class="tenue chica">${TIPOS_EST[e.tipo] || e.tipo}${e.activo === false ? ' · oculto' : ''}</span>
        <span class="espacio"></span>
        <button class="boton chico" data-subir="${i}" ${i ? '' : 'disabled'} aria-label="Subir ${esc(e.nombre)}">↑</button>
        <button class="boton chico" data-bajar="${i}" ${i < estatus.length - 1 ? '' : 'disabled'} aria-label="Bajar ${esc(e.nombre)}">↓</button>
        <button class="boton chico" data-editar-est="${e.id}">Editar</button></li>`).join('')}</ul></section>`;

  $('#f-taller').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(ev.target);
    if (d.folio_inicio && !/^\d+$/.test(d.folio_inicio)) return aviso('El folio inicial debe ser un número.', 'roja');
    if (d.dias_entrega && !/^\d+$/.test(d.dias_entrega)) return aviso('Los días de entrega deben ser un número.', 'roja');
    let n = 0;
    for (const [k, v] of Object.entries(d)) if (await guardarConfig(k, v)) n++;
    aplicarLogo();
    aviso(n ? 'Datos guardados.' : 'No había cambios.', 'ok');
  });
  $('#i-logo').addEventListener('change', async (ev) => {
    const a = ev.target.files[0];
    if (!a) return;
    try {
      await guardarConfig('logo', await reducirLogo(a));
      aplicarLogo(); aviso('Logotipo actualizado.', 'ok'); vistaConfig();
    } catch (e) { aviso(e.message, 'roja'); }
  });
  const elegirColor = async (c) => {
    if (!colorLegible(c)) { aviso('Ese color es muy claro: el texto blanco no se leería. Escoge uno más oscuro.', 'roja'); return vistaConfig(); }
    await guardarConfig('color_marca', c.toLowerCase());
    aplicarLogo(); aviso('Color guardado. Los demás teléfonos lo verán al sincronizar.', 'ok'); vistaConfig();
  };
  $('.colores-marca').addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) elegirColor(b.dataset.color); });
  $('#i-color').addEventListener('change', (e) => elegirColor(e.target.value));
  $('#s-cierre').addEventListener('change', async (e) => {
    await guardarConfig('cierre_horas', e.target.value);
    aplicarLogo(); aviso('Guardado. Los demás aparatos lo toman al sincronizar.', 'ok');
  });
  $('#b-sin-logo')?.addEventListener('click', async () => {
    if (!confirm('¿Quitar el logotipo?')) return;
    await guardarConfig('logo', ''); aplicarLogo(); vistaConfig();
  });
  $('#b-agencia').addEventListener('click', () => editarAgencia(null));
  $('#t-agencias').addEventListener('click', (e) => { const tr = e.target.closest('[data-ag]'); if (tr) editarAgencia(D.agencias.get(tr.dataset.ag)); });
  $('#b-estatus').addEventListener('click', () => editarEstatus(null));
  $('.lista-est').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.editarEst) return editarEstatus(D.estatus.get(b.dataset.editarEst));
    const i = Number(b.dataset.subir ?? b.dataset.bajar);
    const j = b.dataset.subir != null ? i - 1 : i + 1;
    const l = estatusOrdenados();
    [l[i], l[j]] = [l[j], l[i]];
    // Se renumera (10, 20, 30…) y solo se suben los que cambiaron.
    for (const [k, e2] of l.entries()) if ((e2.orden || 0) !== (k + 1) * 10) await guardar('estatus', { id: e2.id, orden: (k + 1) * 10 });
    vistaConfig();
  });
  return vistaConfig;
}

function editarAgencia(a) {
  const v = (k, def = '') => esc(a?.[k] ?? def);
  const m = abrirModal(`<h2>${a ? 'Editar agencia' : 'Nueva agencia'}</h2><form id="f-ag" class="rejilla">
    <label class="ancho">Nombre<input name="nombre" value="${v('nombre')}" required></label>
    <label>Razón social<input name="razon_social" value="${v('razon_social')}"></label>
    <label>RFC<input name="rfc" class="mayus" value="${v('rfc')}"></label>
    <label>Prefijo de folio<input name="prefijo_folio" class="mayus" value="${v('prefijo_folio')}" placeholder="F, HP…"></label>
    <label>Dígitos del folio<input name="digitos_folio" inputmode="numeric" value="${v('digitos_folio', 0)}"></label>
    <label>Días de crédito<input name="dias_credito" inputmode="numeric" value="${v('dias_credito', 30)}"></label>
    <label>Correo<input name="correo" type="email" value="${v('correo')}"></label>
    <label>WhatsApp<input name="whatsapp" inputmode="tel" value="${v('whatsapp')}"></label>
    <label class="check ancho"><input type="checkbox" name="activa" ${a?.activa === false ? '' : 'checked'}> Activa (aparece al registrar ingresos)</label>
    <div class="fila fin ancho"><button type="button" class="boton" data-cancelar>Cancelar</button><button class="boton primario">Guardar</button></div></form>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#f-ag', m).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(ev.target);
    d.rfc = d.rfc.toUpperCase(); d.prefijo_folio = d.prefijo_folio.toUpperCase();
    d.digitos_folio = parseInt(d.digitos_folio, 10) || 0;
    d.dias_credito = Number.isFinite(parseInt(d.dias_credito, 10)) ? parseInt(d.dias_credito, 10) : 30;
    if (!d.nombre) return aviso('Escribe el nombre.', 'roja');
    if (a) { const c = cambiosDe(a, d); if (Object.keys(c).length) await guardar('agencias', { id: a.id, ...c }); }
    else await guardar('agencias', { id: crypto.randomUUID(), ...d, borrado: false }, 'nuevo');
    cerrarModal(); aviso('Agencia guardada.', 'ok'); vistaConfig();
  });
}

function editarEstatus(e) {
  const tipos = [['inicio', 'Ingreso (primer estatus)'], ['proceso', 'En proceso'], ['bunker', 'Terminada: la artesana la acabó (lo más lejos que llega ella)'], ['lista', 'Lista para entregar (la oficina recogió la terminada)'], ['entregada', 'Entregada (sale del tablero)'], ['garantia', 'Garantía (pieza entregada que regresó; solo recepción o el administrador la ponen)']];
  const m = abrirModal(`<h2>${e ? 'Editar estatus' : 'Nuevo estatus'}</h2><form id="f-est" class="rejilla">
    <label class="ancho">Nombre<input name="nombre" value="${esc(e?.nombre || '')}" required></label>
    <label>Color<input type="color" name="color" value="${esc(e?.color || '#a99d8b')}"></label>
    <label>Tipo<select name="tipo">${tipos.map(([k, t]) => `<option value="${k}" ${(e?.tipo || 'proceso') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="check ancho"><input type="checkbox" name="activo" ${e?.activo === false ? '' : 'checked'}> Visible (columna en el tablero)</label>
    <div class="fila fin ancho"><button type="button" class="boton" data-cancelar>Cancelar</button><button class="boton primario">Guardar</button></div></form>`);
  $('[data-cancelar]', m).onclick = cerrarModal;
  $('#f-est', m).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = datosForm(ev.target);
    if (!d.nombre) return aviso('Escribe el nombre.', 'roja');
    if (e) { const c = cambiosDe(e, d); if (Object.keys(c).length) await guardar('estatus', { id: e.id, ...c }); }
    else {
      const ultimo = Math.max(0, ...vivos('estatus').map((x) => x.orden || 0));
      await guardar('estatus', { id: crypto.randomUUID(), ...d, orden: ultimo + 10, borrado: false }, 'nuevo');
    }
    cerrarModal(); aviso('Estatus guardado.', 'ok'); vistaConfig();
  });
}

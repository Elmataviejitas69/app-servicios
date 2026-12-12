// Base local en el teléfono (IndexedDB) + sincronización con Supabase.
// Todo se guarda primero aquí (funciona sin internet) y se sube cuando hay conexión.
// Usa de nube.js: SB, LLAVE, sesion, token(), sesionTerminada().
'use strict';

// Nombre propio de la app: su base en el celular no se mezcla con otra app publicada en el mismo sitio.
const APP_ID = String(window.TALLER_NUBE?.app || 'servicios').replace(/[^\w-]/g, '');
const TABLAS = ['agencias', 'estatus', 'unidades', 'historial', 'fotos', 'cobros', 'facturas', 'piezas', 'tickets', 'ordenes', 'config'];
const LLAVE_DE = { facturas: 'unidad_id', cobros: 'unidad_id', config: 'clave' };
const pk = (t) => LLAVE_DE[t] || 'id';
// Columnas que pone el servidor: nunca se mandan desde el teléfono.
const DEL_SERVIDOR = new Set(['version', 'creado_en', 'creado_por', 'actualizado_en', 'actualizado_por', 'legacy_id', 'enterada_en', 'asignado_antes', 'retiro_visto_en']);

// Datos en memoria (rápido para pintar): D.unidades = Map(id → fila)
const D = Object.fromEntries(TABLAS.map((t) => [t, new Map()]));
const estadoSync = { enLinea: navigator.onLine, sincronizando: false, pendientes: 0, ultima: null, error: '', rechazados: [] };
const alCambiarSync = new Set();
const avisarSync = () => alCambiarSync.forEach((f) => { try { f(estadoSync); } catch { /* vista ya no existe */ } });

// ---------- IndexedDB ----------
let bdPromesa = null;
function bd() {
  bdPromesa ||= new Promise((res, rej) => {
    const r = indexedDB.open(APP_ID + '-nube', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const t of TABLAS) db.createObjectStore(t, { keyPath: pk(t) });
      db.createObjectStore('cola', { keyPath: 'n', autoIncrement: true }); // cambios por subir, en orden
      db.createObjectStore('meta', { keyPath: 'k' });                    // cursores, perfil
      db.createObjectStore('imagenes', { keyPath: 'k' });                // fotos por subir y copia local
    };
    r.onsuccess = () => {
      const db = r.result;
      // Si se pide borrar la base (cerrar sesión), esta conexión se cierra para no bloquearlo.
      db.onversionchange = () => { db.close(); bdPromesa = null; };
      // Celulares y tablets cierran esta conexión al dejar la app en segundo plano o con poca memoria: se vuelve a abrir sola.
      db.onclose = () => { bdPromesa = null; };
      res(db);
    };
    r.onerror = () => { bdPromesa = null; rej(r.error); };
  });
  return bdPromesa;
}
// Ejecuta fn dentro de una transacción y resuelve con lo que regrese fn (ya resuelto) al terminar.
async function tx(tiendas, modo, fn) {
  const una = async () => {
    const db = await bd();
    return new Promise((res, rej) => {
      const t = db.transaction(tiendas, modo);
      let salida;
      t.oncomplete = () => res(salida);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('Operación cancelada'));
      salida = fn(t);
    });
  };
  try { return await una(); } catch (e) {
    // «The database connection is closing»: el sistema cerró la base local. Se abre de nuevo y se repite una vez (antes la app
    // quedaba sin guardar ni sincronizar hasta refrescar la página).
    if (e?.name !== 'InvalidStateError' && !/connection is closing|database.*closed/i.test(e?.message || '')) throw e;
    bdPromesa = null;
    return una();
  }
}
const pedirIDB = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const leerTodo = (tienda) => tx([tienda], 'readonly', (t) => pedirIDB(t.objectStore(tienda).getAll()));
const metaLeer = async (k) => (await tx(['meta'], 'readonly', (t) => pedirIDB(t.objectStore('meta').get(k))))?.v;
const metaPoner = (k, v) => tx(['meta'], 'readwrite', (t) => { t.objectStore('meta').put({ k, v }); });
const imagenLeer = (k) => tx(['imagenes'], 'readonly', (t) => pedirIDB(t.objectStore('imagenes').get(k)));
const imagenPoner = (obj) => tx(['imagenes'], 'readwrite', (t) => { t.objectStore('imagenes').put(obj); });
const imagenQuitar = (k) => tx(['imagenes'], 'readwrite', (t) => { t.objectStore('imagenes').delete(k); });

// Carga todo lo guardado en el teléfono a memoria.
async function cargarLocal() {
  for (const t of TABLAS) {
    const filas = await leerTodo(t);
    D[t] = new Map(filas.map((f) => [f[pk(t)], f]));
  }
  for (const c of await leerTodo('cola')) aplicarEnMemoria(c.tabla, c.fila);
  estadoSync.pendientes = await contarPendientes();
  estadoSync.ultima = await metaLeer('ultima_sync');
}
function aplicarEnMemoria(tabla, fila) {
  const k = fila[pk(tabla)];
  D[tabla].set(k, { ...(D[tabla].get(k) || {}), ...fila });
}
async function contarPendientes() {
  const cola = await tx(['cola'], 'readonly', (t) => pedirIDB(t.objectStore('cola').count()));
  const fotos = (await leerTodo('imagenes')).filter((i) => i.k.startsWith('pend:')).length;
  return cola + fotos;
}
const hayDatosLocales = async () => !!(await metaLeer('ultima_sync'));

// Borra todo lo del teléfono (al cerrar sesión o si el usuario fue desactivado).
async function borrarLocal() {
  try { (await bd()).close(); } catch { /* no abrió */ }
  bdPromesa = null;
  await new Promise((res) => {
    const r = indexedDB.deleteDatabase(APP_ID + '-nube');
    r.onsuccess = r.onerror = () => res();
    setTimeout(res, 5000); // si algo la tiene abierta, no se queda esperando para siempre
  });
  bdPromesa = null;
  for (const t of TABLAS) D[t] = new Map();
  urlsFoto.forEach((u) => URL.revokeObjectURL(u));
  urlsFoto.clear();
}

// ---------- escribir (primero local, luego se sube) ----------
// tipo: 'nuevo' (alta), 'cambio' (solo los campos que cambiaron), 'avance' (historial: solo agregar)
async function guardar(tabla, fila, tipo = 'cambio') {
  const limpia = Object.fromEntries(Object.entries(fila).filter(([k]) => !DEL_SERVIDOR.has(k) && !k.startsWith('_')));
  if (!limpia[pk(tabla)]) throw new Error('Falta el identificador');
  aplicarEnMemoria(tabla, { ...limpia, _pendiente: true });
  await tx([tabla, 'cola'], 'readwrite', (t) => {
    t.objectStore(tabla).put(D[tabla].get(limpia[pk(tabla)]));
    t.objectStore('cola').add({ tabla, tipo, fila: limpia, creado: Date.now() });
  });
  estadoSync.pendientes++;
  avisarSync();
  sincronizar();
}
// Solo en memoria/teléfono, sin subir (p. ej. el estatus que el servidor recalcula solo al recibir un avance).
async function reflejarLocal(tabla, fila) {
  aplicarEnMemoria(tabla, fila);
  await tx([tabla], 'readwrite', (t) => { t.objectStore(tabla).put(D[tabla].get(fila[pk(tabla)])); });
}

// Foto nueva: se guarda en el teléfono y se sube a Drive (por la función) cuando haya internet.
// etapa: 'ingreso' (cómo llegó), 'avance' (del trabajo) o 'entrega'.
async function guardarFoto(unidadId, blob, nombre, etapa = 'avance') {
  const id = crypto.randomUUID();
  await imagenPoner({ k: 'pend:' + id, id, unidad_id: unidadId, blob, nombre, etapa });
  await imagenPoner({ k: 'img:' + id, blob });
  aplicarEnMemoria('fotos', { id, unidad_id: unidadId, archivo: nombre, etapa, drive_id: null, borrado: false, creado_en: new Date().toISOString(), _pendiente: true });
  estadoSync.pendientes++;
  avisarSync();
  sincronizar();
  return id;
}

// Foto de un ticket de compra (una por ticket; si ya tenía, el cambio de foto_drive_id a null sube antes que esta).
async function guardarFotoTicket(ticketId, blob) {
  await imagenPoner({ k: 'pend:t:' + ticketId, ticket_id: ticketId, blob, nombre: 'ticket.jpg' });
  await imagenPoner({ k: 'img:t:' + ticketId, blob });
  const viejo = urlsFoto.get('img:t:' + ticketId);
  if (viejo) { URL.revokeObjectURL(viejo); urlsFoto.delete('img:t:' + ticketId); }
  estadoSync.pendientes++;
  avisarSync();
  sincronizar();
}
const fotoTicketPendiente = async (ticketId) => !!(await imagenLeer('pend:t:' + ticketId));

// URL para mostrar una foto: copia del teléfono o, si hay internet, se baja (privada) por la función.
const urlsFoto = new Map();
async function urlFoto(id, tipo = 'id') {
  const k = 'img:' + (tipo === 'ticket' ? 't:' : '') + id;
  if (urlsFoto.has(k)) return urlsFoto.get(k);
  let reg = await imagenLeer(k);
  if (!reg && navigator.onLine) {
    try {
      const r = await conTiempo(`${SB}/functions/v1/fotos?${tipo}=${encodeURIComponent(id)}`, { headers: { apikey: LLAVE, Authorization: `Bearer ${await token()}` } }, 45_000);
      if (!r.ok) return null;
      reg = { k, blob: await r.blob() };
      await imagenPoner(reg);
    } catch { return null; }
  }
  if (!reg) return null;
  const url = URL.createObjectURL(reg.blob);
  urlsFoto.set(k, url);
  return url;
}

// ---------- sincronización ----------
let enCurso = null;
let inicioSync = 0;
let ctlSync = null; // permite cancelar la sincronización en curso si se quedó colgada
let reintentosSync = 0;
// Petición con tiempo límite. Con señal débil (o al volver a la app después de dejarla en segundo plano) una petición puede
// quedarse colgada sin responder ni fallar: antes la sincronización se quedaba en «Sincronizando…» hasta 2 minutos, sin subir
// cambios ni refrescar la pantalla, y solo se arreglaba refrescando la página.
function conTiempo(url, opciones = {}, ms = 20_000) {
  const ctl = new AbortController();
  const corta = () => ctl.abort();
  const reloj = setTimeout(corta, ms);
  ctlSync?.signal.addEventListener('abort', corta, { once: true });
  return fetch(url, { ...opciones, signal: ctl.signal }).catch((e) => { clearTimeout(reloj); throw e; });
}
// Cancela la sincronización que esté colgada y empieza otra.
function reiniciarSync() {
  if (enCurso) { try { ctlSync?.abort(); } catch { /* ya terminó */ } enCurso = null; }
  return sincronizar();
}
function sincronizar() {
  if (enCurso && Date.now() - inicioSync < 60_000) return enCurso;
  if (enCurso) { try { ctlSync?.abort(); } catch { /* ya terminó */ } enCurso = null; } // la anterior se colgó: se cancela y se empieza de nuevo
  // Sin internet no se "ocupa" la sincronización: si no, al volver la señal se quedaba trabada hasta 2 minutos.
  if (!navigator.onLine || !sesion) { estadoSync.enLinea = navigator.onLine; avisarSync(); return Promise.resolve(); }
  inicioSync = Date.now();
  ctlSync = new AbortController();
  const actual = (async () => {
    estadoSync.enLinea = true;
    estadoSync.sincronizando = true; estadoSync.error = ''; avisarSync();
    try {
      await subirCambios();
      await subirFotos();
      await bajarCambios();
      estadoSync.ultima = new Date().toISOString();
      await metaPoner('ultima_sync', estadoSync.ultima);
      reintentosSync = 0;
    } catch (e) {
      // Con "señal" pero sin llegar al servidor (red mala): se trata igual que sin internet.
      if (e.message === 'Sin conexión') {
        estadoSync.enLinea = false;
        // Si el aparato dice tener internet (la petición tardó demasiado), se reintenta pronto en vez de esperar al siguiente minuto.
        if (navigator.onLine && reintentosSync < 3) setTimeout(sincronizar, 8_000 * ++reintentosSync);
      } else estadoSync.error = e.message;
      if (e.sesionTerminada) await sesionTerminada(e.message);
    } finally {
      // Si esta ya fue reemplazada por otra más nueva, no pisa el estado de la nueva.
      if (enCurso === actual) {
        estadoSync.sincronizando = false;
        estadoSync.pendientes = await contarPendientes().catch(() => estadoSync.pendientes);
        avisarSync();
        enCurso = null;
      }
    }
  })();
  enCurso = actual;
  return actual;
}

async function restSync(metodo, ruta, cuerpo, prefer) {
  let r, texto;
  try {
    r = await conTiempo(`${SB}/rest/v1${ruta}`, {
      method: metodo,
      headers: { apikey: LLAVE, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    if (r.status !== 401) texto = await r.text();
  } catch (e) {
    if (e.sesionTerminada) throw e;
    throw new Error('Sin conexión'); // incluye la petición que tardó demasiado y se canceló
  }
  if (r.status === 401) { const e = new Error('La sesión terminó. Vuelve a iniciar sesión.'); e.sesionTerminada = true; throw e; }
  const datos = texto ? JSON.parse(texto) : null;
  if (!r.ok) { const e = new Error(datos?.message || `Error ${r.status}`); e.rechazo = r.status >= 400 && r.status < 500; throw e; }
  return datos;
}

async function subirCambios() {
  for (const c of await leerTodo('cola')) {
    const llave = pk(c.tabla);
    try {
      if (c.tipo === 'avance') {
        await restSync('POST', `/${c.tabla}?on_conflict=${llave}`, [c.fila], 'resolution=ignore-duplicates,return=minimal');
      } else if (c.tipo === 'nuevo') {
        // Folio vacío no se manda: lo pone el servidor, y si el envío se repite no se borra el que ya asignó.
        const { folio, ...resto } = c.fila;
        await restSync('POST', `/${c.tabla}?on_conflict=${llave}`, [folio == null || folio === '' ? resto : c.fila], 'resolution=merge-duplicates,return=minimal');
      } else {
        const { [llave]: id, ...campos } = c.fila;
        await restSync('PATCH', `/${c.tabla}?${llave}=eq.${encodeURIComponent(id)}`, campos, 'return=minimal');
      }
    } catch (e) {
      if (!e.rechazo) throw e; // sin conexión: se reintenta después, en el mismo orden
      // El servidor lo rechazó (p. ej. sin permiso): se quita de la cola, se avisa y se vuelve a bajar la tabla para deshacerlo.
      estadoSync.rechazados.push({ tabla: c.tabla, motivo: e.message, cuando: new Date().toISOString() });
      if (c.tipo !== 'cambio') {
        D[c.tabla].delete(c.fila[llave]);
        await tx([c.tabla], 'readwrite', (t) => { t.objectStore(c.tabla).delete(c.fila[llave]); });
      }
      await metaPoner('cursor:' + c.tabla, 0);
    }
    await tx(['cola'], 'readwrite', (t) => { t.objectStore('cola').delete(c.n); });
  }
}

async function subirFotos() {
  const pendientes = (await leerTodo('imagenes')).filter((i) => i.k.startsWith('pend:'));
  for (const p of pendientes) {
    const form = new FormData();
    if (p.ticket_id) form.append('ticket_id', p.ticket_id); // foto de un ticket de compra
    else { form.append('unidad_id', p.unidad_id); form.append('id', p.id); form.append('etapa', p.etapa || 'avance'); }
    form.append('archivo', new File([p.blob], p.nombre || 'foto.jpg', { type: p.blob.type || 'image/jpeg' }));
    let r;
    try {
      r = await conTiempo(`${SB}/functions/v1/fotos`, { method: 'POST', headers: { apikey: LLAVE, Authorization: `Bearer ${await token()}` }, body: form }, 90_000);
    } catch { throw new Error('Sin conexión'); }
    if (r.ok) { await imagenQuitar(p.k); continue; }
    const d = await r.json().catch(() => ({}));
    if (r.status >= 500) throw new Error(d.error || 'No se pudo subir una foto; se reintenta después.');
    estadoSync.rechazados.push({ tabla: 'fotos', motivo: d.error || `Error ${r.status}`, cuando: new Date().toISOString() });
    await imagenQuitar(p.k);
  }
}

// Unidad eliminada para siempre (por el admin): el servidor ya no tiene sus avances/fotos/factura,
// así que el teléfono también los quita de su copia para no ocupar espacio.
async function quitarCopiaDeEliminadas(ids) {
  if (!ids.length) return;
  const set = new Set(ids);
  for (const t of ['historial', 'fotos', 'cobros', 'facturas', 'piezas']) {
    const llaves = [...D[t].values()].filter((f) => set.has(f.unidad_id)).map((f) => f[pk(t)]);
    if (!llaves.length) continue;
    await tx([t], 'readwrite', (x) => { for (const k of llaves) x.objectStore(t).delete(k); });
    for (const k of llaves) {
      if (t === 'fotos') { await imagenQuitar('img:' + k); await imagenQuitar('pend:' + k); }
      D[t].delete(k);
    }
  }
}

// La supervisora no puede leer "cobros" (dinero): en su lugar baja "clientes_pieza" (solo nombre, teléfono y correo)
// y se guarda en el mismo lugar, así las pantallas muestran el cliente sin que el teléfono tenga precios.
const origenDe = (t) => (t === 'cobros' && typeof yo !== 'undefined' && yo?.rol === 'supervisora' ? 'clientes_pieza' : t);

async function bajarCambios() {
  const nuevas = []; // piezas que llegan por primera vez (p. ej. recién asignadas a una artesana)
  for (const t of TABLAS) {
    let cursor = Number(await metaLeer('cursor:' + t)) || 0;
    for (;;) {
      const filas = await restSync('GET', `/${origenDe(t)}?select=*&version=gt.${cursor}&order=version.asc&limit=1000`);
      if (!filas.length) break;
      if (t === 'unidades' && cursor > 0) nuevas.push(...filas.filter((f) => !f.borrado && !D.unidades.has(f.id)).map((f) => f.id));
      await tx([t], 'readwrite', (x) => { const s = x.objectStore(t); for (const f of filas) s.put(f); });
      for (const f of filas) D[t].set(f[pk(t)], f);
      cursor = filas[filas.length - 1].version;
      if (t === 'unidades') await quitarCopiaDeEliminadas(filas.filter((f) => f.borrado).map((f) => f.id));
      await metaPoner('cursor:' + t, cursor);
      if (filas.length < 1000) break;
    }
  }
  // Sus avances y fotos son más viejos que el cursor de este celular: se bajan completos.
  for (let i = 0; i < nuevas.length; i += 50) {
    const lista = nuevas.slice(i, i + 50).join(',');
    for (const t of ['historial', 'fotos']) {
      const filas = await restSync('GET', `/${t}?select=*&unidad_id=in.(${lista})`);
      if (!filas.length) continue;
      await tx([t], 'readwrite', (x) => { const s = x.objectStore(t); for (const f of filas) s.put(f); });
      for (const f of filas) D[t].set(f[pk(t)], f);
    }
  }
  // Artesana: si una pieza se reasignó a otra persona, ya no la ve; se quita de su celular.
  if (typeof yo !== 'undefined' && yo?.rol === 'editor') {
    const visibles = new Set((await restSync('GET', '/unidades?select=id&borrado=eq.false')).map((f) => f.id));
    const fuera = [...D.unidades.keys()].filter((id) => !visibles.has(id) && !D.unidades.get(id)._pendiente);
    if (fuera.length) {
      await quitarCopiaDeEliminadas(fuera);
      await tx(['unidades'], 'readwrite', (x) => { for (const id of fuera) x.objectStore('unidades').delete(id); });
      for (const id of fuera) D.unidades.delete(id);
    }
  }
  for (const c of await leerTodo('cola')) aplicarEnMemoria(c.tabla, c.fila); // lo que no subió se sigue viendo
}

// Al volver la señal o regresar a la app, una sincronización que lleve rato en curso casi seguro quedó colgada: se reinicia.
const colgada = () => enCurso && Date.now() - inicioSync > 8_000;
window.addEventListener('online', () => { estadoSync.enLinea = true; avisarSync(); colgada() ? reiniciarSync() : sincronizar(); });
window.addEventListener('offline', () => { estadoSync.enLinea = false; avisarSync(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) colgada() ? reiniciarSync() : sincronizar(); });
setInterval(() => { if (!document.hidden) sincronizar(); }, 60_000);

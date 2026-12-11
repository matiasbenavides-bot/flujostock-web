/* ============================================================
 * CORE / transporte.js
 * Transporte HTTP real del sync (DEC-001 — EXPORTAR implementado)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: proveer la función `exportar` que `sync.js`
 * espera para vaciar la cola `op_pendiente` contra el servidor.
 * Hasta ahora el transporte era inyectable pero NO existía (la cola
 * acumulaba sin pérdida); este módulo lo implementa.
 *
 * Depende de:
 *   - session.js (guarda token/localId/email/url API)
 *   - fetch (nativo en el navegador / service worker)
 *
 * API pública (window.FlujoStock.core.transporte):
 *   configurar({ baseURL }) -> void   (URL del backend, sin barra final)
 *   login(email, password)  -> Promise<{ok, error?}> (guarda token+localId)
 *   sesionApi()             -> snapshot {baseURL, token, localId}
 *   exportar(batch)         -> Promise<id[]> (postea a /api/sync, devuelve ids)
 *
 * El `exportar` NO es autolimpiante: devuelve los ids confirmados por
 * el backend y `sync.js` es quien decide qué quitar de la cola.
 * ============================================================ */
(function (global) {
  'use strict';

  var opciones = {
    baseURL: '',        // ej. 'http://localhost:3001' o la URL de Render
    token: null,        // JWT de la API (guardado en la sesión)
    localId: null
  };

  function _leerSesion() {
    var sesion = global.FlujoStock.core.session;
    if (!sesion) return;
    var s = sesion.datos();
    opciones.token = s.apiToken || null;
    opciones.localId = s.localId || null;
    if (s.apiBaseURL) opciones.baseURL = s.apiBaseURL;
    return s;
  }

  function configurar(cfg) {
    if (cfg && cfg.baseURL !== undefined) opciones.baseURL = String(cfg.baseURL).replace(/\/+$/, '');
    // Persiste la URL en la sesión (asi el gate y boot la reusan y el device
    // guarda una base absoluta valida). Fire-and-forget; solo si hay session.
    try {
      var s = global.FlujoStock && global.FlujoStock.core &&
        global.FlujoStock.core.session;
      if (s && typeof s.guardar === 'function' && opciones.baseURL &&
          /^https?:\/\//i.test(opciones.baseURL)) {
        s.guardar({ apiBaseURL: opciones.baseURL });
      }
    } catch (e) { /* no bloquea */ }
  }

  function sesionApi() {
    _leerSesion();
    return { baseURL: opciones.baseURL, token: opciones.token, localId: opciones.localId };
  }

  /* true si hay una baseURL absoluta bien formada (http/https), no vacía ni relativa */
  function _tieneUrlAbsoluta() {
    return typeof opciones.baseURL === 'string' &&
      /^https?:\/\//i.test(opciones.baseURL.trim());
  }

  /** hace POST a {baseURL}{path} con token JWT si existe */
  function _post(path, body) {
    return _request('POST', path, body);
  }

  // Request HTTP autenticado (GET/POST/PATCH/PUT/DELETE) contra {baseURL}{path}.
  // Comparte la defensa de URL absoluta de _post (evita disparar a un servidor
  // estático): si no hay baseURL absoluta, rechaza sin tocar la red.
  function _request(method, path, body) {
    _leerSesion();
    if (!_tieneUrlAbsoluta()) {
      return Promise.reject(new Error('URL del servidor no configurada'));
    }
    var url = opciones.baseURL + path;
    var headers = { 'Content-Type': 'application/json' };
    if (opciones.token) headers['Authorization'] = 'Bearer ' + opciones.token;
    var opts = { method: method, headers: headers };
    if (body !== undefined && body !== null) opts.body = JSON.stringify(body);
    return fetch(url, opts).then(function (res) {
      if (!res.ok) {
        return res.json().catch(function () { return {}; })
          .then(function (j) { throw new Error('HTTP ' + res.status + (j.error ? ': ' + j.error : '')); });
      }
      return res.json();
    });
  }

  /**
   * GET autenticado (Bearer) a {path} del backend. Lo usa el "modo dueño"
   * (p. ej. GET /api/empresa/cuenta). Devuelve el JSON o lanza con mensaje.
   * @returns {Promise<any>}
   */
  function getAutenticado(path) {
    return _request('GET', path);
  }

  /**
   * PATCH autenticado a {path}. Usado por el modo dueño (p. ej. dar de baja a un
   * cajero: PATCH /api/empresa/cajeros/:id). Devuelve JSON o lanza.
   */
  function patchAutenticado(path, body) {
    return _request('PATCH', path, body || {});
  }

  /**
   * POST autenticado a {path}. B3.5: lo usa la pantalla de logística para
   * registrar despacho, marcar envío y confirmar recibo (/api/logistica).
   * Mismo contrato que getAutenticado: resuelve el JSON, lanza con mensaje.
   */
  function postAutenticado(path, body) {
    return _request('POST', path, body || {});
  }

  /**
   * Login contra el backend: obtiene JWT + localId y los persiste en la
   * sesión (apiToken, localId, email). Reversible; devuelve {ok, error?}.
   */
  function login(email, password) {
    if (!opciones.baseURL) {
      return Promise.resolve({ ok: false, error: 'URL del servidor no configurada (apiBaseURL).' });
    }
    return _post('/api/auth/login', { email: email, password: password })
      .then(function (r) {
        if (r && r.token) {
          return global.FlujoStock.core.session.guardar({
            apiToken: r.token,
            localId: r.localId,
            email: email,
            nombreLocal: r.nombreLocal || undefined
          }).then(function () {
            opciones.token = r.token;
            opciones.localId = r.localId;
            return { ok: true, localId: r.localId, nombreLocal: r.nombreLocal };
          });
        }
        return { ok: false, error: 'Respuesta de login sin token.' };
      })
      .catch(function (err) { return { ok: false, error: String(err.message || err) }; });
  }

  /**
   * Login por EMPRESA/CAJERO (DEC-032, multiempresa): POST a /api/auth/login-empresa
   * contra el control plane. Devuelve { token, empresaId, localId, rol,
   * nombreEmpresa, empresaEstado } y los persiste en la sesión.
   * @returns {Promise<{ok, error?} | {ok, rol?, empresaId?, localId?, nombreEmpresa?}>}
   */
  function loginEmpresa(email, password) {
    if (!opciones.baseURL) {
      return Promise.resolve({ ok: false, error: 'URL del servidor no configurada (apiBaseURL).' });
    }
    return _post('/api/auth/login-empresa', { email: email, password: password })
      .then(function (r) {
        if (r && r.token) {
          return global.FlujoStock.core.session.guardar({
            apiToken: r.token,
            localId: r.localId,
            empresaId: r.empresaId,
            rol: r.rol,
            email: email,
            nombreEmpresa: r.nombreEmpresa,
            empresaEstado: r.empresaEstado,
            modoServidor: true // marcador persistente: este dispositivo se conecta a un
                               // backend real → la DEMO no debe auto-sembrarse al abrir
          }).then(function () {
            opciones.token = r.token;
            opciones.localId = r.localId;
            return {
              ok: true,
              rol: r.rol,
              empresaId: r.empresaId,
              localId: r.localId,
              nombreEmpresa: r.nombreEmpresa,
              empresaEstado: r.empresaEstado
            };
          });
        }
        return { ok: false, error: 'Respuesta de login sin token.' };
      })
      .catch(function (err) { return { ok: false, error: String(err.message || err) }; });
  }

  /**
   * REGISTRO de un almacén (DEC-FS-REG-01). Ruta PÚBLICA: no lleva token.
   * El backend NO crea la cuenta: deja una SOLICITUD pendiente que el dueño de
   * FlujoStock aprueba. Por eso el resultado exitoso no trae token ni sesión.
   *
   * @param {object} datos { nombreAlmacen, email, password, telefono?, rut?, mensaje?, web? }
   * @returns {Promise<{ok:true, mensaje?:string} | {ok:false, error:string}>}
   */
  function registrar(datos) {
    if (!opciones.baseURL) {
      return Promise.resolve({ ok: false, error: 'URL del servidor no configurada (apiBaseURL).' });
    }
    return _post('/api/auth/registro', datos)
      .then(function (r) {
        return { ok: true, mensaje: (r && r.mensaje) || 'Solicitud recibida.' };
      })
      .catch(function (err) { return { ok: false, error: String(err.message || err) }; });
  }

  /**
   * POST {operaciones} a /api/sync. Devuelve los ids confirmados por el
   * backend (array). `sync.js` limpia de la cola los que coinciden.
   */
  function exportar(batch) {
    var operaciones = (batch || []).map(function (op) {
      return { tipo: op.tipo, datos: op.datos || {} };
    });
    return _post('/api/sync', { operaciones: operaciones })
      .then(function (res) {
        // res = { ok:true, confirmadas:[...] }
        return (res && res.confirmadas) ? res.confirmadas : [];
      });
  }

  /**
   * BAJADA DEL CATÁLOGO DEL TENANT (fix crítico 2026-09-06).
   * Cuando la app entra con una sesión de empresa conectada al backend, el
   * servidor ES la fuente de verdad del catálogo. Esta función descarga los
   * PRODUCTOS + STOCK de la empresa desde /api/productos y /api/stock y los
   * vuelca al store local, reemplazando lo que hubiera (borra producto/stock
   * locales y rellena con lo del servidor). Así cada dispositivo, al entrar con
   * su tenant, ve SIEMPRE el catálogo real de la empresa en el servidor (no el
   * residuo local del navegador — el bug "los productos están por navegador,
   * no por tenant"). NO baja ventas/mermas (son del dispositivo) ni toca la
   * cola offline. Si el servidor no responde o no hay cliente, no rompe: la app
   * sigue operando con lo local.
   * @returns {Promise<{descargados:number}>} nº de productos bajados (o 0 si off).
   */
  function descargarCatalogoServidor() {
    var core = global.FlujoStock.core;
    var store = core && core.store;
    if (!store || !core.session) return Promise.resolve({ descargados: 0 });
    return core.session.cargar().then(function (ses) {
      // solo baja si hay sesión de empresa OPERATIVA (token) contra el backend;
      // si no, es un arranque local puro y no debe pisar la demo local.
      // B0.6: catálogo de roles (tolera alias y N roles), no nombres fijos.
      var activo = !!(ses && ses.apiToken && ses.empresaId && ses.rol &&
        (typeof core.esRolOperativo === 'function'
          ? core.esRolOperativo(ses)
          : (ses.rol !== 'demo' && ses.rol !== 'superadmin')));
      var t = core.transporte;
      if (!activo || !t || typeof t.getAutenticado !== 'function') {
        return { descargados: 0, motivo: 'sin-servidor', sesionActiva: !!activo };
      }
      return Promise.all([
        t.getAutenticado('/api/productos'),
        t.getAutenticado('/api/stock')
      ]).then(function (res) {
        var prods = res[0] || [];
        var stocks = res[1] || [];
        if (!Array.isArray(prods)) prods = [];
        if (!Array.isArray(stocks)) stocks = [];
        // limpiar catálogo local (producto/stock) antes de volcar el del servidor
        return store.all('producto').then(function (existentes) {
          // borra en paralelo los productos locales viejos
          var borraProd = existentes.map(function (p) { return store.del('producto', p.id); });
          return Promise.all(borraProd);
        }).then(function () {
          return store.all('stock').then(function (existentesStock) {
            var borraStock = existentesStock.map(function (s) { return store.del('stock', s.id); });
            return Promise.all(borraStock);
          });
        }).then(function () {
          // vuelca productos del servidor (mapeo a la forma que el store local usa)
          var sets = prods.map(function (p) {
            return store.set('producto', {
              id: p.id,
              nombre: p.nombre,
              categoria: p.categoria || null,
              categoria_id: p.categoria_id || '',
              unidad: p.unidad,
              precio: Number(p.precio_venta) || 0,
              costo: Number(p.costo) || 0,
              proveedorId: p.proveedor || '',
              // DEC-C4-02: sin este mapeo, un dispositivo que RECUPERA su catálogo
              // desde el servidor perdería los códigos de barras y los alias
              // (el escáner dejaría de encontrar productos ya registrados).
              alias: (p.alias === null || p.alias === undefined) ? '' : String(p.alias),
              codigoBarras: (p.codigo_barras === null || p.codigo_barras === undefined) ? '' : String(p.codigo_barras),
              abc: p.abc || null,
              _servidor: true
            });
          });
          var setsStock = stocks.map(function (s) {
            // stock viene con {producto_id, cantidad} (id/entidad)
            return store.set('stock', {
              id: s.producto_id, productoId: s.producto_id, qty: Number(s.cantidad) || 0
            });
          });
          return Promise.all(sets.concat(setsStock));
        }).then(function () {
          return { descargados: prods.length, productos: prods.length, stocks: stocks.length };
        });
      }).catch(function () {
        return { descargados: 0, motivo: 'server-error' };
      });
    }).catch(function () {
      return { descargados: 0, motivo: 'error' };
    });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.transporte = {
    configurar: configurar,
    login: login,
    loginEmpresa: loginEmpresa,
    registrar: registrar,             // [DEC-FS-REG-01] solicitud de alta (ruta pública)
    sesionApi: sesionApi,
    exportar: exportar,
    getAutenticado: getAutenticado,
    patchAutenticado: patchAutenticado,
    postAutenticado: postAutenticado,
    descargarCatalogoServidor: descargarCatalogoServidor
  };
  ns.core.descargarCatalogoServidor = descargarCatalogoServidor;
})(window);

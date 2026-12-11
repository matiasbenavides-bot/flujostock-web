/* ============================================================
 * CORE / store.js
 * Capa de persistencia local (indexada, con fallback).
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: ES EL ÚNICO punto del sistema que toca el
 * almacenamiento local del dispositivo. Aísla la fragilidad del
 * storage en gama baja (DEC-002) y centraliza el contrato de datos.
 *
 * - Usa IndexedDB (robusto, asíncrono). Si no está disponible o
 *   falla por cuota, degrada a una emulación en memoria + localStorage
 *   para que la app siga funcionando (nunca crashea por storage).
 * - Los módulos JAMÁS tocan IndexedDB/localStorage directamente:
 *   solo pasan por esta API. (regla R2)
 *
 * API pública (window.FlujoStock.core.store):
 *   init()                            → Promise (abre BD, crea colecciones)
 *   get(coleccion, id)                → Promise<objeto|undefined>
 *   set(coleccion, objeto)            → Promise (upsert)
 *   del(coleccion, id)                → Promise
 *   all(coleccion)                    → Promise<objeto[]> (snapshot, por id)
 *   push(coleccion, id, datos)        → Promise (acumula en array; para cola op_pendiente)
 *   count(coleccion)                  → Promise<number>
 *   colecciones                      → lista de colecciones conocidas
 * ============================================================ */
(function (global) {
  'use strict';

  // Colecciones del modelo (contratos de datos §5.5)
  var COLECCIONES = [
    'producto', 'venta', 'stock', 'merma',
    'proveedor', 'pedido_sugerido', 'op_pendiente',
    'sesion', 'solicitud', 'recepcion', 'categoria',
    'venta_tanda',  // DEC-044 (2026-09-13): la "boleta" (tanda con pago/vuelto)
    // DEC-C4-01 (2026-09-23): contador de FOLIO del comprobante (1 fila, id
    // fijo 'folio') y las QUEJAS del cliente ligadas a una boleta. Son
    // colecciones nuevas → exigen DB_VERSION 7 (arriba NO se sube el número
    // sin querer: una versión mal subida borra el store del Dueño en el
    // upgrade, así que el bump va junto con este cambio, no antes).
    'folio_comprobante', 'queja',
    // DEC-FS-16 (2026-12-04): módulos 4 (proveedores que cobran) y 5 (fiados).
    //   'cliente'      → a quién se le fía (nombre, teléfono, nota)
    //   'fiado'        → la deuda viva de una boleta (monto, pagado, abonos[])
    //   'cobranza'     → CADA pago de un fiado. Es lo que permite saber CUÁNDO
    //                    entró cada peso; sin esto, un abono solo movería
    //                    `fiado.pagado` y la caja del día no se podría
    //                    reconstruir (ver DEC-FS-14: ingresos de fiado van
    //                    APARTE y pasan a ingresos cuando se cobran).
    //   'factura_proveedor' → lo que se le debe al proveedor (por pagar)
    // 'proveedor' ya existía declarada (L32) pero NUNCA se escribía: era una
    // colección fantasma. Con el módulo 4 pasa a tener registros reales.
    'cliente', 'fiado', 'cobranza', 'factura_proveedor',
    // DEC-FS-20 (2026-12-04): la plata del DUEÑO. Un retiro (saca plata del
    // almacén para uso personal) y un aporte (pone plata suya) NO son gasto
    // ni ingreso: son movimientos de PATRIMONIO.
    //   Confundir el retiro con un gasto hace que el negocio parezca peor de
    //   lo que es (baja la ganancia cuando en realidad el dueño solo se pagó).
    //   No registrarlo hace que el dueño crea que tiene plata que ya se llevó.
    // Base: clase TP semana 2 — «patrimonio inicial, más aportes, MENOS
    // RETIROS, más el resultado del ejercicio».
    'movimiento_patrimonio'
  ];

  var DB_NAME = 'flujostock';
  // 4: +recepcion (DEC-023); 5: +categoria (DEC-029); 6: +venta_tanda (DEC-044);
  // 7: +folio_comprobante/queja (DEC-C4-01, 2026-09-23);
  // 8: +cliente/fiado/cobranza/factura_proveedor (DEC-FS-16, 2026-12-04);
  // 9: +movimiento_patrimonio (DEC-FS-20, 2026-12-04).
  //
  // ⚠ REGLA CRÍTICA DEL UPGRADE (pitfall #4 del TRASPASO): una versión mal
  // subida BORRA el store del Dueño. El `onupgradeneeded` de abajo SOLO llama
  // `createObjectStore` para las colecciones que faltan — NUNCA
  // `deleteObjectStore` ni recreación de las existentes. Por eso subir de 8 a 9
  // conserva producto/venta/fiado intactos: no se toca lo que ya está.
  // Test que lo fija: tests/store-migracion.test.js
  var DB_VERSION = 9;
  var db = null;
  var enMemoria = false;      // true si estamos degradando
  var mem = Object.create(null);// emulación en memoria: { coleccion: Map }

  function promesaDe(proceso) {
    return new Promise(function (resolve, reject) {
      try { proceso(resolve, reject); }
      catch (err) { reject(err); }
    });
  }

  /* ---------------- IndexedDB nativo ---------------- */
  function abrirDB() {
    return promesaDe(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (ev) {
        var d = ev.target.result;
        COLECCIONES.forEach(function (c) {
          if (!d.objectStoreNames.contains(c)) {
            d.createObjectStore(c, { keyPath: 'id' });
          }
        });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function transaccion(coleccion, modo) {
    if (!db) throw new Error('store: BD no inicializada (llama a init())');
    if (COLECCIONES.indexOf(coleccion) === -1) {
      throw new Error('store: colección desconocida "' + coleccion + '"');
    }
    return db.transaction(coleccion, modo || 'readonly').objectStore(coleccion);
  }

  function idbGet(coleccion, id) {
    return promesaDe(function (res, rej) {
      var r = transaccion(coleccion).get(id);
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }

  function idbSet(coleccion, obj) {
    return promesaDe(function (res, rej) {
      if (!obj || obj.id === undefined) {
        return rej(new Error('store.set: objeto con id obligatorio'));
      }
      var r = transaccion(coleccion, 'readwrite').put(obj);
      r.onsuccess = function () { res(obj); };
      r.onerror = function () { rej(r.error); };
    });
  }

  function idbDel(coleccion, id) {
    return promesaDe(function (res, rej) {
      var r = transaccion(coleccion, 'readwrite').delete(id);
      r.onsuccess = function () { res(true); };
      r.onerror = function () { rej(r.error); };
    });
  }

  function idbCount(coleccion) {
    return promesaDe(function (res, rej) {
      var r = transaccion(coleccion).count();
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }

  function idbAll(coleccion) {
    return promesaDe(function (res, rej) {
      var items = [];
      var cur = transaccion(coleccion).openCursor();
      cur.onsuccess = function () {
        if (cur.result) { items.push(cur.result.value); cur.result.continue(); }
        else res(items);
      };
      cur.onerror = function () { rej(cur.error); };
    });
  }

  /* ---------------- Emulación en memoria + localStorage ---------------- */
  function memInit() {
    COLECCIONES.forEach(function (c) { mem[c] = new Map(); });
    // recarga desde localStorage (para persistencia mínima en degradación)
    try {
      var raw = localStorage.getItem('flujostock_backup');
      if (raw) {
        var data = JSON.parse(raw);
        COLECCIONES.forEach(function (c) {
          if (data[c]) data[c].forEach(function (o) { mem[c].set(String(o.id), o); });
        });
      }
    } catch (e) { /* sin localStorage: solo memoria */ }
  }
  function memPersist() {
    try {
      var out = {};
      COLECCIONES.forEach(function (c) { out[c] = Array.from(mem[c].values()); });
      localStorage.setItem('flujostock_backup', JSON.stringify(out));
    } catch (e) { /* cuota llena: seguimos solo en memoria */ }
  }
  /**
   * Valida que `c` sea una colección conocida, TAMBIÉN en el camino de memoria.
   *
   * POR QUÉ (defecto destapado 2026-12-04 por tests/store-migracion.test.js):
   * `transaccion()` valida la colección, pero SOLO se usa en el camino
   * IndexedDB. En modo memoria (que es el camino real en gama baja cuando
   * IndexedDB falla por cuota, DEC-002) se accedía a `mem[c]` directo, así que
   * una colección mal escrita reventaba con
   * «Cannot read properties of undefined (reading 'values')» en vez del error
   * legible que el propio store promete. Un mensaje así no le dice nada a
   * nadie y esconde un nombre mal tipeado. Ambos caminos deben responder igual.
   */
  function memCheck(c) {
    if (COLECCIONES.indexOf(c) === -1) {
      throw new Error('store: colección desconocida "' + c + '"');
    }
  }

  function memGet(c, id) { memCheck(c); return Promise.resolve(mem[c].get(String(id))); }
  function memSet(c, o) { memCheck(c); mem[c].set(String(o.id), o); memPersist(); return Promise.resolve(o); }
  function memDel(c, id) { memCheck(c); mem[c].delete(String(id)); memPersist(); return Promise.resolve(true); }
  function memAll(c) { memCheck(c); return Promise.resolve(Array.from(mem[c].values())); }
  function memCount(c) { memCheck(c); return Promise.resolve(mem[c].size); }

  /* ---------------- API pública (delega a implementación activa) ---------------- */
  var impl = null;
  var listo = null;   // promesa de init() mientras el store aún no está abierto

  /**
   * Asegura que hay una implementación activa ANTES de tocarla.
   *
   * POR QUÉ (bug real, 2026-09-29): `init()` es ASÍNCRONO (abre IndexedDB) y
   * algunos consumidores consultan el store apenas se carga su script —
   * `indicador_sync` llama a `refrescar()` en su arranque, sin esperar a
   * `DOMContentLoaded` ni a `boot()`. Cuando IndexedDB tarda, esas consultas
   * llegaban con `impl === null` y la app se caía con
   * «Cannot read properties of null (reading 'all')».
   *
   * Antes esto NO se podía atrapar: `all()` lanzaba de forma SÍNCRONA al
   * construir el argumento de la promesa, así que el `.catch()` del llamador
   * nunca llegaba a verlo. Era una condición de carrera real.
   *
   * Ahora se ESPERA a que el store esté listo en vez de caerse. Si `init()`
   * nunca fue llamado, se llama aquí: el store se auto-inicializa y ninguna
   * consulta puede perder datos por llegar temprano.
   */
  function asegurar() {
    if (impl) return Promise.resolve();
    if (!listo) {
      // init() aún no se llamó (o falló en silencio): se inicializa ahora.
      return init();
    }
    return listo;
  }

  function get(c, id) { return asegurar().then(function () { return impl.get(c, id); }); }
  function set(c, o) { return asegurar().then(function () { return impl.set(c, o); }); }
  function del(c, id) { return asegurar().then(function () { return impl.del(c, id); }); }
  function all(c) { return asegurar().then(function () { return impl.all(c); }); }
  function count(c) { return asegurar().then(function () { return impl.count(c); }); }

  function init() {
    if (listo) return listo;   // idempotente: llamarlo dos veces no reabre la base
    // detecta soporte de IndexedDB
    var soportado = (typeof indexedDB !== 'undefined');
    if (!soportado) {
      enMemoria = true;
      memInit();
      impl = {
        get: memGet, set: memSet, del: memDel, all: memAll, count: memCount
      };
      listo = Promise.resolve({ modo: 'memoria' });
      return listo;
    }
    listo = abrirDB().then(function (d) {
      db = d;
      // maneja cierre/reapertura si el navegador lo cierra
      d.onclose = function () { db = null; };
      impl = {
        get: idbGet, set: idbSet, del: idbDel, all: idbAll, count: idbCount
      };
      return { modo: 'indexeddb' };
    }).catch(function (err) {
      // IndexedDB falló (cuota, privado): degradar a memoria
      console.warn('[store] degradando a memoria por error:', err);
      enMemoria = true;
      memInit();
      impl = {
        get: memGet, set: memSet, del: memDel, all: memAll, count: memCount
      };
      return { modo: 'memoria' };
    });
    return listo;
  }

  /**
   * Acumula datos en una colección tipo "cola" (array bajo una clave).
   * Útil para op_pendiente: cola de operaciones offline a sincronizar.
   * @param {string} coleccion
   * @param {string|number} id    - clave de la cola (siempre 'cola')
   * @param {*} dados             - elemento a encolar
   * @returns {Promise<*>} snapshot del array resultante
   */
  function push(coleccion, id, dados) {
    return all(coleccion)
      .then(function (lista) {
        var fila = lista.find(function (x) { return String(x.id) === String(id); });
        var arr = (fila && Array.isArray(fila.items)) ? fila.items.slice() : [];
        arr.push(dados);
        return set(coleccion, { id: id, items: arr });
      });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.store = {
    init: init,
    get: get,
    set: set,
    del: del,
    all: all,
    count: count,
    push: push,
    modoActual: function () { return enMemoria ? 'memoria' : 'indexeddb'; },
    colecciones: COLECCIONES.slice()
  };
})(window);

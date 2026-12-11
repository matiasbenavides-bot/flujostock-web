/* ============================================================
 * CORE / sync.js
 * Capa de sincronización offline-first.
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007), DEC-001
 * Responsabilidad: garantizar que las operaciones registradas
 * offline (venta, merma, pedido) se acumulan en la cola
 * `op_pendiente` y se envían por lotes al servidor cuando hay
 * conectividad. Nunca pierde datos por falta de red.
 *
 * TRANSPORTE INYECTABLE:
 * En esta fase el backend aún no está definido (§6.6 → "a definir").
 * Por eso sync.js NO asume URL ni contrato HTTP: expone
 * `config.exportar(batch)` para que el boot/la app le inyecte la
 * función que de verdad envía el lote al servidor cuando exista.
 * Si no hay exportador configurado, las operaciones SOLO se
 * acumulan en la cola local (sin pérdida) y se marcan pendientes.
 *
 * API pública (window.FlujoStock.core.sync):
 *   registrar(op)              → Promise (encola op; dispara sincronizar)
 *   sincronizar()              → Promise<resultado> (intenta vaciar cola)
 *   pendientes()               → Promise<op[]>  (snapshot de la cola)
 *   config({ exportar, limiteLote, marcarEnviada })
 * ============================================================ */
(function (global) {
  'use strict';

  var COLA = 'op_pendiente';
  var CLAVE = 'cola';

  var opciones = {
    // función que envía un lote de operaciones al servidor
    exportar: null,
    // tamaño máximo de lote por envío
    limiteLote: 50,
    offline: true
  };

  /**
   * Configura el transporte de sincronización.
   * @param {object} cfg
   *   - exportar(batch: op[]) => Promise (debe resolver con ops exitosas)
   *   - limiteLote: number
   */
  function config(cfg) {
    if (cfg.exportar !== undefined) opciones.exportar = cfg.exportar;
    if (cfg.limiteLote !== undefined) opciones.limiteLote = cfg.limiteLote;
  }

  /** snapshot de la cola de operaciones pendientes */
  function pendientes() {
    return global.FlujoStock.core.store.all(COLA)
      .then(function (filas) {
        var fila = filas.find(function (f) { return String(f.id) === CLAVE; });
        return (fila && Array.isArray(fila.items)) ? fila.items : [];
      });
  }

  /** encola una operación y dispara la sincronización si hay red */
  /**
   * Encola una operación para el servidor.
   *
   * ══════════════════════════════════════════════════════════════
   * 🔴 F4 (2026-12-04) — LA REGLA: `registrar()` NO ESPERA A LA RED.
   *
   * ANTES esta función hacía `return sincronizar()` DENTRO de la promesa
   * que devolvía. Como `sincronizar()` intenta contactar el servidor y
   * espera el timeout cuando no hay servidor, el llamador quedaba colgado:
   *
   *   MEDIDO en el navegador (app real, sin backend):
   *     escritura LOCAL de la venta .........    5 ms
   *     `sync.registrar()` completo ......... 2.610 ms
   *
   *   522 veces más lento. Y el patrón estaba repetido en **14 llamadas de
   *   8 módulos**, incluida `mod_ventas` — o sea, el camino crítico del
   *   negocio: el almacenero toca «cobrar» y la pantalla no responde.
   *   En `mod_reposicion` ya se había parcheado a mano (D5 del traspaso
   *   anterior); el resto quedaba vivo.
   *
   * Ahora `registrar()` cumple DOS responsabilidades y termina:
   *   1. encola en `op_pendiente` (offline-first, DEC-001) — local, ~5 ms
   *   2. DISPARA el intento de subida y NO lo espera
   *
   * El llamador recibe `{encolada, enviada:false, pendientes}` en cuanto el
   * dato está a salvo en el store. La subida ocurre aparte: si el servidor
   * no está, la op queda en la cola para el próximo intento, que es
   * exactamente el comportamiento que el proyecto ya tiene probado.
   *
   * ⚠ Lo que NO se pierde: la operación queda persistida ANTES de intentar
   * la red. Un fallo de red nunca puede borrar un dato del almacenero.
   */
  function registrar(op) {
    if (!op || !op.tipo || !op.entidad) {
      return Promise.reject(new Error('sync.registrar: op con tipo y entidad obligatorios'));
    }
    op.ts = (op.ts !== undefined) ? op.ts : global.FlujoStock.core.tokens.ahora();

    return global.FlujoStock.core.store.push(COLA, CLAVE, op)
      .then(function () {
        // aviso a quien le interese (dashboard) — no bloquea
        global.FlujoStock.core.events.emit('sync.pendiente', { total: 1 });

        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          opciones.offline = true;
          return { encolada: true, enviada: false, pendientes: 1, offline: true };
        }

        // DISPARO, NO ESPERA (F4). Si falla, la op ya está en la cola.
        try {
          var p = sincronizar();
          if (p && typeof p.catch === 'function') {
            p.catch(function (err) {
              // silencio deliberado: sin red no es un error, es el modo normal
              if (typeof console !== 'undefined' && console.warn) {
                console.warn('[sync] subida diferida (la op queda en cola):', err && err.message);
              }
            });
          }
        } catch (e) { /* sin red: la op queda en cola */ }

        return { encolada: true, enviada: false, pendientes: 1, diferida: true };
      });
  }

  /**
   * Envía la cola al servidor por lotes (si hay exportador y red).
   * @returns {Promise<{enviadas, pendientes, offline, error?}>}
   */
  function sincronizar() {
    var store = global.FlujoStock.core.store;
    return pendientes().then(function (ops) {
      if (!ops.length) return { enviadas: 0, pendientes: 0 };

      // sin transporte configurado: solo acumular (no hay pérdida)
      if (typeof opciones.exportar !== 'function') {
        return { enviadas: 0, pendientes: ops.length, offline: opciones.offline };
      }

      var lote = ops.slice(0, opciones.limiteLote);
      return opciones.exportar(lote)
        .then(function (idsExitosos) {
          // idsExitosos: array de ids estables que el backend confirmó.
          // Limpiamos EXACTAMENTE esas ops del lote (por datos.id si existe,
          // si no por ts). Las no confirmadas quedan en la cola (conserva
          // sin pérdida — DEC-001). Fix 2026-09-01: antes se descartaba el
          // lote completo con ops.slice(limit), perdiendo manejo fino.
          var exitosos = idsExitosos || [];
          var set = {};
          exitosos.forEach(function (id) { set[String(id)] = true; });
          var restantes = ops.filter(function (o) {
            var d = o.datos || {};
            var idEstable = (d.id !== undefined) ? d.id
              : (d.productoId !== undefined) ? d.productoId
              : o.ts;
            return !set[String(idEstable)];
          });
          return store.set(COLA, { id: CLAVE, items: restantes })
            .then(function () {
              return {
                enviadas: ops.length - restantes.length,
                pendientes: restantes.length
              };
            });
        })
        .catch(function (err) {
          // red/error: la cola se conserva intacta
          return { enviadas: 0, pendientes: ops.length, error: true, razon: String(err) };
        });
    });
  }

  // eventos de conectividad
  function inicializar() {
    function alOnline() { opciones.offline = false; sincronizar(); }
    global.addEventListener('online', alOnline);
    global.addEventListener('offline', function () { opciones.offline = true; });
    return sincronizar();
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.sync = {
    config: config,
    registrar: registrar,
    sincronizar: sincronizar,
    pendientes: pendientes,
    inicializar: inicializar
  };
})(window);

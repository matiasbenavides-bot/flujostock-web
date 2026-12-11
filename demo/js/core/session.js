/* ============================================================
 * CORE / session.js
 * Configuración y sesión local del local (tenant mínimo).
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: guardar la identidad/configuración del local
 * (nombre, RUT opcional). El login completo multi-local está
 * marcado "a definir" en el documento maestro (§6.6): en esta fase
 * la sesión es LOCAL y simple (un local por dispositivo).
 *
 * API pública (window.FlujoStock.core.session):
 *   cargar()               → Promise<objeto de sesión>
 *   guardar(parcial)       → Promise<objeto> (merge y persiste)
 *   datos()                → snapshot actual (síncrono)
 * ============================================================ */
(function (global) {
  'use strict';

  var CLAVE = 'sesion';

  var DEFAULTS = {
    id: CLAVE,
    nombreLocal: 'Mi Almacén',
    ruc: '',           // RUT opcional
    instalado: false,  // true tras completar Módulo 1 (carga hábil)
    versionApp: '0.1.0'
  };

  var actual = null;

  function _copiar(o) { return JSON.parse(JSON.stringify(o)); }

  /** snapshot actual (síncrono) */
  function datos() {
    return _copiar(actual || DEFAULTS);
  }

  /** carga (o crea) la sesión desde el store */
  function cargar() {
    var store = global.FlujoStock.core.store;
    return store.get(CLAVE, CLAVE).then(function (existente) {
      if (existente && existente.nombreLocal !== undefined) {
        actual = Object.assign({}, DEFAULTS, existente);
      } else {
        actual = Object.assign({}, DEFAULTS);
        // primer arranque: persistir defaults
        return store.set(CLAVE, actual).then(function () { return datos(); });
      }
      return datos();
    });
  }

  /** persiste la sesión (merge sobre la actual) */
  function guardar(parcial) {
    var store = global.FlujoStock.core.store;
    if (!actual) actual = Object.assign({}, DEFAULTS);
    Object.assign(actual, parcial || {});
    return store.set(CLAVE, actual).then(function () { return datos(); });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.session = {
    cargar: cargar,
    guardar: guardar,
    datos: datos
  };
})(window);

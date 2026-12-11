/* ============================================================
 * CORE / events.js
 * Bus de eventos pub/sub mínimo (sin dependencias).
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: permitir que los módulos se comuniquen SIN
 * acoplarse entre sí (regla R2). Un módulo publica un hecho
 * ("venta.registrada") y no sabe ni le importa quién escucha.
 * Si un subscriptor lanza un error, no afecta a los demás ni
 * al publicador (aislamiento).
 *
 * API pública (colgada en window.FlujoStock.core.events):
 *   .on(tema, fn)      → suscribe; devuelve función para desuscribir
 *   .emit(tema, datos) → publica; notifica a todos los suscriptores
 *                          de forma aislada (try/catch por suscriptor)
 * ============================================================ */
(function (global) {
  'use strict';

  var topicos = Object.create(null); // { topico: [fn, fn, ...] }

  /**
   * Suscribe una función a un tema.
   * @param {string} tema  - tema (ej: "venta.registrada")
   * @param {Function} fn  - callback(fn(datos))
   * @returns {Function}   - unsubscribe() para desuscribirse
   */
  function on(tema, fn) {
    if (!tema || typeof fn !== 'function') {
      throw new Error('events.on: tema y callback obligatorios');
    }
    if (!topicos[tema]) topicos[tema] = [];
    topicos[tema].push(fn);
    return function desuscribir() {
      var lista = topicos[tema];
      if (!lista) return;
      var idx = lista.indexOf(fn);
      if (idx !== -1) lista.splice(idx, 1);
    };
  }

  /**
   * Publica un hecho en un tema. Cada suscriptor se ejecuta en su
   * propio try/catch: el error de uno NO rompe el resto (DEC-007).
   * Se notifica a quienes escuchan el tema EXACTO y también a los
   * que escuchan el comodín '*' (recibiendo tema + datos).
   * @param {string} tema   - tema a publicar
   * @param {*}      datos  - payload del evento
   * @returns {void}
   */
  function emit(tema, datos) {
    notificarAsync(tema, datos, topicos[tema]);
    notificarAsync(tema, datos, topicos['*']);
  }

  function notificarAsync(tema, datos, lista) {
    if (!lista || !lista.length) return;
    // copia para tolerar desuscripciones durante la iteración
    var copia = lista.slice();
    for (var i = 0; i < copia.length; i++) {
      try {
        copia[i](datos, tema);
      } catch (err) {
        // el error de un suscriptor no debe derribar a los demás
        console.error('[events] suscriptor falló en "' + tema + '":', err);
      }
    }
  }

  // Exponer en el namespace global del proyecto
  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.events = {
    on: on,
    emit: emit
  };
})(window);

/* ============================================================
 * CORE / confirm.js — Diálogos de la app: CONFIRMACIÓN y AVISO (Promise)
 * FlujoStock · Arquitectura ULTRA MODULAR (DEC-007)
 *
 * Provee dos API que reemplazan los diálogos NATIVOS del navegador
 * (window.confirm / window.alert) por un modal PROPIO de la app
 * (.merma-modal overlay bottom-sheet), coherente con el resto de la UI:
 *
 *   core.confirmar({ titulo?, mensaje, confirmar, cancelar })
 *     -> Promise<boolean>   (decisión: Sí/Confirmar = true; Cancelar/fondo/× = false)
 *   core.aviso({ titulo?, mensaje, detalle?, aceptar })
 *     -> Promise<true>      (informa; un solo botón "Entendido"; fondo/× descarta)
 *
 * Ambas son INYECTABLES: un módulo o un test puede reemplazar
 * `core.confirmar`/`core.aviso` por su propia implementación (p. ej.
 * responder siempre true/false en pruebas) sin acoplarse al DOM. Esto
 * mantiene las funciones de negocio puras y testeables sin navegador.
 *
 * No depende del almacén: solo crea DOM sobre document.body. Si no hay
 * document (off-node), confirmar/aviso resuelven su valor por defecto
 * salvo que algo lo inyecte (confirmar=false, aviso=true) para no colgar
 * a los callers en tests puros.
 *
 * La capa de overlay es UN SOLO creador interno (crearModal) compartido por
 * ambas API (DRY): un archivo = una familia de diálogos de la app.
 * ============================================================ */
(function (global) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
      // colapsa saltos de línea del resumen en espacios (texto plano en el modal)
      .replace(/\n/g, '<br>');
  }

  /** Creador común del overlay .merma-modal.
   *  @param opts      { titulo, mensaje, detalle, cierraFondo, cerrable, fueraDelBrowser }
   *  @param acciones  [{ data, cls, label, valor }] — un botón por acción.
   *  Devuelve Promise del valor de la acción tocada; fondo/× resuelven a `opts.cierraFondo`.
   */
  function crearModal(opts, acciones) {
    if (typeof document === 'undefined' || !document.body || !document.createElement) {
      // fuera del navegador: resuelve el valor por defecto sin colgar al caller.
      return Promise.resolve(opts.fueraDelBrowser || false);
    }
    return new Promise(function (resolver) {
      /*
       * ⚠️ UN MODAL CIERRA AL ANTERIOR (2026-12-04).
       *
       * DEFECTO MEDIDO: en el flujo de Solicitar se acumularon TRES overlays
       * `.merma-modal` abiertos a la vez, todos con z-index 100. El clic del
       * usuario aterrizaba en el que estaba más arriba en el DOM, no en el que
       * veía en pantalla — por eso «Confirmar solicitud» abría un teclado de
       * cantidad en vez de confirmar, y por eso parecía que «no hacía nada».
       *
       * Un modal es EXCLUSIVO por definición: si se abre uno, el anterior ya
       * no es lo que el usuario está mirando. Se cierra antes de montar.
       *
       * Solo aplica a los creados por `core.confirmar` (los avisos y
       * confirmaciones). Los overlays con formulario (cifra, peso) manejan su
       * propio ciclo y no pasan por acá.
       */
      try {
        Array.prototype.forEach.call(
          document.querySelectorAll('.merma-modal'),
          function (m) { if (m.parentNode) m.parentNode.removeChild(m); }
        );
      } catch (e) { /* sin DOM completo: seguir */ }

      var overlay = document.createElement('div');
      overlay.className = 'merma-modal';
      var caja = document.createElement('div');
      caja.className = 'merma-modal-caja';
      var accionesHtml = acciones.map(function (a) {
        return '<button class="btn' + (a.cls ? ' ' + a.cls : '') + '" data-' + a.data + '  tabindex="0">' +
          esc(String(a.label)) + '</button>';
      }).join('');
      caja.innerHTML = [
        '<div class="merma-modal-hd">',
          '<b>' + esc(String(opts.titulo || '')) + '</b>',
          (opts.cerrable ? '<button class="merma-modal-cer" data-m-cerrar aria-label="Cerrar">×</button>' : ''),
        '</div>',
        '<p class="cf-msg">' + esc(String(opts.mensaje || '')) + '</p>',
        (opts.detalle ? '<div class="cf-detalle">' + esc(String(opts.detalle)) + '</div>' : ''),
        acciones.length ? '<div class="cf-acciones">' + accionesHtml + '</div>' : ''
      ].join('');
      overlay.appendChild(caja);

      var terminado = false;
      function resolverFinal(v) {
        if (terminado) return;
        terminado = true;
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolver(v);
      }
      var cerrarValor = opts.cierraFondo;   // valor al que resuelve fondo y (si aplica) ×
      // fondo: tap fuera del caja
      overlay.addEventListener('click', function (ev) {
        var t = ev.target;
        if (t === overlay) { resolverFinal(cerrarValor); return; }
        if (t && t.getAttribute) {
          if (opts.cerrable && t.getAttribute('data-m-cerrar') !== null) { resolverFinal(cerrarValor); return; }
          acciones.forEach(function (a) {
            if (t.getAttribute('data-' + a.data) !== null) resolverFinal(a.valor);
          });
        }
      });
      document.body.appendChild(overlay);
    });
  }

  /** CONFIRMACIÓN sí/no — decisión del usuario. fondo/× = cancelar (false). */
  function confirmarDefault(opts) {
    opts = opts || {};
    return crearModal({
      titulo: opts.titulo || 'Confirmar', mensaje: opts.mensaje || '', detalle: opts.detalle,
      cierraFondo: false, cerrable: true, fueraDelBrowser: false
    }, [
      { data: 'confirm-no',  label: opts.cancelar || 'Cancelar', cls: '',      valor: false },
      { data: 'confirm-si',  label: opts.confirmar || 'Aceptar', cls: 'go',    valor: true  }
    ]);
  }

  /** AVISO informativo — no hay decisión: un botón "Entendido". El fondo o ×
   *  (si se muestra) descartan (resuelven true: ya se vio). Fuera del navegador
   *  resuelve true para que el flujo informado no se detenga en tests. */
  function avisoDefault(opts) {
    opts = opts || {};
    return crearModal({
      titulo: opts.titulo || 'Aviso', mensaje: opts.mensaje || '', detalle: opts.detalle,
      cierraFondo: true, cerrable: false, fueraDelBrowser: true
    }, [
      { data: 'aviso-ok', label: opts.aceptar || 'Entendido', cls: 'go', valor: true }
    ]);
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.confirmar = confirmarDefault;
  ns.core.aviso = avisoDefault;
})(window);

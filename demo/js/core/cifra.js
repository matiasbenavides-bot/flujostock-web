/* ============================================================
 * CORE / cifra.js — Modal de entrada NUMÉRICA (teclado táctil)
 *
 * Patrón SOLO ESCRITURA (DEC-014): en vez de slider arrastrable
 * (fricción real en gama baja), las cifras se ingresan con un modal
 * estilizado con teclado numérico 3×3. Este core centraliza el modal
 * para que los módulos que piden dinero/cantidades (Precios, Editar,
 * Categorías, futuros) NO dupliquen el overlay (DRY sobre
 * ultra-modular: los módulos consumen el core, no se acoplan entre
 * sí — DEC-007).
 *
 * API (window.FlujoStock.core.cifra):
 *   abrir({ titulo, valorInicial [, moneda, unidad, decimales] })
 *     → Promise<number|null>
 *     Resuelve con el valor numérico cuando el usuario presiona "Listo",
 *     o null si cancela/cierra. Un clic en C reinicia.
 *
 *   moneda=true (default): formato CLP $12.345, siempre entero.
 *   moneda=false          : cantidad/entero puro (etiqueta en `unidad`).
 *   decimales=true        : (solo con moneda=false) permite parte decimal
 *                           en la numeración (kg con coma). La tecla "C"
 *                           cede su puesto a la coma "," (se conserva "⌫").
 *   El cambio es ADITIVO: si no se pasa decimales, el comportamiento es
 *   exactamente igual al original.
 *
 * El overlay se inyecta en document.body y reutiliza las clases del
 * canon (`.merma-modal*`, `.cifra-pantalla`, `.cifra-teclado` de
 * main.css). TESTEABLE por estructura (pitfall 17): el overlay queda
 * como último child del body con data-cf-*.
 * ============================================================ */
(function (global) {
  'use strict';

  function tokens() {
    try { return global.FlujoStock.core.tokens; } catch (e) { return null; }
  }
  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  /** 3 columnas (grid de main.css). En decimal la coma ocupa el puesto de 'C'. */
  function teclas(decimales) {
    if (decimales) {
      return ['1','2','3','4','5','6','7','8','9',',','0','⌫'];
    }
    return ['1','2','3','4','5','6','7','8','9','⌫','0','C'];
  }

  /** Da formato al contenido actual de la pantalla (string de pulsación). */
  function pintarTexto(m, digitos, unidad) {
    var t = tokens();
    if (m) { // moneda: CLP, el texto es solo dígitos enteros
      var n = Number(digitos) || 0;
      return t && t.fmtCLP ? t.fmtCLP(n) : ('$' + n);
    }
    // cantidad: muestra tal cual (con coma si la hay) + unidad
    return String(digitos === '' ? '0' : digitos) + (unidad ? (' ' + unidad) : '');
  }

  /**
   * @param {object} opts
   * @param {string}  [opts.titulo='Ingresa una cifra']
   * @param {number}  [opts.valorInicial=0]
   * @param {boolean} [opts.moneda=true]    true=CLP entero; false=cantidad
   * @param {string}  [opts.unidad]         etiqueta bajo pantalla (cantidad)
   * @param {boolean} [opts.decimales=false] true=cantidad con decimales (kg)
   * @returns {Promise<number|null>}
   */
  function abrir(opts) {
    opts = opts || {};
    var titulo = opts.titulo || 'Ingresa una cifra';
    var init   = Number(opts.valorInicial);
    init = isFinite(init) ? init : 0;
    var moneda   = opts.moneda !== false;
    var decimales = !moneda && opts.decimales === true;
    var unidad = (moneda)
      ? (opts.unidad || 'pesos chilenos')
      : (opts.unidad || '');
    var MAX_ENT_DIG = 7;   // dígitos enteros máximos (cantidad)
    var MAX_MON_DIG = 9;   // dígitos moneda (igual al tope original)
    var MAX_DEC = 2;       // decimales máximos (kg)

    // Estado inicial de la cadena de pulsaciones.
    function initTexto() {
      if (decimales) {
        // "1234" o "12.35" → "12,35"
        return String(init).replace('.', ',');
      }
      return String(Math.round(init));
    }
    var texto = initTexto();

    return new Promise(function (resolve) {
      var overlay = document.createElement('div');
      overlay.className = 'merma-modal';
      overlay.innerHTML =
        '<div class="merma-modal-caja cifra-modal">' +
          '<div class="merma-modal-hd"><b>' + esc(titulo) + '</b>' +
            '<button class="merma-modal-cer" data-cf-cerrar aria-label="Cerrar">×</button></div>' +
          '<div class="cifra-pantalla" data-cf-pantalla></div>' +
          '<div class="cifra-unidad">' + esc(unidad) + '</div>' +
          '<div class="cifra-teclado">' +
            teclas(decimales).map(function (k) {
              var cls = k === '⌫' ? 'acc' : k === 'C' ? 'acc del' : 'num';
              return '<button class="cifra-tecla ' + cls + '" data-cf-tecla="' + k + '">' + k + '</button>';
            }).join('') +
          '</div>' +
          '<div class="cifra-acciones">' +
            '<button class="btn" data-cf-cancelar>Cancelar</button>' +
            '<button class="cta" data-cf-listo>Listo</button>' +
          '</div>' +
        '</div>';

      var pantalla = overlay.querySelector ? overlay.querySelector('[data-cf-pantalla]') : null;

      function repintar() {
        if (pantalla) pantalla.textContent = pintarTexto(moneda, texto, unidad);
      }

      /** Resuelve el número final, o null si entrada inválida/vacía. */
      function parsear() {
        var limpio = String(texto).replace(/[^0-9,]/g, '');
        if (limpio === '' || limpio === ',') return null;
        var num = parseFloat(limpio.replace(',', '.'));
        if (isNaN(num) || num < 0) return null;
        if (decimales) num = Math.round(num * Math.pow(10, MAX_DEC)) / Math.pow(10, MAX_DEC);
        else num = Math.round(num);
        return num;
      }

      /** Maneja cada tecla pulsada. */
      function pulsar(tecla) {
        if (tecla === 'C') { texto = ''; repintar(); return; }
        if (tecla === '⌫') { texto = texto.slice(0, -1); repintar(); return; }
        if (tecla === ',') {
          if (!decimales) return;
          if (texto.indexOf(',') !== -1) return;              // una sola coma
          if (texto === '') texto = '0';                       // ",5" → "0,5"
          texto += ',';
          repintar();
          return;
        }
        // dígito
        if (!decimales) {
          // Si el input parte en '0' (placeholder sin editar), el 1er dígito lo
          // REEMPLAZA (no concatena → no queda "05", "$065"). Un valor distinto de 0
          // (init real) sí se concatena normal ("550"+3 = "5503").
          texto = (texto === '0' ? tecla : (texto + tecla)).slice(0, MAX_MON_DIG);
          repintar();
          return;
        }
        // decimal
        var idx = texto.indexOf(',');
        if (idx === -1) {
          texto = (texto === '0' ? tecla : (texto + tecla)).slice(0, MAX_ENT_DIG); // reemplaza 0 placeholder
        } else {
          var parteDec = texto.slice(idx + 1);
          if (parteDec.length < MAX_DEC) texto = texto + tecla;
        }
        repintar();
      }

      if (overlay.querySelectorAll) {
        overlay.querySelectorAll('[data-cf-tecla]').forEach(function (t) {
          t.addEventListener('click', function () {
            var k = (t.dataset && t.dataset.cfTecla !== undefined)
              ? t.dataset.cfTecla
              : (t.getAttribute ? t.getAttribute('data-cf-tecla') : '');
            pulsar(k);
          });
        });
      }

      var terminado = false;
      function cerrar(val) {
        if (terminado) return;
        terminado = true;
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolve(val);
      }

      if (overlay.querySelector) {
        var bCerrar = overlay.querySelector('[data-cf-cerrar]');
        if (bCerrar) bCerrar.addEventListener('click', function () { cerrar(null); });
        var bCancel = overlay.querySelector('[data-cf-cancelar]');
        if (bCancel) bCancel.addEventListener('click', function () { cerrar(null); });
        overlay.addEventListener('click', function (ev) { if (ev.target === overlay) cerrar(null); });
        var bListo = overlay.querySelector('[data-cf-listo]');
        if (bListo) bListo.addEventListener('click', function () {
          var num = parsear();
          if (num === null) { if (pantalla) pantalla.textContent = 'Revisa el número'; return; }
          cerrar(num);
        });
      }
      document.body.appendChild(overlay);
      repintar();
    });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.cifra = { abrir: abrir };
})(window);

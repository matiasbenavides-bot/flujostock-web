/* ============================================================
 * CORE / peso.js — Entrada de PESO de balanza para venta de GRANEL
 * FlujoStock · DEC-014 (teclado propio) · bloque granel 2026-09-08
 *
 * PROBLEMA QUE RESUELVE (dueño):
 *  - El granel se recibe/vende PESANDO de verdad la balanza (450 g, 0,43 kg...),
 *    NO por porciones fijas de 250 g que enredan el precio (pérdida por mal cálculo).
 *  - El almacenero debe poder ELIGIR si escribe en GRAMOS (más natural, la balanza
 *    chilena marca en g casi siempre) o en KILOS.
 *  - Mientras escribe VE en vivo el total que cobrará (feedback, no parece
 *    "congelado"), redondeado a la DECENA en pesos ($10, regla efectivo Chile).
 *
 * Gracias al canon (cifra), reutiliza el modal y el teclado numérico. Internamente
 * conserva SIEMPRE el peso en GRAMOS (entero) como fuente de verdad: así nunca pierde
 * gramos por redondear kg. Si el usuario entra en kg, se convierte a gramos exactos
 * (Math.round(kg*1000)) al confirmar/cambiar.
 *
 * API (window.FlujoStock.core.peso):
 *   abrir({ titulo, precioKg, valorInicialKg?, unidadInicial?, etiquetaValor?, montoExacto? })
 *     → Promise<{g:number, kg:number, monto:number} | null>
 *     Resuelve con el peso a vender cuando pulsa "Listo", o null si cancela.
 *       g     : gramos enteros exactos (431 = 431 g)          — fuente de verdad
 *       kg    : = g/1000 (ej 0.431)                           — para stock/sync
 *       monto : decena de pesos (redondearDecenaCLP(g/1000*precioKg)) — COBRO en efectivo.
 *               Con montoExacto:true (p.ej. MERMA al costo) el monto es EXACTO, sin
 *               redondeo a decena → el reporte de pérdidas queda fiel.
 *     Abrir con 0 gramos y "Listo" muestra "Revisa el peso" y NO cierra (revisa).
 *
 * NOTA sobre 0: no se permite confirmar peso 0; cerrar cancela (null).
 * ============================================================ */
(function (global) {
  'use strict';

  function coreNS() { return (global.FlujoStock && global.FlujoStock.core) || {}; }
  function tok() { return coreNS().tokens; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }
  function fmtCLP(v) { var t = tok(); return t && t.fmtCLP ? t.fmtCLP(v) : ('$' + v); }
  function decena(v) { var t = tok(); return t && t.redondearDecenaCLP ? t.redondearDecenaCLP(v) : (Math.round(v / 10) * 10); }
  function fmtKg(kg) { return String(kg).replace('.', ','); }

  /** Detección de ayuda: convierte un kg (0.43) a su texto en la unidad elegida. */
  function aUnidad(g, unidad) {
    if (unidad === 'kg') {
      var kg = g / 1000;
      // hasta 3 decimales para no perder gramos; qta ceros finales para legibilidad
      return fmtKg(Math.round(kg * 1000) / 1000);
    }
    return String(g);
  }

  /** Convierte el texto digitado en la unidad al número de gramos (entero). 0 si inválido. */
  function textoAGramas(texto, unidad) {
    var limpio = String(texto).replace(/[^0-9,]/g, '');
    if (limpio === '' || limpio === ',') return 0;
    if (unidad === 'g') {
      if (limpio.indexOf(',') !== -1) return 0; // en gramos no cabe coma (entero)
      var gi = parseInt(limpio, 10);
      return isNaN(gi) || gi < 0 ? 0 : gi;
    }
    // kg (admite coma)
    var kg = parseFloat(limpio.replace(',', '.'));
    if (isNaN(kg) || kg < 0) return 0;
    return Math.round(kg * 1000); // kg → gramos exactos
  }

  /** Monto exacto a COBRAR (decena $10, regla efectivo Chile) dado el peso en gramos. */
  function montoPorGramos(g, precioKg) {
    return decena((g / 1000) * precioKg);
  }

  /** Monto EXACTO en CLP (sin redondeo a decena) dado el peso en gramos.
   *  Se usa en contextos que NO son un cobro en efectivo (p.ej. valorar una
   *  MERMA/rotura al costo): la pérdida debe ser exacta (costo × kg), no
   *  múltiplo de $10. La venta normal sigue usando montoPorGramos (decena). */
  function montoPorGramosExacto(g, valorKg) {
    return Math.round((g / 1000) * valorKg);
  }

  /** teclas visibles según la unidad (en kg se necesita coma; en g enteros) */
  function teclasPara(unidad) {
    if (unidad === 'kg') return ['1','2','3','4','5','6','7','8','9',',','0','⌫'];
    return ['1','2','3','4','5','6','7','8','9','⌫','0','C'];
  }

  /**
   * @param {object} opts
   * @param {string}  opts.titulo        ej. "Queso mantecoso"
   * @param {number}  opts.precioKg      CLP por kilogramo (precio de venta o costo,
   *                                     según el contexto que lo invoque)
   * @param {number}  [opts.valorInicialKg]  kg ya tecleados (0 por defecto)
   * @param {string}  [opts.unidadInicial='g'] 'g' | 'kg'
   * @param {string}  [opts.etiquetaValor='Precio'] etiqueta del valor por kg mostrado
   *                                     ("Precio" en venta; "Costo" en merma/rotura)
   * @param {boolean} [opts.montoExacto=false] true → el monto NO se redondea a la
   *                                     decena (pérdida al costo exacta); false → regla
   *                                     efectivo Chile para el cobro (venta)
   * @returns {Promise<{g:number,kg:number,monto:number}|null>}
   */
  function abrir(opts) {
    opts = opts || {};
    var T = 'Ingresa el peso';
    var titulo = opts.titulo || T;
    var precioKg = Number(opts.precioKg) || 0;
    var etiquetaValor = opts.etiquetaValor || 'Precio';
    var montoExacto = !!opts.montoExacto;   // false por defecto: venta (decena)
    var unidad = opts.unidadInicial === 'kg' ? 'kg' : 'g';
    var g0 = Math.round((Number(opts.valorInicialKg) || 0) * 1000); // kg→g
    var gIni = Math.max(0, g0);

    return new Promise(function (resolve) {
      var overlay = document.createElement('div');
      overlay.className = 'merma-modal';
      var teclas = teclasPara(unidad);
      overlay.innerHTML =
        '<div class="merma-modal-caja cifra-modal">' +
          '<div class="merma-modal-hd"><b>' + esc(titulo) + '</b>' +
            '<button class="merma-modal-cer" data-peso-cerrar aria-label="Cerrar">×</button></div>' +
          '<div class="cifra-unidad" style="margin:2px 0 6px;font-weight:700">' +
            esc(etiquetaValor) + ': ' + fmtCLP(precioKg) + ' /kg</div>' +
          /* selector gramos/kilos */
          '<div style="display:flex;gap:8px;justify-content:center;margin:2px 0 8px">' +
            '<button class="cifra-tecla" data-peso-unidad="g" style="flex:1;background:' + (unidad === 'g' ? 'var(--brand,#7cb342)' : '') + ';color:' + (unidad === 'g' ? '#fff' : '') + '">GRAMOS</button>' +
            '<button class="cifra-tecla" data-peso-unidad="kg" style="flex:1;background:' + (unidad === 'kg' ? 'var(--brand,#7cb342)' : '') + ';color:' + (unidad === 'kg' ? '#fff' : '') + '">KILOS</button>' +
          '</div>' +
          '<div class="cifra-pantalla" data-peso-pantalla></div>' +
          '<div class="cifra-unidad" data-peso-unidad-label></div>' +
          /* total en vivo (feedback cuando se teclea) */
          '<div class="cifra-unidad" data-peso-total data-estado=off style="margin:6px 0 2px;font-size:16px;font-weight:800;color:var(--brand-deep,#7a9e37)"></div>' +
          '<div class="cifra-teclado" data-peso-teclado>' +
            teclas.map(function (k) {
              var cls = k === '⌫' ? 'acc' : k === 'C' ? 'acc del' : 'num';
              return '<button class="cifra-tecla ' + cls + '" data-peso-tecla="' + k + '">' + k + '</button>';
            }).join('') +
          '</div>' +
          '<div class="cifra-acciones">' +
            '<button class="btn" data-peso-cancelar>Cancelar</button>' +
            '<button class="cta" data-peso-listo>Listo</button>' +
          '</div>' +
        '</div>';

      var elPantalla = overlay.querySelector && overlay.querySelector('[data-peso-pantalla]');
      var elTotal = overlay.querySelector && overlay.querySelector('[data-peso-total]');
      var elUnidad = overlay.querySelector && overlay.querySelector('[data-peso-unidad-label]');
      var elTeclado = overlay.querySelector && overlay.querySelector('[data-peso-teclado]');

      // texto digitado (depende de la unidad que se escoja)
      var texto = aUnidad(gIni, unidad);   // ej "431" (g) o "0,431" (kg)
      // Un 0 real (sin editar) es un PLACEHOLDER: se ve "0" pero, al pulsar el 1er
      // dígito, se REEMPLAZA (no concatena → no queda "05", "065"). Valía para 'g';
      // ahora también para 'kg' (bug 2026-09-08: al abrir en kilos el "0" se pegaba
      // al primer dígito). En la pantalla sigue mostrándose "0" vía repintar.
      if (texto === '0') texto = '';

      function repintar() {
        if (!elPantalla) return;
        // pantalla mayor: el valor en la unidad elegida
        var mostrado = unidad === 'g'
          ? (texto === '' ? '0' : texto) + ' g'
          : (texto === '' ? '0' : (texto + ' kg'));
        elPantalla.textContent = mostrado;
        if (elUnidad) elUnidad.textContent = unidad === 'g' ? 'gramos' : 'kilogramos';
        var g = textoAGramas(texto, unidad);
        // Total en vivo: solo si hay precio y peso>0
        if (elTotal) {
          if (precioKg > 0 && g > 0) {
            var monto = montoExacto ? montoPorGramosExacto(g, precioKg) : montoPorGramos(g, precioKg);
            elTotal.textContent = 'Total: ' + fmtCLP(monto);
            elTotal.setAttribute('data-estado', 'on');
          } else {
            elTotal.textContent = '';
            elTotal.setAttribute('data-estado', 'off');
          }
        }
      }

      function rerenderUnidadSel() {
        if (!overlay.querySelectorAll) return;
        overlay.querySelectorAll('[data-peso-unidad]').forEach(function (b) {
          var act = b.getAttribute && (b.getAttribute('data-peso-unidad') || b.dataset.pesoUnidad) === unidad;
          b.style.background = act ? 'var(--brand,#7cb342)' : '';
          b.style.color = act ? '#fff' : '';
        });
      }

      function cambiarUnidad(nueva) {
        if (nueva === unidad) return;
        var g = textoAGramas(texto, unidad); // interpreta con la unidad actual
        unidad = nueva;
        texto = aUnidad(g, nueva);
        if (texto === '0') texto = '';   // placeholder: mismo trato en g y kg
        // reconstruye teclado (g: con 'C'; kg: con ',')
        if (elTeclado) {
          elTeclado.innerHTML = teclasPara(unidad).map(function (k) {
            var cls = k === '⌫' ? 'acc' : k === 'C' ? 'acc del' : 'num';
            return '<button class="cifra-tecla ' + cls + '" data-peso-tecla="' + k + '">' + k + '</button>';
          }).join('');
          bindTeclas();       // los nodos del teclado se recrearon: re-enlaza UNA vez
        }
        rerenderUnidadSel();
        repintar();
      }

      function pulsar(tecla) {
        if (tecla === 'C') { texto = ''; repintar(); return; }
        if (tecla === '⌫') { texto = texto.slice(0, -1); repintar(); return; }
        if (tecla === ',') {
          if (unidad !== 'kg' || texto.indexOf(',') !== -1) return;
          texto = (texto === '' ? '0' : texto) + ',';
          repintar();
          return;
        }
        // dígito
        if (unidad === 'g') {
          texto = (texto + tecla).slice(0, 6);          // hasta 999999 g (1 tonelada)
        } else {
          var cIdx = texto.indexOf(',');
          if (cIdx === -1) {
            texto = (texto + tecla).slice(0, 6);
          } else {
            var pDec = texto.slice(cIdx + 1);
            if (pDec.length < 3) texto = texto + tecla; // hasta 0,001 kg = 1 g
          }
        }
        repintar();
      }

      function bindTeclas() {
        if (overlay.querySelectorAll) {
          overlay.querySelectorAll('[data-peso-tecla]').forEach(function (t) {
            t.addEventListener('click', function () {
              var k = (t.dataset && t.dataset.pesoTecla !== undefined)
                ? t.dataset.pesoTecla
                : (t.getAttribute ? t.getAttribute('data-peso-tecla') : '');
              pulsar(k);
            });
          });
        }
      }

      /* cerrar */
      var terminado = false;
      function cerrar(val) {
        if (terminado) return;
        terminado = true;
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolve(val);
      }

      if (overlay.querySelectorAll) {
        // toggles de unidad
        overlay.querySelectorAll('[data-peso-unidad]').forEach(function (b) {
          b.addEventListener('click', function () {
            var u = (b.dataset && b.dataset.pesoUnidad !== undefined)
              ? b.dataset.pesoUnidad
              : (b.getAttribute ? b.getAttribute('data-peso-unidad') : '');
            cambiarUnidad(u);
          });
        });
        bindTeclas();
        // cerrar
        var xclose = overlay.querySelector('[data-peso-cerrar]');
        if (xclose) xclose.addEventListener('click', function () { cerrar(null); });
        var cancel = overlay.querySelector('[data-peso-cancelar]');
        if (cancel) cancel.addEventListener('click', function () { cerrar(null); });
        overlay.addEventListener('click', function (ev) { if (ev.target === overlay) cerrar(null); });
        var listo = overlay.querySelector('[data-peso-listo]');
        if (listo) listo.addEventListener('click', function () {
          var g = textoAGramas(texto, unidad);
          if (g <= 0) { if (elPantalla) elPantalla.textContent = 'Revisa el peso'; return; }
          var monto = montoExacto ? montoPorGramosExacto(g, precioKg) : montoPorGramos(g, precioKg);
          cerrar({ g: g, kg: g / 1000, monto: monto, unidad: unidad });
        });
      }
      document.body.appendChild(overlay);
      rerenderUnidadSel();
      repintar();
    });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.peso = {
    abrir: abrir,
    // Helpers puros (expuestos para tests headless sin DOM): conversión g<->kg y monto.
    // Única fuente de la regla efectivo Chile (no duplicado en el módulo de venta).
    textoAGramas: textoAGramas,
    montoPorGramos: montoPorGramos,
    montoPorGramosExacto: montoPorGramosExacto,
    redondearDecena: decena
  };
})(window);

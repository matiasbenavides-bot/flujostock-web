/* ============================================================
 * MOD / mod_impuestos.js — BLOQUE A · Pantalla: IVA DEL MES (F29)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: MOSTRAR la posición de IVA. No calcula:
 * delega en `core/tributario` (puro, 14 tests).
 *
 * ══════════════════════════════════════════════════════════════
 * LAS DOS REGLAS QUE ESTA PANTALLA HACE VISIBLES (clases del TP):
 *
 *  semana 11 — «el IVA no es un costo, es CRÉDITO contra el IVA de tus
 *  ventas». Por eso se muestran las DOS columnas: lo que cobraste y lo que
 *  pagaste. Mostrar solo el débito hace que el almacén pague de más.
 *
 *  semana 14 — «débito menos crédito. Sólo hay TRES resultados posibles y
 *  cada uno tiene una consecuencia distinta. NINGUNO EXIME DE PRESENTAR.»
 *  Por eso el aviso de declarar va en los tres casos, incluido el cero.
 *
 * LENGUAJE: no se dice «débito fiscal» a secas. Se dice «IVA que cobraste»
 * y «IVA que pagaste», que es lo que el almacenero reconoce. El término
 * técnico va entre paréntesis para quien lo necesite.
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_impuestos';
  var core = null;
  var cache = { ventas: [], facturas: [] };
  var periodo = 'mes';   // hoy | semana | mes | mesAnterior

  function entradas() { return ['venta', 'factura_proveedor']; }
  function salidas() { return []; }   // solo lectura

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  function cargar() {
    var store = core.store;
    return Promise.all([
      store.all('venta'),
      store.all('factura_proveedor')
    ]).then(function (r) {
      cache.ventas = r[0] || [];
      cache.facturas = r[1] || [];
      return cache;
    });
  }

  /* ===================== vista ===================== */

  function activar() {
    return '<h2 class="sec">IVA del mes</h2>' +
      '<div class="subtab" id="imp-periodos">' +
        '<button class="subtab-btn" data-per="hoy">Hoy</button>' +
        '<button class="subtab-btn" data-per="semana">7 días</button>' +
        '<button class="subtab-btn on" data-per="mes">Este mes</button>' +
        '<button class="subtab-btn" data-per="mesAnterior">Mes pasado</button>' +
      '</div>' +
      '<div id="imp-cuerpo"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    var sel = document.getElementById('imp-periodos');
    if (sel) {
      sel.addEventListener('click', function (ev) {
        var b = ev.target.closest ? ev.target.closest('[data-per]') : null;
        if (!b) return;
        Array.prototype.forEach.call(sel.children, function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        periodo = b.dataset.per;
        pintar();
      });
    }
    cargar().then(pintar).catch(function (err) {
      console.error('[mod_impuestos] error al cargar:', err);
      var el = document.getElementById('imp-cuerpo');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer los datos.</p>';
    });
  }

  function onEvento(ev) {
    if (!ev || ev.tipo === 'tanda.registrada' || ev.tipo === 'factura.registrada' || ev.tipo === 'factura.pagada') {
      cargar().then(pintar).catch(function () {});
    }
  }

  /* ===================== pintado ===================== */

  function enRango(x, r) {
    var ts = Number(x && x.ts);
    if (!isFinite(ts)) return false;
    if (r.desde !== undefined && ts < r.desde) return false;
    if (r.hasta !== undefined && ts > r.hasta) return false;
    return true;
  }

  function pintar() {
    var el = document.getElementById('imp-cuerpo');
    if (!el) return;

    var T = core.tributario;
    var t = core.tokens;
    var rango = core.contable.rangoDe(periodo, t.ahora());

    // Las facturas se filtran por tsEmision (cuándo se recibió la factura),
    // no por ts (cuándo se creó el registro): el crédito se toma en el mes
    // en que la factura existe.
    var ventasPer = cache.ventas.filter(function (v) { return enRango(v, rango); });
    var facturasPer = cache.facturas.filter(function (f) {
      var ts = Number(f && (f.tsEmision !== undefined && f.tsEmision !== null ? f.tsEmision : f.ts));
      if (!isFinite(ts)) return false;
      if (rango.desde !== undefined && ts < rango.desde) return false;
      if (rango.hasta !== undefined && ts > rango.hasta) return false;
      return true;
    });

    var p = T.posicionIva(ventasPer, facturasPer);

    // ---------- sin actividad ----------
    if (!ventasPer.length && !facturasPer.length) {
      el.innerHTML =
        '<div class="card pad" style="text-align:center">' +
          '<p style="font-size:14px;color:var(--ink-soft);margin:0">' +
          'Sin ventas ni facturas en este período.</p>' +
        '</div>';
      return;
    }

    // ---------- el resultado, en grande ----------
    var etiqueta, clase, explicacion;
    if (p.estado === 'a_pagar') {
      etiqueta = 'Te toca pagar al SII';
      clase = 'neg';
      explicacion = 'Cobraste más IVA del que pagaste. La diferencia se entera al SII.';
    } else if (p.estado === 'remanente') {
      etiqueta = 'Queda a tu favor';
      clase = 'pos';
      explicacion = 'Pagaste más IVA del que cobraste. Esa plata NO se pierde: ' +
        'queda como remanente para el mes siguiente.';
    } else {
      etiqueta = 'No te toca pagar ni queda a favor';
      clase = '';
      explicacion = 'Cobraste exactamente el mismo IVA que pagaste.';
    }

    var bloque =
      '<div class="card pad" style="text-align:center;margin-bottom:12px">' +
        '<div style="font-size:13px;color:var(--ink-soft);font-weight:600;margin-bottom:6px">' +
          etiqueta + '</div>' +
        '<div class="val ' + clase + '" id="imp-posicion" ' +
          'style="font-size:30px;font-weight:800;letter-spacing:-1px">' +
          t.fmtCLP(p.posicion) + '</div>' +
        '<p style="font-size:12px;color:var(--ink-soft);margin:8px 0 0">' + explicacion + '</p>' +
      '</div>';

    // ---------- las dos columnas ----------
    var detalle =
      '<h2 class="sec">Cómo se llega a ese número</h2>' +
      '<div class="card pad">' +
        '<div class="cont-linea"><span>IVA que cobraste (débito)</span>' +
          '<b>' + t.fmtCLP(p.debito) + '</b></div>' +
        '<div class="cont-linea"><span>− IVA que pagaste (crédito)</span>' +
          '<b>' + t.fmtCLP(p.credito) + '</b></div>' +
        '<div class="cont-linea total"><span>= ' +
          (p.estado === 'remanente' ? 'A tu favor' : (p.estado === 'a_pagar' ? 'A pagar' : 'Diferencia')) +
          '</span><b class="' + clase + '">' + t.fmtCLP(p.posicion) + '</b></div>' +
      '</div>';

    // ---------- IVA perdido (semana 11) ----------
    var perdido = '';
    if (p.noRecuperable > 0) {
      perdido =
        '<div class="cont-aviso" style="border-color:var(--danger)">' +
          '<b>' + t.fmtCLP(p.noRecuperable) + ' de IVA no lo puedes descontar</b>' +
          '<span>Hay facturas marcadas como no deducibles. Ese IVA es un COSTO ' +
          'de verdad, no un crédito contra tus ventas.</span>' +
        '</div>';
    }

    // ---------- aviso de declarar (LOS TRES ESTADOS) ----------
    var declarar =
      '<div class="cont-aviso">' +
        '<b>Tienes que declarar el F29 igual</b>' +
        '<span>Declarar no es pagar. Aunque el monto sea cero o quede a favor, ' +
        'la declaración del mes se presenta siempre. Si no se presenta, el ' +
        'remanente no queda registrado y se pierde.</span>' +
      '</div>';

    // ---------- contexto ----------
    var contexto =
      '<div class="card pad">' +
        '<div class="cont-linea"><span>Ventas del período</span><b>' + ventasPer.length + '</b></div>' +
        '<div class="cont-linea"><span>Facturas del período</span><b>' + facturasPer.length + '</b></div>' +
      '</div>';

    el.innerHTML = bloque + detalle + perdido + declarar + contexto;
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'IVA',
    icono: 'dinero',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: function () {},
    onEvento: onEvento
  });
})(window);

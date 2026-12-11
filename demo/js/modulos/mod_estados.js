/* ============================================================
 * MOD / mod_estados.js — BLOQUE D · «¿Dónde está la plata?»
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: MOSTRAR los cuatro estados financieros.
 * No calcula: delega en `core/estados` (puro, 13 tests).
 *
 * ══════════════════════════════════════════════════════════════
 * POR QUÉ ESTA PANTALLA EXISTE
 *
 * El almacenero tiene cuatro preguntas distintas y la app contestaba una:
 *
 *   1. ¿Gané?            → «Ganancia» (ya existía)
 *   2. ¿Qué tengo y qué debo?  ← ESTA PANTALLA
 *   3. ¿De dónde salió la plata y a dónde fue? ← ESTA PANTALLA
 *   4. ¿Qué pasó con lo mío?   ← ESTA PANTALLA
 *
 * Y la razón por la que las tres caben juntas: son el MISMO dinero mirado
 * desde tres ángulos. La clase TP lo enseña así, y separarlas en pantallas
 * distintas es lo que hace que el dueño no entienda por qué «ganó» $300.000
 * y en el bolsillo no hay nada.
 *
 * ══════════════════════════════════════════════════════════════
 * LO QUE ESTA PANTALLA NUNCA HACE
 *   - Ocultar un descuadre. Si ACTIVO ≠ PASIVO + PATRIMONIO, se muestra en
 *     ROJO arriba de todo, antes de cualquier cifra.
 *   - Inventar el costo de un producto sin costo. Se informa aparte y el
 *     total se marca como aproximado.
 *   - Mostrar $0 donde no se sabe. Va «no se puede calcular».
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_estados';
  var core = null;
  var cache = { productos: [], ventas: [], mermas: [], fiados: [], facturas: [], movimientos: [], cobranzas: [] };

  function entradas() {
    return ['producto', 'venta', 'merma', 'fiado', 'factura_proveedor', 'movimiento_patrimonio', 'cobranza'];
  }
  function salidas() { return []; }   // solo lectura: no escribe nada

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  function cargar() {
    var store = core.store;
    return Promise.all([
      store.all('producto'),
      store.all('venta'),
      store.all('merma'),
      store.all('fiado'),
      store.all('factura_proveedor'),
      store.all('movimiento_patrimonio'),
      store.all('cobranza')
    ]).then(function (r) {
      cache.productos = r[0] || [];
      cache.ventas = r[1] || [];
      cache.mermas = r[2] || [];
      cache.fiados = r[3] || [];
      cache.facturas = r[4] || [];
      cache.movimientos = r[5] || [];
      cache.cobranzas = r[6] || [];
      return cache;
    });
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ===================== vista ===================== */

  function activar() {
    return '<h2 class="sec">¿Dónde está la plata?</h2>' +
      '<div id="est-cuerpo"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    cargar().then(pintar).catch(function (err) {
      console.error('[mod_estados] error al cargar:', err);
      var el = document.getElementById('est-cuerpo');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer los datos.</p>';
    });
  }

  function pintar() {
    var el = document.getElementById('est-cuerpo');
    if (!el) return;

    var E = core.estados;
    var t = core.tokens;

    if (!E || typeof E.losCuatro !== 'function') {
      el.innerHTML = '<p class="vacio">Falta el módulo de estados.</p>';
      return;
    }

    var todo = E.losCuatro({
      productos: cache.productos,
      ventas: cache.ventas,
      mermas: cache.mermas,
      fiados: cache.fiados,
      facturas: cache.facturas,
      movimientos: cache.movimientos,
      cobranzas: cache.cobranzas
    });

    el.innerHTML =
      bloqueCuadre(todo.cuadre) +
      bloqueSituacion(todo.situacion, t) +
      bloqueResultado(todo.resultado, t) +
      bloqueFlujo(todo.flujo, t) +
      bloquePatrimonio(todo.patrimonio, t) +
      '<p class="vacio" style="margin-top:16px">Los cuatro son el mismo dinero mirado distinto. ' +
        'Si uno no te cuadra con el otro, no es error: son preguntas distintas.</p>';
  }

  /* ---------- 1 · el cuadre (VA PRIMERO, siempre) ---------- */

  function bloqueCuadre(c) {
    if (!c) return '';
    if (c.ok) {
      return '<div class="nota ok" id="est-cuadre-ok">' +
        '<b>Los números cuadran.</b> Lo que tienes menos lo que debes da exactamente lo que es tuyo.' +
        '</div>';
    }
    return '<div class="nota crit" id="est-cuadre-malo">' +
      '<b>Ojo: los números NO cuadran.</b> ' + esc(c.motivo) +
      '</div>';
  }

  /* ---------- 2 · situación financiera ---------- */

  function bloqueSituacion(s, t) {
    if (!s) return '';

    var fila = function (label, valor, clase) {
      return '<div class="cont-linea"><span>' + label + '</span>' +
        '<b' + (clase ? ' class="' + clase + '"' : '') + '>' + t.fmtCLP(valor) + '</b></div>';
    };

    var aviso = s.avisoAproximado
      ? '<div class="nota warn" id="est-aprox">' + esc(s.avisoAproximado) + '</div>'
      : '';

    return '<h2 class="sec">1 · Qué tienes y qué debes</h2>' +
      '<div class="card pad" id="est-situacion">' +
        '<div class="cont-res"><b>Es tuyo</b>' +
          '<span class="val' + (s.patrimonio < 0 ? ' neg' : '') + '" id="est-patrimonio">' +
          t.fmtCLP(s.patrimonio) + '</span></div>' +

        '<div class="cont-linea"><span><b>Tienes</b></span><b>' + t.fmtCLP(s.activo) + '</b></div>' +
        fila('&nbsp;&nbsp;Mercadería en el estante', s.detalle.stock) +
        fila('&nbsp;&nbsp;Te deben (fiado)', s.detalle.teDeben) +
        fila('&nbsp;&nbsp;Cobrado por ventas', s.detalle.efectivoVentas) +

        '<div class="cont-linea total"><span><b>Debes</b></span>' +
          '<b class="' + (s.pasivo > 0 ? 'neg' : '') + '">' + t.fmtCLP(s.pasivo) + '</b></div>' +
        fila('&nbsp;&nbsp;Facturas al proveedor', s.pasivo) +
        aviso +
      '</div>';
  }

  /* ---------- 3 · resultado ---------- */

  function bloqueResultado(r, t) {
    if (!r || !r.disponible) return '';

    var cuerpo;
    if (!r.creible) {
      cuerpo = '<p class="vacio">Todavía no se puede calcular: falta el costo de algunas ventas.</p>';
    } else {
      cuerpo =
        '<div class="cont-res"><b>Ganancia</b>' +
          '<span class="val' + (r.resultado < 0 ? ' neg' : '') + '" id="est-resultado">' +
          t.fmtCLP(r.resultado) + '</span></div>' +
        '<div class="cont-linea"><span>Vendido</span><b>' + t.fmtCLP(r.ingresos) + '</b></div>' +
        '<div class="cont-linea"><span>− Costo de lo vendido</span><b>' + t.fmtCLP(r.costo) + '</b></div>' +
        (r.perdidas
          ? '<div class="cont-linea"><span>− Pérdidas (mermas)</span><b class="neg">' + t.fmtCLP(r.perdidas) + '</b></div>'
          : '');
    }

    return '<h2 class="sec">2 · Cuánto ganaste</h2>' +
      '<div class="card pad" id="est-resultado-card">' + cuerpo + '</div>';
  }

  /* ---------- 4 · flujo de efectivo ---------- */

  function bloqueFlujo(f, t) {
    if (!f) return '';

    var d = f.detalle;
    var dd = f.detalleDueno;

    return '<h2 class="sec">3 · De dónde salió y a dónde fue</h2>' +
      '<div class="card pad" id="est-flujo">' +
        '<div class="cont-linea"><span><b>Por vender y cobrar</b></span>' +
          '<b class="' + (f.operativo < 0 ? 'neg' : 'pos') + '">' + t.fmtCLP(f.operativo) + '</b></div>' +
        '<div class="cont-linea"><span>&nbsp;&nbsp;+ Ventas cobradas</span><b>' + t.fmtCLP(d.entroVentas) + '</b></div>' +
        '<div class="cont-linea"><span>&nbsp;&nbsp;+ Fiados cobrados</span><b>' + t.fmtCLP(d.entroCobros) + '</b></div>' +
        '<div class="cont-linea"><span>&nbsp;&nbsp;− Pagado a proveedores</span><b class="neg">' + t.fmtCLP(d.salioProveedores) + '</b></div>' +

        '<div class="cont-linea"><span><b>Por la plata tuya</b></span>' +
          '<b class="' + (f.dueno < 0 ? 'neg' : 'pos') + '">' + t.fmtCLP(f.dueno) + '</b></div>' +
        '<div class="cont-linea"><span>&nbsp;&nbsp;+ Aportes que pusiste</span><b>' + t.fmtCLP(dd.aportes) + '</b></div>' +
        '<div class="cont-linea"><span>&nbsp;&nbsp;− Retiros que sacaste</span><b>' + t.fmtCLP(dd.retiros) + '</b></div>' +

        '<div class="nota" style="margin-top:10px">' +
          '<b>Sacar plata para ti NO es un gasto del negocio.</b> ' +
          'Va en una línea aparte porque no perdiste: te pagaste.' +
        '</div>' +
      '</div>';
  }

  /* ---------- 5 · cambios en el patrimonio ---------- */

  function bloquePatrimonio(p, t) {
    if (!p) return '';

    var cuerpo;
    if (!p.creible) {
      cuerpo = '<p class="vacio">No se puede calcular: falta el costo de algunas ventas.</p>';
    } else {
      cuerpo =
        '<div class="cont-res"><b>Tu patrimonio hoy</b>' +
          '<span class="val' + (p.final < 0 ? ' neg' : '') + '" id="est-patrimonio-final">' +
          t.fmtCLP(p.final) + '</span></div>' +
        (p.hayInicial
          ? '<div class="cont-linea"><span>Con lo que empezaste</span><b>' + t.fmtCLP(p.inicial) + '</b></div>'
          : '') +
        '<div class="cont-linea"><span>+ Aportes que pusiste</span><b class="pos">' + t.fmtCLP(p.aportes) + '</b></div>' +
        '<div class="cont-linea"><span>− Retiros que sacaste</span><b class="neg">' + t.fmtCLP(p.retiros) + '</b></div>' +
        '<div class="cont-linea"><span>+ Lo que ganaste</span><b>' + t.fmtCLP(p.resultado) + '</b></div>';
    }

    return '<h2 class="sec">4 · Qué pasó con lo tuyo</h2>' +
      '<div class="card pad" id="est-cambios">' + cuerpo + '</div>';
  }

  /* ===================== eventos ===================== */

  function onEvento(ev) {
    if (!ev || !ev.tema) return;
    var temas = [
      'venta.registrada', 'merma.registrada', 'datos.limpios',
      'fiado.registrado', 'fiado.abonado', 'factura.registrada',
      'factura.pagada', 'patrimonio.registrado', 'producto.actualizado'
    ];
    if (temas.indexOf(ev.tema) === -1) return;
    var el = document.getElementById('est-cuerpo');
    if (!el) return;
    cargar().then(pintar).catch(function (err) {
      console.error('[mod_estados] error al refrescar:', err);
    });
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: '¿Dónde está la plata?',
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

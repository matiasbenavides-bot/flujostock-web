/* ============================================================
 * MÓDULO 5 — mod_mermas.js (VERSIÓN: REPORTE solamente)
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. NO importa otros módulos.
 *
 * RESPONSABILIDAD (rediseñado por decisión del dueño, Opción A):
 * El REGISTRO de mermas ya NO vive aquí. La pérdida se descarta
 * desde la pantalla de VENTAS (mod_ventas: overlay contextual por
 * producto) para evitar fricción. Este módulo es SOLO el REPORTE:
 *   - Total perdido al mes (dinero).
 *   - Historial de mermas del mes.
 *   - Escucha el evento "merma.registrada" (emitido por mod_ventas)
 *     para refrescar el total en tiempo real. (R2: comunicación por
 *     eventos, nunca llamada directa a mod_ventas.)
 *
 * Entradas (lee): merma[], producto[]
 * Salidas (escribe): — (solo lectura / reporte)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_mermas';
  var core = null;

  var MOTIVOS = {
    rotura:     'Rotura / daño',
    vencimiento: 'Vencimiento',
    consumo:    'Consumo interno'
  };

  function entradas() { return ['merma', 'producto']; }
  function salidas() { return []; }   // es solo lectura (reporte)

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  /** mermas del mes en curso (day 1 hasta ahora) */
  function cargarMermasMes() {
    var store = core.store;
    var d = new Date();
    var inicioMesTs = Math.floor(new Date(d.getFullYear(), d.getMonth(), 1).getTime() / 1000);
    return store.all('merma').then(function (mermas) {
      return mermas.filter(function (m) { return m.ts >= inicioMesTs; });
    });
  }

  /* ---------- evento: refresh en tiempo real ---------- */
  function onEvento(ev) {
    if (!core) return;
    if (ev.tema === 'merma.registrada') {
      // refrescar sólo si la vista está montada (id app es de otro módulo,
      // pero esta vista es la actual si mod_mermas está activo). Se usa un
      // pequeño retardo para no disputar el refresh de mod_ventas.
      setTimeout(function () { pintarReporte(); }, 60);
    }
  }

  /* ---------- vista: reporte ---------- */
  function activar() {
    return '' +
      '<h2 class="sec">Pérdidas por merma</h2>' +
      '<div class="total-loss"><b>Total perdido este mes</b><span class="val" id="mermas-total">—</span></div>' +
      '<div class="card pad" style="margin-bottom:12px">' +
        '<p style="font-size:12.5px;color:var(--ink-soft)">' +
        'Para descartar un producto por pérdida, toca su <b>nombre</b> en la pantalla ' +
        '<b>Vender</b> y elige la opción de descarte.</p>' +
      '</div>' +
      '<h2 class="sec">Historial del mes</h2>' +
      '<div id="mermas-historial"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    pintarReporte();
  }

  function pintarReporte() {
    var totalEl = document.getElementById('mermas-total');
    var histEl = document.getElementById('mermas-historial');
    if (!totalEl || !histEl) return; // vista no montada (p.ej. refresco por evento)
    var store = core.store;
    Promise.all([cargarMermasMes(), store.all('producto')]).then(function (r) {
      var mermas = r[0], productos = r[1];
      var nomPorId = {};
      productos.forEach(function (p) { nomPorId[p.id] = p.nombre; });

      // total
      var total = mermas.reduce(function (a, m) { return a + (m.monto || 0); }, 0);
      totalEl.textContent = '-' + core.tokens.fmtCLP(total);

      // historial (más reciente primero, máx 30)
      if (!mermas.length) {
        histEl.innerHTML = '<p class="vacio">Sin mermas este mes. ¡Bien!</p>';
        return;
      }
      histEl.innerHTML = mermas.slice().reverse().slice(0, 30).map(function (m) {
        var etq = MOTIVOS[m.motivo] || m.motivo;
        var p = productos.find(function (pr) { return pr.id === m.productoId; });
        var suf = p && p.unidad === 'granel_kg' ? ' kg' : ' un';
        return '<div class="merma">' +
          '<span class="em">' + core.icons.tachado + '</span>' +
          '<div class="nm"><b>' + (nomPorId[m.productoId] || m.productoId) + '</b>' +
          '<span>' + etq + ' · ' + m.qty + suf + '</span></div>' +
          '<div class="amt">' + core.tokens.fmtCLP(m.monto) + '</div>' +
        '</div>';
      }).join('');
    }).catch(function (err) {
      console.error('[mod_mermas] error al pintar reporte:', err);
    });
  }

  function desactivar() {}

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Pérdidas',
    icono: 'mermas',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

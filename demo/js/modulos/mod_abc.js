/* ============================================================
 * MÓDULO 2 — mod_abc.js
 * Clasificación ABC por Rotación
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. NO importa otros módulos.
 *
 * Responsabilidad:
 *  - Mantener la clasificación A/B/C de cada producto según su
 *    rotación (pct de ventas del período). Regla de negocio:
 *      A (Alto)  ≥ 70% de las ventas
 *      B (Medio) ≥ 50%
 *      C (Bajo)  < 50%
 *  - Detectar CAPITAL INMOVILIZADO: productos C con stock alto
 *    (dinero parado que "atrapa" el almacenero).
 *  - Persistir el resultado en producto.abc (el STORE es el canal
 *    compartido — regla R2). Otros módulos leen abc desde el store,
 *    NO importan a mod_abc.
 *
 * Entradas (lee): venta[], producto[], stock[]
 * Salidas (escribe): producto.abc
 *
 * Vista: resumen informativo de la clasificación (contadores + capital).
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_abc';
  var core = null;

  function entradas() { return ['producto', 'venta', 'stock']; }
  function salidas() { return ['producto']; }

  function init(_core) {
    core = _core;
    // recálculo inicial (si hay datos) al arrancar
    return Promise.resolve().then(recalcular);
  }

  /**
   * Recalcula la clasificación ABC de todos los productos por RANKING de $
   * de venta acumulado en el período — Pareto del almacén (la INTENCIÓN
   * documentada en tokens.js, que la implementación previa no cumplía:
   * asignaba A a un % individual ≥0.70 → a lo sumo 1 producto "Alto").
   *
   * Regla de reparto (Ajustado a Pareto / 70-20-10):
   *  - Ordeno los productos por $ de venta del período (de mayor a menor).
   *  - A = los primeros que juntos acumulen hasta el 70% del $ total.
   *  - B = los siguientes que acumulen hasta el 90% del $ total.
   *  - C = el resto (incluye los que no vendieron).
   *  Esto reproduce la realidad de un almacén: pocos ítems concentran casi
   *  todas las ventas (A/B) y la mayoría son "cola" (C).
   *  Capital inmovilizado: C con stock alto = dinero parado (heurística).
   */
  function recalcular() {
    if (!core) return Promise.resolve();
    var store = core.store;
    return Promise.all([
      store.all('producto'),
      store.all('venta'),
      store.all('stock')
    ]).then(function (r) {
      var productos = r[0], ventas = r[1], stocks = r[2];
      if (!productos.length) return; // sin catálogo todavía

      // $ de venta acumulado por producto y stock actual.
      var ventaPorId = {};
      var totalGeneral = 0;
      ventas.forEach(function (v) {
        ventaPorId[v.productoId] = (ventaPorId[v.productoId] || 0) + (Number(v.monto) || 0);
        totalGeneral += Number(v.monto) || 0;
      });
      var stockPorId = {};
      stocks.forEach(function (s) {
        var q = Number(s.qty) || 0;
        stockPorId[s.productoId] = (stockPorId[s.productoId] || 0) + q;
      });

      // Umbrales Pareto sobre el $ total vendido.
      var umbralA = totalGeneral * 0.70; // hasta aquí = A
      var umbralB = totalGeneral * 0.90; // hasta aquí = B (siguiente 20%)

      // Ranking de $ por producto (mayor primero). Los sin venta van a C.
      var ranking = productos.slice().sort(function (a, b) {
        return (ventaPorId[b.id] || 0) - (ventaPorId[a.id] || 0);
      });

      var acumulado = 0;
      var letraPorId = {};
      ranking.forEach(function (p) {
        var v = ventaPorId[p.id] || 0;
        if (v <= 0) { letraPorId[p.id] = 'C'; return; }   // sin ventas → C
        acumulado += v;
        if (acumulado <= umbralA) letraPorId[p.id] = 'A';
        else if (acumulado <= umbralB) letraPorId[p.id] = 'B';
        else letraPorId[p.id] = 'C';
      });

      var promesas = productos.map(function (p) {
        var stock = stockPorId[p.id] || 0;
        var letra = letraPorId[p.id] || 'C';
        var inmovilizado = (letra === 'C' && stock > 30);
        if (p.abc !== letra || p.inmovilizado !== inmovilizado) {
          return store.set('producto', Object.assign({}, p, { abc: letra, inmovilizado: inmovilizado }));
        }
        return null;
      });
      return Promise.all(promesas);
    }).catch(function (err) {
      console.error('[mod_abc] error al recalcular:', err);
    });
  }

  /* ---------- evento: reacciona a nuevas ventas para actualizar rotación ---------- */
  function onEvento(ev) {
    if (!core) return;
    if (ev.tema === 'venta.registrada') {
      // recalcular con un pequeño retardo para no bloquear la UI
      setTimeout(recalcular, 0);
    }
  }

  /* ---------- vista: resumen ABC + capital inmovilizado ---------- */
  function activar() {
    var html = '<h2 class="sec">Rotación (ABC)</h2>' +
      '<div class="abc" id="abc-resumen" style="margin-bottom:12px">' +
        '<div class="card blk" style="border-left:4px solid var(--danger)"><span class="sw" style="background:var(--danger)"></span>Alto<br>·</div>' +
        '<div class="card blk" style="border-left:4px solid var(--warn)"><span class="sw" style="background:var(--warn)"></span>Medio<br>·</div>' +
        '<div class="card blk" style="border-left:4px solid var(--brand-deep)"><span class="sw" style="background:var(--brand-deep)"></span>Bajo<br>·</div>' +
      '</div>' +
      '<div class="card pad" id="abc-inmovilizado" style="margin-bottom:10px">' +
        '<b>Capital inmovilizado</b>' +
        '<div style="font-size:12px;color:var(--ink-soft);margin-top:4px" id="abc-cap">Calculando…</div>' +
      '</div>' +
      '<div id="abc-listado"></div>' +
      '<p class="vacio">La clasificación se actualiza solo con cada venta.</p>';
    return html;
  }

  function despuesMontar() {
    pintarResumen();
  }

  /** pinta el resumen ABC leyendo los datos del store (canal compartido) */
  function pintarResumen() {
    if (!core) return;
    var store = core.store;
    var app = document.getElementById('app');
    if (!app) return;
    var contABC = document.getElementById('abc-resumen');
    var ahoraTs = (core.tokens && core.tokens.ahora) ? core.tokens.ahora() : Math.floor(Date.now() / 1000);

    Promise.all([store.all('producto'), store.all('venta')]).then(function (r) {
      var productos = r[0], ventas = r[1];

      // Sector de rotación: velocidad real por producto (una sola pasada).
      // Se calcula ANTES de pintar porque la lista lo consume.
      _cacheVel = calcularVelocidades(productos, ventas, ahoraTs);
      _cacheVel.ahoraTs = ahoraTs;

      var conteo = { A: 0, B: 0, C: 0 };
      var capital = 0;
      productos.forEach(function (p) {
        conteo[p.abc] = (conteo[p.abc] || 0) + 1;
        if (p.inmovilizado) capital++;
      });

      if (contABC) {
        // A
        var cA = contABC.children[0];
        if (cA) cA.innerHTML = '<span class="sw" style="background:var(--danger)"></span>Alto<br>' + conteo.A;
        var cB = contABC.children[1];
        if (cB) cB.innerHTML = '<span class="sw" style="background:var(--warn)"></span>Medio<br>' + conteo.B;
        var cC = contABC.children[2];
        if (cC) cC.innerHTML = '<span class="sw" style="background:var(--brand-deep)"></span>Bajo<br>' + conteo.C;
      }
      var cap = document.getElementById('abc-cap');
      if (cap) cap.textContent = capital
        ? capital + ' producto(s) sin rotación con stock alto — dinero parado, evita recomprarlos.'
        : 'Ningún producto marcado como capital inmovilizado.';

      pintarListado(productos);
    });
  }

  function pintarListado(productos) {
    var cont = document.getElementById('abc-listado');
    if (!cont) return;
    // ordena: inmovilizados primero, luego A, B, C
    var orden = { A: 0, B: 1, C: 2 };
    var lista = productos.slice().sort(function (a, b) {
      return (a.inmovilizado === b.inmovilizado) ? (orden[a.abc] - orden[b.abc]) : (a.inmovilizado ? -1 : 1);
    });
    if (!lista.length) { cont.innerHTML = ''; return; }
    cont.innerHTML = lista.map(function (p) {
      var pill = p.abc === 'A' ? 'a' : (p.abc === 'B' ? 'b' : 'c');
      return '<div class="prod" style="cursor:default">' +
        '<span class="em" style="background:var(--surface-soft)">' + (p.abc || 'C') + '</span>' +
        '<div class="nm"><b>' + p.nombre + (p.inmovilizado ? ' <span class="pill ' + pill + '">parado</span>' : '') + '</b>' +
        '<span>' + (p.unidad === 'granel_kg' ? 'kg' : 'un.') + '</span>' +
        filaSector(p) +
        '</div>' +
        '<div class="pr"><span class="pill ' + pill + '">' + (p.abc === 'A' ? 'Alto' : p.abc === 'B' ? 'Medio' : 'Bajo') + '</span></div>' +
      '</div>';
    }).join('');
  }

  /* ---------- SECTOR DE ROTACIÓN (DEC-ROT-01..08 · bloque «rotación clara») --------
   * El sector NO se persiste (DEC-ROT-07): se calcula al vuelo desde la velocidad
   * que ya produce `core.avisoStock.velocidad()` — así nunca queda desfasado.
   * ------------------------------------------------------------------------------ */
  var _cacheVel = null;   // {velPorId, ultimaTsPorId, velAntesPorId, ahoraTs}

  /**
   * Velocidad (unid/día), última venta y velocidad «de antes del silencio».
   *
   * ⚠ [DEC-ROT-13, 2026-10-08] ESTA FUNCIÓN YA NO CALCULA NADA.
   * Antes tenía su PROPIA copia del cálculo (`calcularVelocidades`): leía
   * `v.cantidad` (campo que NO existe en una venta — es `qty`), usaba
   * `Math.floor` donde el resto usa `Math.ceil`, y sumaba TODAS las ventas del
   * histórico dividiendo por un tope de 14 días (velocidad ~4x inflada en un
   * local con meses de uso). Resultado medido: el sector mostraba «Sin datos
   * aún» en el 100% de los productos, aunque el core calculaba bien.
   * El comentario que había acá ARRIBA decía que consumía `core.avisoStock`
   * mientras el código hacía lo contrario: documentaba una garantía falsa.
   * Ahora se LIMITA A ADAPTAR lo que devuelve el motor único (DEC-ROT-09).
   */
  function calcularVelocidades(productos, ventas, ahoraTs) {
    var m = core.avisoStock.velocidad({
      ventas: ventas,
      ahora: ahoraTs,
      diasHistorial: 14,
      diasSilencio: core.rotacion ? core.rotacion.DIAS_SILENCIO : (core.avisoStock.DIAS_SILENCIO || 20)
    });

    var velPorId = {};
    productos.forEach(function (p) {
      velPorId[p.id] = (m.unidadesPorId[p.id] || 0) / m.diasObservados;
    });

    return {
      velPorId: velPorId,
      ultimaTsPorId: m.ultimaVentaPorId,
      velAntesPorId: m.velAntesPorId,   // {} si no corresponde; filaSector lo trata como ausente
      diasObs: m.diasObservados
    };
  }

  /** HTML de la fila de sector (etiqueta + frase explícita, DEC-ROT-03). */
  function filaSector(p) {
    if (!core.rotacion || !_cacheVel) return '';
    var r = core.rotacion.sector({
      velDia: _cacheVel.velPorId[p.id] || 0,
      stock: Number(p.stock) || 0,
      ahoraTs: _cacheVel.ahoraTs,
      ultimaVentaTs: _cacheVel.ultimaTsPorId[p.id] != null ? _cacheVel.ultimaTsPorId[p.id] : null,
      velDiaAntesSilencio: _cacheVel.velAntesPorId[p.id]
    });
    var clase = 'rot-' + r.sector;
    // DEC-ROT-03: se muestra la FRASE completa (cantidad + sector + significado),
    // no solo la etiqueta — el almacenero no debe interpretar una letra ni un color.
    // ⚠ COHERENCIA: si el producto conserva su sector por la excepción (era alto y
    // se detuvo), la cantidad mostrada es la de ANTES del silencio (lo que ES), no
    // la degradada — si no, la frase se contradiría («vende 8 por semana. Se vende
    // mucho» cuando en realidad lleva un mes sin venderse). [DEC-ROT-17] Esa
    // cantidad ya NO se recalcula acá: `core.rotacion` la publica como campo
    // (`unidadesSemanaMostrar`) y las cuatro superficies muestran la MISMA.
    var cantMostrar = core.rotacion.unidadesSemanaMostrar(r);
    var detalle = (r.sector !== 'sin_dato')
      ? '<span class="txt"><b>' + r.etiqueta + '</b> · ' + _cant(cantMostrar) +
        ' por semana. <span class="sig">' + r.texto + '</span></span>'
      : '<span class="txt"><b>Sin datos aún</b> · ' + r.texto + '</span>';
    var aviso = (r.dejoDeVenderse && r.diasSinVender != null)
      ? '<span class="sil">Hace ' + r.diasSinVender + ' días que no vende' +
        (r.sector === 'alta' ? ': revisa por qué' : '') + '</span>' : '';
    return '<span class="sector ' + clase + '"><span class="bar"></span>' + detalle + aviso + '</span>';
  }

  function _cant(n) {
    return core.rotacion.cantidadLegible(n);
  }

  function desactivar() {}

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Rotación',
    icono: 'carga',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

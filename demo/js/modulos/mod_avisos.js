/* ============================================================
 * MÓDULO — mod_avisos.js  (subsección "Avisos", dentro de Productos)
 * Avisos y notificaciones de stock por COBERTURA (decisión del
 * dueño 2026-09-04: "sin configurar nada, avisa lo que se agota en
 * pocos días según la velocidad real de venta")
 *
 * Arquitectura ULTRA MODULAR (DEC-007): solo usa el core.
 * El cálculo DETERMINISTA vive en `core.avisoStock` (una sola
 * fuente para Avisos y, a futuro, Premonición); este módulo SOLO
 * lee y presenta. No escribe nada (no toca store ni sync).
 *
 * Vista (SOLO LECTURA):
 *  - Si NO hay nada crítico/ámbar → cartel verde "Todo en orden".
 *  - Si hay → separa por gravedad y lista cada producto a reponer:
 *      * SIN STOCK (quiebre hoy)      → pill rojo  · "Se agotó"
 *      * ROJO  ≤7 días de cobertura   → pill rojo  · "Se acaba esta semana"
 *      * ÁMBAR ≤15 días de cobertura  → pill ámbar · "Quedan ~N días"
 *    Cada fila muestra velocidad real (~un/día o kg/día) y stock.
 *
 * [DEC-FS-01/06, 2026-10-01] Los umbrales (7 y 15 días) y el semáforo
 * ('rojo'|'ambar'|'verde'|'sin_stock'|'sin_dato') los DEFINE core.avisoStock.
 * Este módulo NO los reinterpreta: los pinta. Antes tenía sus propios 1/2 días
 * y Premonición tenía otros distintos — el mismo producto salía con dos
 * semáforos según la pantalla. Ahora hay un solo motor y una sola verdad.
 *  - Botón único "Ir a Reposición" arriba si hay alertas (atajo).
 *
 * Entradas (lee): venta[], stock[], producto[]
 * Salidas: ninguna. Refresca por eventos de cambio de stock/venta.
 * Nota: la muestra es global (todo el catálogo, ordenado por
 * urgencia), no filtrable por categoría: es un aviso, no un estante.
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_avisos';
  var core = null;

  function entradas() { return ['venta', 'stock', 'producto']; }
  function salidas() { return []; }

  function init(_core) {
    core = _core;
    // [DEC-ROT-17 · T3] `_sectores` lo puebla `pintar()` con el motor único; acá
    // solo se declara para que `lineaSector` nunca lea undefined.
    _sectores = {};
    return Promise.resolve();
  }

  /** Sector de rotación por producto (id → resultado de core.rotacion.sector).
   *  [DEC-ROT-17] Se refresca en cada `pintar()`; si `core.rotacion` no está
   *  cargado queda vacío y las filas se pintan igual que antes. */
  var _sectores = {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  function activar() {
    return '' +
      '<h2 class="sec">Avisos de stock</h2>' +
      '<div id="avisos-resumen"></div>' +
      '<div id="avisos-lista"><p class="vacio">Calculando…</p></div>';
  }

  function despuesMontar() {
    pintar();
  }

  /** herramienta para describir el tiempo restante legible.
   *  [DEC-FS-01] Los textos hablan en SEMANAS cuando corresponde, porque así
   *  piensa el almacenero: "se acaba esta semana" dice más que "7 días". */
  function describirDias(p) {
    var suf = p.unidad === 'granel_kg' ? ' kg' : ' un';
    var stockTxt = 'stock ' + p.stock + (p.unidad === 'granel_kg' ? ' kg' : ' un');
    var velTxt = p.vel >= 0.1
      ? (p.unidad === 'granel_kg'
          ? ('~' + p.vel.toFixed(1) + ' kg/día')
          : ('~' + (Math.round(p.vel * 10) / 10) + ' un/día'))
      : 'ritmo de venta bajo';
    var dias = Math.ceil(p.dias);
    if (p.estado === 'cero') return 'Sin stock: se agotó. Repón para no perder ventas (' + (p.unidad === 'granel_kg' ? 'kg' : 'un') + ')';
    if (p.estado === 'crit') {
      // ≤1 día → hoy; el resto de la semana roja → "esta semana"
      var cuando = p.dias <= 1 ? 'hoy o mañana' : 'esta semana (~' + dias + ' días)';
      return stockTxt + ' · se acaba ' + cuando + ' (' + velTxt + ')';
    }
    if (p.estado === 'med')  return stockTxt + ' · quedan ~' + dias + ' días, menos de la quincena (' + velTxt + ')';
    if (p.estado === 'bajo') return stockTxt + ' · sin ritmo de venta aún (' + velTxt + ')';
    return stockTxt + ' · cubierto ~' + dias + ' días';
  }

  /** gravedad → clase pill + etiqueta corta para el badge derecho.
   *  [DEC-FS-06] Se pinta el SEMÁFORO que devuelve el core, no una regla propia. */
  function pill(p) {
    if (p.semaforo === 'sin_stock') return '<span class="pill a">SIN STOCK</span>';
    if (p.semaforo === 'rojo')      return '<span class="pill a">ESTA SEMANA</span>';
    if (p.semaforo === 'ambar')     return '<span class="pill b">~' + Math.ceil(p.dias) + 'd</span>';
    if (p.semaforo === 'sin_dato')  return '<span class="pill b">sin dato</span>';
    return '<span class="pill c">ok</span>';
  }

  /**
   * [DEC-ROT-17 · T3] Línea de SECTOR DE ROTACIÓN dentro de un aviso.
   *
   * El Dueño pidió que el sector —el lenguaje con el que ya lee la pantalla
   * Rotación— esté también donde se decide una compra. En Avisos se decide
   * REPONER, así que el sector dice si vale la pena reponer: un producto de
   * «rotación muy baja» que se agota no es lo mismo que uno de «rotación alta»
   * que se agota, aunque los dos estén en rojo.
   *
   * ⚠ ADITIVO Y OPCIONAL: usa `_sectores`, que se puebla desde el MISMO motor
   * de velocidad que el resto del módulo (`core.avisoStock.velocidad`) y con
   * `core.rotacion.sector`. Si `core.rotacion` no está cargado, la lista queda
   * exactamente como estaba (DEC-007: el sector nunca rompe la pantalla).
   * Los productos SIN datos no llevan línea: no se inventa un tramo (DEC-ROT-06).
   */
  function lineaSector(id) {
    var r = _sectores[id];
    if (!r || r.sector === 'sin_dato') return '';
    return '<span class="sector-lin rot-' + r.sector + '">' +
      '<i class="bar" aria-hidden="true"></i>' + core.lista.sectorLinea(r) + '</span>';
  }

  // Fila compacta: [unidad] nombre — mensaje de estado; a la derecha pill.
  // Reutiliza .prod-fila (estantería) estéticamente, sin acordeón.
  function filaAviso(p) {
    var em = (p.unidad === 'granel_kg') ? 'KG' : 'UN';
    return '' +
      '<div class="prod-fila">' +
        '<span class="em">' + em + '</span>' +
        '<div class="nm"><b>' + esc(p.nombre) + '</b>' +
          '<span class="stock">' + esc(describirDias(p)) + '</span>' +
          lineaSector(p.id) + '</div>' +
        '<div style="flex:none;text-align:right">' + pill(p) + '</div>' +
      '</div>';
  }

  function pintar() {
    var listaEl = document.getElementById('avisos-lista');
    var resumenEl = document.getElementById('avisos-resumen');
    if (!listaEl || !resumenEl || !core) return;

    Promise.all([core.store.all('producto'), core.store.all('venta'), core.store.all('stock')])
      .then(function (r) {
        // [DEC-ROT-17 · T3] Sector de rotación por producto, del MISMO motor
        // único (`core.avisoStock.velocidad`, DEC-ROT-09) que ya usa `analizar`.
        // Acá NO se recalcula velocidad: se pide al motor y `core.rotacion` la
        // traduce. `core.lista.sectorLinea` redacta la línea con las palabras
        // aprobadas, así este módulo no posee textos de rotación propios.
        _sectores = {};
        if (core.rotacion && core.lista && typeof core.lista.sectorLinea === 'function') {
          var ahoraTs = core.tokens.ahora();
          var mv = core.avisoStock.velocidad({
            ventas: r[1], ahora: ahoraTs,
            diasSilencio: core.rotacion.DIAS_SILENCIO
          });
          var stockDe = {};
          r[2].forEach(function (s) { stockDe[s.productoId] = Number(s.qty) || 0; });
          r[0].forEach(function (p) {
            _sectores[p.id] = core.rotacion.sector({
              velDia: (mv.unidadesPorId[p.id] || 0) / mv.diasObservados,
              stock: stockDe[p.id] || 0,
              ahoraTs: ahoraTs,
              ultimaVentaTs: mv.ultimaVentaPorId[p.id] != null ? mv.ultimaVentaPorId[p.id] : null,
              velDiaAntesSilencio: mv.velAntesPorId[p.id]
            });
          });
        }

        var analisis = core.avisoStock.analizar({
          ventas: r[1], productos: r[0], stock: r[2]
        });

        // encabezado-resumen
        // [DEC-FS-01] El texto usa el lenguaje del negocio (semana / quincena),
        // no el técnico: el dueño decide reposición mirando esto.
        var resum;
        if (!analisis.enOrden) {
          var t = [];
          if (analisis.criticos > 0) t.push('<b class="pill a">' + analisis.criticos + '</b> ' +
            (analisis.criticos === 1 ? 'se acaba esta semana' : 'se acaban esta semana'));
          if (analisis.medios > 0) t.push('<b class="pill b">' + analisis.medios + '</b> ' +
            (analisis.medios === 1 ? 'aguanta menos de la quincena' : 'aguantan menos de la quincena'));
          resum = '<div class="alert med">' +
            '<span class="ic">' + core.icons.alerta + '</span>' +
            '<div><b>Aviso de reposición</b><span>' + t.join(' · ') + '. Revisa los listados abajo.</span></div></div>';
        } else {
          resum = '<div class="alert good">' +
            '<span class="ic">' + core.icons.bien + '</span>' +
            '<div><b>Todo en orden</b><span>Ningún producto se acaba dentro de la semana según tu ritmo actual de venta.</span></div></div>';
        }
        resumenEl.innerHTML = resum;

        // Atajo rápido a Reposición cuando hay alertas
        var atajo = analisis.enOrden ? '' :
          '<button class="btn go" style="width:100%;margin-bottom:10px" data-avisos-reponer>Ir a Reposición y reponer</button>';
        resumenEl.innerHTML = resum + atajo;
        var bRep = resumenEl.querySelector('[data-avisos-reponer]');
        if (bRep) {
          bRep.addEventListener('click', function () {
            try {
              // Aterriza DIRECTO en "Reponer" (mod_reposicion), no en el primer
              // módulo de la sección (Solicitar). Mismo patrón que Carga (DEC-023).
              // REDISEÑO v1 (2026-12-04): la sección pasó de 'secc-reposicion' a
              // 'secc-inventario' (Reposición y Productos se unificaron). El id
              // del módulo NO cambió, solo su sección contenedora.
              if (typeof global.FlujoStock.navegarModulo === 'function') {
                global.FlujoStock.navegarModulo('secc-inventario', 'mod_reposicion');
              } else if (typeof global.FlujoStock.navegar === 'function') {
                global.FlujoStock.navegar('secc-inventario');
              }
            } catch (e) { console.error('[avisos] navegar', e); }
          });
        }

        // listado
        if (!analisis.hayAlerta) {
          if (!r[0].length) {
            listaEl.innerHTML = '<p class="vacio">Aún no hay productos. Carga tu catálogo en "Carga".</p>';
          } else {
            // sin alertas pero mostramos un listado informativo de todo con su pill ok/bajo
            listaEl.innerHTML = '<h2 class="sec">Estado del catálogo</h2>' +
              analisis.porProducto.map(filaAviso).join('');
          }
          return;
        }

        var alertas = analisis.porProducto.filter(function (p) {
          return p.estado === 'cero' || p.estado === 'crit' || p.estado === 'med';
        });
        listaEl.innerHTML = '<h2 class="sec">Prioridad de reposición</h2>' +
          alertas.map(filaAviso).join('');
      })
      .catch(function (err) {
        console.error('[mod_avisos] pintar:', err);
        listaEl.innerHTML = '<p class="vacio">No se pudieron calcular los avisos.</p>';
      });
  }

  // cualquier movimiento de stock/venta invalida el aviso → repinta
  function onEvento(ev) {
    if (!core || !document.getElementById('avisos-lista')) return;
    var temas = {
      'venta.registrada': 1, 'merma.registrada': 1, 'carga.completada': 1,
      'reposicion.registrada': 1, 'datos.limpios': 1
    };
    if (temas[ev.tema]) setTimeout(pintar, 0);
  }

  function desactivar() {}

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Avisos',
    icono: 'alerta',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

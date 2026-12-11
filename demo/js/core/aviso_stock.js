/* ============================================================
 * CORE / aviso_stock.js
 * CÁLCULO PURO DE AVISOS DE STOCK POR COBERTURA (solo lectura)
 *
 * Responsabilidad (decisión del dueño 2026-09-04, "por cobertura,
 * sin configurar nada"): dado el histórico de ventas + catálogo +
 * stock actuales, dice para cada producto «cuántos días de venta le
 * quedan» (velocidad diaria real → cobertura = stock / velocidad) y
 * marca los que están POR AGOTARSE pronto (crit ≤1 día, med ≤2).
 *
 * Por qué un CORE y no un método de módulo: lo consumen DOS vistas —
 * la nueva subsección "Avisos" de Productos (mod_avisos) y (a futuro,
 * punto de mejora de sugerencias) Premonición. DRY sin romper
 * ultra-modularidad (los módulos se apoyan en el core; no se llaman
 * entre sí — DEC-007).
 *
 * Es determinista y NO escribe: recibe ventas/productos/stock y
 * `ahora` (en segundos, inyectable para test), devuelve un objeto.
 * No toca store, no encola sync, no puebla pedido_sugerido.
 *
 * API (window.FlujoStock.core.avisoStock):
 *   velocidad({ ventas, ahora?, diasHistorial? })
 *     → { diasObservados, primeraTs, unidadesPorId }
 *       EL MOTOR ÚNICO DE VELOCIDAD (DEC-ROT-09, 2026-10-08). Antes este
 *       cálculo estaba DUPLICADO en aviso_stock.js y mod_prediccion.js;
 *       una corrección se aplicó a una sola copia y los dos motores
 *       quedaron dando números distintos (DEC-FS-05). Ahora vive acá y
 *       mod_prediccion lo consume. Es PURO: recibe ventas, no lee nada.
 *   analizar({ ventas, productos, stock, ahora?, diasHistorial?, diasAlerta? })
 *     → { porProducto: [ {id,nombre,unidad,abc,proveedor,stock,vel,dias,estado} ],
 *         criticos: number, medios: number, enOrden: boolean }
 *       ordenado por urgencia (días asc; sin vel al final).
 *       estado: 'ok' | 'cero' (sin stock) | 'bajo' |
 *               'crit' (dias real 0..1) | 'med' (real ≤ diasAlerta)
 *   diasLinea(ahora)      → helper fecha/relativo (reservado)
 * ============================================================ */
(function (global) {
  'use strict';

  var DIAS_HISTORIAL = 14; // ventana máxima de ventas para calcular velocidad
  // [DEC-FS-01, 2026-10-01] Umbrales aprobados por el dueño. El color dice
  // CUÁNTOS DÍAS DE VENTA LE QUEDAN al producto, no su rotación histórica.
  //   ≤7 días  → rojo  ('crit')  «se acaba dentro de la semana»
  //   ≤15 días → ámbar ('med')   «media quincena»
  //   >15 días → verde ('ok')
  // ANTES eran 1 y 2 días. Un almacén de barrio repone cada 1-2 semanas: avisar
  // cuando queda UN día es avisar cuando ya se agotó. Y no es lo mismo que el
  // color de ROTACIÓN ABC (rojo/ámbar/azul) de Vender: ese clasifica cuánto
  // ROTA el producto; este dice cuánto DURA. Son dos cosas distintas a
  // propósito, con colores distintos a propósito.
  var DIAS_ROJO = 7;
  var DIAS_AMBAR = 15;

  // [DEC-ROT-12, 2026-10-08] Umbral de silencio de venta. DEBE coincidir con
  // `core.rotacion.DIAS_SILENCIO` (20): acá se usa para medir la velocidad «de
  // antes del silencio» que alimenta la EXCEPCIÓN «era rotación alta»
  // (DEC-ROT-08). Si los dos valores divergieran, el sector se conservaría con
  // un criterio y se mediría con otro. Un test fija la igualdad.
  var DIAS_SILENCIO = 20;

  function _tok() { try { return global.FlujoStock.core.tokens; } catch (e) { return null; } }

  /**
   * ── EL MOTOR ÚNICO DE VELOCIDAD (DEC-ROT-09, 2026-10-08) ──────────────
   *
   * Calcula, de una sola vez, lo que TODO consumidor de velocidad necesita:
   * qué ventas entran en la ventana, cuánto se vendió por producto, y por
   * cuántos días hay que dividir. Antes esto estaba escrito DOS veces
   * (acá y en mod_prediccion.js) y las dos copias eran distintas por
   * dentro aunque hoy den el mismo número — que es exactamente lo que
   * pasó en DEC-FS-05: una corrección se aplicó a una sola copia y los
   * motores divergieron en silencio.
   *
   * PURO y determinista: recibe `ventas` y `ahora`; no lee store ni red.
   *
   * @param {object} args
   *   ventas        {Array}  [{productoId, qty, ts(segundos)}]
   *                           ⚠ El campo de cantidad es `qty` (así lo guardan
   *                           mod_ventas y el seed). NO `cantidad`: ese nombre
   *                           solo existe en el payload de sync al servidor y
   *                           en datos que vienen DE él. Confundirlos hacía
   *                           que la velocidad saliera 0 en silencio.
   *   ahora         {number} segundos (default: tokens.ahora())
   *   diasHistorial {number} ventana en días (default 14)
   *   diasSilencio  {number} umbral de silencio en días (default 20). Solo se
   *                          usa para `velAntesPorId`.
   * @returns {{diasObservados:number, primeraTs:number, unidadesPorId:object,
   *            ultimaVentaPorId:object, velAntesPorId:object}}
   *   diasObservados   divisor de la velocidad (min(hist, max(1, ceil(días))))
   *   primeraTs        segundos de la venta MÁS ANTIGUA de la ventana;
   *                    -Infinity si no hubo ninguna (se declara, no se esconde)
   *   unidadesPorId    { productoId: unidades acumuladas dentro de la ventana }
   *   ultimaVentaPorId { productoId: ts de la última venta (de TODA la historia,
   *                      no solo la ventana): lo necesita el silencio }
   *   velAntesPorId    { productoId: unidades/día medido SOLO con las ventas
   *                      ANTERIORES al silencio, o null si no corresponde }
   *                      Existe para la EXCEPCIÓN «era rotación alta»
   *                      (DEC-ROT-08): un producto estrella detenido conserva su
   *                      sector, y para saber de qué sector ERA hay que medirlo
   *                      con lo que vendía ANTES de callarse — si se midiera con
   *                      el promedio completo, el propio silencio arrastraría el
   *                      promedio y el producto se auto-degradaría.
   */
  function velocidad(args) {
    args = args || {};
    var ventas = args.ventas || [];
    var ahora = Number(args.ahora) || (_tok() ? _tok().ahora() : Date.now() / 1000);
    var hist = Number(args.diasHistorial) || DIAS_HISTORIAL;
    var diasSilencio = Number(args.diasSilencio) || DIAS_SILENCIO;
    var topeS = diasSilencio * 86400;

    // ---- ventas de la ventana reciente --------------------------------
    // El borde: una venta EXACTAMENTE en `limite` ENTRA (se descarta solo si
    // es estrictamente anterior). Es la misma semántica que tenía el módulo.
    var limite = ahora - hist * 86400;
    var unidadesPorId = {};
    var primeraTs = Infinity;          // venta más antigua DENTRO de la ventana
    var ultimaVentaPorId = {};         // última venta de TODA la historia
    var unidAntesPorId = {};           // unidades SOLO de antes del silencio
    var primeraAntesPorId = {};        // primera de esas (para su divisor)
    var ultimaAntesPorId = {};         // última de esas

    ventas.forEach(function (v) {
      var id = v.productoId;
      var q = Number(v.qty) || 0;
      var ts = Number(v.ts) || 0;
      if (!(id in ultimaVentaPorId) || ts > ultimaVentaPorId[id]) ultimaVentaPorId[id] = ts;
      if (ts < limite) {
        // Fuera de la ventana: NO cuenta para la velocidad actual, pero SÍ puede
        // ser histórico «de antes del silencio» (que es justo lo que lo delata).
        if (ahora - ts > topeS) {
          unidAntesPorId[id] = (unidAntesPorId[id] || 0) + q;
          if (!(id in primeraAntesPorId) || ts < primeraAntesPorId[id]) primeraAntesPorId[id] = ts;
          if (!(id in ultimaAntesPorId) || ts > ultimaAntesPorId[id]) ultimaAntesPorId[id] = ts;
        }
        return;
      }
      unidadesPorId[id] = (unidadesPorId[id] || 0) + q;
      if (ts < primeraTs) primeraTs = Number(ts);
    });

    // ---- DÍAS REALMENTE OBSERVADOS [DEC-FS-05, 2026-10-01] ------------
    // ANTES se dividía SIEMPRE por `hist` (14). Un almacén que lleva 3 días de
    // uso dividía sus ventas por 14 → velocidad ~4,7x subestimada → cobertura
    // ~4,7x INFLADA → el semáforo decía «verde, cubierto» a un producto que se
    // agotaba en días. Es la misma corrección que `mod_prediccion` ya tenía
    // (fix R1a, 2026-09-19) y que este motor —el que alimenta los AVISOS— no.
    //   negocio de 3 días   → divisor 3   (velocidad real de estos días)
    //   negocio de 30 días  → divisor 14  (tope: la ventana)
    //   sin ventas          → divisor 1   (neutro; la velocidad quedará en 0)
    var diasObservados = hist;
    if (isFinite(primeraTs)) {
      var transcurridos = Math.ceil((ahora - primeraTs) / 86400);
      diasObservados = Math.min(hist, Math.max(1, transcurridos));
    } else {
      diasObservados = 1;
    }

    // ---- VELOCIDAD «DE ANTES DEL SILENCIO» (DEC-ROT-08, excepción «era alta») --
    // Se mide con las ventas ANTERIORES al silencio y su PROPIO tramo de días.
    // Vivía SOLO en mod_abc.calcularVelocidades; se trae al core para que no
    // haya una copia privada del cálculo (DEC-ROT-09). Sin esto, un producto
    // estrella detenido se auto-degradaría: el silencio arrastraría su promedio.
    var velAntesPorId = {};
    Object.keys(unidAntesPorId).forEach(function (id) {
      var ua = unidAntesPorId[id] || 0;
      var p = primeraAntesPorId[id], u = ultimaAntesPorId[id];
      if (ua > 0 && p != null && u != null) {
        var dA = Math.ceil((u - p) / 86400);
        dA = Math.min(hist, Math.max(1, dA || 1));
        velAntesPorId[id] = ua / dA;
      }
    });

    return {
      diasObservados: diasObservados,
      primeraTs: isFinite(primeraTs) ? primeraTs : -Infinity,
      unidadesPorId: unidadesPorId,
      ultimaVentaPorId: ultimaVentaPorId,
      velAntesPorId: velAntesPorId
    };
  }

  /**
   * Calcula velocidad diaria real (últimos `maxDias` días) y cobertura.
   * @param {object} p  argumentos (ver API)
   * @returns {object}  resultado analizado
   */
  function analizar(args) {
    args = args || {};
    var ventas = args.ventas || [];
    var productos = args.productos || [];
    var stockRows = args.stock || [];
    var ahora = Number(args.ahora) || (_tok() ? _tok().ahora() : Date.now() / 1000);
    var hist = Number(args.diasHistorial) || DIAS_HISTORIAL;
    var rojoDias = Number(args.diasRojo) || DIAS_ROJO;
    var ambarDias = Number(args.diasAmbar) || DIAS_AMBAR;

    var stockPorId = {};
    stockRows.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });

    // [DEC-ROT-09] El cálculo de velocidad viene del MOTOR ÚNICO, no de una
    // copia local. Una sola fuente para Avisos y para Premonición.
    var m = velocidad({ ventas: ventas, ahora: ahora, diasHistorial: hist });
    var unidPorId = m.unidadesPorId;
    var diasObservados = m.diasObservados;

    var vel = function (id) {
      var unid = unidPorId[id] || 0;
      return unid / diasObservados; // unidades (o kg) por día
    };

    var porProducto = productos.map(function (p) {
      var stock = stockPorId[p.id] || 0;
      var v = vel(p.id);
      var eps = 1e-9;
      var dias = (v > eps) ? (stock / v) : 0; // 0 si no hay velocidad
      var estado;
      if (stock <= 0) estado = 'cero';              // sin stock (quiebre)
      else if (v <= eps) estado = 'bajo';           // hay stock pero sin ventas detectadas
      else if (dias <= rojoDias) estado = 'crit';   // se acaba dentro de la semana
      else if (dias <= ambarDias) estado = 'med';   // media quincena
      else estado = 'ok';                           // sobra cobertura
      return {
        id: p.id, nombre: p.nombre, unidad: p.unidad, abc: p.abc || '',
        // ⚠ F1 (2026-12-04): el proveedor se expone TAL CUAL lo escribió el
        // almacenero. ANTES este campo era la llave de agrupamiento y por eso
        // «CCU» y «ccu» se contaban como dos proveedores. La agrupación ahora
        // pasa por `core.proveedores.agruparPor` (DEC-FS-10), que normaliza;
        // este campo queda solo como DATO para la ficha del producto, y
        // `proveedorClave` es la forma comparable para agrupar.
        proveedor: p.proveedorId || (p.proveedor || ''),
        proveedorClave: (function () {
          var pr = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.proveedores;
          if (pr && typeof pr.normalizar === 'function') return pr.normalizar(p.proveedorId || p.proveedor || '');
          return String(p.proveedorId || p.proveedor || '').trim().toLowerCase();
        })(),
        stock: stock, vel: v, dias: dias, estado: estado,
        // [DEC-FS-06] El semáforo que consumen las vistas: 'rojo'|'ambar'|'verde'|
        // 'sin_stock'|'sin_dato'. Los módulos pintan ESTO y no reinterpretan los
        // estados, para que Avisos y Premonición no puedan divergir.
        semaforo: (estado === 'cero') ? 'sin_stock'
          : (estado === 'crit') ? 'rojo'
          : (estado === 'med') ? 'ambar'
          : (estado === 'bajo') ? 'sin_dato'
          : 'verde'
      };
    });

    // separa por urgencia: los que hay que ver primero (sin stock o por agotar)
    var gravedad = { cero: 0, crit: 1, med: 2, bajo: 3, ok: 4 };
    porProducto.sort(function (a, b) {
      var g = gravedad[a.estado] - gravedad[b.estado];
      if (g) return g;
      // a igual gravedad, menor stock a mayor velocidad primero (días asc)
      return (a.dias || 999) - (b.dias || 999);
    });

    var criticos = porProducto.filter(function (p) { return p.estado === 'cero' || p.estado === 'crit'; }).length;
    var medios = porProducto.filter(function (p) { return p.estado === 'med'; }).length;
    var activos = criticos + medios;

    return {
      porProducto: porProducto,
      criticos: criticos,
      medios: medios,
      // hay algo por agotar si hay cero/crit/med; 'bajo' (sin vel) no cuenta
      enOrden: activos === 0,
      hayAlerta: activos > 0
    };
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.avisoStock = {
    analizar: analizar,
    velocidad: velocidad,
    DIAS_SILENCIO: DIAS_SILENCIO
  };
})(window);

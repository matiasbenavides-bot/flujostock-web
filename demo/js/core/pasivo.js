/* ============================================================
 * CORE / pasivo.js — BLOQUE C · EL PASIVO (DEC-FS-18)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO de «¿cuánto DEBO?».
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *   - No duplica `contable` ni `porpagar` ni `fiados`: los COMPONE.
 *
 * ══════════════════════════════════════════════════════════════
 * LA REGLA QUE ESTE ARCHIVO EXISTE PARA SOSTENER (DEC-FS-18):
 *
 *   PAGAR AL PROVEEDOR **NO** ES UN GASTO Y **NO** TOCA EL MARGEN.
 *
 * La mercadería ya se contó como costo cuando se VENDIÓ (snapshot
 * `costoUnitario`, DEC-047). El pago es plata que SALE del bolsillo, no una
 * pérdida nueva. Si tocara el margen, el costo se contaría dos veces.
 * Es el espejo exacto de los fiados (DEC-FS-14): cobrar no es ganancia nueva.
 *
 * Por eso este módulo NUNCA llama a `contable` para restar el pasivo: lee el
 * margen tal cual y lo devuelve intacto, para que la pantalla pueda mostrar
 * «debes X y esto no cambia lo que ganaste».
 *
 * ══════════════════════════════════════════════════════════════
 * QUÉ ES PASIVO Y QUÉ NO (para no equivocarse el día que se agregue algo):
 *
 *   SÍ es pasivo:
 *     - facturas del proveedor sin pagar        → `core.porpagar`
 *     - saldo de fiados con TARJETA (no aplica: acá no hay tarjeta)
 *   NO es pasivo:
 *     - el stock. La mercadería comprada ya está pagada o es
 *       exactamente la factura que se cuenta arriba. Sumarla otra vez
 *       duplicaría la deuda. El stock es ACTIVO, no pasivo.
 *     - el fiado de los CLIENTES. Eso es lo que te DEBEN (activo), no lo
 *       que debés.
 *
 * DELIBERADO: este módulo NO recibe `fiados` para restarlos. `fiados` es
 * activo del negocio, pertenece a `core.estados` (bloque D). Se acepta en
 * `calcular()` sólo para informarlo como «te deben», etiquetado aparte, y
 * JAMÁS se suma al pasivo.
 *
 * CONTRATO:
 *   calcular({facturas, fiados, ventas, mermas}) →
 *     {
 *       pasivo,             // deuda con proveedores (lo que DEBÉS)
 *       proveedores,        // desglose: deuda por pagar
 *       facturasPendientes, // cuántas facturas abiertas
 *       facturasVencidas,   // cuántas ya pasaron su plazo
 *       pagado,             // lo ya pagado (sale de la deuda, no del margen)
 *       teDeben,            // fiado de clientes — ACTIVO, informativo
 *       margen,             // el margen REAL, intacto (DEC-FS-18)
 *       resultado,          // margen − mermas (idéntico a `contable`)
 *       creible,            // false si el margen es null
 *       avisoPago           // texto que explica que pagar no cambió nada
 *     }
 *
 * API pública (window.FlujoStock.core.pasivo):
 *   calcular(opt)                 → objeto de arriba
 *   porProveedor(facturas, proveedores) → [{proveedorId, nombre, saldo, vencidas}]
 *   avisoDelPago(facturasPagadas) → string | null  (explica DEC-FS-18 en pantalla)
 *   resumenTexto(res)             → string corto para la pantalla
 * ============================================================ */
(function (global) {
  'use strict';

  function arr(x) { return Array.isArray(x) ? x : []; }

  function numONull(x) {
    if (x === null || x === undefined || x === '') return null;
    var n = Number(x);
    return isFinite(n) ? n : null;
  }

  function num0(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  /** Acceso laxo a un core hermano, sin romper si aún no se cargó. */
  function core(nombre) {
    var ns = global.FlujoStock && global.FlujoStock.core;
    return (ns && ns[nombre]) ? ns[nombre] : null;
  }

  /* ---------- lectura de las piezas, con fallback propio ---------- */

  /**
   * Saldo de una factura. Usa `core.porpagar` como fuente única; el fallback
   * aplica la MISMA fórmula (monto − pagado, nunca negativo) para que un
   * orden de carga distinto en un test no cambie el número.
   */
  function saldoFactura(f) {
    var pp = core('porpagar');
    if (pp && typeof pp.saldo === 'function') return pp.saldo(f);
    if (!f || typeof f !== 'object') return 0;
    var monto = numONull(f.monto);
    if (monto === null || monto < 0) return 0;
    var pagado = num0(f.pagado);
    if (pagado <= 0) {
      pagado = arr(f.pagos).reduce(function (a, p) { return a + num0(p && p.monto); }, 0);
    }
    return Math.max(0, Math.round(monto - pagado));
  }

  function estaVencida(f, hoyTs) {
    var pp = core('porpagar');
    if (pp && typeof pp.diasParaVencer === 'function') {
      var d = pp.diasParaVencer(f, hoyTs);
      return d !== null && d < 0 && saldoFactura(f) > 0;
    }
    return false;
  }

  function deudaFiada(fiados) {
    var fi = core('fiados');
    if (fi && typeof fi.totalPorCobrar === 'function') return fi.totalPorCobrar(fiados);
    return arr(fiados).reduce(function (a, f) {
      if (!f || typeof f !== 'object') return a;
      var d = num0(f.monto) - num0(f.pagado);
      return a + (d > 0 ? Math.round(d) : 0);
    }, 0);
  }

  /* ---------- el cálculo ---------- */

  /**
   * @param {{facturas:Array, fiados:Array, ventas:Array, mermas:Array, hoyTs:number}} opt
   */
  function calcular(opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};

    var facturas = arr(opt.facturas).filter(function (f) { return f && typeof f === 'object'; });
    var ventas = arr(opt.ventas);
    var hoyTs = numONull(opt.hoyTs);

    var proveedores = 0, pagado = 0, pendientes = 0, vencidas = 0;

    facturas.forEach(function (f) {
      var s = saldoFactura(f);
      proveedores += s;
      pagado += num0(f.pagado);
      if (s > 0) {
        pendientes += 1;
        if (estaVencida(f, hoyTs)) vencidas += 1;
      }
    });

    // El margen se LEE, no se toca. Es la esencia de DEC-FS-18.
    var cont = core('contable');
    var margen = null, resultado = null, sinCosto = 0, cobertura = 0;
    if (cont && typeof cont.resumenPeriodo === 'function') {
      var r = cont.resumenPeriodo(ventas, arr(opt.mermas), {});
      margen = r.margen;
      resultado = r.resultado;
      sinCosto = r.sinCosto;
      cobertura = r.cobertura;
    }

    var teDeben = deudaFiada(opt.fiados);

    return {
      pasivo: Math.round(proveedores),
      proveedores: Math.round(proveedores),
      facturas: facturas.length,
      facturasPendientes: pendientes,
      facturasVencidas: vencidas,
      pagado: Math.round(pagado),
      teDeben: Math.round(teDeben),
      margen: margen,
      resultado: resultado,
      sinCosto: sinCosto,
      cobertura: cobertura,
      creible: margen !== null,
      avisoPago: avisoDelPago(facturas)
    };
  }

  /* ---------- desglose por proveedor ---------- */

  /**
   * Deuda abierta agrupada por proveedor, con el nombre cuando se conoce.
   * @param {Array} facturas
   * @param {Array} proveedores  colección `proveedores` (opcional, solo para el nombre)
   */
  function porProveedor(facturas, proveedores) {
    var nombres = Object.create(null);
    arr(proveedores).forEach(function (p) {
      if (p && typeof p === 'object' && p.id) nombres[String(p.id)] = p.nombre || '';
    });

    var mapa = Object.create(null);

    arr(facturas).forEach(function (f) {
      if (!f || typeof f !== 'object') return;
      var s = saldoFactura(f);
      if (s <= 0) return;
      var pid = (f.proveedorId === null || f.proveedorId === undefined) ? '' : String(f.proveedorId);
      var clave = pid || '_sin';
      if (!mapa[clave]) {
        mapa[clave] = {
          proveedorId: pid,
          nombre: nombres[pid] || (pid ? 'Proveedor ' + pid.slice(-4) : 'Sin proveedor'),
          saldo: 0,
          facturas: 0,
          vencidas: 0
        };
      }
      mapa[clave].saldo += s;
      mapa[clave].facturas += 1;
      if (estaVencida(f, null)) mapa[clave].vencidas += 1;
    });

    return Object.keys(mapa)
      .map(function (k) { return mapa[k]; })
      .sort(function (a, b) { return b.saldo - a.saldo; });
  }

  /* ---------- el texto que evita la confusión más caras ---------- */

  /**
   * Texto para la pantalla cuando hay facturas pagadas.
   *
   * Existe porque el almacenero ve el pago salir de su bolsillo y puede
   * creer que «perdió» esa plata. No la perdió: la debía.
   * Devuelve null si no hay nada pagado (no se inventa un aviso vacío).
   */
  function avisoDelPago(facturas) {
    var total = 0;
    arr(facturas).forEach(function (f) {
      if (f && typeof f === 'object') total += num0(f.pagado);
    });
    if (total <= 0) return null;
    return 'Pagar al proveedor no baja lo que ganaste: esa plata ya estaba contada como costo cuando vendiste la mercadería.';
  }

  /* ---------- resumen corto para la pantalla ---------- */

  function resumenTexto(res) {
    if (!res || typeof res !== 'object') return 'Sin datos para calcular la deuda.';

    if (res.facturas === 0) return 'No tienes facturas de proveedor anotadas.';

    if (res.pasivo === 0) {
      return res.pagado > 0
        ? 'No debes nada: ya pagaste todas las facturas.'
        : 'No debes nada por ahora.';
    }

    var txt = 'Debes $' + res.pasivo + ' a proveedores';
    if (res.facturasPendientes === 1) txt += ' (1 factura)';
    else if (res.facturasPendientes > 1) txt += ' (' + res.facturasPendientes + ' facturas)';

    if (res.facturasVencidas > 0) {
      txt += '. ' + (res.facturasVencidas === 1
        ? 'Una está vencida'
        : res.facturasVencidas + ' están vencidas');
    }

    return txt + '.';
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.pasivo = {
    calcular: calcular,
    porProveedor: porProveedor,
    avisoDelPago: avisoDelPago,
    resumenTexto: resumenTexto,
    // expuestas para que el bloque D (estados) no las reimplemente
    saldoFactura: saldoFactura,
    deudaFiada: deudaFiada
  };
})(typeof window !== 'undefined' ? window : this);

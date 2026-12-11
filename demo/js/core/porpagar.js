/* ============================================================
 * CORE / porpagar.js — MÓDULO 4 · Pilar 2: LO QUE SE DEBE
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO de las facturas del proveedor.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *
 * POR QUÉ EXISTE: el ciclo del dinero quedaba abierto. Entra mercadería
 * (`mod_reposicion` ya lo hace) pero NO había dónde anotar lo que se debe.
 * "Proveedores que cobran" es exactamente eso: la factura y su vencimiento.
 *
 * EL ESPEJO DE LOS FIADOS: fiados = lo que te deben · por pagar = lo que debes.
 * Misma forma, sentido contrario. Por eso este módulo repite el patrón de
 * `fiados.js` en vez de inventar otro (menos superficie donde equivocarse).
 *
 * SIMETRÍA CON LA REGLA DEL DUEÑO (DEC-FS-14): pagar una factura TAMPOCO es
 * una ganancia ni una pérdida nueva — la mercadería ya se contó al recibirla
 * con su costo. Aquí solo se registra cuándo SALE la plata. Mezclarlo con el
 * margen contaría el costo dos veces.
 *
 * CONTRATO:
 *   factura_proveedor = {
 *     id, proveedorId,
 *     folio,                 // número de la factura del proveedor (texto)
 *     monto,                 // lo que se debe (IVA INCLUIDO)
 *     iva,                   // DEC-FS-22 (2026-12-04): el IVA crédito de esta
 *                            // factura, SEPARADO del monto. Sin este campo el
 *                            // almacén pierde el crédito fiscal (semana 11:
 *                            // «registrarlo como costo hace perder el derecho
 *                            // a descontar»). Si falta (facturas anteriores),
 *                            // `core.tributario` lo deriva del monto.
 *     noDeducible,           // true = su IVA NO es crédito (es costo)
 *     tsEmision,             // cuándo llegó/emitió
 *     tsVence,               // cuándo hay que pagar (null = sin plazo)
 *     estado,                // 'pendiente' | 'pagada'
 *     pagos: [{id, monto, medio, ts}],
 *     ts
 *   }
 *
 * API pública (window.FlujoStock.core.porpagar):
 *   saldo(factura)                        → number (>= 0)
 *   pagada(factura)                       → boolean
 *   pagar(factura, monto, opt)            → {factura, excedente, cerrada}
 *   totalPorPagar(facturas)               → number
 *   porProveedor(facturas)                → [{proveedorId, saldo, facturas}]
 *   vencidas(facturas, hoyTs)             → [factura]
 *   porVencer(facturas, hoyTs, dias)      → [factura]
 *   diasParaVencer(factura, hoyTs)        → number | null
 *   resumen(facturas)                     → {pendientes, pagadas, deuda, pagado}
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

  /**
   * IVA contenido en un monto con IVA incluido.
   *
   * Reutiliza `core.tributario` cuando está cargado (fuente única, DEC-007).
   * El fallback aplica la MISMA fórmula, no una parecida: si divergieran,
   * el crédito fiscal de la factura no coincidiría con el del F29.
   */
  function ivaDe(monto) {
    var trib = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.tributario;
    if (trib && typeof trib.ivaDeTotal === 'function') return trib.ivaDeTotal(monto);
    var m = numONull(monto);
    if (m === null || m < 0) return 0;
    return Math.round(m) - Math.round(m / 1.19);
  }

  var _contador = 0;
  function idNuevo(prefijo) {
    _contador += 1;
    return prefijo + '-' + Date.now().toString(36) + '-' + _contador.toString(36);
  }

  /** Saldo que queda por pagar de una factura. Nunca negativo. */
  function saldo(factura) {
    if (!factura || typeof factura !== 'object') return 0;
    var monto = numONull(factura.monto);
    if (monto === null || monto < 0) return 0;
    var pagado = num0(factura.pagado);
    if (pagado <= 0) {
      // soporte para facturas que solo guardan `pagos[]` y no `pagado`
      pagado = arr(factura.pagos).reduce(function (a, p) { return a + num0(p && p.monto); }, 0);
    }
    return Math.max(0, Math.round(monto - pagado));
  }

  /** ¿Está pagada del todo? */
  function pagada(factura) {
    if (!factura || typeof factura !== 'object') return false;
    if (numONull(factura.monto) === null) return false;
    if (factura.estado === 'pagada') return true;
    return saldo(factura) === 0;
  }

  /**
   * Registra el pago de una factura (total o parcial).
   *
   * Misma regla que `fiados.abonar`: si se paga de más, se aplica el saldo y
   * el excedente se INFORMA — no se guarda como saldo a favor.
   *
   * @returns {{ok:boolean, motivo:string, factura:object, excedente:number,
   *            cerrada:boolean, saldoAntes:number, saldoDespues:number}}
   */
  function pagar(factura, monto, opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};
    var res = {
      ok: false, motivo: '', factura: factura, excedente: 0, cerrada: false,
      saldoAntes: 0, saldoDespues: 0
    };

    if (!factura || typeof factura !== 'object' || typeof factura.id !== 'string') {
      res.motivo = 'factura inválida';
      return res;
    }

    var antes = saldo(factura);
    res.saldoAntes = antes;

    if (antes === 0) {
      res.motivo = 'esta factura ya está pagada';
      return res;
    }

    var m = numONull(monto);
    if (m === null || m <= 0) {
      res.motivo = 'el monto del pago debe ser mayor que cero';
      res.saldoDespues = antes;
      return res;
    }
    m = Math.round(m);

    var aplica = Math.min(m, antes);
    res.excedente = Math.max(0, m - antes);

    var ts = numONull(opt.ts);
    if (ts === null) ts = Math.floor(Date.now() / 1000);

    var pago = {
      id: opt.id || idNuevo('pag'),
      monto: aplica,
      medio: opt.medio || 'efectivo',
      ts: ts
    };

    var pagosPrevios = arr(factura.pagos);
    // El total pagado sale de UNA fuente, no de dos.
    // DEFECTO CORREGIDO (test [HAPPY] los pagos se acumulan): antes se sumaba
    // `pagos[]` MÁS `factura.pagado`, pero `pagado` ya era el acumulado →
    // contaba doble y 120.000 aparecía como 170.000. Se prefiere `pagos[]`
    // (tiene el detalle de cada pago y su fecha) y solo si está vacío se usa
    // el campo `pagado` (facturas antiguas o creadas a mano).
    var pagadoTotal = pagosPrevios.length
      ? pagosPrevios.reduce(function (a, p) { return a + num0(p && p.monto); }, 0)
      : num0(factura.pagado);

    var actualizada = {
      id: factura.id,
      proveedorId: factura.proveedorId,
      folio: factura.folio,
      monto: num0(factura.monto),
      // DEC-FS-22: el IVA de la factura se conserva al pagarla. Si la factura
      // es vieja y no lo trae, se deriva UNA vez y queda guardado: así el
      // crédito fiscal es estable aunque cambie la tasa en el futuro.
      iva: (numONull(factura.iva) !== null) ? num0(factura.iva) : ivaDe(factura.monto),
      noDeducible: factura.noDeducible === true,
      tsEmision: factura.tsEmision,
      tsVence: factura.tsVence,
      pagado: pagadoTotal + aplica,
      pagos: pagosPrevios.concat([pago]),
      estado: (num0(factura.monto) - (pagadoTotal + aplica)) <= 0 ? 'pagada' : 'pendiente',
      ts: factura.ts
    };

    res.ok = true;
    res.factura = actualizada;
    res.cerrada = actualizada.estado === 'pagada';
    res.saldoDespues = saldo(actualizada);
    return res;
  }

  /** Suma de todo lo que se debe. */
  function totalPorPagar(facturas) {
    return arr(facturas).reduce(function (a, f) { return a + saldo(f); }, 0);
  }

  /** Deuda agrupada por proveedor, mayor primero. */
  function porProveedor(facturas) {
    var mapa = Object.create(null);

    arr(facturas).forEach(function (f) {
      if (!f || typeof f !== 'object') return;
      var pid = (f.proveedorId === null || f.proveedorId === undefined) ? '' : String(f.proveedorId);
      if (!pid) return;
      var s = saldo(f);
      if (!mapa[pid]) mapa[pid] = { proveedorId: pid, saldo: 0, facturas: 0 };
      mapa[pid].saldo += s;
      mapa[pid].facturas += 1;
    });

    return Object.keys(mapa)
      .map(function (k) { return mapa[k]; })
      .sort(function (a, b) { return b.saldo - a.saldo; });
  }

  /**
   * Días hasta el vencimiento (negativo = ya venció).
   * @returns {number|null} null si no hay fecha de vencimiento
   */
  function diasParaVencer(factura, hoyTs) {
    if (!factura || typeof factura !== 'object') return null;
    var v = numONull(factura.tsVence);
    if (v === null || v <= 0) return null;
    var hoy = numONull(hoyTs);
    if (hoy === null) hoy = Math.floor(Date.now() / 1000);
    return Math.ceil((v - hoy) / 86400);
  }

  /** Facturas vencidas y todavía sin pagar. */
  function vencidas(facturas, hoyTs) {
    return arr(facturas).filter(function (f) {
      if (saldo(f) <= 0) return false;
      var d = diasParaVencer(f, hoyTs);
      return d !== null && d < 0;
    });
  }

  /** Facturas que vencen dentro de `dias` (sin contar las ya vencidas). */
  function porVencer(facturas, hoyTs, dias) {
    var lim = numONull(dias);
    if (lim === null || lim < 0) return [];
    return arr(facturas).filter(function (f) {
      if (saldo(f) <= 0) return false;
      var d = diasParaVencer(f, hoyTs);
      return d !== null && d >= 0 && d <= lim;
    });
  }

  /** Números de la pantalla "por pagar". */
  function resumen(facturas) {
    var lista = arr(facturas).filter(function (f) { return f && typeof f === 'object'; });
    var pend = 0, pag = 0, deuda = 0, pagado = 0;

    lista.forEach(function (f) {
      var s = saldo(f);
      if (s > 0) pend += 1; else pag += 1;
      deuda += s;
      pagado += num0(f.pagado);
    });

    return {
      total: lista.length,
      pendientes: pend,
      pagadas: pag,
      deuda: Math.round(deuda),
      pagado: Math.round(pagado)
    };
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.porpagar = {
    saldo: saldo,
    pagada: pagada,
    pagar: pagar,
    totalPorPagar: totalPorPagar,
    porProveedor: porProveedor,
    vencidas: vencidas,
    porVencer: porVencer,
    diasParaVencer: diasParaVencer,
    resumen: resumen
  };
})(typeof window !== 'undefined' ? window : this);

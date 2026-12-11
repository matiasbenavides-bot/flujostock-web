/* ============================================================
 * CORE / tributario.js — CONTABILIDAD FORMAL · Pilar 1: EL IVA
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO del IVA y la posición del F29.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *
 * ══════════════════════════════════════════════════════════════
 * LA REGLA QUE MANDA (clase TP semana 11, «el IVA no es un costo»):
 *
 *   «el IVA de una importación no es un gasto. Es un CRÉDITO contra el IVA
 *    de tus ventas, y registrarlo como costo hace que la empresa pierda un
 *    monto que tenía derecho a descontar.»
 *
 *   «si el monto se puede descontar del IVA de las ventas, es crédito.
 *    Si no se puede descontar, es costo.»
 *
 * Y la de la semana 14 («El F29: el débito menos el crédito»):
 *
 *   «Débito fiscal menos crédito fiscal. Sólo hay tres resultados posibles
 *    y cada uno tiene una consecuencia distinta. Ninguno exime de presentar.»
 *
 * ══════════════════════════════════════════════════════════════
 * EL DUEÑO ES FORMAL (2026-12-04): tiene RUT y hace F29. Por eso el IVA NO
 * es «informativo» — es una obligación mensual con monto que se paga o queda
 * a favor. Antes la app mostraba solo el débito: un almacén que ve solo lo
 * que cobró de IVA cree que debe $19.000 cuando puede tener saldo a favor.
 *
 * DEC-050: los precios son FINALES (IVA incluido). Por eso el IVA se
 * DESPEJA del total (total/1.19), no se suma. Es la regla de precio al
 * público en Chile y ya la usa `core/caja` para el vuelto.
 *
 * API pública (window.FlujoStock.core.tributario):
 *   ivaNeto(montoConIva)                  → {neto, iva}
 *   ivaDeTotal(montoConIva)               → number
 *   netoDeTotal(montoConIva)              → number
 *   ivaDebitoDeVentas(ventas)             → number
 *   ivaCreditoDeFacturas(facturas)        → number
 *   posicionIva(ventas, facturas)         → {debito, credito, posicion, estado}
 *   ESTADOS / TASA_IVA
 * ============================================================ */
(function (global) {
  'use strict';

  /* Tasa de IVA vigente en Chile. Está acá y no repartida por el código:
   * si cambia, se cambia en UN lugar. (DEC-050 usa la misma al vender.) */
  var TASA_IVA = 0.19;

  /* Los TRES resultados del F29 (semana 14). No hay un cuarto. */
  var ESTADOS = {
    A_PAGAR: 'a_pagar',        // débito > crédito → se paga al SII
    REMANENTE: 'remanente',    // crédito > débito → queda a favor, NO se pierde
    CERO: 'cero'               // iguales → no hay monto, pero SÍ se declara
  };

  function arr(x) { return Array.isArray(x) ? x : []; }

  /** Número finito o null (null = "no hay dato"; nunca se confunde con 0). */
  function numONull(x) {
    if (x === null || x === undefined || x === '') return null;
    var n = Number(x);
    return isFinite(n) ? n : null;
  }

  /**
   * Separa un monto CON IVA en su neto y su IVA.
   *
   * ⚠️ EL ORDEN IMPORTA: se despeja del total, NO se agrega encima.
   *    $1.190 con IVA → neto $1.000 + IVA $190.
   *    Sumar 19% al total daría $1.416 y estaría cobrando IVA sobre el IVA.
   *
   * @returns {{neto:number, iva:number}}  ceros si el monto no es usable
   */
  function ivaNeto(montoConIva) {
    var t = numONull(montoConIva);
    if (t === null || t < 0) return { neto: 0, iva: 0 };
    var neto = Math.round(t / (1 + TASA_IVA));
    return { neto: neto, iva: Math.round(t) - neto };
  }

  /** Solo el IVA contenido en un total. */
  function ivaDeTotal(montoConIva) {
    return ivaNeto(montoConIva).iva;
  }

  /** Solo el neto de un total. */
  function netoDeTotal(montoConIva) {
    return ivaNeto(montoConIva).neto;
  }

  /* ==================== DÉBITO (ventas) ==================== */

  /**
   * IVA DÉBITO: el que se cobró en las ventas del período.
   *
   * Reutiliza `contable.ivaDebito` si está cargado (fuente única, DEC-007);
   * si no, aplica la MISMA fórmula. NO se reescribe el cálculo: `contable.js`
   * tiene 18 tests que lo fijan y duplicarlo haría que dos archivos den
   * números distintos el día que uno cambie.
   *
   * @param {Array} ventas
   * @returns {number} IVA débito total, en pesos
   */
  function ivaDebitoDeVentas(ventas) {
    var contable = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.contable;
    var total = arr(ventas).reduce(function (a, v) {
      var m = numONull(v && v.monto);
      return (m === null || m < 0) ? a : a + m;
    }, 0);

    if (contable && typeof contable.ivaDebito === 'function') {
      return contable.ivaDebito(total);
    }
    return ivaDeTotal(total);
  }

  /* ==================== CRÉDITO (compras) ==================== */

  /**
   * IVA CRÉDITO: el que se pagó en las facturas del proveedor.
   *
   * SEMANA 11: este es el monto que el almacén tiene DERECHO a descontar.
   * Si no se registra, se pierde — es plata que se pagó al fisco y no se
   * recupera.
   *
   * FACTURAS VIEJAS SIN CAMPO `iva`: se deriva del monto (monto/1.19).
   * NO se asume 0 — asumir 0 haría perder el crédito de todo el histórico,
   * que es exactamente el error de la clase.
   *
   * `noDeducible: true` marca la factura cuyo IVA NO es crédito (por ejemplo
   * una compra sin factura o un gasto rechazado). Esas se excluyen, y ese IVA
   * SÍ es costo. Ver `ivaNoRecuperable`.
   *
   * @param {Array} facturas
   * @returns {number} IVA crédito total, en pesos
   */
  function ivaCreditoDeFacturas(facturas) {
    return arr(facturas).reduce(function (a, f) {
      if (!f || typeof f !== 'object') return a;
      if (f.noDeducible === true) return a;        // su IVA es costo, no crédito

      var explicito = numONull(f.iva);
      if (explicito !== null && explicito >= 0) return a + explicito;

      // retrocompatible: factura anterior al campo `iva`
      var monto = numONull(f.monto);
      if (monto === null || monto < 0) return a;
      return a + ivaDeTotal(monto);
    }, 0);
  }

  /**
   * IVA de las facturas que NO es recuperable: es COSTO de verdad.
   * Se informa aparte para que el almacenero sepa qué IVA perdió.
   */
  function ivaNoRecuperable(facturas) {
    return arr(facturas).reduce(function (a, f) {
      if (!f || f.noDeducible !== true) return a;
      var explicito = numONull(f.iva);
      if (explicito !== null && explicito >= 0) return a + explicito;
      var monto = numONull(f.monto);
      return (monto === null || monto < 0) ? a : a + ivaDeTotal(monto);
    }, 0);
  }

  /* ==================== EL F29 ==================== */

  /**
   * POSICIÓN DE IVA del período: débito − crédito.
   *
   * Los TRES resultados (semana 14) y qué significa cada uno para el almacén:
   *
   *   a_pagar    → se le paga la diferencia al SII
   *   remanente  → queda a favor para el mes siguiente, NO se pierde
   *   cero       → no hay monto, pero IGUAL hay que declarar
   *
   * `declararSiempre` va SIEMPRE en true y está en el resultado a propósito:
   * la clase lo dice explícito — «Ninguno exime de presentar». Un almacén que
   * no declara porque "no le toca pagar" pierde el remanente y se expone a
   * multa. La pantalla tiene que decirlo aunque el monto sea $0.
   *
   * @param {Array} ventas
   * @param {Array} facturas
   * @returns {{debito:number, credito:number, posicion:number, estado:string,
   *            declararSiempre:boolean, noRecuperable:number}}
   */
  function posicionIva(ventas, facturas) {
    var debito = ivaDebitoDeVentas(ventas);
    var credito = ivaCreditoDeFacturas(facturas);
    var diferencia = debito - credito;

    var estado;
    if (diferencia > 0) estado = ESTADOS.A_PAGAR;
    else if (diferencia < 0) estado = ESTADOS.REMANENTE;
    else estado = ESTADOS.CERO;

    return {
      debito: Math.round(debito),
      credito: Math.round(credito),
      // `posicion` SIEMPRE positiva: es el MONTO de la diferencia.
      // Para saber a quién favorece está `estado`, no el signo. Guardar
      // negativos obliga a todo consumidor a reinterpretar el signo, que es
      // donde se confunde "remamente a favor" con "deuda".
      posicion: Math.round(Math.abs(diferencia)),
      estado: estado,
      declararSiempre: true,
      noRecuperable: Math.round(ivaNoRecuperable(facturas))
    };
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.tributario = {
    ivaNeto: ivaNeto,
    ivaDeTotal: ivaDeTotal,
    netoDeTotal: netoDeTotal,
    ivaDebitoDeVentas: ivaDebitoDeVentas,
    ivaCreditoDeFacturas: ivaCreditoDeFacturas,
    ivaNoRecuperable: ivaNoRecuperable,
    posicionIva: posicionIva,
    ESTADOS: ESTADOS,
    TASA_IVA: TASA_IVA
  };
})(typeof window !== 'undefined' ? window : this);

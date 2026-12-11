/* ============================================================
 * CORE / caja.js — MÓDULO CAJA (DEC-044) · Pilar 1: PAGO Y VUELTO
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO del cobro y el vuelto de una venta.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 * Ningún módulo debe duplicar estas funciones.
 *
 * Decisiones aprobadas por el Dueño (2026-09-13):
 *   DEC-049: el total de la tanda se COBRA redondeado a la DÉCIMA ($10,
 *            regla efectivo Chile) y el vuelto se calcula sobre ESE total.
 *            El redondeo reutiliza tokens.redondearDecenaCLP (fuente única).
 *   DEC-048: el vuelto se descompone en billetes/monedas usando una TABLA
 *            editable de denominaciones — nunca hardcode en la lógica.
 *   DEC-050: precios FINALES (IVA incluido) → el IVA NO altera el vuelto.
 *
 * API pública (window.FlujoStock.core.caja):
 *   denominaciones()                        → [{valor, tipo}] efectivo Chile
 *   calcularVuelto(total, recibido, medio)  → { valido, totalCobrado, vuelto, falta, motivo }
 *   desgloseBilletes(monto, den?)           → [{valor, tipo, cantidad}] greedy mayor→menor
 *   validarPago(total, recibido, medio)     → { valido, motivo }
 *
 * Regla de negocio (DEC-049): se cobra SIEMPRE al múltiplo de $10 más
 * cercano (0,5 sube — igual que tokens.redondearDecenaCLP), sin importar
 * si la venta mezcla productos de unidad y a granel: UNA sola regla por
 * venta, para que el cajero nunca dude qué cobrar.
 * ============================================================ */
(function (global) {
  'use strict';

  var MEDIOS = ['efectivo', 'transferencia', 'tarjeta'];

  /* Denominaciones REALES del efectivo chileno (DEC-048).
   * Editables: si cambia el efectivo en circulación, se cambia AQUÍ,
   * nunca en la lógica del vuelto. Mayor → menor (orden del greedy). */
  var DENOMINACIONES = [
    { valor: 20000, tipo: 'billete' },
    { valor: 10000, tipo: 'billete' },
    { valor:  5000, tipo: 'billete' },
    { valor:  2000, tipo: 'billete' },
    { valor:  1000, tipo: 'billete' },
    { valor:   500, tipo: 'moneda'  },
    { valor:   100, tipo: 'moneda'  },
    { valor:    50, tipo: 'moneda'  },
    { valor:    10, tipo: 'moneda'  }
  ];

  function denominaciones() {
    return DENOMINACIONES.map(function (d) { return { valor: d.valor, tipo: d.tipo }; });
  }

  /** Número finito y no negativo (0 cuando no es usable). */
  function num(x) {
    var n = Number(x);
    return (typeof n === 'number' && isFinite(n)) ? n : NaN;
  }

  /** Redondeo a la décima: reutiliza la fuente única si está disponible. */
  function cobrar(total) {
    var t = num(total);
    if (isNaN(t) || t < 0) return NaN;
    var tokens = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.tokens;
    if (tokens && typeof tokens.redondearDecenaCLP === 'function') {
      return tokens.redondearDecenaCLP(t);
    }
    // Fallback idéntico a tokens.redondearDecenaCLP: múltiplo de 10, .5 sube
    return Math.round(t / 10) * 10;
  }

  /**
   * DEC-049 + DEC-050: cobra el total redondeado a la décima y calcula el
   * vuelto sobre ESE monto cobrado.
   * @returns {{ valido:boolean, totalCobrado:number, vuelto:number, falta:number, motivo:string }}
   *   - efectivo: valid si recibido >= totalCobrado; vuelto = recibido - totalCobrado
   *   - transferencia/tarjeta: valid solo si recibido === totalCobrado; vuelto = 0
   */
  function calcularVuelto(total, recibido, medio) {
    var res = { valido: false, totalCobrado: 0, vuelto: 0, falta: 0, motivo: '' };

    if (MEDIOS.indexOf(medio) === -1) {
      res.motivo = 'medio de pago desconocido';
      return res;
    }

    var cobrado = cobrar(total);
    if (isNaN(cobrado)) {
      res.motivo = 'total inválido';
      return res;
    }
    res.totalCobrado = cobrado;

    var rec = num(recibido);
    if (isNaN(rec) || rec < 0) {
      res.motivo = 'monto recibido inválido';
      return res;
    }

    if (medio !== 'efectivo') {
      // No hay vuelto electrónico: debe cubrir exacto (DEC-050: sin IVA aparte)
      if (rec === cobrado) { res.valido = true; res.vuelto = 0; return res; }
      res.motivo = (rec < cobrado) ? 'monto insuficiente' : 'pago electrónico debe ser exacto';
      res.falta = rec < cobrado ? (cobrado - rec) : 0;
      return res;
    }

    if (rec < cobrado) {
      res.falta = cobrado - rec;
      res.motivo = 'monto insuficiente: falta ' + res.falta;
      return res;
    }

    res.valido = true;
    res.vuelto = rec - cobrado;
    return res;
  }

  /** Atajo booleano para guards de UI (no confirmar si no valida). */
  function validarPago(total, recibido, medio) {
    var v = calcularVuelto(total, recibido, medio);
    return { valido: v.valido, motivo: v.motivo };
  }

  /**
   * DEC-048: descompone un monto en billetes/monedas por greedy (mayor→menor).
   * Determinista, sin azar. Montos no descomponibles con la tabla devuelven
   * el resto como diferencia (nunca inventa denominaciones).
   * @returns {Array<{valor:number,tipo:string,cantidad:number}>}
   */
  function desgloseBilletes(monto, den) {
    var m = num(monto);
    if (isNaN(m) || m <= 0) return [];   // 0 / negativo → nada que devolver
    m = Math.floor(m);                   // el efectivo chileno no tiene fracción

    var tabla = (Array.isArray(den) && den.length ? den : DENOMINACIONES)
      .map(function (d) { return (typeof d === 'object' ? Number(d.valor) : Number(d)); })
      .filter(function (v) { return isFinite(v) && v > 0; })
      .sort(function (a, b) { return b - a; });   // mayor → menor

    var out = [];
    var resto = m;
    for (var i = 0; i < tabla.length; i++) {
      var v = tabla[i];
      var cant = Math.floor(resto / v);
      if (cant > 0) {
        out.push({ valor: v, tipo: (v >= 1000 ? 'billete' : 'moneda'), cantidad: cant });
        resto -= cant * v;
      }
    }
    return out;   // resto no descomponible (resto>0) queda implícito: no se inventa
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.caja = {
    denominaciones: denominaciones,
    calcularVuelto: calcularVuelto,
    desgloseBilletes: desgloseBilletes,
    validarPago: validarPago,
    MEDIOS: MEDIOS.slice()
  };
})(typeof window !== 'undefined' ? window : this);

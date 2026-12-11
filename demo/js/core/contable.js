/* ============================================================
 * CORE / contable.js — MÓDULO CAJA · Pilar 3: CONTABLE (DEC-C3-01)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO de "¿cuánto gané?".
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *   - Recibe arrays YA cargados (store.all) y los compone.
 * Ningún módulo debe duplicar estas funciones.
 *
 * DECISIONES APROBADAS POR EL DUEÑO:
 *   DEC-C3-01 (2026-09-14): COSTO HÍBRIDO. El dispositivo guarda el
 *               `costoUnitario` al VENDER (fiel, funciona OFFLINE); el
 *               servidor (GET /api/caja/tandas, que ya devuelve
 *               detalle[].costoUnitario) sirve para CONCILIAR el histórico
 *               largo cuando hay red. El contable NUNCA bloquea por falta
 *               de señal.
 *   DEC-047:    el costo es un SNAPSHOT del momento de la venta. Una venta
 *               SIN costo histórico (`costoUnitario` NULL/ausente) NO se
 *               contabiliza como costo $0: se EXCLUYE del margen y se
 *               informa cuántas quedan fuera. Inventar $0 haría MENTIR la
 *               ganancia. (costo 0 REAL sí se respeta: es un costo conocido.)
 *   DEC-050:    IVA débito INFORMATIVO = total / 1.19 × 0.19. Solo lectura:
 *               no altera cobro ni vuelto.
 *   DEC-043:    las mermas se valoran al COSTO y su monto es exacto; restan
 *               del resultado del período.
 *
 * CONTRATO DE DATOS (leído del código real):
 *   venta = { id, productoId, qty, monto, tandaId, ts, costoUnitario? }
 *           ↑ `costoUnitario` es el snapshot DEC-047 (puede faltar en las
 *             ventas anteriores a CAJA-3 → se tratan como "sin costo histórico").
 *   merma = { id, productoId, motivo, qty, monto, ts }
 *   `ts` va en SEGUNDOS (tokens.ahora) — pitfall #5.
 *
 * API pública (window.FlujoStock.core.contable):
 *   margenDeVentas(ventas, opt)                  → {ingresos, costo, margen, conCosto, sinCosto, cobertura, ventas}
 *   resumenPeriodo(ventas, mermas, rango)        → {…, perdidas, mermas, resultado, iva}
 *   ivaDebito(total)                             → number (DEC-050)
 *   agruparPorPeriodo(ventas, tipo)              → [{clave, etiqueta, ingresos, costo, margen, …}]
 *   rangoDe(etiqueta, hoyTs)                     → {desde, hasta}
 * ============================================================ */
(function (global) {
  'use strict';

  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var TASA_IVA = 0.19;

  /* ---------- utilidades internas (defensivas) ---------- */

  function arr(x) { return Array.isArray(x) ? x : []; }

  /** Número finito o null (null = "no hay dato"; nunca se confunde con 0). */
  function numONull(x) {
    if (x === null || x === undefined || x === '') return null;
    var n = Number(x);
    return isFinite(n) ? n : null;
  }

  function num0(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  /** ts (SEGUNDOS) → Date, tolerando ms por error. */
  function aFecha(ts) {
    var n = Number(ts);
    if (!isFinite(n) || n <= 0) return null;
    if (n > 1e11) n = Math.floor(n / 1000);
    var d = new Date(n * 1000);
    return isNaN(d.getTime()) ? null : d;
  }

  /**
   * ¿La venta tiene costo histórico utilizable? (DEC-047)
   * costoUnitario 0 ES un costo válido; null/ausente NO lo es.
   */
  function tieneCosto(v) {
    return v && numONull(v.costoUnitario) !== null;
  }

  function inicioDia(d) {
    return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000);
  }

  /* ---------- HAPPY: margen sobre ventas ---------- */

  /**
   * Calcula ingresos, costo y margen de una lista de ventas.
   *
   * REGLA P0 (DEC-047): las ventas SIN costo histórico entran en `ingresos`
   * (la plata que entró SÍ es real) pero NO aportan al `costo` ni al `margen`.
   * `cobertura` deja visible qué fracción del margen es defendible.
   *
   * @returns {{ingresos, costo, margen, conCosto, sinCosto, cobertura, ventas, sinCostoLista}}
   *   - `margen` es `null` (no 0) cuando NINGUNA venta tiene costo: no se puede afirmar.
   */
  function margenDeVentas(ventas, opt) {
    opt = opt || {};
    var lista = arr(ventas).filter(function (v) {
      if (!v || typeof v !== 'object') return false;
      // [ERROR] una venta sin monto utilizable no es una venta contable
      return numONull(v.monto) !== null;
    });

    var ingresos = 0, costo = 0, conCosto = 0, total = 0;
    var sinCostoLista = [];

    lista.forEach(function (v) {
      total += 1;
      var monto = num0(v.monto);
      ingresos += monto;

      if (tieneCosto(v)) {
        var c = num0(v.costoUnitario);
        var qty = num0(v.qty);
        costo += c * qty;
        conCosto += 1;
      } else {
        sinCostoLista.push(v);
      }
    });

    // el margen solo es afirmable si AL MENOS una venta trae costo
    var margen = conCosto > 0 ? (ingresosDeConCosto(lista) - costo) : null;

    return {
      ingresos: Math.round(ingresos),
      costo: Math.round(costo),
      margen: margen === null ? null : Math.round(margen),
      conCosto: conCosto,
      sinCosto: sinCostoLista.length,
      cobertura: total > 0 ? (conCosto / total) : 0,
      ventas: total,
      sinCostoLista: sinCostoLista
    };
  }

  /** ingresos SOLO de las ventas con costo (base coherente del margen) */
  function ingresosDeConCosto(lista) {
    return arr(lista).reduce(function (a, v) {
      return tieneCosto(v) ? a + num0(v.monto) : a;
    }, 0);
  }

  /* ---------- IVA débito informativo (DEC-050) ---------- */

  /** IVA débito informativo: total / 1.19 × 0.19 (precios con IVA incluido). */
  function ivaDebito(total) {
    var t = numONull(total);
    if (t === null || t < 0) return 0;
    return Math.round((t / (1 + TASA_IVA)) * TASA_IVA);
  }

  /* ---------- rango de períodos ---------- */

  /**
   * Rango [desde, hasta] en SEGUNDOS para una etiqueta de período.
   * @param {'hoy'|'ayer'|'semana'|'mes'|'mesAnterior'} etiqueta
   */
  function rangoDe(etiqueta, hoyTs) {
    var hoy = aFecha(hoyTs) || new Date();
    var seg = function (d) { return Math.floor(d.getTime() / 1000); };
    var hoyIni = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    var finHoy = seg(hoyIni) + 86399;

    switch (etiqueta) {
      case 'ayer':
        return { desde: seg(new Date(hoyIni.getTime() - 86400000)), hasta: seg(hoyIni) - 1 };
      case 'semana':
        return { desde: seg(hoyIni) - 6 * 86400, hasta: finHoy };
      case 'mesAnterior':
        return {
          desde: seg(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)),
          hasta: seg(new Date(hoy.getFullYear(), hoy.getMonth(), 1)) - 1
        };
      case 'mes':
        return { desde: seg(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), hasta: finHoy };
      case 'hoy':
      default:
        return { desde: seg(hoyIni), hasta: finHoy };
    }
  }

  /* ---------- resumen del período (HAPPY + mermas) ---------- */

  /**
   * Resumen contable de un período: margen de ventas MENOS las pérdidas.
   * @param {Array} ventas
   * @param {Array} mermas
   * @param {{desde:number,hasta:number}} rango  ts en SEGUNDOS
   */
  function resumenPeriodo(ventas, mermas, rango) {
    rango = rango || {};
    var desde = numONull(rango.desde);
    var hasta = numONull(rango.hasta);

    var enRango = function (x) {
      if (!x || typeof x !== 'object') return false;
      var ts = numONull(x.ts);
      if (ts === null) return false;
      if (desde !== null && ts < desde) return false;
      if (hasta !== null && ts > hasta) return false;
      return true;
    };

    var vPer = arr(ventas).filter(enRango);
    var mPer = arr(mermas).filter(enRango);

    var m = margenDeVentas(vPer);
    var perdidas = mPer.reduce(function (a, x) { return a + num0(x.monto); }, 0);

    // el resultado solo es afirmable si el margen lo es
    var resultado = (m.margen === null) ? null : (m.margen - perdidas);

    return {
      ingresos: m.ingresos,
      costo: m.costo,
      margen: m.margen,
      conCosto: m.conCosto,
      sinCosto: m.sinCosto,
      cobertura: m.cobertura,
      ventas: m.ventas,
      sinCostoLista: m.sinCostoLista,
      perdidas: Math.round(perdidas),
      mermas: mPer.length,
      resultado: resultado === null ? null : Math.round(resultado),
      iva: ivaDebito(m.ingresos)
    };
  }

  /* ---------- agrupación por período ---------- */

  /** clave+etiqueta de período para un ts, según el tipo. */
  function periodoDe(ts, tipo) {
    var d = aFecha(ts);
    if (!d) return null;
    if (tipo === 'dia') {
      return { clave: String(inicioDia(d)), etiqueta: d.getDate() + ' ' + MESES[d.getMonth()] };
    }
    if (tipo === 'semana') {
      // semana calendario LUNES-domingo (coherente con core/lista_productos)
      var dow = (d.getDay() + 6) % 7;              // 0 = lunes
      var ini = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
      return { clave: String(Math.floor(ini.getTime() / 1000)), etiqueta: 'Semana del ' + ini.getDate() + ' ' + MESES[ini.getMonth()] };
    }
    // mes
    var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
    return { clave: k, etiqueta: MESES[d.getMonth()] + ' ' + d.getFullYear() };
  }

  /**
   * Agrupa ventas por período, más reciente primero.
   * @param {'dia'|'semana'|'mes'} tipo
   */
  function agruparPorPeriodo(ventas, tipo) {
    var lista = arr(ventas).filter(function (v) { return v && numONull(v.monto) !== null; });
    var porClave = {};

    lista.forEach(function (v) {
      var per = periodoDe(v.ts, tipo || 'dia');
      if (!per) return;
      if (!porClave[per.clave]) {
        porClave[per.clave] = { clave: per.clave, etiqueta: per.etiqueta, _ventas: [] };
      }
      porClave[per.clave]._ventas.push(v);
      // guarda el ts para ordenar
      porClave[per.clave]._ts = Math.max(porClave[per.clave]._ts || 0, num0(v.ts));
    });

    return Object.keys(porClave)
      .map(function (k) { return porClave[k]; })
      .sort(function (a, b) { return b._ts - a._ts; })
      .map(function (g) {
        var m = margenDeVentas(g._ventas);
        return {
          clave: g.clave,
          etiqueta: g.etiqueta,
          ts: g._ts,
          ingresos: m.ingresos,
          costo: m.costo,
          margen: m.margen,
          conCosto: m.conCosto,
          sinCosto: m.sinCosto,
          cobertura: m.cobertura,
          ventas: m.ventas
        };
      });
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.contable = {
    margenDeVentas: margenDeVentas,
    resumenPeriodo: resumenPeriodo,
    ivaDebito: ivaDebito,
    agruparPorPeriodo: agruparPorPeriodo,
    rangoDe: rangoDe,
    tieneCosto: tieneCosto,
    TASA_IVA: TASA_IVA
  };
})(typeof window !== 'undefined' ? window : this);

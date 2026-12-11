/* ============================================================
 * CORE / vencimientos.js — BLOQUE E · LO QUE VENCE
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO de «¿qué tengo que pagar y cuándo?».
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *   - No duplica `porpagar`: lo usa como fuente del saldo y del plazo.
 *
 * ══════════════════════════════════════════════════════════════
 * POR QUÉ EXISTE, Y QUÉ NO HACE
 *
 * `core.porpagar` ya sabe el saldo y los días que faltan. Lo que faltaba
 * era el AVISO: que la app levante la mano ANTES de que la factura venza,
 * no después. Un almacenero que se entera el día que vence ya perdió el
 * descuento por pronto pago.
 *
 * ⚠️ LO QUE ESTE MÓDULO NO HACE, a propósito: **inventar vencimientos**.
 * Una factura sin `tsVence` NO está «vencida» ni «por vencer»: está SIN
 * PLAZO. Se cuenta aparte (`sinPlazo`) y se dice. Ponerle 30 días porque
 * «es lo normal» es inventarle una obligación al dueño y fue una decisión
 * explícita del proyecto (ver `core/proveedores.js`: `plazoPago` null = no
 * se sabe, NO se asume 30).
 *
 * ══════════════════════════════════════════════════════════════
 * LOS TRAMOS (mismos umbrales que usa la pantalla «Por pagar»):
 *   vencida   → días < 0            (ya pasó: lo único que exige acción hoy)
 *   hoy       → días === 0
 *   pronto    → 1..3 días
 *   semana    → 4..7 días
 *   despues   → > 7 días
 *   sinPlazo  → no hay fecha
 *
 * CONTRATO:
 *   factura_proveedor = {id, proveedorId, folio, monto, pagado?, pagos?[],
 *                        estado, tsVence, ts}
 *   proveedor = {id, nombre, plazoPago, diaCamion}
 *
 * API pública (window.FlujoStock.core.vencimientos):
 *   porTramo(facturas, hoyTs)      → {vencida:[], hoy:[], pronto:[], semana:[],
 *                                     despues:[], sinPlazo:[], totales:{...}}
 *   resumen(facturas, hoyTs)       → {n, aPagar, vencido, proximos7, sinPlazo, alerta}
 *   alertaTexto(facturas, hoyTs)   → string | null   (para el cartel de arriba)
 *   proximasAvisar(facturas, hoyTs, dias) → [factura] ya ordenadas
 *   textoPlazo(factura, hoyTs)     → string corto («vence en 3 días»)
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

  function core(nombre) {
    var ns = global.FlujoStock && global.FlujoStock.core;
    return (ns && ns[nombre]) ? ns[nombre] : null;
  }

  /** Saldo de la factura. Fuente única: `core.porpagar` cuando está cargado. */
  function saldo(f) {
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

  /** Días hasta el vencimiento. null si la factura no tiene plazo. */
  function dias(f, hoyTs) {
    var pp = core('porpagar');
    if (pp && typeof pp.diasParaVencer === 'function') return pp.diasParaVencer(f, hoyTs);

    if (!f || typeof f !== 'object') return null;
    var v = numONull(f.tsVence);
    if (v === null || v <= 0) return null;
    var hoy = numONull(hoyTs);
    if (hoy === null) hoy = Math.floor(Date.now() / 1000);
    return Math.ceil((v - hoy) / 86400);
  }

  /* ---------- los tramos ---------- */

  /**
   * Clasifica las facturas ABIERTAS (saldo > 0) en los seis tramos.
   * Las pagadas no aparecen: un vencimiento de algo ya pagado no es un aviso.
   */
  function porTramo(facturas, hoyTs) {
    var t = {
      vencida: [], hoy: [], pronto: [], semana: [], despues: [], sinPlazo: [],
      totales: {
        n: 0, aPagar: 0, vencido: 0, hoy: 0, proximos7: 0, sinPlazo: 0,
        vencidas: 0, sinPlazoN: 0
      }
    };

    arr(facturas).forEach(function (f) {
      if (!f || typeof f !== 'object') return;
      var s = saldo(f);
      if (s <= 0) return;                       // pagada: no es un aviso

      t.totales.n += 1;
      t.totales.aPagar += s;

      var d = dias(f, hoyTs);

      if (d === null) {
        t.sinPlazo.push(f);
        t.totales.sinPlazo += s;
        t.totales.sinPlazoN += 1;
        return;
      }

      if (d < 0) {
        t.vencida.push(f); t.totales.vencido += s; t.totales.vencidas += 1;
      } else if (d === 0) {
        t.hoy.push(f); t.totales.hoy += s; t.totales.proximos7 += s;
      } else if (d <= 3) {
        t.pronto.push(f); t.totales.proximos7 += s;
      } else if (d <= 7) {
        t.semana.push(f); t.totales.proximos7 += s;
      } else {
        t.despues.push(f);
      }
    });

    // orden estable por urgencia dentro de cada tramo
    var porDias = function (a, b) {
      var da = dias(a, hoyTs), db = dias(b, hoyTs);
      if (da === null) return 1;
      if (db === null) return -1;
      return da - db;
    };
    ['vencida', 'hoy', 'pronto', 'semana', 'despues'].forEach(function (k) {
      t[k].sort(porDias);
    });
    // sin plazo: las más caras primero (lo que más pesa si hay que elegir)
    t.sinPlazo.sort(function (a, b) { return saldo(b) - saldo(a); });

    // redondeo final: los acumulados se redondean UNA vez
    Object.keys(t.totales).forEach(function (k) {
      if (k !== 'n' && k !== 'vencidas' && k !== 'sinPlazoN') {
        t.totales[k] = Math.round(t.totales[k]);
      }
    });

    return t;
  }

  /**
   * Números para la pantalla y para el cartel.
   * @returns {{n, aPagar, vencido, vencidas, proximos7, sinPlazo, sinPlazoN, alerta}}
   */
  function resumen(facturas, hoyTs) {
    var t = porTramo(facturas, hoyTs);
    var x = t.totales;

    // El nivel de alerta decide el COLOR del cartel. Orden de gravedad:
    // vencido pisa todo; si no, lo que vence en 7 días.
    var alerta = 'ninguna';
    if (x.vencidas > 0) alerta = 'vencido';
    else if (t.hoy.length > 0) alerta = 'hoy';
    else if (t.pronto.length > 0) alerta = 'pronto';
    else if (t.semana.length > 0) alerta = 'semana';

    return {
      n: x.n,
      aPagar: x.aPagar,
      vencido: x.vencido,
      vencidas: x.vencidas,
      hoyVence: Math.round(x.hoy),
      proximos7: x.proximos7,
      sinPlazo: x.sinPlazo,
      sinPlazoN: x.sinPlazoN,
      alerta: alerta
    };
  }

  /**
   * Texto del cartel de aviso. `null` = no hay nada que avisar (y entonces
   * la pantalla NO dibuja el cartel: un aviso vacío entrena a ignorar avisos).
   */
  function alertaTexto(facturas, hoyTs) {
    var r = resumen(facturas, hoyTs);
    if (r.alerta === 'ninguna') return null;

    var fmt = function (n) {
      return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    };

    if (r.alerta === 'vencido') {
      return r.vencidas === 1
        ? 'Tienes 1 factura vencida por ' + fmt(r.vencido) + '.'
        : 'Tienes ' + r.vencidas + ' facturas vencidas por ' + fmt(r.vencido) + '.';
    }
    if (r.alerta === 'hoy') {
      return 'Hoy vence una factura de ' + fmt(r.hoyVence) + '.';
    }
    if (r.alerta === 'pronto') {
      return 'Se te vienen ' + fmt(r.proximos7) + ' en los próximos 7 días.';
    }
    return 'Esta semana vence ' + fmt(r.proximos7) + ' en facturas.';
  }

  /**
   * Facturas que vencen dentro de `d` días (incluye hoy, excluye vencidas).
   * Sirve para el arranque de la app: «avisame de lo que vence esta semana».
   */
  function proximasAvisar(facturas, hoyTs, diasLimite) {
    var lim = numONull(diasLimite);
    if (lim === null) lim = 7;

    return arr(facturas).filter(function (f) {
      if (!f || typeof f !== 'object') return false;
      if (saldo(f) <= 0) return false;
      var d = dias(f, hoyTs);
      return d !== null && d >= 0 && d <= lim;
    }).sort(function (a, b) {
      var da = dias(a, hoyTs), db = dias(b, hoyTs);
      if (da === null) return 1;
      if (db === null) return -1;
      return da - db;
    });
  }

  /**
   * Texto de plazo de UNA factura, para la fila de la lista.
   * Sin fecha devuelve 'sin plazo' — NUNCA 'vencida' ni un plazo inventado.
   */
  function textoPlazo(factura, hoyTs) {
    var d = dias(factura, hoyTs);
    if (d === null) return 'sin plazo';
    if (d < 0) {
      var v = Math.abs(d);
      return v === 1 ? 'venció ayer' : 'venció hace ' + v + ' días';
    }
    if (d === 0) return 'vence hoy';
    if (d === 1) return 'vence mañana';
    return 'vence en ' + d + ' días';
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.vencimientos = {
    porTramo: porTramo,
    resumen: resumen,
    alertaTexto: alertaTexto,
    proximasAvisar: proximasAvisar,
    textoPlazo: textoPlazo,
    dias: dias,
    saldo: saldo
  };
})(typeof window !== 'undefined' ? window : this);

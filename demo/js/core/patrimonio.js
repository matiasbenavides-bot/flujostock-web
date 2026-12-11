/* ============================================================
 * CORE / patrimonio.js — CONTABILIDAD FORMAL · Pilar 2: LA PLATA DEL DUEÑO
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO de lo que el dueño saca y pone.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *
 * ══════════════════════════════════════════════════════════════
 * LA REGLA (clase TP semana 2, los cuatro estados financieros):
 *
 *   «patrimonio inicial, MÁS APORTES, MENOS RETIROS, más el resultado
 *    del ejercicio»
 *
 * Y la trampa que evita (misma clase):
 *
 *   «El error no fue de cálculo. Fue leer un estado preguntándole algo que
 *    ese estado no responde.»
 *
 * ══════════════════════════════════════════════════════════════
 * POR QUÉ EL RETIRO NO ES GASTO (esto es lo que cambia la respuesta):
 *
 *   Si el dueño saca $100.000 del almacén para su casa y lo registráramos
 *   como GASTO, la ganancia bajaría $100.000 y el negocio parecería peor de
 *   lo que es. Pero no se perdió nada: el dueño se pagó a sí mismo.
 *
 *   Si NO se registra, la app dice "ganaste $X" y el dueño ve $X menos en el
 *   cajón sin saber por qué. Es exactamente el caso del taller mecánico de
 *   la clase: utilidad alta, banco vacío, y los millones "desaparecidos".
 *
 *   ⇒ El retiro es un movimiento de PATRIMONIO. Reduce la plata disponible,
 *     NO la ganancia.
 *
 * DOS NÚMEROS DISTINTOS, que la app tiene que mostrar separados:
 *   GANANCIA          = lo que el negocio ganó (no cambia por retiros)
 *   PLATA DISPONIBLE  = lo que el dueño puede sacar hoy sin descapitalizarse
 *
 * CONTRATO:
 *   movimiento_patrimonio = {
 *     id, tipo: 'retiro' | 'aporte',
 *     monto, motivo, medio, ts
 *   }
 *
 * API pública (window.FlujoStock.core.patrimonio):
 *   crear(tipo, monto, opt)        → movimiento (objeto, sin persistir)
 *   totalRetiros(movs, rango)      → number
 *   totalAportes(movs, rango)      → number
 *   balance(movs, rango)           → {retiros, aportes, neto}
 *   disponible(ganancia, movs, …)  → {ganancia, retiros, aportes, disponible}
 *   TIPOS
 * ============================================================ */
(function (global) {
  'use strict';

  var TIPOS = {
    RETIRO: 'retiro',   // el dueño saca plata del almacén
    APORTE: 'aporte'    // el dueño pone plata suya
  };

  function arr(x) { return Array.isArray(x) ? x : []; }

  function numONull(x) {
    if (x === null || x === undefined || x === '') return null;
    var n = Number(x);
    return isFinite(n) ? n : null;
  }

  function num0(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  var _contador = 0;
  function idNuevo() {
    _contador += 1;
    return 'pat-' + Date.now().toString(36) + '-' + _contador.toString(36);
  }

  /** ¿el movimiento cae en el rango? (ts en SEGUNDOS) */
  function enRango(x, rango) {
    if (!x || typeof x !== 'object') return false;
    var ts = numONull(x.ts);
    if (ts === null) return false;
    if (rango && rango.desde !== undefined && rango.desde !== null && ts < rango.desde) return false;
    if (rango && rango.hasta !== undefined && rango.hasta !== null && ts > rango.hasta) return false;
    return true;
  }

  /**
   * Crea el objeto movimiento (no lo persiste: el store es del módulo).
   *
   * @param {'retiro'|'aporte'} tipo
   * @param {number} monto  siempre POSITIVO; el signo lo da el tipo
   * @param {{motivo?:string, medio?:string, ts?:number, id?:string}} opt
   * @returns {object|null} null si el tipo o el monto no sirven
   *
   * POR QUÉ EL MONTO ES SIEMPRE POSITIVO: si un retiro se guardara con signo
   * negativo, la suma total dependería de quién sume, y un `Math.abs` de más
   * convertiría un retiro en un aporte en silencio. El SIGNO lo decide `tipo`.
   */
  function crear(tipo, monto, opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};

    var t = (tipo === TIPOS.RETIRO || tipo === TIPOS.APORTE) ? tipo : null;
    if (!t) return null;

    var m = numONull(monto);
    if (m === null || m <= 0) return null;   // un movimiento de $0 no existe
    m = Math.round(m);

    var ts = numONull(opt.ts);
    if (ts === null) ts = Math.floor(Date.now() / 1000);

    return {
      id: opt.id || idNuevo(),
      tipo: t,
      monto: m,
      motivo: (opt.motivo === null || opt.motivo === undefined) ? '' : String(opt.motivo).trim(),
      medio: opt.medio || 'efectivo',
      ts: ts
    };
  }

  /* ==================== TOTALES ==================== */

  /** Suma de retiros del período. */
  function totalRetiros(movs, rango) {
    return arr(movs).reduce(function (a, m) {
      if (!m || m.tipo !== TIPOS.RETIRO) return a;
      if (!enRango(m, rango)) return a;
      var v = numONull(m.monto);
      return (v === null || v < 0) ? a : a + v;
    }, 0);
  }

  /** Suma de aportes del período. */
  function totalAportes(movs, rango) {
    return arr(movs).reduce(function (a, m) {
      if (!m || m.tipo !== TIPOS.APORTE) return a;
      if (!enRango(m, rango)) return a;
      var v = numONull(m.monto);
      return (v === null || v < 0) ? a : a + v;
    }, 0);
  }

  /**
   * Balance de movimientos: cuánto sacó y cuánto puso.
   * @returns {{retiros:number, aportes:number, neto:number}}
   *   `neto` > 0 = sacó más de lo que puso (el negocio le financió consumo)
   *   `neto` < 0 = puso más de lo que sacó
   */
  function balance(movs, rango) {
    var r = Math.round(totalRetiros(movs, rango));
    var a = Math.round(totalAportes(movs, rango));
    return { retiros: r, aportes: a, neto: r - a };
  }

  /* ==================== LA PREGUNTA DEL DUEÑO ==================== */

  /**
   * «¿Cuánto puedo sacar sin quedarme sin mercadería?»
   *
   * ESTA ES LA PREGUNTA QUE LA APP NO SABÍA RESPONDER. No es la ganancia:
   * la ganancia puede estar en el estante (stock) o fiada a clientes.
   *
   * `disponible` = ganancia + aportes − retiros − comprometido
   *
   *   `comprometido` es lo que NO es plata libre: lo que ya se debe al
   *   proveedor (por pagar) y lo que hay que reponer para no quedarse sin
   *   mercadería. Se recibe como parámetro: este módulo NO decide política
   *   de reposición (eso es de otro core). Si no llega, es 0 y el número es
   *   optimista — y eso se dice en la pantalla.
   *
   * ⚠️ El resultado puede ser NEGATIVO. Eso es información valiosa: significa
   *    que el dueño ya sacó más de lo que el negocio generó. NO se recorta a
   *    cero (recortarlo escondería el problema, que es lo que la clase del
   *    taller mecánico advierte).
   *
   * @param {number} ganancia   resultado del período (puede ser null = no se sabe)
   * @param {Array} movs        movimientos de patrimonio (TODOS, no filtrados)
   * @param {{comprometido?:number}} opt
   * @returns {{ganancia:number|null, aportes:number, retiros:number,
   *            comprometido:number, disponible:number|null}}
   */
  function disponible(ganancia, movs, opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};
    var g = numONull(ganancia);
    var b = balance(movs);          // todos los movimientos, sin rango
    var comp = numONull(opt.comprometido);
    if (comp === null || comp < 0) comp = 0;

    return {
      ganancia: g === null ? null : Math.round(g),
      aportes: b.aportes,
      retiros: b.retiros,
      comprometido: Math.round(comp),
      // si la ganancia no se puede afirmar (sin costo), tampoco el disponible:
      // devolver 0 seria afirmar que no hay plata libre, que es peor que "no sé"
      disponible: g === null ? null : Math.round(g + b.aportes - b.retiros - comp)
    };
  }

  /**
   * Agrupa los movimientos por mes para el historial, más reciente primero.
   * @returns [{clave, etiqueta, retiros, aportes, items}]
   */
  function porMes(movs) {
    var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    var mapa = Object.create(null);

    arr(movs).forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      var ts = numONull(m.ts);
      if (ts === null) return;
      var d = new Date(ts * 1000);
      if (isNaN(d.getTime())) return;
      var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
      if (!mapa[k]) {
        mapa[k] = { clave: k, etiqueta: MESES[d.getMonth()] + ' ' + d.getFullYear(),
                    retiros: 0, aportes: 0, items: [], _ts: 0 };
      }
      var v = numONull(m.monto);
      if (v === null || v < 0) return;
      if (m.tipo === TIPOS.RETIRO) mapa[k].retiros += v;
      else if (m.tipo === TIPOS.APORTE) mapa[k].aportes += v;
      else return;   // tipo desconocido: no se suma a nada (no se inventa)
      mapa[k].items.push(m);
      mapa[k]._ts = Math.max(mapa[k]._ts, ts);
    });

    return Object.keys(mapa)
      .map(function (k) { return mapa[k]; })
      .sort(function (a, b) { return b._ts - a._ts; })
      .map(function (g) {
        g.items.sort(function (a, b) { return num0(b.ts) - num0(a.ts); });
        return g;
      });
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.patrimonio = {
    crear: crear,
    totalRetiros: totalRetiros,
    totalAportes: totalAportes,
    balance: balance,
    disponible: disponible,
    porMes: porMes,
    TIPOS: TIPOS
  };
})(typeof window !== 'undefined' ? window : this);

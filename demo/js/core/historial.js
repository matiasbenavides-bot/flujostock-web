/* ============================================================
 * CORE / historial.js — MÓDULO CAJA (DEC-C2-03) · Pilar 2: HISTORIAL
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: armado PURO del historial de ventas.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *   - Recibe los arrays YA cargados (store.all) y los compone.
 * Ningún módulo debe duplicar estas funciones.
 *
 * Decisiones aprobadas por el Dueño:
 *   DEC-C2-01 (2026-09-14): el historial se resuelve con los datos LOCALES
 *               (offline-first, DEC-001). El servidor (GET /api/caja/tandas)
 *               es RESPALDO del histórico largo, nunca la fuente.
 *   DEC-C2-02: la "boleta" es la TANDA (venta_tanda). Se listan tandas, no
 *               ventas sueltas. Las ventas SIN boleta (tandaId ausente, previas
 *               a CAJA-1) se separan en su propio bloque: nunca se les inventa
 *               un vuelto que no existió.
 *   DEC-051:   compartir por WhatsApp/texto (textoCompartir).
 *
 * CONTRATO DE DATOS (leído del código real, no supuesto):
 *   venta_tanda = { id, total, totalRecibido, vuelto, medioPago, items:CONTE0, ts }
 *                 ↑ `items` es un NÚMERO (conteo), NO un array. HALLAZGO H2.
 *   venta       = { id, productoId, qty, monto, tandaId, ts }
 *                 ↑ los ítems de la tanda viven AQUÍ, ligados por tandaId.
 *   `ts` va en SEGUNDOS (tokens.ahora) — pitfall #5. Nunca milisegundos.
 *
 * API pública (window.FlujoStock.core.historial):
 *   agruparPorDia(tandas, ventas, hoyTs)          → [{etiqueta, tsDia, tandas, totalDia, cantidad}]
 *   detalleTanda(tanda, ventas, nombres)          → {items, total, vuelto, medioPago, cuadra, ...}
 *   ventasSinBoleta(ventas)                       → venta[] sin tandaId (bloque aparte)
 *   filtrar(tandas, {desde, hasta, texto}, ventas, nombres) → tanda[]
 *   textoCompartir(detalle, opc)                  → string (WhatsApp)
 *   mismoDia(tsA, tsB)                            → bool (en SEGUNDOS)
 * ============================================================ */
(function (global) {
  'use strict';

  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var DIAS  = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  var SEP = ' · ';   // punto medio: separador de datos en el texto (evita confundir con decimales)

  /* ---------- utilidades internas (defensivas, sin crash) ---------- */

  /** Array o [] — nunca deja pasar null/undefined como si fuera lista. */
  function arr(x) { return Array.isArray(x) ? x : []; }

  /** Número finito o 0. */
  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  /** ts (SEGUNDOS) → Date. Si viene en ms por error, se detecta y corrige. */
  function aFecha(ts) {
    var n = Number(ts);
    if (!isFinite(n) || n <= 0) return null;
    // heurística: un ts en segundos de este siglo es < 10^11; en ms es ~10^12
    if (n > 1e11) n = Math.floor(n / 1000);
    var d = new Date(n * 1000);
    return isNaN(d.getTime()) ? null : d;
  }

  /** ts (SEGUNDOS) del inicio del día (00:00:00) de un Date. */
  function inicioDia(d) {
    return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000);
  }

  /** ¿Ambos ts caen el mismo día natural? (en SEGUNDOS) */
  function mismoDia(tsA, tsB) {
    var a = aFecha(tsA), b = aFecha(tsB);
    if (!a || !b) return false;
    return a.getFullYear() === b.getFullYear() &&
           a.getMonth() === b.getMonth() &&
           a.getDate() === b.getDate();
  }

  /**
   * Etiqueta legible de un día, relativa a hoyTs.
   *   "hoy" · "ayer" · "vie, 12 sep" · "12 sep 2025" (otro año)
   */
  function etiquetaDia(ts, hoyTs) {
    var d = aFecha(ts);
    if (!d) return 'sin fecha';
    if (mismoDia(ts, hoyTs)) return 'hoy';

    var hoy = aFecha(hoyTs);
    if (hoy) {
      var ayerTs = inicioDia(hoy) - 86400;
      var dIni = inicioDia(d);
      if (dIni === ayerTs) return 'ayer';
    }
    var base = DIAS[d.getDay()] + ', ' + d.getDate() + ' ' + MESES[d.getMonth()];
    var hoyAnio = hoy ? hoy.getFullYear() : null;
    if (hoyAnio !== null && d.getFullYear() !== hoyAnio) base += ' ' + d.getFullYear();
    return base;
  }

  /** Moneda CLP local (no depende de tokens para poder testearse aislado). */
  function fmtCLP(v) {
    var n = Math.round(Number(v) || 0);
    var s = String(Math.abs(n));
    var out = '', i = 0;
    while (s.length - i > 3) { out = '.' + s.slice(s.length - 3 - i, s.length - i) + out; i += 3; }
    out = s.slice(0, s.length - i) + out;
    return (n < 0 ? '-$' : '$') + out;
  }

  /* ---------- agrupación por día (DEC-C2-02) ---------- */

  /**
   * Agrupa las tandas por día natural, más reciente primero.
   * @param {Array} tandas  cabeceras venta_tanda locales
   * @param {Array} ventas  ventas locales (para el total si la tanda no lo trae)
   * @param {number} hoyTs  ts de "hoy" en SEGUNDOS (tokens.ahora)
   * @returns {Array<{etiqueta, tsDia, tandas, totalDia, cantidad}>}
   */
  function agruparPorDia(tandas, ventas, hoyTs) {
    var lista = arr(tandas);
    if (!lista.length) return [];

    var hoy = num(hoyTs) || Math.floor(Date.now() / 1000);
    var porDia = {};   // tsDia → grupo

    lista.forEach(function (t) {
      // [ERROR] tandas sin id o sin ts utilizable se IGNORAN (no ensucian)
      if (!t || !t.id) return;
      var d = aFecha(t.ts);
      if (!d) return;

      var tsDia = inicioDia(d);
      if (!porDia[tsDia]) {
        porDia[tsDia] = { tsDia: tsDia, tandas: [], totalDia: 0, cantidad: 0 };
      }
      porDia[tsDia].tandas.push(t);
      porDia[tsDia].totalDia += num(t.total);
      porDia[tsDia].cantidad += 1;
    });

    return Object.keys(porDia)
      .map(function (k) { return porDia[k]; })
      .sort(function (a, b) { return b.tsDia - a.tsDia; })   // más reciente primero
      .map(function (g) {
        g.tandas.sort(function (a, b) { return num(b.ts) - num(a.ts); });   // dentro del día: última primero
        g.etiqueta = etiquetaDia(g.tsDia, hoy);
        return g;
      });
  }

  /* ---------- detalle de una tanda (para reclamo) ---------- */

  /**
   * Reconstruye el detalle de una tanda. HALLAZGO H2: los ítems NO están en
   * la tanda (`items` es un conteo) → se buscan en venta[] por tandaId.
   *
   * @param {object} tanda            cabecera venta_tanda
   * @param {Array}  ventas           ventas locales
   * @param {object} [nombres]        mapa {productoId → nombre}
   * @returns {object|null} detalle, o null si la tanda es inválida
   */
  function detalleTanda(tanda, ventas, nombres) {
    nombres = nombres || {};
    if (!tanda || typeof tanda !== 'object') {
      return { id: null, items: [], total: 0, vuelto: 0, medioPago: null,
               cuadra: false, itemsDeclarados: 0, itemsEncontrados: 0 };
    }

    var declarados = num(tanda.items);
    var items = arr(ventas)
      .filter(function (v) { return v && String(v.tandaId) === String(tanda.id); })
      .sort(function (a, b) {   // orden estable por nombre (o productoId si no hay)
        var na = nombres[a.productoId] || a.productoId || '';
        var nb = nombres[b.productoId] || b.productoId || '';
        return String(na).localeCompare(String(nb));
      })
      .map(function (v) {
        return {
          id: v.id,
          productoId: v.productoId,
          nombre: nombres[v.productoId] || v.productoId || '(sin nombre)',
          qty: num(v.qty),
          monto: num(v.monto)
        };
      });

    var encontrados = items.length;
    var total = num(tanda.total);
    if (!total && encontrados) {
      // defensivo: si la cabecera no trae total, se deriva de los ítems
      total = items.reduce(function (a, it) { return a + it.monto; }, 0);
    }

    return {
      id: tanda.id,
      ts: num(tanda.ts),
      items: items,
      total: total,
      totalRecibido: (tanda.totalRecibido === undefined || tanda.totalRecibido === null) ? null : num(tanda.totalRecibido),
      vuelto: num(tanda.vuelto),
      medioPago: tanda.medioPago || null,
      // [GUARD] el descuadre se SEÑALA, nunca se oculta (P0 §9.4)
      cuadra: encontrados === declarados,
      itemsDeclarados: declarados,
      itemsEncontrados: encontrados
    };
  }

  /* ---------- ventas sin boleta (DEC-C2-02) ---------- */

  /**
   * Ventas previas a CAJA-1: no tienen tandaId → no tienen boleta, ni pago,
   * ni vuelto. Se listan APARTE para no inventarles datos que no existieron.
   * @returns {Array} ventas con tandaId ausente o vacío
   */
  function ventasSinBoleta(ventas) {
    return arr(ventas).filter(function (v) {
      return v && (v.tandaId === undefined || v.tandaId === null || String(v.tandaId) === '');
    });
  }

  /* ---------- filtros ---------- */

  /**
   * Filtra tandas por rango de fecha (SEGUNDOS) y/o texto de producto.
   * El texto busca en el nombre del producto de los ítems de la tanda.
   * @param {Array} tandas
   * @param {object} opc  { desde?, hasta?, texto? }
   * @param {Array} [ventas]  requerido si hay `texto`
   * @param {object} [nombres] requerido si hay `texto`
   */
  function filtrar(tandas, opc, ventas, nombres) {
    opc = opc || {};
    nombres = nombres || {};
    var out = arr(tandas);

    if (opc.desde !== undefined && opc.desde !== null && opc.desde !== '') {
      var desde = num(opc.desde);
      out = out.filter(function (t) { return num(t.ts) >= desde; });
    }
    if (opc.hasta !== undefined && opc.hasta !== null && opc.hasta !== '') {
      var hasta = num(opc.hasta);
      out = out.filter(function (t) { return num(t.ts) <= hasta; });
    }

    var texto = (opc.texto === undefined || opc.texto === null) ? '' : String(opc.texto).trim().toLowerCase();
    if (texto) {
      var ventasPorTanda = {};
      arr(ventas).forEach(function (v) {
        if (!v || v.tandaId === undefined || v.tandaId === null) return;
        var k = String(v.tandaId);
        (ventasPorTanda[k] = ventasPorTanda[k] || []).push(v);
      });
      out = out.filter(function (t) {
        var lista = ventasPorTanda[String(t.id)] || [];
        return lista.some(function (v) {
          var n = String(nombres[v.productoId] || v.productoId || '').toLowerCase();
          return n.indexOf(texto) !== -1;
        });
      });
    }
    return out;
  }

  /* ---------- compartir por WhatsApp/texto (DEC-051) ---------- */

  /**
   * Arma el texto plano del detalle para compartir (wa.me) o copiar.
   * Terminología chilena: "vuelto", "boleta", "efectivo".
   * @param {object} detalle  salida de detalleTanda
   * @param {object} [opc]    { negocio?, fecha? }
   * @returns {string}
   */
  function textoCompartir(detalle, opc) {
    opc = opc || {};
    var d = detalle || {};
    var L = [];

    if (opc.negocio) L.push(String(opc.negocio));
    L.push('Boleta' + (d.id ? ' N° ' + d.id : ''));

    var f = aFecha(d.ts);
    if (f) {
      var hh = ('0' + f.getHours()).slice(-2);
      var mm = ('0' + f.getMinutes()).slice(-2);
      L.push(DIAS[f.getDay()] + ' ' + f.getDate() + ' ' + MESES[f.getMonth()] + ' ' + hh + ':' + mm);
    }
    L.push('');

    arr(d.items).forEach(function (it) {
      var cant = num(it.qty);
      L.push('• ' + it.nombre + ' x' + cant + SEP + fmtCLP(it.monto));
    });

    L.push('');
    L.push('Total: ' + fmtCLP(d.total));
    var medio = d.medioPago === 'efectivo' ? 'Efectivo'
              : d.medioPago === 'transferencia' ? 'Transferencia'
              : d.medioPago === 'tarjeta' ? 'Tarjeta' : (d.medioPago || '—');
    L.push('Pago: ' + medio);
    if (d.totalRecibido !== null && d.totalRecibido !== undefined) {
      L.push('Recibido: ' + fmtCLP(d.totalRecibido));
      L.push('Vuelto: ' + fmtCLP(d.vuelto));
    }

    // Si el conteo no cuadra, se ADVIERTE en el texto (nunca se oculta)
    if (d.cuadra === false && d.itemsDeclarados !== undefined) {
      L.push('');
      L.push('(Aviso: ' + d.itemsEncontrados + ' de ' + d.itemsDeclarados + ' ítems registrados)');
    }
    return L.join('\n');
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.historial = {
    agruparPorDia: agruparPorDia,
    detalleTanda: detalleTanda,
    ventasSinBoleta: ventasSinBoleta,
    filtrar: filtrar,
    textoCompartir: textoCompartir,
    mismoDia: mismoDia,
    etiquetaDia: etiquetaDia,
    fmtCLP: fmtCLP
  };
})(typeof window !== 'undefined' ? window : this);

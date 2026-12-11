/* ============================================================
 * CORE / busqueda.js — PILAR B (DEC-C4-04)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: encontrar un producto rápido, buscando por TODO lo que el
 * dueño tiene en la cabeza o en la mano. Lógica PURA: SIN DOM · SIN storage ·
 * SIN red · SIN azar.
 *
 * POR QUÉ EXISTE (pedido del Dueño 2026-09-23: "mejoremos el meta de flujostock
 * para la búsqueda"): antes de este módulo, `core.lista.buscar` filtraba
 * ÚNICAMENTE por `nombre`. En un almacén de barrio eso falla de dos formas
 * reales y cotidianas:
 *   1. El dueño dice "la coca de 3", no "Coca-Cola Zero 3L". El nombre formal
 *      del catálogo no es como ÉL nombra su mercadería. → se busca por `alias`.
 *   2. En el mesón tiene el envase en la mano y no el nombre en la cabeza:
 *      apunta la cámara, no escribe. → se busca por `codigoBarras`.
 *
 * DECISIONES QUE ESTE ARCHIVO HACE CUMPLIR:
 *   DEC-C4-04.1 — MULTI-CAMPO: nombre · alias · código · proveedor · categoría.
 *   DEC-C4-04.2 — RANKING por relevancia, no alfabético a secas. Lo más probable
 *                 primero = menos scroll en el mesón con un cliente delante.
 *                 Orden: código exacto > alias exacto > nombre desde el inicio >
 *                 alias parcial > nombre parcial > proveedor/categoría.
 *   DEC-C4-04.3 — NUNCA inventa coincidencias. Sin resultado, devuelve []. Es
 *                 preferible "no encontré" a mostrar un producto que no es:
 *                 vender el producto equivocado es peor que no encontrar
 *                 (se cobra mal y se descuenta el stock que no corresponde).
 *   DEC-C4-04.4 — Texto vacío NO filtra: devuelve todo (el llamador decide).
 *                 Si devolviera [], vaciar el buscador dejaría la pantalla
 *                 en blanco, que es peor que no tener buscador.
 *   DEC-C4-03.4 — El código es coincidencia EXACTA, nunca parcial: buscar '780'
 *                 NO debe devolver 50 productos.
 *
 * API pública (window.FlujoStock.core.busqueda):
 *   buscar(productos, texto)          → product[] ORDENADOS por relevancia
 *   buscarOrdenado(productos, texto)  → igual que buscar (nombre explícito)
 *   puntuar(producto, texto)          → number (0 = no coincide)
 *   motivo(producto, texto)           → 'codigo'|'alias'|'nombre'|'proveedor'|'categoria'|null
 * ============================================================ */
(function (global) {
  'use strict';

  /* ------- utilidades defensivas (NUNCA lanzan) ------- */

  function str(x) { return (x === null || x === undefined) ? '' : String(x); }

  /** minúscula, sin acentos (misma regla que core.lista._normalizar). */
  function sinAcentos(s) {
    return str(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /** Normaliza el texto que buscó el Dueño: sin acentos, minúscula, espacios simples. */
  function normalizarTexto(t) {
    return sinAcentos(t).replace(/\s+/g, ' ').trim();
  }

  /** Normaliza el ALIAS para comparar: guiones/puntos → espacio (para que
   *  'Coca-Cola' se encuentre escribiendo 'coca cola'). */
  function normalizarAliasClave(a) {
    return sinAcentos(a).replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /** Normaliza el CÓDIGO para comparar: sin espacios ni guiones (igual que
   *  core.identificacion.normalizarCodigo). Duplicado a propósito para que este
   *  módulo sea AUTÓNOMO y testeable aislado. */
  function normalizarCodigo(c) {
    return str(c).toLowerCase().replace(/[\s\-._]/g, '');
  }

  /* ------- PUNTAJE: cuánto se parece este producto a lo buscado -------
   * Escala pensada para que un nivel superior SIEMPRE gane al inferior:
   *   1000  código exacto      ← el escáner no puede quedar segundo nunca
   *    900  alias exacto       ← el dueño escribió justo como él lo llama
   *    800  nombre desde el inicio ('coca' en 'Coca-Cola 3L')
   *    600  alias desde el inicio
   *    500  nombre contiene
   *    400  alias contiene
   *    200  proveedor contiene
   *    150  categoría contiene
   *      0  no coincide
   */
  var P = {
    CODIGO: 1000,
    ALIAS_EXACTO: 900,
    NOMBRE_INICIO: 800,
    ALIAS_INICIO: 600,
    NOMBRE_CONT: 500,
    ALIAS_CONT: 400,
    PROVEEDOR: 200,
    CATEGORIA: 150
  };

  /**
   * ¿`campo` contiene `texto`? Devuelve además si es AL INICIO (más relevante:
   * quien escribe 'coca' quiere la Coca-Cola, no un "refresco de coca").
   * @returns {{contiene:boolean, inicio:boolean}}
   */
  function compara(campo, texto) {
    var c = str(campo);
    if (!c || !texto) return { contiene: false, inicio: false };
    var i = c.indexOf(texto);
    return { contiene: i !== -1, inicio: i === 0 };
  }

  /**
   * Puntaje de un producto frente al texto buscado. 0 = no coincide.
   * @param {object} p      producto (nombre/alias/codigoBarras/proveedorId/categoria)
   * @param {string} texto  lo que escribió el Dueño (crudo)
   * @returns {number}
   */
  function puntuar(p, texto) {
    if (!p) return 0;
    var t = normalizarTexto(texto);
    if (!t) return 0;

    // 1) CÓDIGO EXACTO — lo que entrega el escáner. Máxima prioridad (DEC-C4-03.4).
    var codigos = [p.codigoBarras, p.codigo_barras];   // forma local y forma servidor
    var tCod = normalizarCodigo(t);
    for (var i = 0; i < codigos.length; i++) {
      var c = normalizarCodigo(codigos[i]);
      if (c && tCod && c === tCod) return P.CODIGO;
    }

    var nombre = normalizarTexto(p.nombre);
    var alias = normalizarAliasClave(p.alias);

    // 2) ALIAS EXACTO — el Dueño escribió exactamente como él lo llama.
    if (alias && alias === t) return P.ALIAS_EXACTO;

    // 3) NOMBRE desde el inicio
    var cN = compara(nombre, t);
    if (cN.inicio) return P.NOMBRE_INICIO;

    // 4) ALIAS desde el inicio
    var cA = compara(alias, t);
    if (cA.inicio) return P.ALIAS_INICIO;

    // 5) NOMBRE contiene
    if (cN.contiene) return P.NOMBRE_CONT;

    // 6) ALIAS contiene
    if (cA.contiene) return P.ALIAS_CONT;

    // 7) PROVEEDOR contiene ('embotelladora' → sus productos)
    var prov = normalizarTexto(p.proveedorId || p.proveedor);
    if (compara(prov, t).contiene) return P.PROVEEDOR;

    // 8) CATEGORÍA contiene ('panaderia' → el pan)
    var cat = normalizarTexto(p.categoria);
    if (compara(cat, t).contiene) return P.CATEGORIA;

    return 0;   // [DEC-C4-04.3] sin coincidencia: NO se inventa nada
  }

  /**
   * POR QUÉ coincidió (transparencia: permite mostrar "encontrado por código").
   * @returns {string|null} 'codigo'|'alias'|'nombre'|'proveedor'|'categoria'|null
   */
  function motivo(p, texto) {
    var s = puntuar(p, texto);
    if (s === P.CODIGO) return 'codigo';
    if (s === P.ALIAS_EXACTO || s === P.ALIAS_INICIO || s === P.ALIAS_CONT) return 'alias';
    if (s === P.NOMBRE_INICIO || s === P.NOMBRE_CONT) return 'nombre';
    if (s === P.PROVEEDOR) return 'proveedor';
    if (s === P.CATEGORIA) return 'categoria';
    return null;
  }

  /**
   * Busca en el catálogo, ORDENADO por relevancia.
   *
   * [DEC-C4-04.4] Texto vacío/solo espacios → devuelve TODO (sin filtrar).
   *   Razón: si devolviera [], al borrar el buscador la pantalla quedaría vacía
   *   y el Dueño pensaría que perdió su catálogo.
   * [DEC-C4-04.3] Sin coincidencias → [] (jamás un "parecido" inventado).
   *
   * El orden es ESTABLE: a igual puntaje, alfabético por nombre, para que la
   * lista no "baile" entre búsquedas (el Dueño toca por memoria, y una lista
   * que se reordena sola hace que toque el producto equivocado).
   *
   * @param {Array} productos
   * @param {string} texto
   * @returns {Array} productos ordenados por relevancia
   */
  function buscar(productos, texto) {
    var lista = Array.isArray(productos) ? productos : [];
    var t = normalizarTexto(texto);

    // texto vacío → el catálogo completo, en el orden ALFABÉTICO de siempre
    if (!t) {
      return lista.slice().sort(function (a, b) {
        return String((a && a.nombre) || '').localeCompare(String((b && b.nombre) || ''));
      });
    }

    var conPuntaje = [];
    for (var i = 0; i < lista.length; i++) {
      var p = lista[i];
      if (!p) continue;
      var s = puntuar(p, t);
      if (s > 0) conPuntaje.push({ p: p, s: s, orden: i });
    }

    conPuntaje.sort(function (a, b) {
      if (b.s !== a.s) return b.s - a.s;                              // 1º: relevancia
      var na = String(a.p.nombre || ''), nb = String(b.p.nombre || '');
      var c = na.localeCompare(nb);                                   // 2º: alfabético
      if (c !== 0) return c;
      return a.orden - b.orden;                                       // 3º: orden original (estable)
    });

    return conPuntaje.map(function (x) { return x.p; });
  }

  /** Alias explícito de buscar() con nombre intencional ('devuelve ordenado'). */
  function buscarOrdenado(productos, texto) {
    return buscar(productos, texto);
  }

  /**
   * ¿Se debe buscar por CÓDIGO además de por texto? Delega en core.identificacion
   * si está disponible; si no, aplica la misma regla (8+ dígitos).
   * Sirve al escáner para saber si lo leído tiene forma de código.
   */
  function pareceCodigo(t) {
    if (global.FlujoStock && global.FlujoStock.core &&
        global.FlujoStock.core.identificacion &&
        typeof global.FlujoStock.core.identificacion.pareceCodigo === 'function') {
      return global.FlujoStock.core.identificacion.pareceCodigo(t);
    }
    return /^\d{8,}$/.test(str(t).trim());
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.busqueda = {
    buscar: buscar,
    buscarOrdenado: buscarOrdenado,
    puntuar: puntuar,
    motivo: motivo,
    pareceCodigo: pareceCodigo,
    _normalizarTexto: normalizarTexto,
    _normalizarAliasClave: normalizarAliasClave,
    _normalizarCodigo: normalizarCodigo,
    _puntajes: P
  };
})(typeof window !== 'undefined' ? window : this);

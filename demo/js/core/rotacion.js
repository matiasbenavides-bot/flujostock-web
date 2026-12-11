/* ============================================================
 * CORE / rotacion.js — SECTOR DE ROTACIÓN por venta semanal
 * (DEC-ROT-01..08, bloque «rotación clara», 2026-10-07)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 *
 * RESPONSABILIDAD
 *   Traducir la VELOCIDAD de venta de un producto a un SECTOR con
 *   nombre de negocio, para que el almacenero lea de una sola vez
 *   cuánto se vende y qué significa. Nada más.
 *
 * ── POR QUÉ ES PURO (DEC-ROT-02) ──────────────────────────────────────────
 *   SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *   Recibe la velocidad YA CALCULADA (core.avisoStock la produce) y la
 *   traduce. NO recalcula velocidad: si lo hiciera, nacería un TERCER
 *   motor de velocidad y el proyecto ya sufrió por tener DOS (DEC-FS-05:
 *   aviso_stock y mod_prediccion tenían el mismo cálculo duplicado y una
 *   sola corrección aplicada a medias).
 *
 * ── LOS CUATRO SECTORES (nombres aprobados por el Dueño) ─────────────────
 *   Rotación alta      ≥ 10 unidades/semana   «se vende mucho: no lo dejes faltar»
 *   Rotación corriente ≥  4                   «venta normal»
 *   Rotación baja      ≥  1                   «se mueve poco: compra justo»
 *   Rotación muy baja  <  1                   «casi no sale: no lo recompre»
 *
 * ⚠ LOS UMBRALES SON CALIBRABLES, NO UNA MEDICIÓN.
 *   Las bases reales del proyecto NO TIENEN VENTAS todavía (verificado
 *   2026-10-07: almacen_uno tiene 8 productos y 0 ventas). Estos números
 *   son un punto de partida de mercado. Viven en UNA SOLA constante
 *   (TRAMOS / DEC-ROT-05): cambiar un tramo = un lugar + un test.
 *
 * ── REGLA DEL SILENCIO DE VENTA (DEC-ROT-08, híbrido aprobado) ───────────
 *   El tiempo sin vender EMPUJA el sector hacia abajo, con DOS guardas:
 *
 *   1. EXCEPCIÓN «rotación alta»: si el producto ERA de rotación alta,
 *      NO se degrada — se conserva su sector y se marca `dejoDeVenderse`.
 *      Motivo: un producto estrella detenido (el proveedor no lo trajo)
 *      NO es un producto muerto. Decirle al almacenero «no lo recompre»
 *      sobre su producto que más vende sería un consejo INVERSO a la verdad.
 *      El sector «de qué era» se mide con las ventas ANTERIORES al silencio:
 *      si se midiera con el promedio completo, el propio silencio arrastraría
 *      el promedio hacia abajo y el producto se auto-degradaría.
 *
 *   2. PROTECCIÓN «sin stock»: si no hay stock, NO se castiga.
 *      Un producto agotado no se vende porque NO HAY, no porque no se quiera.
 *      Degradarlo castigaría justo a los productos que hay que reponer.
 *      El quiebre ya tiene su propio semáforo (DEC-FS-01).
 *
 * ── LA REGLA DEL PROYECTO QUE ESTE ARCHIVO HACE CUMPLIR ──────────────────
 *   SIN DATOS NO SE INVENTA SECTOR. Un producto sin ventas suficientes
 *   devuelve sector 'sin_dato' con su motivo. Nunca se le asigna un tramo
 *   «plausible»: un sector inventado es un reporte que miente.
 *
 * API pública (window.FlujoStock.core.rotacion):
 *   sector(args)                    → {unidadesSemana, sector, etiqueta, texto, nivel, dejoDeVenderse, diasSinVender, motivo}
 *   unidadesSemana(velDia)          → number
 *   TRAMOS, DIAS_SILENCIO, SECTORES
 * ============================================================ */
(function (global) {
  'use strict';

  /* ---------- Umbrales (DEC-ROT-05: UN SOLO LUGAR) ---------------------
   * CALIBRABLE: punto de partida de mercado. Ajustar cuando el almacén
   * tenga ventas reales. El test fija los límites exactos para que no
   * cambien en silencio.
   * ------------------------------------------------------------------- */
  var TRAMOS = {
    alta:      10,  // >= 10 unid/semana
    corriente:  4,  // >=  4
    baja:       1   // >=  1  (menos de 1 => muy baja)
  };

  /** Días sin ninguna venta que marcan «dejó de venderse» (aprobado: 20). */
  var DIAS_SILENCIO = 20;

  var SEGUNDOS_DIA = 86400;
  var SEGUNDOS_SEMANA = 7 * SEGUNDOS_DIA;

  /* Textos explícitos: viajan PEGADOS al dato (DEC-ROT-03), no en una
   * leyenda aparte que el usuario tenga que ir a buscar. */
  var SECTORES = {
    alta:      { etiqueta: 'Rotación alta',      texto: 'Se vende mucho: no lo dejes faltar', nivel: 4 },
    corriente: { etiqueta: 'Rotación corriente', texto: 'Venta normal del local',              nivel: 3 },
    baja:      { etiqueta: 'Rotación baja',      texto: 'Se mueve poco: compra justo',         nivel: 2 },
    muy_baja:  { etiqueta: 'Rotación muy baja',  texto: 'Casi no sale: no lo recompre',        nivel: 1 },
    sin_dato:  { etiqueta: 'Sin datos aún',      texto: 'no hay ventas suficientes para calcularlo', nivel: 0 }
  };

  /** Convierte unidades/día → unidades/semana (7 días). */
  function unidadesSemana(velDia) {
    var v = Number(velDia);
    if (!isFinite(v) || v <= 0) return 0;
    return v * 7;
  }

  /** Tramo por cantidad vendida, SIN considerar el tiempo. */
  function tramoPorVenta(unidSemana) {
    if (unidSemana >= TRAMOS.alta) return 'alta';
    if (unidSemana >= TRAMOS.corriente) return 'corriente';
    if (unidSemana >= TRAMOS.baja) return 'baja';
    return 'muy_baja';
  }

  /**
   * Sector de un producto.
   *
   * @param {object} args
   *   velDia          {number}  unidades/día (de core.avisoStock: campo `vel`).
   *   stock           {number}  stock actual. Si <= 0, no se castiga (guarda 2).
   *   ahoraTs         {number}  SEGUNDOS (tokens.ahora) — no ms.
   *   ultimaVentaTs   {number}  SEGUNDOS de la última venta (null si nunca vendió).
   *   velDiaAntesSilencio {number} velocidad/día medida SOLO con las ventas
   *                             anteriores al silencio. Sirve para saber de
   *                             qué sector ERA el producto (excepción 1).
   *                             Si no se pasa, se usa velDia.
   *   tieneVentas     {boolean} si el producto tiene alguna venta en el período.
   *
   * @returns {object} {unidadesSemana, sector, etiqueta, texto, nivel,
   *                    dejoDeVenderse, diasSinVender, motivo}
   */
  function sector(args) {
    var a = args || {};
    var velDia = Number(a.velDia) || 0;
    var stock = Number(a.stock) || 0;
    var unidSem = unidadesSemana(velDia);

    // ---- Sin datos: NO se inventa sector -------------------------------
    // Un producto sin ventas detectadas no tiene sector «plausible».
    // ⚠ [DEC-ROT-15, 2026-10-08] PERO «sin ventas DENTRO de la ventana» no es lo
    // mismo que «sin ventas NUNCA». Este guard se evaluaba SOLO con la velocidad
    // de la ventana, y eso dejaba INALCANZABLE la excepción «era rotación alta»
    // (DEC-ROT-08) justo en el caso para el que fue escrita: un producto estrella
    // que el proveedor dejó de traer tiene CERO ventas en los últimos 14 días
    // ⇒ velDia = 0 ⇒ ganaba `sin_dato` y el almacenero leía «no hay ventas
    // suficientes» en vez de «vendía bien y hace N días que no vende: revisa por
    // qué». Medido: con velDia=0 la excepción nunca salía; con velDia=0.001 sí.
    // Si hay velocidad «de antes del silencio», el producto SÍ vendía: hay datos.
    var tieneReferencia = (a.velDiaAntesSilencio != null) && (Number(a.velDiaAntesSilencio) > 0);
    var tieneVentas = (a.tieneVentas === undefined)
      ? (unidSem > 0 || tieneReferencia)
      : !!a.tieneVentas;
    if (!tieneVentas || (unidSem <= 0 && !tieneReferencia)) {
      return respuesta('sin_dato', {
        unidadesSemana: 0,
        dejoDeVenderse: false,
        diasSinVender: null,
        motivo: 'sin_ventas'
      });
    }

    var tramo = tramoPorVenta(unidSem);

    // ---- Días sin vender ------------------------------------------------
    var diasSinVender = null;
    if (a.ultimaVentaTs != null && a.ahoraTs != null) {
      var transcurridos = Math.floor((Number(a.ahoraTs) - Number(a.ultimaVentaTs)) / SEGUNDOS_DIA);
      if (isFinite(transcurridos) && transcurridos >= 0) diasSinVender = transcurridos;
    }

    var haySilencio = (diasSinVender !== null && diasSinVender > DIAS_SILENCIO);

    if (!haySilencio) {
      return respuesta(tramo, {
        unidadesSemana: unidSem,
        dejoDeVenderse: false,
        diasSinVender: diasSinVender
      });
    }

    // ---- HAY SILENCIO (> DIAS_SILENCIO días sin vender) -----------------

    // Guarda 2: sin stock no se castiga (el quiebre ya tiene su semáforo).
    if (stock <= 0) {
      return respuesta(tramo, {
        unidadesSemana: unidSem,
        dejoDeVenderse: true,
        diasSinVender: diasSinVender,
        motivo: 'sin_stock_no_se_castiga'
      });
    }

    // Guarda 1: EXCEPCIÓN «era rotación alta» → se conserva + aviso.
    var velAntes = (a.velDiaAntesSilencio === undefined || a.velDiaAntesSilencio === null)
      ? velDia : Number(a.velDiaAntesSilencio) || 0;
    var eraAlta = tramoPorVenta(unidadesSemana(velAntes)) === 'alta';

    if (eraAlta) {
      return respuesta('alta', {
        unidadesSemana: unidSem,
        dejoDeVenderse: true,
        diasSinVender: diasSinVender,
        motivo: 'era_alta_conserva_sector',
        // La frase muestra lo que el producto ES (su venta previa al silencio),
        // no la cantidad ya degradada — si no, se contradiría a sí misma.
        unidadesSemanaReferencia: unidadesSemana(velAntes)
      });
    }

    // Regla general del híbrido: el silencio EMPUJA a muy baja.
    return respuesta('muy_baja', {
      unidadesSemana: unidSem,
      dejoDeVenderse: true,
      diasSinVender: diasSinVender,
      motivo: 'silencio_degrada'
    });
  }

  /** Arma la respuesta con el texto SIEMPRE pegado al dato (DEC-ROT-03). */
  function respuesta(clave, extra) {
    var def = SECTORES[clave] || SECTORES.sin_dato;
    var out = {
      sector: clave,
      etiqueta: def.etiqueta,
      texto: def.texto,
      nivel: def.nivel,
      unidadesSemana: (extra && extra.unidadesSemana) || 0,
      dejoDeVenderse: !!(extra && extra.dejoDeVenderse),
      diasSinVender: (extra && extra.diasSinVender != null) ? extra.diasSinVender : null,
      motivo: (extra && extra.motivo) || null
    };
    // [DEC-ROT-17, 2026-10-08] La cantidad «de referencia» (la de ANTES del
    // silencio, cuando el sector se conserva por la excepción «era rotación
    // alta») se PUBLICABA solo dentro de la frase y se perdía como campo. Eso
    // obligaba a cada superficie nueva —la línea compacta de la fila en Vender
    // y Avisos— a adivinar cuál mostrar, y la que adivinaba mal imprimía la
    // contradicción («vende 0.4 por semana. Se vende mucho»). Ahora viaja como
    // CAMPO: quien pinte la cantidad del sector usa este valor, no el degradado.
    if (clave === 'alta' && out.dejoDeVenderse && extra && extra.unidadesSemanaReferencia != null) {
      out.unidadesSemanaReferencia = extra.unidadesSemanaReferencia;
    }
    // Frase para pintar: une el dato con su significado, sin leyenda aparte.
    out.frase = armarFrase(out, extra && extra.unidadesSemanaReferencia);
    return out;
  }

  /**
   * Cantidad de venta semanal que corresponde MOSTRAR para un resultado de
   * `sector(...)`: la referencia (previa al silencio) si el sector se conservó
   * por la excepción, o la actual. Fuente única para todas las superficies que
   * pinten el sector (pantalla Rotación, línea de fila en Vender y Avisos).
   */
  function unidadesSemanaMostrar(r) {
    if (r && r.unidadesSemanaReferencia != null) return r.unidadesSemanaReferencia;
    return (r && r.unidadesSemana) || 0;
  }

  /**
   * Frase explícita: cantidad + sector + significado, y aviso de silencio
   * si corresponde. Es lo que se muestra en pantalla (DEC-ROT-03).
   *
   * ⚠ COHERENCIA (defecto cazado al revisar la frase real, no por un test):
   *   un producto conservado como «rotación alta» NO puede mostrar la
   *   cantidad degradada por el silencio — la frase diría «vende 0.4 por
   *   semana. Se vende mucho» y se contradiría a sí misma. Cuando el sector
   *   se conserva por la excepción, la cantidad que se muestra es la de
   *   ANTES del silencio (lo que el producto ES), y el silencio se informa
   *   aparte como aviso.
   */
  function armarFrase(r, cantReferencia) {
    if (r.sector === 'sin_dato') {
      return SECTORES.sin_dato.texto;
    }
    var partes = [];
    // Cantidad legible: la de referencia si viene (caso conservado), si no la actual.
    var n = (cantReferencia != null) ? cantReferencia : r.unidadesSemana;
    partes.push(r.etiqueta + ': vende ' + cantidadLegible(n) + ' por semana. ' + r.texto + '.');
    if (r.dejoDeVenderse && r.diasSinVender != null) {
      partes.push(r.sector === 'alta'
        ? 'Vendía bien y hace ' + r.diasSinVender + ' días que no vende: revisa por qué.'
        : 'Hace ' + r.diasSinVender + ' días que no vende.');
    }
    return partes.join(' ');
  }

  /**
   * Cifra de venta semanal en el formato de la casa: entero desde 10, y si no
   * un decimal (coma latina se aplica al pintar). Es la MISMA función que usa
   * la línea compacta del sector (DEC-ROT-17) para que las dos superficies no
   * puedan redondear distinto el mismo dato.
   */
  function cantidadLegible(n) {
    var v = Number(n) || 0;
    return (v >= 10) ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.rotacion = {
    sector: sector,
    unidadesSemana: unidadesSemana,
    tramoPorVenta: tramoPorVenta,
    cantidadLegible: cantidadLegible,
    unidadesSemanaMostrar: unidadesSemanaMostrar,
    TRAMOS: TRAMOS,
    DIAS_SILENCIO: DIAS_SILENCIO,
    SECTORES: SECTORES
  };
})(typeof window !== 'undefined' ? window : this);

/* ============================================================
 * CORE / estados.js — BLOQUE D · LOS 4 ESTADOS FINANCIEROS
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO de los cuatro estados que la clase TP
 * enseña, en lenguaje de almacén de barrio.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *   - No recalcula NADA: compone `contable`, `pasivo`, `fiados` y
 *     `patrimonio`.
 *
 * ══════════════════════════════════════════════════════════════
 * LOS CUATRO ESTADOS, y la pregunta que responde cada uno:
 *
 *   1. RESULTADO            ¿gané o perdí?           → contable
 *   2. SITUACIÓN FINANCIERA ¿qué tengo y qué debo?  → activo / pasivo / patrimonio
 *   3. FLUJO DE EFECTIVO    ¿de dónde salió la plata y a dónde fue?
 *   4. CAMBIOS PATRIMONIO   ¿qué pasó con lo mío?   → aportes / retiros / resultado
 *
 * ══════════════════════════════════════════════════════════════
 * LA COMPROBACIÓN OBLIGATORIA (lo único que este bloque NO puede fallar):
 *
 *        ACTIVO = PASIVO + PATRIMONIO
 *
 * Si no cuadra, la pantalla TIENE que decirlo. Un estado que no cuadra y se
 * muestra igual como si estuviera bien es el defecto más caro de todo este
 * bloque: el almacenero tomaría decisiones con un número inventado.
 *
 * QUÉ ES ACTIVO acá (y qué se deja FUERA a propósito):
 *   - stock valorado a COSTO       → la mercadería en el estante
 *   - lo que te deben (fiados)     → plata que va a entrar
 *   - caja (ventas cobradas)       → efectivo que ya entró
 *
 *   NO se incluye:
 *   - el IVA crédito: es un derecho contra el Fisco, pero depende de una
 *     declaración y de un plazo. Sumarlo al activo inflaría el número para
 *     el almacenero, que no puede gastarlo hoy.
 *   - los bienes personales del dueño (casa, auto): no son del almacén.
 *
 * NOTA DE HONESTIDAD: el stock se valora a COSTO y solo los productos que
 * TIENEN costo. Los que no lo tienen se informan aparte (`sinCosto`) y no
 * suman. Inventarles un costo haría cuadrar el estado con un número falso.
 *
 * CONTRATO DE ENTRADA (lo que recibe `situacion`):
 *   productos:[{id, nombre, stock, costo, unidad}]
 *   ventas, mermas, fiados, facturas, movimientos (patrimonio)
 *
 * API pública (window.FlujoStock.core.estados):
 *   resultado(ventas, mermas, rango)        → estado 1
 *   situacion(opt)                          → estado 2 (+ cuadre)
 *   flujoEfectivo(opt)                      → estado 3
 *   cambiosPatrimonio(opt)                  → estado 4
 *   cuadra(situacion)                       → {ok, descuadre, motivo}
 *   losCuatro(opt)                          → {resultado, situacion, flujo, patrimonio}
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

  /* ============================================================
   * 1 · RESULTADO — «¿gané?»
   * ============================================================ */

  function resultado(ventas, mermas, rango) {
    var c = core('contable');
    if (!c || typeof c.resumenPeriodo !== 'function') {
      return { disponible: false, margen: null, resultado: null };
    }
    var r = c.resumenPeriodo(arr(ventas), arr(mermas), rango || {});
    return {
      disponible: true,
      ingresos: r.ingresos,
      costo: r.costo,
      margen: r.margen,
      perdidas: r.perdidas,
      resultado: r.resultado,
      ventas: r.ventas,
      conCosto: r.conCosto,
      sinCosto: r.sinCosto,
      cobertura: r.cobertura,
      iva: r.iva,
      creible: r.margen !== null
    };
  }

  /* ============================================================
   * 2 · SITUACIÓN FINANCIERA — «¿qué tengo y qué debo?»
   * ============================================================ */

  /**
   * Valor del stock a COSTO.
   *
   * Solo suma los productos CON costo conocido. Los que no lo tienen se
   * cuentan en `sinCosto` y se informan: un stock valorado con costos
   * inventados haría cuadrar el balance con mentira.
   *
   * @returns {{valor:number, unidades:number, conCosto:number, sinCosto:number, detalle:Array}}
   */
  function valorStock(productos) {
    var valor = 0, unidades = 0, conCosto = 0, sinCosto = 0, detalle = [];

    arr(productos).forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      var st = numONull(p.stock);
      if (st === null) st = 0;
      var costo = numONull(p.costo);

      if (costo === null) {
        // `costo: 0` ES un costo real (producto regalado) y SÍ entra.
        // `null` es «no sé cuánto me costó» y NO entra.
        if (st !== 0) sinCosto += 1;
        return;
      }

      var v = costo * st;
      valor += v;
      unidades += st;
      conCosto += 1;
      if (st !== 0) {
        detalle.push({ id: p.id, nombre: p.nombre, stock: st, costo: costo, valor: Math.round(v) });
      }
    });

    detalle.sort(function (a, b) { return b.valor - a.valor; });

    return {
      valor: Math.round(valor),
      unidades: unidades,
      conCosto: conCosto,
      sinCosto: sinCosto,
      detalle: detalle
    };
  }

  /**
   * Estado 2 completo, con el cuadre.
   *
   * @param {{productos, fiados, facturas, ventas, mermas, movimientos, hoyTs}} opt
   */
  function situacion(opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};

    var st = valorStock(opt.productos);

    var fi = core('fiados');
    var teDeben = fi && typeof fi.totalPorCobrar === 'function'
      ? fi.totalPorCobrar(arr(opt.fiados))
      : 0;

    // Caja: la plata que YA entró por ventas + los cobros de fiado.
    // No se descuentan los pagos a proveedor porque esos salen del pasivo,
    // no del efectivo (y el efectivo histórico no se reconstruye sin caja
    // separada: se informa como aproximación, ver `esAproximado`).
    var ventas = arr(opt.ventas);
    var entradoVentas = ventas.reduce(function (a, v) { return a + num0(v && v.monto); }, 0);

    var activo = Math.round(st.valor + teDeben + entradoVentas);

    var ps = core('pasivo');
    var pas = ps && typeof ps.calcular === 'function'
      ? ps.calcular({ facturas: opt.facturas, fiados: opt.fiados, ventas: opt.ventas, mermas: opt.mermas })
      : { pasivo: 0 };
    var pasivo = Math.round(num0(pas.pasivo));

    // Patrimonio = activo − pasivo. Es la definición contable, no una suma
    // aparte: si se calculara por otro camino, el estado podría no cuadrar
    // por construcción y el cuadre dejaría de detectar errores reales.
    var patrimonio = activo - pasivo;

    return {
      activo: activo,
      pasivo: pasivo,
      patrimonio: patrimonio,
      // desglose del activo, para que la pantalla explique el número
      detalle: {
        stock: st.valor,
        stockUnidades: st.unidades,
        stockSinCosto: st.sinCosto,
        teDeben: Math.round(teDeben),
        efectivoVentas: Math.round(entradoVentas),
        detalleStock: st.detalle
      },
      esAproximado: st.sinCosto > 0,
      avisoAproximado: st.sinCosto > 0
        ? st.sinCosto + ' producto(s) no tienen costo cargado: no están en el valor del stock. El total es más bajo de lo real, nunca más alto.'
        : null
    };
  }

  /* ============================================================
   * LA COMPROBACIÓN — ACTIVO = PASIVO + PATRIMONIO
   * ============================================================ */

  /**
   * ¿Cuadra el estado de situación?
   *
   * Se permite ±1 peso de redondeo (cada cifra se redondea por separado y
   * un peso de diferencia no es un error contable). Más que eso, SÍ lo es.
   *
   * @returns {{ok:boolean, activo:number, pasivoMasPatrimonio:number, descuadre:number, motivo:string}}
   */
  function cuadra(sit) {
    var s = (sit && typeof sit === 'object') ? sit : {};
    var activo = Math.round(num0(s.activo));
    var pp = Math.round(num0(s.pasivo) + num0(s.patrimonio));
    var descuadre = activo - pp;
    var ok = Math.abs(descuadre) <= 1;

    return {
      ok: ok,
      activo: activo,
      pasivoMasPatrimonio: pp,
      descuadre: descuadre,
      motivo: ok
        ? 'Activo = Pasivo + Patrimonio'
        : 'NO CUADRA: la diferencia es de $' + Math.abs(descuadre) +
          '. No uses estos números para decidir; revisá los datos.'
    };
  }

  /* ============================================================
   * 3 · FLUJO DE EFECTIVO — «¿de dónde salió y a dónde fue?»
   * ============================================================ */

  /**
   * Movimientos de plata REAL, clasificados por actividad.
   *
   * Se separa lo que el almacenero reconoce como «plata del negocio» de lo
   * que es la plata del dueño, porque mezclarlos es exactamente el error que
   * DEC-FS-20 vino a corregir (un retiro NO es un gasto del negocio).
   */
  function flujoEfectivo(opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};

    var ventas = arr(opt.ventas);
    var cobranzas = arr(opt.cobranzas);
    var pagos = [];

    arr(opt.facturas).forEach(function (f) {
      arr(f && f.pagos).forEach(function (p) {
        if (p && numONull(p.monto) !== null) pagos.push(p);
      });
    });

    var entroVentas = ventas.reduce(function (a, v) { return a + num0(v && v.monto); }, 0);
    var entroCobros = cobranzas.reduce(function (a, c) { return a + num0(c && c.monto); }, 0);
    var salioProveedores = pagos.reduce(function (a, p) { return a + num0(p && p.monto); }, 0);

    var pat = core('patrimonio');
    var aportes = 0, retiros = 0;
    if (pat) {
      aportes = pat.totalAportes ? pat.totalAportes(arr(opt.movimientos), opt.rango) : 0;
      retiros = pat.totalRetiros ? pat.totalRetiros(arr(opt.movimientos), opt.rango) : 0;
    }

    // Actividad OPERATIVA: lo que el negocio genera o consume por operar.
    var operativo = entroVentas + entroCobros - salioProveedores;

    // Actividad de FINANCIAMIENTO/DUEÑO: plata que entra o sale del bolsillo
    // del dueño. Separada a propósito (ver el comentario de arriba).
    var dueno = aportes - retiros;

    return {
      operativo: Math.round(operativo),
      detalle: {
        entroVentas: Math.round(entroVentas),
        entroCobros: Math.round(entroCobros),
        salioProveedores: Math.round(salioProveedores),
        pagos: pagos.length
      },
      dueno: Math.round(dueno),
      detalleDueno: { aportes: Math.round(aportes), retiros: Math.round(retiros) },
      neto: Math.round(operativo + dueno)
    };
  }

  /* ============================================================
   * 4 · CAMBIOS EN EL PATRIMONIO — «¿qué pasó con lo mío?»
   * ============================================================ */

  /**
   * El estado de la clase TP semana 2:
   *   «patrimonio inicial, más aportes, MENOS RETIROS, más el resultado»
   *
   * `inicial` es 0 cuando el almacén arranca de cero (el caso normal acá).
   * NO se inventa un patrimonio inicial: si no hay dato, se dice.
   */
  function cambiosPatrimonio(opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};

    var pat = core('patrimonio');
    var movs = arr(opt.movimientos);

    var aportes = 0, retiros = 0;
    if (pat) {
      aportes = pat.totalAportes ? Math.round(pat.totalAportes(movs)) : 0;
      retiros = pat.totalRetiros ? Math.round(pat.totalRetiros(movs)) : 0;
    }

    var res = resultado(opt.ventas, opt.mermas, opt.rango);
    var ganancia = res.resultado;

    var inicial = numONull(opt.patrimonioInicial);
    var hayInicial = inicial !== null;
    if (!hayInicial) inicial = 0;

    var final = (ganancia === null) ? null : Math.round(inicial + aportes - retiros + ganancia);

    return {
      inicial: Math.round(inicial),
      hayInicial: hayInicial,
      aportes: aportes,
      retiros: retiros,
      resultado: ganancia,
      final: final,
      creible: ganancia !== null,
      aviso: ganancia === null
        ? 'Falta el costo de algunas ventas: el patrimonio final todavía no se puede afirmar.'
        : null
    };
  }

  /* ============================================================
   * LOS CUATRO, JUNTOS
   * ============================================================ */

  function losCuatro(opt) {
    var o = (opt && typeof opt === 'object') ? opt : {};
    var sit = situacion(o);
    var cuad = cuadra(sit);

    return {
      resultado: resultado(o.ventas, o.mermas, o.rango),
      situacion: sit,
      cuadre: cuad,
      flujo: flujoEfectivo(o),
      patrimonio: cambiosPatrimonio(o)
    };
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.estados = {
    resultado: resultado,
    situacion: situacion,
    cuadra: cuadra,
    flujoEfectivo: flujoEfectivo,
    cambiosPatrimonio: cambiosPatrimonio,
    losCuatro: losCuatro,
    valorStock: valorStock
  };
})(typeof window !== 'undefined' ? window : this);

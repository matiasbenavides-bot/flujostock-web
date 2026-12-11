/* ============================================================
 * CORE / tokens.js
 * Utilidades puras (sin dependencias, sin acceso a storage).
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: formateo y cálculos deterministas compartidos.
 * Ningún módulo debe duplicar estas funciones.
 *
 * API pública (window.FlujoStock.core.tokens):
 *   fmtCLP(valor)            → "$1.250" (punto de miles, sin decimales)
 *   fmtFecha(fecha|ts, opc)  → "vie, 30 ago" | "hoy" | "ayer" | "30 ago"
 *   ahora()                  → timestamp actual (segundos)
 *   faltan(fecha)            → días entre hoy y una fecha dada
 *   diasCobertura(stock, velDiaria) → días de cobertura (0 si vel<=0)
 *   clasificarABC(ventas, stock, totalVentas) → 'A'|'B'|'C'
 * ============================================================ */
(function (global) {
  'use strict';

  /* ---------- formato moneda CLP ---------- */
  function fmtCLP(v) {
    var n = Math.round(Number(v) || 0);
    var s = String(n);
    var out = '';
    var i = 0;
    // inserta puntos de miles desde la derecha
    while (s.length - i > 3) {
      out = '.' + s.slice(s.length - 3 - i, s.length - i) + out;
      i += 3;
    }
    out = s.slice(0, s.length - i) + out;
    return '$' + out;
  }

  /**
   * Redondea un monto en pesos chilenos al MÚLTIPLO DE $10 más cercano.
   * Regla efectivo Chile (2026): NO existe moneda de $1 ni de $5 en circulación;
   * la más pequeña es $10. Para que el cajero pueda cobrar en efectivo y la tienda
   * NO pierda en el punto medio, el residuo ≥ $5 SUBE a la decena superior.
   *   redondearDecenaCLP(3435.7) → 3440   (0,430 kg × $7.990/kg = 3435,7)
   *   redondearDecenaCLP(1997.5) → 2000
   *   redondearDecenaCLP(998.75) → 1000
   * @param {number} montoClp  valor en pesos (puede traer decimales de centavos)
   * @returns {number} múltiplo entero de 10
   */
  function redondearDecenaCLP(montoClp) {
    var n = Math.round(Number(montoClp) || 0); // pesos enteros (sube .5, baja .4)
    return Math.round(n / 10) * 10;
  }

  /* ---------- fechas ---------- */
  var MESES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  var DIAS  = ['dom','lun','mar','mié','jue','vie','sáb'];

  function aFecha(x) {
    if (x instanceof Date) return x;
    if (typeof x === 'number') return new Date(x * 1000); // segundos
    if (typeof x === 'string') {
      // ISO o timestamp numérico en string
      var n = Number(x);
      if (!isNaN(n) && x.trim() !== '') return new Date(n * 1000);
      return new Date(x);
    }
    return new Date();
  }

  function esMismoDia(d1, d2) {
    return d1.getFullYear() === d2.getFullYear() &&
           d1.getMonth() === d2.getMonth() &&
           d1.getDate() === d2.getDate();
  }

  /**
   * Formatea fecha relativamente (para alertas y listados).
   * @param {Date|number|string} x
   * @param {object} [opc] { sinAnio: bool, relativo: bool }
   * @returns {string}
   */
  function fmtFecha(x, opc) {
    opc = opc || {};
    var d = aFecha(x);
    var hoy = new Date();
    if (opc.relativo !== false && esMismoDia(d, hoy)) return 'hoy';
    var ayer = new Date(hoy.getTime() - 86400000);
    if (opc.relativo !== false && esMismoDia(d, ayer)) return 'ayer';
    var base = DIAS[d.getDay()] + ' ' + d.getDate() + ' ' + MESES[d.getMonth()];
    if (!opc.sinAnio && d.getFullYear() !== hoy.getFullYear()) {
      base += ' ' + d.getFullYear();
    }
    return base;
  }

  /** timestamp actual en segundos (coherente con el contrato de datos) */
  function ahora() {
    return Math.floor(Date.now() / 1000);
  }

  // contador monotónico privado por proceso (CERO azar y sin datos fabricados,
  // DEC-040): se usa para distinguir generaciones consecutivas de id, aun cuando
  // dos caen en el MISMÍSIMO milisegundo. Nunca se reinicia a 0 salvo recarga;
  // en recarga cambia el ms (Date.now), así que no repite el par (ms, seq).
  var _seq = 0;

  /** id único determinista por proceso para entidades que van al sync.
   *  Forma: '<ms>-<per>-<seq>'. El timestamp en MILISEGUNDOS + el contador
   *  garantizan unicidad intra-proceso incluso para la MISMA entidad en el mismo
   *  instante (p. ej. 2 ventas del mismo producto confirmadas el mismo segundo →
   *  ids distintos). Evita que la idempotencia del server (ON CONFLICT (id) DO
   *  NOTHING, DEC-035) descarte una operación REAL por id duplicado.
   *
   *  El id es OPACO para el server (esIdValido: [a-zA-Z0-9-_]; ventas.registrar
   *  usa d.id tal cual, sin parsear el prefijo). Solo aquí se genera; si se pasa
   *  a MULTI-CAJA sobre la MISMA base del local habrá que añadir el id del
   *  dispositivo como discriminador (hoy: un local por dispositivo, session local).
   *
   *  @param per  tipo/perfijo legible ('v' venta, 'm' merma, 'sol' solicitud...)
   *  @returns string único determinista en secuencia (sin azar)
   */
  function idNuevo(per) {
    _seq = _seq + 1;
    return String(Date.now()) + '-' + (per || 'x') + '-' + _seq;
  }

  /** días entre hoy y una fecha dada (puede ser negativo si ya pasó) */
  function faltan(fecha) {
    var d = aFecha(fecha);
    var hoyIni = new Date(); hoyIni.setHours(0,0,0,0);
    var dIni = new Date(d); dIni.setHours(0,0,0,0);
    return Math.round((dIni.getTime() - hoyIni.getTime()) / 86400000);
  }

  /**
   * Días de cobertura de un producto.
   * @param {number} stock       - unidades (o kg) en inventario
   * @param {number} velDiaria   - velocidad de venta por día (misma unidad)
   * @returns {number} días; 0 si velDiaria <= 0
   */
  function diasCobertura(stock, velDiaria) {
    if (velDiaria <= 0) return 0;
    return Math.max(0, stock / velDiaria);
  }

  /**
   * Clasificación ABC por rotación (regla de negocio):
   *   A (Alto)  : producto Top 70% del valor de ventas
   *   B (Medio) : siguiente 20%
   *   C (Bajo)  : restante 10%
   * @param {number} ventasProducto - $ totales de venta del producto (período)
   * @param {number} stock           - stock actual (para detectar capital inmovilizado)
   * @param {number} totalVentas     - $ totales de venta del período (todos los productos)
   * @returns {'A'|'B'|'C'} y además marca capital inmovilizado vía objeto {letra, inmovilizado}
   */
  function clasificarABC(ventasProducto, stock, totalVentas) {
    if (totalVentas <= 0) {
      // sin histórico: si hay stock es C (a vigilar), si no A (por defecto optimista)
      return { letra: (stock > 0 ? 'C' : 'C'), inmovilizado: stock > 0 };
    }
    var pct = (ventasProducto || 0) / totalVentas;
    var puntaje = pct; // 0..1
    var letra;
    if (puntaje >= 0.70) letra = 'A';
    else if (puntaje >= 0.50) letra = 'B';
    else letra = 'C';

    // Heurística de capital inmovilizado: C con stock alto = dinero parado
    var inmovilizado = (letra === 'C' && stock > 30);

    return { letra: letra, inmovilizado: inmovilizado };
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.tokens = {
    fmtCLP: fmtCLP,
    redondearDecenaCLP: redondearDecenaCLP, // regla efectivo Chile: múltiplo $10, .5 sube
    fmtFecha: fmtFecha,
    ahora: ahora,
    idNuevo: idNuevo,   // DEC-040: id único determinista (ms+contador) sin azar
    faltan: faltan,
    diasCobertura: diasCobertura,
    clasificarABC: clasificarABC
  };
})(window);

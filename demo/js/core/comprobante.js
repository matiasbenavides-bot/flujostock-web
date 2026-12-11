/* ============================================================
 * CORE / comprobante.js — PILAR D + E (DEC-C4-01)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: armar el COMPROBANTE de una venta (lo que recibe el
 * cliente), con FOLIO propio correlativo, y el registro de QUEJA ligado a él.
 * Lógica PURA: SIN DOM · SIN storage · SIN red · SIN azar.
 *
 * ══════════════════════════════════════════════════════════════════════════
 *  ⚠ LEER ANTES DE TOCAR — POR QUÉ ESTO NO EMITE BOLETAS ELECTRÓNICAS
 * ══════════════════════════════════════════════════════════════════════════
 *  El Dueño pidió "emitir boletas electrónicas" (2026-09-23). Eso NO se puede
 *  implementar bien sin piezas que solo el SII entrega, y fingirlo sería
 *  peligroso para él. El detalle, sin adornos:
 *
 *  1. Una BOLETA ELECTRÓNICA válida en Chile debe llevar un FOLIO AUTORIZADO
 *     POR EL SII. Ese folio proviene de un CAF (Código de Autorización de
 *     Folios): un archivo que el SII entrega SOLO a un emisor con RUT
 *     habilitado y certificado digital.
 *
 *  2. Sin CAF no existe boleta electrónica. Existe un papel que PARECE una.
 *     Vender eso expone al Dueño a un pasivo tributario, y a su cliente le da
 *     un respaldo FALSO (cree que tiene un documento válido para reclamar
 *     ante el SII y no lo tiene).
 *
 *  3. La regla del proyecto es CERO SUPOSICIONES y nunca inventar datos.
 *     Inventar un folio del SII es exactamente inventar un dato con
 *     consecuencia legal. Por eso NO se hace.
 *
 *  ── LO QUE SÍ SE HACE (y es útil hoy) ──────────────────────────────────────
 *  Un COMPROBANTE INTERNO, honesto y completo:
 *    · FOLIO PROPIO correlativo por local (arranca en 1, nunca se reutiliza).
 *    · Datos del negocio (nombre/RUT/dirección) — los que EXISTAN.
 *    · RUT del cliente (opcional, para cuando lo pida).
 *    · Detalle de ítems, cantidades, total, medio de pago, recibido y VUELTO.
 *    · AVISO LEGAL EXPLÍCITO en el documento y en el texto compartido.
 *  Sirve para lo que el Dueño necesita HOY: respaldar un reclamo, cuadrar la
 *  caja, y compartir por WhatsApp.
 *
 *  ── LA DECISIÓN DE ARQUITECTURA QUE IMPORTA ───────────────────────────────
 *  Los dos folios viven SEPARADOS desde el día 1:
 *      folio      → el interno de FlujoStock (hoy: el único que existe)
 *      folioSII   → el del SII (hoy: null; lo llenará el proveedor DTE)
 *  Si se mezclaran, el día de la integración habría que rehacer TODO el
 *  histórico de comprobantes. Separados, la integración solo agrega datos.
 *
 *  Y existe UN SOLO PUNTO DE ENCHUFE: `emitirDTE()`. Hoy devuelve
 *  'no-disponible' con el motivo. El día que el Dueño tenga RUT habilitado y
 *  elija proveedor (OpenFactura, LibreDTE, Bsale...), se implementa ESA
 *  función y NADA MÁS cambia: el resto de la app ya quedó preparada.
 * ══════════════════════════════════════════════════════════════════════════
 *
 * API pública (window.FlujoStock.core.comprobante):
 *   armar(opc)          → comprobante completo (objeto puro, listo para pintar)
 *   folioSiguiente(n)   → siguiente folio correlativo (nunca ≤ 0, nunca repite)
 *   formatearFolio(n)   → '0042' (legible para el cliente)
 *   avisoLegal()        → string con el aviso de que NO es documento tributario
 *   emitirDTE(opc)      → {estado:'no-disponible', motivo} ← PUNTO DE ENCHUFE
 *   textoCompartir(c)   → string (WhatsApp / copiar)
 *   crearQueja(opc)     → registro de queja ligado a una boleta
 *   estadoQueja(q)      → 'abierta' | 'resuelta' | null
 * ============================================================ */
(function (global) {
  'use strict';

  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

  /* ---------- utilidades defensivas ---------- */

  function str(x) { return (x === null || x === undefined) ? '' : String(x); }
  function arr(x) { return Array.isArray(x) ? x : []; }
  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  /** ts (SEGUNDOS) → Date. Corrige si llegara en ms. */
  function aFecha(ts) {
    var n = Number(ts);
    if (!isFinite(n) || n <= 0) return null;
    if (n > 1e11) n = Math.floor(n / 1000);
    var d = new Date(n * 1000);
    return isNaN(d.getTime()) ? null : d;
  }

  /** Moneda CLP (sin depender de tokens: testeable aislado). */
  function fmtCLP(v) {
    var n = Math.round(Number(v) || 0);
    var s = String(Math.abs(n));
    var out = '', i = 0;
    while (s.length - i > 3) { out = '.' + s.slice(s.length - 3 - i, s.length - i) + out; i += 3; }
    out = s.slice(0, s.length - i) + out;
    return (n < 0 ? '-$' : '$') + out;
  }

  /* ---------- FOLIO: correlativo propio, nunca se reutiliza ---------- */

  /**
   * Siguiente folio. Regla dura: SIEMPRE ≥ 1 y SIEMPRE entero.
   * Un folio 0, negativo, repetido o "salteado sin motivo" haría que el
   * comprobante dejara de servir como respaldo (dos clientes con el mismo
   * número apuntando a ventas distintas).
   * @param {number} ultimo  último folio usado (null/'' si es el primero)
   * @returns {number}
   */
  function folioSiguiente(ultimo) {
    var n = Number(ultimo);
    if (!isFinite(n) || n < 0) return 1;      // sin historial o basura → arranca en 1
    return Math.floor(n) + 1;
  }

  /**
   * Folio legible para el cliente: 4 dígitos con ceros a la izquierda.
   * "0001", "0042", "1234". A partir de 5 dígitos crece solo (no se trunca:
   * truncar repetiría folios, que es justo lo que no puede pasar).
   */
  function formatearFolio(n) {
    var v = Number(n);
    if (!isFinite(v) || v < 0) v = 1;
    var s = String(Math.floor(v));
    while (s.length < 4) s = '0' + s;
    return s;
  }

  /* ---------- AVISO LEGAL: la honestidad del documento ---------- */

  /**
   * Texto del aviso. Es OBLIGATORIO en el comprobante y viaja también en el
   * texto compartido: el cliente debe poder leer que NO es un documento
   * tributario. Ocultarlo sería inducir a error.
   */
  function avisoLegal() {
    return 'Documento interno de FlujoStock. No es boleta electrónica ni ' +
      'documento tributario: no tiene folio autorizado por el SII.';
  }

  /* ---------- COMPROBANTE ---------- */

  /**
   * Arma el comprobante a partir de la TANDA y sus ítems.
   *
   * CONTRATO (leído del código real, no supuesto):
   *   venta_tanda = { id, total, totalRecibido, vuelto, medioPago, items:CONTEO, ts }
   *                 ↑ `items` es un NÚMERO (conteo), NO un array (hallazgo H2).
   *   venta       = { id, productoId, qty, monto, tandaId, ts }
   *
   * @param {object} opc
   *   tanda        {object}  cabecera de la tanda
   *   ventas       {Array}   ventas locales (los ítems se filtran por tandaId)
   *   nombres      {object}  mapa {productoId → nombre}
   *   negocio      {object}  {nombre, rut, direccion} — lo que exista
   *   folio        {number}  folio asignado (el llamador lo reserva con folioSiguiente)
   *   rutCliente   {string}  opcional
   *   hoyTs        {number}  ts de referencia (segundos)
   * @returns {object} comprobante listo para pintar/compartir
   */
  function armar(opc) {
    opc = opc || {};
    var tanda = opc.tanda || {};
    var ventas = arr(opc.ventas);
    var nombres = opc.nombres || {};
    var neg = opc.negocio || {};

    var folio = Number(opc.folio);
    if (!isFinite(folio) || folio < 1) folio = null;

    // Ítems: los de esta tanda, en orden estable por nombre
    var items = ventas
      .filter(function (v) {
        return v && String(v.tandaId) === String(tanda.id);
      })
      .sort(function (a, b) {
        var na = String(nombres[a.productoId] || a.productoId || '');
        var nb = String(nombres[b.productoId] || b.productoId || '');
        return na.localeCompare(nb);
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

    var total = num(tanda.total);
    if (!total && items.length) {
      // defensivo: si la cabecera no trae total, se deriva de los ítems
      total = items.reduce(function (a, it) { return a + it.monto; }, 0);
    }

    // [H2/EDGE] El pago puede NO existir (ventas previas a CAJA-1). En ese caso
    // se deja null: NUNCA se inventa un "recibido" ni un vuelto que no ocurrió.
    var tienePago = (tanda.totalRecibido !== undefined && tanda.totalRecibido !== null);
    var ventaConPago = (tanda.medioPago !== undefined && tanda.medioPago !== null);

    return {
      folio: folio,
      folioTexto: folio === null ? '' : formatearFolio(folio),
      // FOLIO DEL SII: hoy null porque no hay CAF. Separado a propósito.
      folioSII: null,
      esTributario: false,
      avisoLegal: avisoLegal(),

      negocio: {
        nombre: str(neg.nombre),
        rut: str(neg.rut),
        direccion: str(neg.direccion)
      },
      rutCliente: opc.rutCliente ? str(opc.rutCliente) : null,

      tandaId: tanda.id || null,
      ts: num(tanda.ts),
      fechaTexto: _fechaTexto(tanda.ts),

      items: items,
      total: total,
      totalRecibido: tienePago ? num(tanda.totalRecibido) : null,
      vuelto: tienePago ? num(tanda.vuelto) : null,
      medioPago: ventaConPago ? tanda.medioPago : null,
      itemsDeclarados: num(tanda.items),
      itemsEncontrados: items.length,
      cuadra: items.length === num(tanda.items)
    };
  }

  /** Fecha del comprobante, legible: "vie 12 sep 2026 15:04" */
  function _fechaTexto(ts) {
    var d = aFecha(ts);
    if (!d) return '';
    var hh = ('0' + d.getHours()).slice(-2);
    var mm = ('0' + d.getMinutes()).slice(-2);
    return DIAS[d.getDay()] + ' ' + d.getDate() + ' ' + MESES[d.getMonth()] + ' ' +
      d.getFullYear() + ' ' + hh + ':' + mm;
  }

  /* ---------- PUNTO DE ENCHUFE DTE (DEC-C4-01) ---------- */

  /**
   * ⚠ ESTE ES EL ÚNICO PUNTO DE ENCHUFE PARA LA EMISIÓN TRIBUTARIA REAL.
   *
   * HOY devuelve `no-disponible` con el motivo. NO finge, NO devuelve un folio
   * inventado. El día que el Dueño tenga RUT habilitado en el SII y elija un
   * proveedor DTE, se implementa ACÁ y el resto de la app NO cambia:
   *   - `armar()` ya entrega todos los datos que un DTE necesita.
   *   - El campo `folioSII` ya existe y está separado del folio interno.
   *   - El comprobante ya sabe si es tributario (`esTributario`).
   *
   * Lo que la implementación futura tendrá que hacer (documentado para que no
   * se pierda la intención):
   *   1. obtener un folio del CAF correspondiente al tipo de documento;
   *   2. construcir el XML del DTE según el formato del SII;
   *   3. firmarlo con el certificado digital del emisor;
   *   4. enviarlo al SII y esperar el acuse de recibo;
   *   5. guardar el folioSII y el estado de envío en el registro local.
   * Mientras 1-5 no existan con credenciales reales, emitir "algo parecido"
   * sería un documento sin validez que perjudica al Dueño.
   *
   * @returns {{estado:string, motivo:string, folioSII:null}}
   */
  function emitirDTE(opc) {
    // ⚠ Sigue devolviendo `no-disponible` y NO emite nada. Lo que cambió
    // (DEC-DTE-01) es que ahora dice EXACTAMENTE qué falta y cómo se resuelve
    // el día que el almacén contrate. Antes era un hueco; ahora es un camino.
    return {
      estado: 'no-disponible',
      folioSII: null,
      motivo: 'Para emitir una boleta electrónica real hace falta un folio ' +
        'autorizado por el SII, que se obtiene de un CAF (Código de Autorización ' +
        'de Folios). El SII entrega esos folios solo a un emisor con RUT ' +
        'habilitado y certificado digital, y esa configuración todavía no está ' +
        'hecha. Mientras tanto, FlujoStock entrega un comprobante interno con su ' +
        'propio folio, válido como respaldo de la venta pero no como documento ' +
        'tributario.',
      // Lo que falta, en el orden en que se resuelve el día que contraten.
      requiere: [
        { paso: 'Certificado digital del almacén (.p12)', quien: 'lo obtiene el almacén (E-CERT / E-Sign / Acepta) y lo entrega', listo: false },
        { paso: 'CAF: rango de folios autorizado por el SII', quien: 'se solicita al SII con el certificado del almacén', listo: false },
        { paso: 'Certificación: SET de pruebas del SII', quien: 'se valida el XML en el ambiente de certificación', listo: false },
        { paso: 'Firmar el DTE y su timbre (TED)', quien: 'el software, con el certificado y el CAF del almacén', listo: false }
      ],
      // Lo que YA está hecho y espera a los pasos de arriba (DEC-DTE-01).
      listo: [
        'El XML del Anexo 37 (js/core/dte.js, puro y con tests)',
        'El enchufe único de emisión (esta función)',
        'El folio interno separado del folio del SII (folioSII)',
        'El aviso legal visible en el comprobante del cliente'
      ],
      // El DTE se emite EN NOMBRE DEL ALMACÉN, no de FlujoStock: el emisor es
      // el negocio, y sin su certificado no hay nada que emitir.
      emisor: 'el almacén (multi-empresa, DEC-031)',
      alternativa: 'Mientras no haya certificado, el almacén puede emitir con ' +
        'el sistema gratuito del SII (sii.cl → Factura Electrónica → Sistema gratuito).'
    };
  }

  /* ---------- COMPARTIR (WhatsApp / copiar) ---------- */

  /**
   * Texto plano del comprobante, para compartir por WhatsApp o copiar.
   * Terminología chilena: "vuelto", "efectivo", "boleta".
   * El AVISO LEGAL viaja al final: el cliente lo lee.
   */
  function textoCompartir(comp) {
    if (!comp || typeof comp !== 'object') return '';
    var L = [];

    if (comp.negocio && comp.negocio.nombre) L.push(comp.negocio.nombre);
    if (comp.negocio && comp.negocio.rut) L.push('RUT ' + comp.negocio.rut);
    if (comp.negocio && comp.negocio.direccion) L.push(comp.negocio.direccion);
    if (L.length) L.push('');

    L.push('Comprobante N° ' + (comp.folioTexto || '—'));
    if (comp.fechaTexto) L.push(comp.fechaTexto);
    if (comp.rutCliente) L.push('Cliente: ' + comp.rutCliente);
    L.push('');

    arr(comp.items).forEach(function (it) {
      L.push('• ' + it.nombre + ' x' + num(it.qty) + ' · ' + fmtCLP(it.monto));
    });

    L.push('');
    L.push('Total: ' + fmtCLP(comp.total));
    var medio = comp.medioPago === 'efectivo' ? 'Efectivo'
              : comp.medioPago === 'transferencia' ? 'Transferencia'
              : comp.medioPago === 'tarjeta' ? 'Tarjeta' : (comp.medioPago || '');
    if (medio) L.push('Pago: ' + medio);
    if (comp.totalRecibido !== null && comp.totalRecibido !== undefined) {
      L.push('Recibido: ' + fmtCLP(comp.totalRecibido));
      L.push('Vuelto: ' + fmtCLP(comp.vuelto));
    }

    // El descuadre se ADVIERTE (nunca se oculta) — mismo criterio de CAJA-2
    if (comp.cuadra === false) {
      L.push('');
      L.push('(Aviso: ' + comp.itemsEncontrados + ' de ' + comp.itemsDeclarados + ' ítems registrados)');
    }

    if (comp.avisoLegal) {
      L.push('');
      L.push(comp.avisoLegal);
    }
    return L.join('\n');
  }

  /* ---------- PILAR E: REGISTRO DE QUEJA ---------- */

  /**
   * Crea el registro de una queja del cliente, LIGADA a una boleta.
   *
   * DECISIÓN DE DISEÑO: no se acepta una queja sin boleta. Razón: sin el
   * vínculo a la venta, el registro no sirve para lo único que el Dueño lo
   * quiere —resolver el reclamo sabiendo qué se vendió, cuándo y por cuánto—.
   * Una queja huérfana sería un texto suelto. Si el cliente no tiene la
   * boleta, el Dueño puede buscarla en Ventas y abrir la queja desde ahí.
   *
   * @param {object} opc {folio, tandaId, motivo, detalle, cliente}
   * @returns {object|null} la queja, o null si falta el vínculo con la boleta
   */
  function crearQueja(opc) {
    if (!opc || typeof opc !== 'object') return null;
    var folio = opc.folio;
    var tandaId = opc.tandaId;
    var tieneVinculo = (folio !== undefined && folio !== null && folio !== '') ||
                       (tandaId !== undefined && tandaId !== null && String(tandaId) !== '');
    if (!tieneVinculo) return null;

    return {
      folio: (folio === undefined || folio === null) ? null : Number(folio),
      tandaId: (tandaId === undefined || tandaId === null) ? null : str(tandaId),
      motivo: str(opc.motivo).trim(),
      detalle: str(opc.detalle).trim(),
      cliente: str(opc.cliente).trim(),
      estado: 'abierta',
      resuelta: false
    };
  }

  /** Estado de una queja ('abierta' | 'resuelta'), o null si no hay queja. */
  function estadoQueja(q) {
    if (!q || typeof q !== 'object') return null;
    return q.resuelta ? 'resuelta' : (q.estado || 'abierta');
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.comprobante = {
    armar: armar,
    folioSiguiente: folioSiguiente,
    formatearFolio: formatearFolio,
    avisoLegal: avisoLegal,
    emitirDTE: emitirDTE,
    textoCompartir: textoCompartir,
    crearQueja: crearQueja,
    estadoQueja: estadoQueja,
    fmtCLP: fmtCLP
  };
})(typeof window !== 'undefined' ? window : this);

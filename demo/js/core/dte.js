/* ============================================================
 * CORE / dte.js — XML DEL DOCUMENTO TRIBUTARIO ELECTRÓNICO (DEC-DTE-01)
 * FlujoStock · Arquitectura ULTRA MODULAR (DEC-007)
 *
 * Responsabilidad: construir el XML del DTE según el **Anexo 37** del SII.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *   - Recibe un objeto de datos YA armado y devuelve el XML.
 * Ningún módulo debe duplicar estas funciones (DEC-DTE-01).
 *
 * ── QUÉ ES ESTO Y QUÉ NO ES ──────────────────────────────────────────────
 * ESTO: la PIEZA PURA que convierte datos de una venta en el XML que el SII
 *       espera. Es determinista y se prueba contra la ESPECIFICACIÓN.
 * NO ES: un emisor. NO tiene la firma del documento, NO tiene el TIMBRE (TED)
 *        y NO habla con el SII. Eso vive en el enchufe
 *        `core.comprobante.emitirDTE()` y necesita un certificado real.
 *
 * ⚠ EL TIMBRE (TED) Y LA FIRMA NO ESTÁN ACÁ, Y ES A PROPÓSITO.
 *   El `<TED>` de un DTE se firma con la **clave privada del CAF**, que el SII
 *   entrega al EMISOR (el almacén) al autorizarle un rango de folios. Sin CAF
 *   no hay timbre. Fingirlo produciría un documento que el SII RECHAZA: un
 *   DTE sin timbre válido no sirve, y presentarlo como válido sería mentir.
 *   Mientras no haya CAF, este core construye el XML **SIN** el `<TED>` y lo
 *   declara en `aviso`: nunca devuelve un timbre inventado.
 *
 * ── DE DÓNDE VIENE LA ESPECIFICACIÓN ─────────────────────────────────────
 * La estructura del Anexo 37 (nombres de campo, secciones, orden) se tomó del
 * código REAL y PROBADO de LFXCORE (`src/core/sii/dte-xml-builder.js`),
 * auditado el 2026-10-10. De ahí también se recuperó el pitfall del RUT.
 *
 * ⚠ DOS DEFECTOS DE LA REFERENCIA QUE ACÁ **NO** SE HEREDAN:
 *   1. La referencia ponía `<D>` y `<H>` del CAF con EL MISMO folio. En un CAF
 *      real, `D` es el folio DESDE y `H` el HASTA del rango autorizado.
 *      Acá son campos distintos y hay test que lo fija.
 *   2. La referencia rellenaba el timbre con la cadena `PENDIENTE` dentro del
 *      XML. Acá NO se emite un `<TED>` falso: se OMITE y se avisa.
 *
 * ── LA REGLA DEL PROYECTO QUE ESTE ARCHIVO HACE CUMPLIR ──────────────────
 *   SIN DATO NO SE INVENTA DATO. Un timbre, un folio de SII o un RUT
 *   inventado convierten el comprobante en un documento que MIENTE. Este core
 *   prefiere omitir y avisar antes que completar con algo plausible.
 *
 * API pública (window.FlujoStock.core.dte):
 *   construir(datos)          → {xml, tipo, folio, aviso, tieneTimbre, esValido}
 *   tipos()                   → mapa de tipos de DTE soportados
 *   TIPOS, MOTIVO_NO_TIMBRE
 * ============================================================ */
(function (global) {
  'use strict';

  /* ── TIPOS DE DTE (los del SII) -------------------------------------
   * Para un almacén de barrio el relevante es el 39 (boleta). Los otros se
   * declaran para que el XML sea correcto si algún día se emiten.
   * ------------------------------------------------------------------ */
  var TIPOS = {
    33: 'Factura Electrónica',
    34: 'Factura No Afecta o Exenta',
    39: 'Boleta Electrónica',
    52: 'Guía de Despacho Electrónica',
    56: 'Nota de Débito Electrónica',
    61: 'Nota de Crédito Electrónica'
  };

  /** El tipo que usa un almacén que le vende a consumidor final. */
  var TIPO_BOLETA = 39;

  /** RUT genérico del SII para la boleta sin receptor identificado. */
  var RUT_CONSUMIDOR = '66666666-6';

  var TASA_IVA = 0.19;

  /** Motivo explícito: por qué el XML sale sin timbre. Viaja en el resultado. */
  var MOTIVO_NO_TIMBRE =
    'Sin timbre (TED): el timbre de un DTE se firma con la clave privada del ' +
    'CAF, que el SII entrega al emisor al autorizarle sus folios. Sin CAF no ' +
    'se puede calcular, y un timbre inventado haría que el SII RECHAZARA el ' +
    'documento. El XML se entrega sin <TED> a propósito.';

  /* ---------- helpers ------------------------------------------------- */

  function arr(x) { return Array.isArray(x) ? x : []; }

  function num(x) {
    var n = Number(x);
    return isFinite(n) ? n : 0;
  }

  function str(x) { return (x === null || x === undefined) ? '' : String(x); }

  /** Escapado XML. Un `&` crudo invalida el documento entero. */
  var XML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) { return XML_ESCAPES[c] || c; });
  }

  /**
   * Formatea un RUT chileno a `NN.NNN.NNN-D`.
   *
   * ⚠ PITFALL YA PAGADO (recuperado de la referencia LFXCORE): un regex que
   * conserve los guiones deja `77.777.77--7`. Se limpia TODO lo que no sea
   * dígito o K, y el dígito verificador es SIEMPRE el último carácter.
   *
   * @param {string|number} rut
   * @returns {string} RUT formateado, o '' si no hay nada usable
   */
  function formatRut(rut) {
    if (rut === null || rut === undefined) return '';
    var clean = str(rut).replace(/[^0-9kK]/g, '');
    if (clean.length < 2) return clean;
    var dv = clean.slice(-1).toUpperCase();
    var cuerpo = clean.slice(0, -1);
    // separador de miles de derecha a izquierda
    var out = '';
    var c = 0;
    for (var i = cuerpo.length - 1; i >= 0; i--) {
      out = cuerpo[i] + out;
      c++;
      if (c === 3 && i > 0) { out = '.' + out; c = 0; }
    }
    return out + '-' + dv;
  }

  /** Valida un RUT chileno por módulo 11. Devuelve boolean. */
  function rutValido(rut) {
    var clean = str(rut).replace(/[^0-9kK]/g, '');
    if (clean.length < 2) return false;
    var dv = clean.slice(-1).toUpperCase();
    var cuerpo = clean.slice(0, -1);
    if (!/^\d+$/.test(cuerpo)) return false;
    var suma = 0, mul = 2;
    for (var i = cuerpo.length - 1; i >= 0; i--) {
      suma += Number(cuerpo[i]) * mul;
      mul = (mul === 7) ? 2 : mul + 1;
    }
    var resto = 11 - (suma % 11);
    var esperado = (resto === 11) ? '0' : (resto === 10) ? 'K' : String(resto);
    return esperado === dv;
  }

  /** Fecha `YYYY-MM-DD` (el SII la espera así). Acepta Date o string. */
  function formatFecha(f) {
    if (!f) return '';
    if (f instanceof Date && !isNaN(f.getTime())) {
      var y = f.getFullYear();
      var m = ('0' + (f.getMonth() + 1)).slice(-2);
      var d = ('0' + f.getDate()).slice(-2);
      return y + '-' + m + '-' + d;
    }
    var s = str(f);
    var m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m2 ? (m2[1] + '-' + m2[2] + '-' + m2[3]) : '';
  }

  /** Monto CLP: entero, sin decimales. El SII espera integer. */
  function formatMonto(n) { return String(Math.round(num(n))); }

  /** Marca de tiempo del SII: `YYYY-MM-DDTHH:MM:SS`, sin zona ni milisegundos. */
  function formatTs(ts) {
    var d = (ts instanceof Date) ? ts : new Date(num(ts) * 1000);
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return ('0' + n).slice(-2); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  /* ---------- secciones del Anexo 37 ---------------------------------- */

  function buildIdDoc(d, tipo, folio) {
    var L = [];
    L.push('      <IdDoc>');
    L.push('        <TipoDTE>' + tipo + '</TipoDTE>');
    L.push('        <Folio>' + folio + '</Folio>');
    L.push('        <FchEmis>' + formatFecha(d.fecha) + '</FchEmis>');
    // 1 = contado, 2 = crédito. Un almacén vende de contado.
    L.push('        <FmaPago>' + (d.formaPago || '1') + '</FmaPago>');
    L.push('      </IdDoc>');
    return L;
  }

  function buildEmisor(d) {
    var e = d.emisor || {};
    var L = [];
    L.push('      <Emisor>');
    L.push('        <RUTEmisor>' + esc(formatRut(e.rut)) + '</RUTEmisor>');
    L.push('        <RznSoc>' + esc(e.razonSocial) + '</RznSoc>');
    if (e.giro) L.push('        <GiroEmis>' + esc(e.giro) + '</GiroEmis>');
    if (e.direccion) L.push('        <DirOrigen>' + esc(e.direccion) + '</DirOrigen>');
    if (e.comuna) L.push('        <CmnaOrigen>' + esc(e.comuna) + '</CmnaOrigen>');
    L.push('      </Emisor>');
    return L;
  }

  /**
   * Receptor. Para una BOLETA (39) sin receptor identificado, el SII acepta
   * (y espera) el RUT genérico 66666666-6. Es el caso normal de un almacén:
   * el cliente no da su RUT. NO es un dato inventado: es el convenio del SII.
   */
  function buildReceptor(d, tipo) {
    var r = d.receptor || {};
    var L = [];
    var esBoleta = (Number(tipo) === TIPO_BOLETA);
    var rutForm = formatRut(r.rut);
    if (!rutForm && !esBoleta) return [];
    L.push('      <Receptor>');
    L.push('        <RUTRecep>' + esc(rutForm || RUT_CONSUMIDOR) + '</RUTRecep>');
    L.push('        <RznSocRecep>' + esc(r.razonSocial || 'Cliente General') + '</RznSocRecep>');
    if (r.giro) L.push('        <GiroRecep>' + esc(r.giro) + '</GiroRecep>');
    if (r.direccion) L.push('        <DirRecep>' + esc(r.direccion) + '</DirRecep>');
    if (r.comuna) L.push('        <CmnaRecep>' + esc(r.comuna) + '</CmnaRecep>');
    L.push('      </Receptor>');
    return L;
  }

  /**
   * Totales del Anexo 37. Los precios de un almacén son CON IVA incluido, así
   * que se despeja el neto: `neto = total / 1,19` (redondeo a peso, como
   * `core.contable.ivaDebito`). Si el documento es exento (`ivaTotal = 0`),
   * el monto va a `MntExe` y NO se declara `TasaIVA` — declarar IVA en un
   * documento exento es un error tributario.
   */
  function buildTotales(d) {
    var L = [];
    var total = Math.round(num(d.total));
    var esExento = (num(d.iva) === 0) || (d.exento === true);

    L.push('      <Totales>');
    if (esExento) {
      L.push('        <MntExe>' + formatMonto(total) + '</MntExe>');
    } else {
      var neto = Math.round(total / (1 + TASA_IVA));
      var iva = total - neto;
      L.push('        <MntNeto>' + formatMonto(neto) + '</MntNeto>');
      L.push('        <TasaIVA>19</TasaIVA>');
      L.push('        <IVA>' + formatMonto(iva) + '</IVA>');
    }
    L.push('        <MntTotal>' + formatMonto(total) + '</MntTotal>');
    L.push('      </Totales>');
    return L;
  }

  /**
   * Detalle (líneas del documento).
   *
   * ⚠ `<Detalle>` ES **UNA SECCIÓN POR ÍTEM**, NO UN CONTENEDOR. En el Anexo 37
   * cada línea del documento abre y cierra su propio `<Detalle>` con su
   * `NroLinDet`. Envolverlos todos en un `<Detalle>` externo —como parece
   * natural leyendo el nombre— produce un XML que el SII RECHAZA. Se verificó
   * contra la estructura de la referencia (`dte-xml-builder.js:247`).
   *
   * `IndExe` distingue la línea exenta. El nombre se recorta a 80 caracteres:
   * el SII rechaza nombres más largos.
   */
  function buildDetalle(d, tipo, indefinido) {
    var items = arr(d.items);
    var L = [];
    items.forEach(function (it, i) {
      // [EDGE] un ítem ausente o no-objeto NO puede crashear la construcción:
      // se salta la línea en vez de tumbar el documento entero. Un DTE a medio
      // armar es peor que uno sin una línea, pero un crash no emite NADA.
      if (!it || typeof it !== 'object') return;
      var nombre = str(it.nombre || it.descripcion || 'Ítem ' + (i + 1)).slice(0, 80);
      var qty = num(it.cantidad !== undefined ? it.cantidad : it.qty) || 1;
      var monto = Math.round(num(it.monto));
      var precio = Math.round(num(it.precioUnitario) || (monto / qty));

      L.push('    <Detalle>');
      L.push('      <NroLinDet>' + (i + 1) + '</NroLinDet>');
      L.push('      <NmbItem>' + esc(nombre) + '</NmbItem>');
      // unidad de medida del SII: UN = unidad, KG = kilogramo
      if (it.unidad === 'granel_kg' || it.unidad === 'KG') {
        L.push('      <UnmdItem>KG</UnmdItem>');
      }
      L.push('      <QtyItem>' + qty + '</QtyItem>');
      L.push('      <PrcItem>' + formatMonto(precio) + '</PrcItem>');
      L.push('      <MontoItem>' + formatMonto(monto) + '</MontoItem>');
      if (indefinido) L.push('      <IndExe>1</IndExe>');
      L.push('    </Detalle>');
    });
    return L;
  }

  /* ---------- validación ---------------------------------------------- */

  /**
   * Valida los datos ANTES de construir. Devuelve la lista de faltantes.
   * Fail-fast: un XML a medias es peor que no emitir.
   */
  function faltantes(d, tipo, folio) {
    var f = [];
    if (!TIPOS[tipo]) f.push('tipo de DTE inválido (los válidos: ' + Object.keys(TIPOS).join(', ') + ')');
    if (!(Number(folio) > 0)) f.push('folio (debe ser un entero ≥ 1, autorizado por el SII)');
    if (!formatFecha(d.fecha)) f.push('fecha de emisión');
    var e = d.emisor || {};
    if (!formatRut(e.rut)) f.push('RUT del emisor');
    else if (!rutValido(e.rut)) f.push('RUT del emisor inválido (falla el módulo 11)');
    if (!str(e.razonSocial).trim()) f.push('razón social del emisor');
    if (!arr(d.items).length) f.push('al menos un ítem');
    if (!(num(d.total) > 0)) f.push('total mayor que cero');
    return f;
  }

  /* ---------- API ------------------------------------------------------- */

  /**
   * Construye el XML de un DTE según el Anexo 37.
   *
   * @param {object} datos
   *   tipo        {number}  33|34|39|52|56|61 (por defecto 39 = boleta)
   *   folio       {number}  folio AUTORIZADO por el SII (del CAF)
   *   fecha       {string|Date} fecha de emisión
   *   emisor      {object}  {rut, razonSocial, giro, direccion, comuna}
   *   receptor    {object}  opcional en boleta (default: consumidor final)
   *   items       {Array}   [{nombre, cantidad, monto, precioUnitario, unidad}]
   *   total       {number}  monto total (con IVA si no es exento)
   *   iva         {number}  IVA incluido en el total (0 = exento)
   *   exento      {boolean} fuerza documento exento
   *   caf         {object}  opcional {desde, hasta, rut, razonSocial} — el
   *                         rango autorizado. Si no viene, NO se emite <CAF>.
   *
   * @returns {object} {xml, tipo, folio, esValido, faltantes, tieneTimbre,
   *                    tieneCAF, aviso}
   */
  function construir(datos) {
    var d = datos || {};
    var tipo = Number(d.tipo) || TIPO_BOLETA;
    var folio = Number(d.folio);

    var faltan = faltantes(d, tipo, folio);
    if (faltan.length) {
      return {
        xml: null,
        tipo: tipo,
        folio: isFinite(folio) ? folio : null,
        esValido: false,
        faltantes: faltan,
        tieneTimbre: false,
        tieneCAF: false,
        aviso: 'No se construyó el XML: faltan datos obligatorios (' + faltan.join(', ') + ').'
      };
    }

    var esExento = (num(d.iva) === 0) || (d.exento === true);
    var body = [];
    body.push('<?xml version="1.0" encoding="ISO-8859-1"?>');
    body.push('<DTE version="1.0" xmlns="http://www.sii.cl/SiiDte">');
    body.push('  <Documento ID="F' + folio + 'T' + tipo + '">');
    body.push('    <Encabezado>');
    body = body.concat(buildIdDoc(d, tipo, folio));
    body = body.concat(buildEmisor(d));
    body = body.concat(buildReceptor(d, tipo));
    body = body.concat(buildTotales(d));
    body.push('    </Encabezado>');
    body = body.concat(buildDetalle(d, tipo, esExento));

    /* ── EL CAF Y EL TIMBRE ────────────────────────────────────────────
     * El `<CAF>` va DENTRO del `<TED>`, y el `<TED>` necesita el timbre
     * firmado con la clave del CAF. Por eso:
     *   - SIN caf  → no se emite <CAF> ni <TED>. Se avisa.
     *   - CON caf  → se emite el <CAF> con el rango REAL (desde/hasta
     *                distintos) y se deja marcado que el <TED> lo completa
     *                el firmador, porque este core es PURO: no firma.
     * NUNCA se rellena el timbre con un valor de relleno.
     * ------------------------------------------------------------------ */
    var caf = d.caf || null;
    var tieneCAF = !!(caf && Number(caf.desde) > 0 && Number(caf.hasta) >= Number(caf.desde));

    if (tieneCAF) {
      body.push('    <CAF>');
      body.push('      <DA>');
      body.push('        <RE>' + esc(formatRut(caf.rut || (d.emisor || {}).rut)) + '</RE>');
      body.push('        <RS>' + esc(caf.razonSocial || (d.emisor || {}).razonSocial) + '</RS>');
      body.push('        <TD>' + tipo + '</TD>');
      body.push('        <RNG>');
      // D = desde, H = hasta. DISTINTOS: el rango autorizado, no el folio solo.
      body.push('          <D>' + Number(caf.desde) + '</D>');
      body.push('          <H>' + Number(caf.hasta) + '</H>');
      body.push('        </RNG>');
      if (caf.fecha) body.push('        <FA>' + formatFecha(caf.fecha) + '</FA>');
      body.push('      </DA>');
      body.push('    </CAF>');
    }

    body.push('  </Documento>');
    body.push('</DTE>');

    var aviso = tieneCAF
      ? 'XML completo con el rango del CAF. El <TED> (timbre) lo agrega el ' +
        'firmador: se firma con la clave privada del CAF, no con el ' +
        'certificado del emisor, y este core es PURO (no firma).'
      : MOTIVO_NO_TIMBRE;

    return {
      xml: body.join('\n'),
      tipo: tipo,
      folio: folio,
      esValido: true,
      faltantes: [],
      tieneTimbre: false,     // este core NUNCA produce el timbre
      tieneCAF: tieneCAF,
      exento: esExento,
      aviso: aviso
    };
  }

  function tipos() { return TIPOS; }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.dte = {
    construir: construir,
    tipos: tipos,
    formatRut: formatRut,
    rutValido: rutValido,
    formatFecha: formatFecha,
    formatMonto: formatMonto,
    formatTs: formatTs,
    faltantes: faltantes,
    TIPOS: TIPOS,
    TIPO_BOLETA: TIPO_BOLETA,
    RUT_CONSUMIDOR: RUT_CONSUMIDOR,
    TASA_IVA: TASA_IVA,
    MOTIVO_NO_TIMBRE: MOTIVO_NO_TIMBRE
  };
})(typeof window !== 'undefined' ? window : this);

/* ============================================================
 * CORE / identificacion.js — PILAR A (DEC-C4-02 / DEC-C4-03)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: TODO lo que permite reconocer un producto por un dato
 * distinto de su nombre (código de barras) o por cómo lo llama el dueño
 * (alias). Es lógica PURA: SIN DOM · SIN storage · SIN red · SIN azar.
 *
 * POR QUÉ EXISTE (pedido del Dueño 2026-09-23): "cámara nativa para escanear
 * códigos de barra del producto para hacerlo rápido, o buscarlo manual como
 * siempre". Para escanear hace falta (a) dónde guardar el código, (b) poder
 * comparar lo leído con lo guardado sin fallar por un espacio, y (c) saber
 * cuándo un código ya tiene dueño. Eso es este módulo.
 *
 * DECISIONES QUE ESTE ARCHIVO HACE CUMPLIR (leer antes de cambiarlo):
 *   DEC-C4-03.1 — El código se NORMALIZA siempre. El lector puede entregar
 *                 '780 1234 567890' o '780-1234-567890' y debe encontrar el
 *                 MISMO producto que '7801234567890'. Si no se normaliza, el
 *                 escáner falla en el mesón por un espacio invisible.
 *   DEC-C4-03.2 — validarEAN() AVISA, NUNCA BLOQUEA. El dígito verificador
 *                 existe, pero en Chile hay códigos reales que no lo cumplen:
 *                 los de BALANZA (EAN-13 que empieza en '2', con peso/precio
 *                 embebido) y códigos internos de proveedor. Rechazar un
 *                 código real por "matemáticamente inválido" dejaría al Dueño
 *                 sin poder vender. Por eso validarEAN devuelve bool para que
 *                 la UI AVISE, y la app acepta igual.
 *   DEC-C4-03.3 — Un código ya asignado NO se reasigna en silencio:
 *                 duplicadosDeCodigo()/codigoLibre() permiten avisarle al
 *                 Dueño a qué producto pertenece. Dos productos con el mismo
 *                 código harían que el escáner agregue el equivocado a la
 *                 canasta → venta mal cobrada = plata real perdida.
 *   DEC-C4-03.4 — buscarPorCodigo() es coincidencia EXACTA, nunca parcial.
 *                 Buscar '780' no debe devolver 50 productos.
 *
 * API pública (window.FlujoStock.core.identificacion):
 *   normalizarCodigo(x)            → string (dígitos/letras en minúscula, sin espacios ni guiones)
 *   pareceCodigo(txt)              → bool  (¿el texto tecleado es un código y no un nombre?)
 *   ean13ConDV(doce)               → string 13 dígitos (construye un EAN-13 con su DV)
 *   validarEAN(codigo)             → bool  (DV correcto; AVISA, no bloquea)
 *   esCodigoDeBalanza(codigo)      → bool  (EAN-13 interno de balanza, empieza en '2')
 *   normalizarAlias(txt)           → string (cómo lo llama el dueño, recortado)
 *   claveAlias(txt)                → string (clave de búsqueda: sin acentos, sin guiones)
 *   indicePorCodigo(productos)     → {codigoNormalizado: productoId}
 *   buscarPorCodigo(indice, leido) → productoId | null
 *   duplicadosDeCodigo(productos)  → [{codigo, ids:[...]}]
 *   codigoLibre(productos, codigo, productoIdPropio) → bool
 * ============================================================ */
(function (global) {
  'use strict';

  /* ---------- utilidades internas (defensivas: NUNCA lanzan) ---------- */

  /** [DEC-FS-03/07] Largo máximo de una clave de código. DEBE ser el mismo que
   *  usa la cámara (core/escaner.js → LARGO_MAX_CODIGO = 256). Si el índice
   *  guardara un código más largo que lo que la cámara puede leer, el mismo
   *  código tendría dos claves y el producto quedaría inencontrable para
   *  siempre (defecto real reportado por el dueño 2026-10-01). Se repite el
   *  número a propósito: este módulo no depende de escaner.js para cargarse. */
  var LARGO_MAX_CLAVE = 256;

  /** String seguro: null/undefined → '' */
  function str(x) {
    return (x === null || x === undefined) ? '' : String(x);
  }

  /**
   * Quita acentos y pasa a minúscula. Misma regla que core.lista._normalizar,
   * duplicada aquí a propósito para que este módulo sea AUTÓNOMO (los tests lo
   * cargan sin el resto del core, igual que core.historial hace con su fmtCLP).
   */
  function sinAcentos(s) {
    return str(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /**
   * Normaliza un código de barras para COMPARAR.
   * Quita espacios, guiones, puntos y guiones bajos; pasa a minúscula.
   *   '780 1234 567890'  → '7801234567890'
   *   '780-1234-567890'  → '7801234567890'
   *   'ABC-123'          → 'abc123'     (códigos de proveedor con letras)
   *   ''                 → ''
   * NUNCA lanza: null/undefined/número se resuelven a string.
   */
  function normalizarCodigo(x) {
    return str(x).toLowerCase().replace(/[\s\-._]/g, '');
  }

  /**
   * [DEC-C5-02] Normaliza un valor como TEXTO de QR (no como código de barras).
   *
   * Un código de BARRAS es numérico: espacios, guiones y puntos son RUIDO y se
   * quitan. Un **QR** es texto libre —puede traer `https://miweb.cl/p/123`— y
   * ahí el punto y el guion son PARTE DEL DATO. Borrarlos haría que la lectura
   * por cámara (que conserva el punto) buscara una clave inexistente.
   *
   * Se conserva el contenido tal cual, solo sin espacios de los bordes y en
   * minúsculas (para que `HTTPS://X` y `https://x` sean el mismo código).
   */
  function normalizarTextoQR(x) {
    return str(x).toLowerCase().replace(/^\s+|\s+$/g, '');
  }

  /**
   * ¿El texto parece un CÓDIGO (y no un nombre de producto)?
   * Se usa para decidir si además conviene buscar por código exacto.
   *
   * Regla: 8 o más caracteres, TODOS dígitos → sí (EAN-8 / EAN-13 / UPC).
   * Se exige 8 como mínimo porque EAN-8 es el código estándar más corto;
   * aceptar menos haría que escribir "1" (como en "1 litro") se interpretara
   * como código y no encontrara nada, rompiendo la búsqueda manual de siempre.
   */
  function pareceCodigo(txt) {
    var s = str(txt).trim();
    return /^\d{8,}$/.test(s);
  }

  /**
   * Construye un EAN-13 válido a partir de sus 12 primeros dígitos,
   * calculando el dígito verificador (algoritmo oficial EAN/UPC).
   * Sirve para los tests y para ofrecer un código de ejemplo coherente.
   * @returns {string} 13 dígitos, o '' si la entrada no sirve
   */
  function ean13ConDV(doce) {
    var s = str(doce).replace(/\D/g, '');
    if (s.length !== 12) return '';
    var suma = 0;
    for (var i = 0; i < 12; i++) {
      var d = Number(s.charAt(i));
      // posiciones impares (1-indexadas) pesan 3, las pares pesan 1
      suma += (i % 2 === 0) ? d : d * 3;
    }
    var dv = (10 - (suma % 10)) % 10;
    return s + String(dv);
  }

  /**
   * Valida el dígito verificador de un EAN-8 / EAN-13 / UPC-A.
   * ⚠ DEC-C4-03.2: esto AVISA, NO BLOQUEA. La app acepta códigos que no
   * cumplen (balanza, proveedor). Este bool solo decide si se muestra un aviso.
   * @returns {boolean} true = DV correcto · false = no cumple o no es estándar
   */
  function validarEAN(codigo) {
    var s = normalizarCodigo(codigo);
    if (!s || !/^\d+$/.test(s)) return false;

    var digitos, dv;
    if (s.length === 13)      { digitos = s.slice(0, 12); dv = Number(s.charAt(12)); }
    else if (s.length === 12) { digitos = s.slice(0, 11); dv = Number(s.charAt(11)); }  // UPC-A
    else if (s.length === 8)  { digitos = s.slice(0, 7);  dv = Number(s.charAt(7)); }   // EAN-8
    else return false;   // otras longitudes: no es estándar (no es error, es otra cosa)

    var suma = 0;
    var n = digitos.length;
    for (var i = 0; i < n; i++) {
      var d = Number(digitos.charAt(n - 1 - i));   // de derecha a izquierda
      // desde la derecha, las posiciones impares (1ª, 3ª, ...) pesan 3
      suma += (i % 2 === 0) ? d * 3 : d;
    }
    var esperado = (10 - (suma % 10)) % 10;
    return esperado === dv;
  }

  /**
   * ¿Es un código INTERNO de balanza? En Chile son EAN-13 que empiezan en '2'
   * (prefijo 20-29 reservado para uso interno del comercio) y llevan embebido
   * el peso o el precio del producto a granel.
   * Se reconocen para NO mostrarles el aviso de "DV no válido": son legítimos
   * aunque su dígito verificador no siga el estándar.
   */
  function esCodigoDeBalanza(codigo) {
    var s = normalizarCodigo(codigo);
    return s.length === 13 && s.charAt(0) === '2';
  }

  /* ---------- ALIAS: cómo llama el dueño a su mercadería ---------- */

  /**
   * Normaliza el alias tal como lo escribió el Dueño (para MOSTRAR/guardar).
   * Solo recorta los bordes: el texto del dueño se respeta.
   */
  function normalizarAlias(txt) {
    return str(txt).trim();
  }

  /**
   * Clave de BÚSQUEDA del alias: minúscula, sin acentos y con los separadores
   * convertidos en espacio, para que 'Coca-Cola' y 'coca cola' se encuentren
   * escribiendo cualquiera de las dos formas.
   */
  function claveAlias(txt) {
    return sinAcentos(txt)
      .replace(/[-_.]+/g, ' ')     // guiones/puntos → espacio (no pegados)
      .replace(/\s+/g, ' ')        // espacios múltiples → uno
      .trim();
  }

  /* ---------- ÍNDICE por código (lo que consume el ESCÁNER) ---------- */

  /**
   * Construye el mapa { codigoNormalizado → productoId } de la lista de productos.
   * [EDGE] Ante un código DUPLICADO, conserva el PRIMERO y no crashea: el aviso
   * al Dueño lo entrega duplicadosDeCodigo(), no este índice (un índice con
   * arrays complicaría al consumidor por un caso que la UI ya impide).
   * [EDGE] Productos sin código se ignoran (no generan clave '').
   * @param {Array} productos
   * @returns {Object<string,string>}
   */
  function indicePorCodigo(productos) {
    var out = {};
    if (!Array.isArray(productos)) return out;
    productos.forEach(function (p) {
      if (!p || !p.id) return;
      var c = normalizarCodigo(p.codigoBarras);
      if (!c) return;                       // sin código: no ocupa lugar
      // [DEC-FS-03/07, 2026-10-01] Acotar SIEMPRE al mismo largo que usa la
      // cámara (escaner.LARGO_MAX_CODIGO = 256) ANTES de indexar.
      //
      // DEFECTO REAL QUE ESTO EVITA (reportado por el dueño: «a pesar de que se
      // registre el producto nunca es aceptado»): la cámara recorta el texto
      // leído a 256 caracteres, pero el alta guardaba el código COMPLETO. Un QR
      // de 300 caracteres producía dos claves distintas del MISMO código: el
      // índice tenía los 300 y la lectura buscaba los 256 → 'desconocido' para
      // siempre. El producto estaba REGISTRADO y era inencontrable.
      //
      // El número repite 256 a propósito en vez de leerlo de core.escaner: este
      // módulo es AUTÓNOMO (los tests lo cargan solo, sin el resto del core) y no
      // debe depender de que escaner.js esté cargado. Si un día cambia el tope,
      // el test qr-registrado-no-encontrado.test.js lo detecta.
      if (c.length > LARGO_MAX_CLAVE) c = c.slice(0, LARGO_MAX_CLAVE);
      if (!c) return;
      if (out[c] === undefined) out[c] = p.id;   // el primero gana (no se pisa)
      // [DEC-C5-02] Si el código guardado ES un QR (texto libre), se indexa
      // TAMBIÉN por su forma textual. Motivo: un QR puede contener puntos y
      // guiones (`https://flujostock.cl/promo/verano`); si solo se indexara la
      // forma "limpiada" (sin punto), el escáner —que lee el QR y lo normaliza
      // conservando el punto— buscaría una clave que NUNCA existe y el producto
      // jamás se encontraría. Los códigos de barra normales NO se duplican en el
      // índice: solo se agrega la forma textual cuando el valor no es numérico.
      if (!/^\d+$/.test(c)) {
        var q = normalizarTextoQR(p.codigoBarras);
        // [DEC-FS-03/07] El MISMO tope que arriba: sin esto, un QR largo volvía a
        // entrar con dos largos distintos y el defecto volvía por la puerta de atrás.
        if (q.length > LARGO_MAX_CLAVE) q = q.slice(0, LARGO_MAX_CLAVE);
        if (q && out[q] === undefined) out[q] = p.id;
      }
    });
    return out;
  }

  /**
   * Busca un producto por el código LEÍDO por la cámara (o tecleado).
   * Coincidencia EXACTA tras normalizar (DEC-C4-03.4): nunca parcial.
   * @returns {string|null} productoId, o null si no está registrado
   */
  function buscarPorCodigo(indice, leido) {
    if (!indice || typeof indice !== 'object') return null;
    // [DEC-C5-02] Se prueban LAS DOS formas, en este orden:
    //   1) como código de barras (separadores = ruido)
    //   2) como texto de QR (el punto y el guion son parte del dato)
    // Así el mismo índice resuelve tanto una barra tecleada como un QR leído.
    var candidatos = [normalizarCodigo(leido), normalizarTextoQR(leido)];
    for (var i = 0; i < candidatos.length; i++) {
      var c = candidatos[i];
      if (!c) continue;
      var id = indice[c];
      if (id !== undefined) return id;
    }
    return null;
  }

  /* ---------- UNICIDAD: un código no puede tener 2 dueños ---------- */

  /**
   * Lista los códigos que están asignados a MÁS DE UN producto.
   * @param {Array} productos
   * @returns {Array<{codigo:string, ids:string[]}>}
   */
  function duplicadosDeCodigo(productos) {
    if (!Array.isArray(productos)) return [];
    var porCodigo = {};
    productos.forEach(function (p) {
      if (!p || !p.id) return;
      var c = normalizarCodigo(p.codigoBarras);
      if (!c) return;
      (porCodigo[c] = porCodigo[c] || []).push(p.id);
    });
    return Object.keys(porCodigo)
      .filter(function (c) { return porCodigo[c].length > 1; })
      .map(function (c) { return { codigo: c, ids: porCodigo[c] }; });
  }

  /**
   * ¿Puedo asignar `codigo` a `productoIdPropio` sin pisar a otro?
   * @param {Array} productos            catálogo actual
   * @param {string} codigo              código que se quiere asignar (crudo)
   * @param {string} productoIdPropio    id del producto que se está editando
   * @returns {boolean} true = libre (o ya es suyo)
   */
  function codigoLibre(productos, codigo, productoIdPropio) {
    var c = normalizarCodigo(codigo);
    if (!c) return true;                     // sin código: no ocupa lugar
    if (!Array.isArray(productos)) return true;
    var dueno = null;
    for (var i = 0; i < productos.length; i++) {
      var p = productos[i];
      if (!p || !p.id) continue;
      if (normalizarCodigo(p.codigoBarras) === c) { dueno = p.id; break; }
    }
    if (dueno === null) return true;                       // nadie lo tiene
    return String(dueno) === String(productoIdPropio);      // es suyo: puede conservarlo
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.identificacion = {
    normalizarCodigo: normalizarCodigo,
    normalizarTextoQR: normalizarTextoQR,
    pareceCodigo: pareceCodigo,
    ean13ConDV: ean13ConDV,
    validarEAN: validarEAN,
    esCodigoDeBalanza: esCodigoDeBalanza,
    normalizarAlias: normalizarAlias,
    claveAlias: claveAlias,
    indicePorCodigo: indicePorCodigo,
    buscarPorCodigo: buscarPorCodigo,
    duplicadosDeCodigo: duplicadosDeCodigo,
    codigoLibre: codigoLibre,
    _sinAcentos: sinAcentos
  };
})(typeof window !== 'undefined' ? window : this);

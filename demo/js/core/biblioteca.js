/* ============================================================
 * CORE / biblioteca.js — BIBLIOTECA DE PRODUCTOS (lógica PURA)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 *
 * Responsabilidad: buscar y normalizar productos conocidos para
 * autocompletar el alta por escaneo, y validar/construir el archivo
 * de biblioteca que se importa y exporta entre almacenes.
 * SIN DOM · SIN storage · SIN red.
 *
 * POR QUÉ EXISTE (2026-12-04):
 *   Cargar un almacén de 800 SKU a mano son ~4,4 horas por cliente. Se
 *   verificó contra APIs reales que las bases públicas NO tienen los
 *   EAN chilenos (prefijo 780): OpenFoodFacts devuelve "not found" para
 *   todos los probados, y UPCitemdb rechaza el formato. Es decir: la
 *   biblioteca NO se puede descargar, hay que construirla.
 *
 *   Estrategia aprobada por el Dueño (Camino 3): la biblioteca NO se
 *   escribe a ciegas antes de tener clientes. Se construye como
 *   SUBPRODUCTO del trabajo real: cada producto cargado en un almacén se
 *   puede exportar, y al cargar el siguiente almacén los productos
 *   repetidos se autocompletan solos.
 *     Almacén 1  → 4,4 h   (todo a mano)
 *     Almacén 2  → ~2,5 h  (la mitad se autocompleta)
 *     Almacén 10 → ~1 h    (el 80 % ya está en la biblioteca)
 *
 * DECISIÓN DE ESQUEMA: NO se crea una colección nueva en el store.
 *   Eso exigiría subir DB_VERSION, y una versión mal subida BORRA el
 *   store del Dueño en el upgrade. La biblioteca vive como ARCHIVO
 *   JSON, con el mismo formato que el respaldo, y reutiliza su validador.
 *
 * API pública (window.FlujoStock.core.biblioteca):
 *   buscar(entradas, codigo)        → producto de la biblioteca o null
 *   construir(productos, meta)      → objeto biblioteca
 *   validar(objeto)                 → {ok, errores[], biblioteca?}
 *   fusionar(actuales, entrantes)   → {agregados, repetidos, productos}
 *   codigoDe(producto)              → código normalizado o ''
 * ============================================================ */
(function (global) {
  'use strict';

  var APP = 'FlujoStock';
  var FORMATO = 'biblioteca-v1';
  var VERSION = 1;

  function esObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
  function arr(x) { return Array.isArray(x) ? x : []; }

  /* ==================== CÓDIGO ==================== */

  /**
   * Devuelve el código del producto ya NORMALIZADO.
   *
   * Usa `core.identificacion.normalizarCodigo` cuando está disponible: es
   * parte de la MISMA capa que usa el escáner al leer. Usar una regla
   * distinta acá haría que un producto guardado con un código no se
   * encuentre al escanearlo: exactamente el defecto que costó el bug del
   * QR en Android (DEC-FS-11).
   *
   * Si la capa no está cargada (tests aislados), cae a un saneo mínimo y
   * conservador: recortar espacios. NUNCA inventa una normalización nueva.
   */
  function codigoDe(p) {
    if (!p) return '';
    var bruto = p.codigoBarras || p.codigo || '';
    if (!bruto) return '';
    var idf = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.identificacion;
    if (idf && typeof idf.normalizarCodigo === 'function') {
      try { return String(idf.normalizarCodigo(bruto) || ''); } catch (e) { /* cae abajo */ }
    }
    return String(bruto).trim();
  }

  /* ==================== BUSCAR ==================== */

  /**
   * Busca en la biblioteca el producto que corresponde a un código.
   *
   * @param {Array} entradas  productos de la biblioteca
   * @param {string} codigo   código leído por el escáner (crudo)
   * @returns {Object|null}   el producto de la biblioteca, o null
   */
  function buscar(entradas, codigo) {
    var buscado = codigoDe({ codigoBarras: codigo });
    if (!buscado) return null;
    var lista = arr(entradas);
    for (var i = 0; i < lista.length; i++) {
      if (codigoDe(lista[i]) === buscado) return lista[i];
    }
    return null;
  }

  /* ==================== CONSTRUIR (exportar) ==================== */

  /**
   * Arma el archivo de biblioteca desde los productos de un almacén.
   *
   * Solo se incluyen los productos QUE TIENEN CÓDIGO: la biblioteca sirve
   * para autocompletar al escanear, así que un producto sin código no
   * aporta nada y solo engorda el archivo.
   *
   * Tampoco se incluyen precios ni stock: el precio de un almacén no es el
   * de otro, y el stock es dato privado del local. Solo viaja lo que
   * identifica al producto (código, nombre, categoría, unidad).
   *
   * @param {Array} productos  productos del store
   * @param {Object} meta      { almacen, ts }
   * @returns {Object} biblioteca lista para serializar
   */
  function construir(productos, meta) {
    meta = esObj(meta) ? meta : {};
    var vistos = Object.create(null);
    var items = [];

    arr(productos).forEach(function (p) {
      if (!p) return;
      var cod = codigoDe(p);
      if (!cod) return;                    // sin código no sirve para escanear
      if (vistos[cod]) return;             // un código, un producto
      vistos[cod] = true;
      items.push({
        codigoBarras: cod,
        nombre: String(p.nombre || '').trim(),
        categoria: String(p.categoria || '').trim(),
        unidad: p.unidad === 'granel_kg' ? 'granel_kg' : 'unidad'
      });
    });

    return {
      app: APP,
      formato: FORMATO,
      version: VERSION,
      exportado: Number(meta.ts) || Math.floor(Date.now() / 1000),
      almacen: String(meta.almacen || '').trim(),
      items: items
    };
  }

  /* ==================== VALIDAR (importar) ==================== */

  /**
   * Valida un archivo de biblioteca antes de usarlo.
   * Mismo criterio que el respaldo: si algo no cuadra, se informa y NO se
   * toca nada.
   *
   * @param {*} obj  objeto ya parseado, o el texto JSON crudo
   * @returns {{ok: boolean, errores: string[], biblioteca?: Object}}
   */
  function validar(obj) {
    var errores = [];

    if (typeof obj === 'string') {
      try { obj = JSON.parse(obj); }
      catch (e) { return { ok: false, errores: ['El archivo no es una biblioteca válida (JSON dañado).'] }; }
    }
    if (!esObj(obj)) return { ok: false, errores: ['El archivo no contiene una biblioteca.'] };

    if (obj.app !== APP) errores.push('El archivo no es de FlujoStock.');
    if (obj.formato !== FORMATO) errores.push('El formato no es una biblioteca de productos.');

    var v = Number(obj.version);
    if (!isFinite(v) || v <= 0) errores.push('La biblioteca no indica su versión.');
    else if (v > VERSION) errores.push('Esta biblioteca es de una versión más nueva de la app (' + v + ').');

    if (!Array.isArray(obj.items)) errores.push('La biblioteca no trae productos.');
    else if (!obj.items.length) errores.push('La biblioteca está vacía.');

    if (errores.length) return { ok: false, errores: errores };
    return { ok: true, errores: [], biblioteca: obj };
  }

  /* ==================== FUSIONAR ==================== */

  /**
   * Calcula el resultado de importar una biblioteca sobre la que ya se tiene.
   *
   * REGLA: los códigos que YA existen en el almacén NO se sobrescriben.
   * El nombre que el dueño le puso a su producto manda sobre el de la
   * biblioteca: él sabe cómo lo llama su cliente ("la coca de litio").
   * La importación solo AGREGA lo que falta.
   *
   * @param {Array} actuales   productos del almacén
   * @param {Array} entrantes  items de la biblioteca
   * @returns {{agregados: Array, repetidos: number, productos: Array}}
   */
  function fusionar(actuales, entrantes) {
    var ocupados = Object.create(null);
    arr(actuales).forEach(function (p) {
      var c = codigoDe(p);
      if (c) ocupados[c] = true;
    });

    var agregados = [];
    var repetidos = 0;
    var vistos = Object.create(null);

    arr(entrantes).forEach(function (it) {
      if (!it) return;
      var c = codigoDe(it);
      if (!c) return;
      if (ocupados[c] || vistos[c]) { repetidos++; return; }
      vistos[c] = true;
      agregados.push(it);
    });

    return {
      agregados: agregados,
      repetidos: repetidos,
      productos: arr(actuales).concat(agregados)
    };
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.biblioteca = {
    FORMATO: FORMATO,
    VERSION: VERSION,
    codigoDe: codigoDe,
    buscar: buscar,
    construir: construir,
    validar: validar,
    fusionar: fusionar
  };
})(typeof window !== 'undefined' ? window : this);

/* ============================================================
 * CORE / respaldo.js — RESPALDO Y RESTAURACIÓN (lógica PURA)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 *
 * Responsabilidad: construir, validar y comparar un respaldo del
 * almacén. SIN DOM · SIN storage · SIN red · SIN azar.
 * Recibe arrays ya cargados y devuelve/valida objetos.
 *
 * El módulo de pantalla (mod_respaldo.js) es quien lee el store,
 * descarga el archivo y escribe al restaurar. Acá no se toca nada.
 *
 * POR QUÉ EXISTE (2026-12-04):
 *   La app se cobra como servicio mensual prometiendo respaldo y hasta
 *   hoy NO había ninguna forma de sacar los datos del teléfono. Si el
 *   almacenero perdía el aparato, perdía su inventario entero: el
 *   servidor nunca se desplegó. Este es el único módulo cuyo fallo es
 *   un INCUMPLIMIENTO, no una molestia.
 *
 * DECISIONES DE DISEÑO (aprobadas por el Dueño):
 *   - Formato A1 (archivo JSON descargable) + A2 (servidor) futuro.
 *     El archivo va SIN CIFRAR a propósito: un respaldo que el dueño
 *     no puede abrir no es un respaldo, es una promesa. El cifrado se
 *     aplica recién al subirlo al servidor.
 *   - Restauración B3: REEMPLAZA, pero mostrando antes qué se gana y
 *     qué se PIERDE. Nunca borra sin confirmación explícita.
 *
 * API pública (window.FlujoStock.core.respaldo):
 *   COLECCIONES_EXPORTADAS            → array de nombres
 *   construir(datos, meta)            → objeto respaldo
 *   validar(objeto)                   → {ok, errores[], respaldo?}
 *   resumenDe(colecciones)            → {productos, ventas, …}
 *   comparar(actual, entrante)        → {gana, pierde, cambia, detalle}
 *   nombreArchivo(ts)                 → 'flujostock-AAAA-MM-DD-HHMM.json'
 * ============================================================ */
(function (global) {
  'use strict';

  var APP = 'FlujoStock';
  var FORMATO = 'respaldo-v1';
  var VERSION = 1;

  /**
   * Colecciones que SÍ viajan en el respaldo.
   *
   * DEC-FS-09 (2026-12-04): ANTES era una lista LITERAL de 12 nombres. Eso
   * significaba que al agregar una colección nueva (cliente, fiado, cobranza,
   * factura_proveedor) el respaldo se quedaba corto y el Dueño perdía esos
   * datos SIN NINGÚN AVISO: la pantalla decía "restaurado" y las deudas de sus
   * clientes no volvían. Se perdía en silencio, que es la peor forma.
   *
   * AHORA se DERIVA de `store.colecciones` quitando las excluidas. Si mañana
   * se agrega una colección al store, entra sola al respaldo. La única forma
   * de dejarla fuera es escribirla acá a propósito.
   *
   * QUEDAN FUERA A PROPÓSITO (y solo estas dos):
   *   'op_pendiente' → son operaciones SIN SINCRONIZAR (cola de sync).
   *       Si se respaldan y luego se restauran, al volver la red esas
   *       ventas se enviarían OTRA VEZ y el servidor las contaría dos
   *       veces. Es el error más caro posible: dinero duplicado.
   *   'sesion' → es del DISPOSITIVO (email, token, URL del servidor),
   *       no del almacén. Restaurarla en otro teléfono dejaría un login
   *       ajeno apuntando a un servidor que quizá no es el suyo.
   *
   * Si `store` no está disponible (test aislado), cae al listado explícito
   * para que el módulo nunca se rompa por una dependencia ausente (DEC-007:
   * degradación elegante).
   */
  var COLECCIONES_EXCLUIDAS = ['op_pendiente', 'sesion'];

  /** Lista de respaldo explícita: respaldo de la derivación si falta `store`. */
  var COLECCIONES_RESPALDO_FALLBACK = [
    'producto', 'venta', 'stock', 'merma', 'categoria',
    'venta_tanda', 'folio_comprobante', 'queja',
    'solicitud', 'recepcion', 'proveedor', 'pedido_sugerido',
    'cliente', 'fiado', 'cobranza', 'factura_proveedor'
  ];

  /** Deriva las colecciones a exportar desde el store (fuente única). */
  function coleccionesExportables() {
    var store = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.store;
    var todas = (store && Array.isArray(store.colecciones) && store.colecciones.length)
      ? store.colecciones
      : COLECCIONES_RESPALDO_FALLBACK;
    return todas.filter(function (c) {
      return COLECCIONES_EXCLUIDAS.indexOf(c) === -1;
    });
  }

  var COLECCIONES_EXPORTADAS = coleccionesExportables();

  /** Colecciones que se borran al restaurar (las mismas que se exportan). */
  var COLECCIONES_REEMPLAZADAS = COLECCIONES_EXPORTADAS.slice();

  function esObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
  function arr(x) { return Array.isArray(x) ? x : []; }

  /* ==================== RESUMEN ==================== */

  /**
   * Cuenta los registros por colección, en lenguaje de almacén.
   * Se usa en la pantalla de confirmación para mostrar números SIN
   * recorrer las colecciones otra vez, y en el propio archivo.
   *
   * @param {Object} colecciones  { nombre: [registros] }
   * @returns {{productos, ventas, mermas, tandas, categorias, …}}
   */
  function resumenDe(colecciones) {
    var c = esObj(colecciones) ? colecciones : {};
    return {
      productos: arr(c.producto).length,
      ventas: arr(c.venta).length,
      mermas: arr(c.merma).length,
      tandas: arr(c.venta_tanda).length,
      categorias: arr(c.categoria).length,
      solicitudes: arr(c.solicitud).length,
      recepciones: arr(c.recepcion).length,
      proveedores: arr(c.proveedor).length,
      quejas: arr(c.queja).length
    };
  }

  /* ==================== CONSTRUIR ==================== */

  /**
   * Arma el objeto de respaldo a partir de las colecciones del store.
   *
   * @param {Object} datos  { producto: [...], venta: [...], … } (puede traer
   *                        las 14; solo se copian las 12 exportables)
   * @param {Object} meta   { almacen: 'Almacén El Vecino', ts: 1764912000 }
   * @returns {Object} respaldo listo para serializar
   */
  function construir(datos, meta) {
    meta = esObj(meta) ? meta : {};
    var fuente = esObj(datos) ? datos : {};

    var colecciones = {};
    COLECCIONES_EXPORTADAS.forEach(function (nombre) {
      // slice() → copia defensiva: el respaldo no debe compartir
      // referencias con el store (mutar uno mutaría el otro).
      colecciones[nombre] = arr(fuente[nombre]).slice();
    });

    return {
      app: APP,
      formato: FORMATO,
      version: VERSION,
      exportado: Number(meta.ts) || Math.floor(Date.now() / 1000),
      almacen: String(meta.almacen || '').trim(),
      resumen: resumenDe(colecciones),
      colecciones: colecciones
    };
  }

  /* ==================== VALIDAR ==================== */

  /**
   * Valida un objeto de respaldo ANTES de tocar el store.
   *
   * Regla madre: si algo no cuadra, se informa y NO se borra nada.
   * Restaurar es la única operación de la app que puede destruir datos,
   * así que se valida todo primero y se escribe después.
   *
   * @param {*} obj  objeto ya parseado (o string JSON sin parsear)
   * @returns {{ok: boolean, errores: string[], respaldo?: Object}}
   */
  function validar(obj) {
    var errores = [];

    // Acepta el string crudo del archivo: así el llamador no tiene que
    // recordar parsear, y un JSON roto da un error legible, no un crash.
    if (typeof obj === 'string') {
      try {
        obj = JSON.parse(obj);
      } catch (e) {
        return { ok: false, errores: ['El archivo no es un respaldo válido (JSON dañado).'] };
      }
    }

    if (!esObj(obj)) {
      return { ok: false, errores: ['El archivo no contiene un respaldo.'] };
    }

    if (obj.app !== APP) {
      errores.push('El archivo no es de FlujoStock.');
    }
    if (obj.formato !== FORMATO) {
      errores.push('El formato del archivo no es un respaldo reconocible.');
    }

    var v = Number(obj.version);
    if (!isFinite(v) || v <= 0) {
      errores.push('El respaldo no indica su versión.');
    } else if (v > VERSION) {
      // Respaldo de una app MÁS NUEVA: puede tener campos que esta
      // versión no entiende. Se avisa en vez de aceptarlo a ciegas.
      errores.push('Este respaldo es de una versión más nueva de la app (' + v + '). Actualiza FlujoStock para restaurarlo.');
    }

    if (!esObj(obj.colecciones)) {
      errores.push('El respaldo no trae datos.');
    } else if (!Array.isArray(obj.colecciones.producto)) {
      // Sin productos no hay almacén que restaurar: el archivo estaría
      // vacío o corrupto. Es la única colección obligatoria.
      errores.push('El respaldo no trae productos.');
    }

    if (errores.length) return { ok: false, errores: errores };
    return { ok: true, errores: [], respaldo: obj };
  }

  /* ==================== COMPARAR ==================== */

  /**
   * Compara lo que hay HOY en el almacén con lo que trae el respaldo.
   *
   * POR QUÉ EXISTE (decisión B3): la restauración reemplaza. Sin este
   * cálculo, el almacenero confirma a ciegas y puede perder las ventas
   * de la semana por restaurar un respaldo de hace un mes. La pantalla
   * muestra `pierde` en grande: es la diferencia entre restaurar y
   * destruir.
   *
   * Solo se comparan las colecciones que tienen conteo visible; las
   * demás se informan como total en `detalle`.
   *
   * @param {Object} actual     colecciones actuales del store
   * @param {Object} entrante    colecciones del respaldo
   * @returns {{gana, pierde, iguales, detalle: Array}}
   */
  function comparar(actual, entrante) {
    var a = resumenDe(actual);
    var b = resumenDe(entrante);

    var vacio = { gana: 0, pierde: 0, iguales: 0, detalle: [] };
    if (!esObj(a) || !esObj(b)) return vacio;

    var gana = 0, pierde = 0, iguales = 0;
    var detalle = [];

    // Orden fijo y legible: lo que el almacenero reconoce de su negocio.
    var campos = [
      { clave: 'productos',   etiqueta: 'Productos' },
      { clave: 'ventas',      etiqueta: 'Ventas' },
      { clave: 'mermas',      etiqueta: 'Pérdidas' },
      { clave: 'tandas',      etiqueta: 'Boletas' },
      { clave: 'categorias',  etiqueta: 'Categorías' },
      { clave: 'solicitudes', etiqueta: 'Solicitudes' }
    ];

    campos.forEach(function (f) {
      var hoy = Number(a[f.clave]) || 0;
      var del = Number(b[f.clave]) || 0;
      var delta = del - hoy;

      if (delta > 0) gana += delta;
      else if (delta < 0) pierde += -delta;
      else iguales += 1;

      detalle.push({
        clave: f.clave,
        etiqueta: f.etiqueta,
        hoy: hoy,
        respaldo: del,
        delta: delta
      });
    });

    return { gana: gana, pierde: pierde, iguales: iguales, detalle: detalle };
  }

  /* ==================== NOMBRE DE ARCHIVO ==================== */

  function dos(n) { return (n < 10 ? '0' : '') + n; }

  /**
   * Nombre del archivo de respaldo, ordenable alfabéticamente por fecha.
   * @param {number} [ts]  segundos (los mismos que usa el resto de la app)
   * @returns {string} 'flujostock-2026-12-04-1830.json'
   */
  function nombreArchivo(ts) {
    var seg = Number(ts);
    var d = isFinite(seg) && seg > 0 ? new Date(seg * 1000) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    return 'flujostock-' + d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' +
      dos(d.getDate()) + '-' + dos(d.getHours()) + dos(d.getMinutes()) + '.json';
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.respaldo = {
    COLECCIONES_EXPORTADAS: COLECCIONES_EXPORTADAS,
    COLECCIONES_REEMPLAZADAS: COLECCIONES_REEMPLAZADAS,
    FORMATO: FORMATO,
    VERSION: VERSION,
    construir: construir,
    validar: validar,
    resumenDe: resumenDe,
    comparar: comparar,
    nombreArchivo: nombreArchivo
  };
})(typeof window !== 'undefined' ? window : this);

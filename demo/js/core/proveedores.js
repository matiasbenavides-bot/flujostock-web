/* ============================================================
 * CORE / proveedores.js — MÓDULO 4 · Pilar 1: LA ENTIDAD
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo y normalización PURA de proveedores.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *
 * POR QUÉ EXISTE (auditoría 2026-09-29, retomada 2026-12-04):
 * `proveedor` NUNCA fue una entidad. Era un STRING suelto dentro de cada
 * producto (`mod_carga.js:418` guarda `proveedor: ''`; `seed.js:92` hace
 * `proveedorId: p.proveedor`, o sea usa el NOMBRE como si fuera ID). Con eso:
 *
 *   "CCU" y "ccu"   → DOS camiones distintos para el motor de predicción
 *   "Watt's"/"Watts"→ DOS proveedores para el pedido sugerido
 *
 * No faltaba un campo: faltaba el OBJETO (sin id, sin tabla, sin CRUD).
 * Este módulo es la ÚNICA puerta que convierte texto libre en `proveedorId`.
 * Si dos módulos comparan strings por su cuenta, el bug vuelve (es el patrón
 * que produjo los dos P0 del 2026-09-29: criterio duplicado = bug seguro).
 *
 * CONTRATO (DEC-FS-10):
 *   proveedor = {
 *     id,                    // 'prov-<ts36>'
 *     nombre,                // como lo escribió el Dueño, SIN tocar
 *     nombreNormalizado,     // minúsculas, sin tildes/espacios extra → para dedupe
 *     diaCamion,             // null | 0..6 (0=lunes) — día fijo de visita
 *     plazoDias,             // null | entero — días para pagar la factura
 *     ts
 *   }
 *
 * REGLA DEL DÍA DE CAMIÓN: se guarda como NÚMERO (0-6), no como texto.
 * "lunes" y "Lunes" y "lun" son el mismo día; guardar el texto obligaría a
 * volver a normalizar en cada comparación, que es justo lo que se quiere evitar.
 *
 * API pública (window.FlujoStock.core.proveedores):
 *   normalizar(texto)                     → string comparable
 *   crear(nombre, opt)                    → proveedor (objeto, sin persistir)
 *   buscar(lista, texto)                  → proveedor | null
 *   resolver(lista, texto, opt)           → { proveedor, esNuevo, id }
 *   agruparPor(lista, textoDe)            → { porProveedor: {}, sinProveedor: [] }
 *   nombreDia(n)                          → 'Lunes' | null
 *   diaDeHoy(hoyTs)                       → 0..6
 *   proximaVisita(diaCamion, hoyTs)       → ts (segundos) | null
 * ============================================================ */
(function (global) {
  'use strict';

  var DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

  /* ---------- utilidades defensivas ---------- */

  function arr(x) { return Array.isArray(x) ? x : []; }

  /**
   * Texto comparable: minúsculas, sin tildes, sin puntuación, espacios simples.
   *
   * QUÉ HACE Y QUÉ NO: unifica "Watt's", "WATTS" y "watts " en `watts`.
   * NO decide que "CCU" y "Coca-Cola" sean lo mismo — eso es conocimiento del
   * Dueño, no de la app. Adivinar equivalencias es inventar datos.
   *
   * ⚠ F1 (2026-12-04) — DEFECTO MEDIDO Y CORREGIDO ACÁ: los puntos de una
   * SIGLA partían el nombre en pedazos. `"C.C.U."` daba `c c u`, que NO es
   * `ccu`, así que el mismo proveedor escrito con puntos salía como un
   * proveedor distinto y el pedido se partía en dos camiones. Lo mismo con
   * `"S.A."` → `s a`, `"Coca-Cola"` vs `"Coca Cola"` (eso último SÍ se une,
   * pero por el otro camino).
   *
   * La regla que se aplica es acotada a propósito: **un punto entre dos letras
   * se borra**, no se convierte en espacio. `"C.C.U."` → `ccu` (la sigla se
   * pega, que es como la escribe el almacenero). Un punto después de un número
   * (`"1.5kg"`) queda como espacio, porque ahí sí separa cantidades.
   */
  function normalizar(texto) {
    if (texto === null || texto === undefined) return '';
    return String(texto)
      .toLowerCase()
      .normalize('NFD')                    // separa letra de su tilde
      .replace(/[\u0300-\u036f]/g, '')     // borra las tildes
      // F1: punto entre dos letras = sigla → se borra (C.C.U. → ccu)
      .replace(/([a-z])\.(?=[a-z])/g, '$1')
      .replace(/[^a-z0-9]+/g, ' ')         // puntuación/apóstrofes → espacio
      .trim()
      .replace(/\s+/g, ' ');
  }

  /** id estable y único por proceso (mismo criterio que tokens.idNuevo). */
  var _contador = 0;
  function idNuevo() {
    _contador += 1;
    return 'prov-' + Date.now().toString(36) + '-' + _contador.toString(36);
  }

  /** Día de la semana 0=lunes..6=domingo (coherente con contable.periodoDe). */
  function diaDeHoy(hoyTs) {
    var d = (hoyTs === undefined || hoyTs === null) ? new Date() : new Date(Number(hoyTs) * 1000);
    if (isNaN(d.getTime())) d = new Date();
    return (d.getDay() + 6) % 7;   // JS: 0=domingo → 0=lunes
  }

  /** Nombre del día a partir del número (o null si no es válido). */
  function nombreDia(n) {
    var i = Number(n);
    if (!isFinite(i) || i < 0 || i > 6 || Math.floor(i) !== i) return null;
    return DIAS[i];
  }

  /** Número de día a partir de cualquier forma de escribirlo (o null). */
  function diaDesdeTexto(texto) {
    var t = normalizar(texto);
    if (!t) return null;
    for (var i = 0; i < DIAS.length; i++) {
      if (normalizar(DIAS[i]) === t) return i;
    }
    // abreviaturas de 3 letras ("lun", "mar", "mie"...)
    for (var j = 0; j < DIAS.length; j++) {
      if (t.length >= 3 && normalizar(DIAS[j]).indexOf(t) === 0) return j;
    }
    return null;
  }

  /**
   * Crea el OBJETO proveedor (no lo persiste: el store es del módulo, DEC-007).
   * @param {string} nombre  obligatorio; se guarda TAL CUAL lo escribió el Dueño
   * @param {{diaCamion?, plazoDias?, id?}} opt
   * @returns {object|null}  null si el nombre está vacío (no se inventa un proveedor)
   */
  function crear(nombre, opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};
    var crudo = (nombre === null || nombre === undefined) ? '' : String(nombre).trim();
    if (!crudo) return null;   // [ERROR] sin nombre no hay proveedor

    var dia = null;
    if (opt.diaCamion !== undefined && opt.diaCamion !== null) {
      dia = (typeof opt.diaCamion === 'number') ? opt.diaCamion : diaDesdeTexto(opt.diaCamion);
      if (dia !== null && (dia < 0 || dia > 6 || Math.floor(dia) !== dia)) dia = null;
    }

    var plazo = null;
    if (opt.plazoDias !== undefined && opt.plazoDias !== null && opt.plazoDias !== '') {
      var p = Number(opt.plazoDias);
      // un plazo negativo no existe; 0 = paga al contado en la entrega
      if (isFinite(p) && p >= 0) plazo = Math.floor(p);
    }

    return {
      id: opt.id || idNuevo(),
      nombre: crudo,                              // NUNCA se reescribe el nombre
      nombreNormalizado: normalizar(crudo),
      diaCamion: dia,
      plazoDias: plazo,
      ts: opt.ts || Math.floor(Date.now() / 1000)
    };
  }

  /**
   * Busca un proveedor por nombre, normalizando. Devuelve el PRIMERO que calce.
   * @returns {object|null}
   */
  function buscar(lista, texto) {
    var clave = normalizar(texto);
    if (!clave) return null;
    var encontrados = arr(lista).filter(function (p) {
      if (!p || typeof p !== 'object') return false;
      var n = p.nombreNormalizado || normalizar(p.nombre);
      return n === clave;
    });
    return encontrados.length ? encontrados[0] : null;
  }

  /**
   * EL PUENTE (DEC-FS-10): convierte texto libre en proveedorId.
   *
   * Es la ÚNICA función que debe usarse para pasar de un string
   * (`producto.proveedor`, `pedidos_sugeridos.proveedor`) a la entidad.
   *
   * NO persiste: `crear` es opcional y solo devuelve el objeto para que el
   * llamador decida si guarda. Un módulo de pantalla que llame `resolver` con
   * `{crear:true}` es responsable de escribir el resultado.
   *
   * @param {Array} lista
   * @param {string} texto
   * @param {{crear?:boolean, diaCamion?, plazoDias?}} opt
   * @returns {{proveedor:object|null, esNuevo:boolean, id:string|null}}
   */
  function resolver(lista, texto, opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};
    var ya = buscar(lista, texto);
    if (ya) return { proveedor: ya, esNuevo: false, id: ya.id };

    if (!opt.crear) return { proveedor: null, esNuevo: false, id: null };

    var nuevo = crear(texto, opt);
    if (!nuevo) return { proveedor: null, esNuevo: false, id: null };
    return { proveedor: nuevo, esNuevo: true, id: nuevo.id };
  }

  /**
   * Agrupa por proveedor usando el puente. Reemplaza el agrupamiento por
   * texto libre de `mod_prediccion.js:126` y `aviso_stock.js:226`.
   *
   * @param {Array} items              cualquier lista con un proveedor adentro
   * @param {function} textoDe         (item) → string con el nombre/id de proveedor
   * @returns {{porProveedor: Object, sinProveedor: Array, claves: Array}}
   *   `porProveedor` va indexado por `nombreNormalizado` (no por el texto
   *   original), así "CCU" y "ccu" caen en la MISMA llave.
   */
  function agruparPor(items, textoDe) {
    var fn = (typeof textoDe === 'function') ? textoDe : function (x) {
      return x && (x.proveedorId || x.proveedor);
    };
    var porProveedor = Object.create(null);
    var sinProveedor = [];

    arr(items).forEach(function (it) {
      var texto = fn(it);
      var clave = normalizar(texto);
      if (!clave) { sinProveedor.push(it); return; }
      if (!porProveedor[clave]) {
        porProveedor[clave] = { clave: clave, nombre: String(texto).trim(), items: [] };
      }
      porProveedor[clave].items.push(it);
    });

    return {
      porProveedor: porProveedor,
      sinProveedor: sinProveedor,
      claves: Object.keys(porProveedor)
    };
  }

  /**
   * Próxima visita del camión desde `hoyTs`, en SEGUNDOS (formato del store).
   * @returns {number|null} null si el proveedor no tiene día fijo.
   *
   * Si hoy ES el día del camión, devuelve HOY (no la próxima semana): el
   * almacenero necesita saber que hoy viene, no que viene en 7 días.
   */
  function proximaVisita(diaCamion, hoyTs) {
    // ⚠ ORDEN IMPORTA: `Number(null) === 0` y 0 es LUNES. Si se castea primero,
    // un proveedor SIN día de camión aparece como "viene los lunes" — el motor
    // de predicción planificaría la compra para un día que no existe. Por eso
    // se descarta null/undefined/'' ANTES de castear.
    if (diaCamion === null || diaCamion === undefined || diaCamion === '') return null;
    var dia = Number(diaCamion);
    if (!isFinite(dia) || dia < 0 || dia > 6 || Math.floor(dia) !== dia) return null;

    var ahora = (hoyTs === undefined || hoyTs === null) ? new Date() : new Date(Number(hoyTs) * 1000);
    if (isNaN(ahora.getTime())) ahora = new Date();

    var hoyDia = (ahora.getDay() + 6) % 7;
    var faltan = (dia - hoyDia + 7) % 7;   // 0 = es hoy
    var destino = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + faltan);
    return Math.floor(destino.getTime() / 1000);
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.proveedores = {
    normalizar: normalizar,
    crear: crear,
    buscar: buscar,
    resolver: resolver,
    agruparPor: agruparPor,
    nombreDia: nombreDia,
    diaDesdeTexto: diaDesdeTexto,
    diaDeHoy: diaDeHoy,
    proximaVisita: proximaVisita,
    DIAS: DIAS.slice()
  };
})(typeof window !== 'undefined' ? window : this);

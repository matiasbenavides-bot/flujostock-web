/* ============================================================
 * CORE / lista_productos.js
 * PATRÓN "ESTANTERÍA DEL LOCAL" (DEC-021) — componente compartido
 * para las listas de productos de la app.
 *
 * PROBLEMA (reportado por el dueño 2026-09-01):
 *  - Las tarjetas .prod grandes hacen scroll infinito si el catálogo
 *    crece, y "como van a estar siempre los mismos productos, es
 *    ilógico buscarlos infinito". El vendedor del almacén CONOCE su
 *    mercadería y la toca por memoria, no la busca por texto.
 *
 * SOLUCIÓN (aprobada por el dueño — "lo más cómodo, lógico y
 * completo"): estructura "ESTANTERÍA DEL LOCAL".
 *  1) BARRA DE CATEGORÍAS fija arriba (fichas .cat-chip): el vendedor
 *     ve TODAS las categorías a la vez, reflejo de la estantería
 *     física del local (Lácteos, Bebidas, Panadería…). Toca una →
 *     filtra.
 *  2) Dentro de una categoría, sus productos como FILAS COMPACTAS
 *     apiladas (.prod-fila) SIEMPRE juntos (estables, por memoria).
 *     Pulsar una fila la EXPANDE hacia abajo (.prod-acordeon), sin
 *     salto de página ni scroll infinito.
 *  3) BÚSQUEDA de texto disponible como ACCESORIO (para encontrar
 *     algo puntual), no como navegación principal.
 *  4) Chip "Todas" reúne el catálogo completo (con filtro) para
 *     cuando hace falta.
 *
 * Este módulo expone funciones PURAS (testeables) para ordenar /
 * agrupar / filtrar / render de las piezas; el MODULO consume estos
 * servicios y es dueño de su vista y sus eventos. NO reemplaza la
 * capa de datos ni el contrato de módulos.
 *
 * API (window.FlujoStock.core.lista):
 *   categorias(listaProductos)   → string[] ordenadas (sólo las usadas)
 *   seleccionar(lista, cat)      → product[] (filtra por categoría)
 *   buscar(lista, texto)         → product[] (filtra por nombre)
 *   chip(titulo, activa)         → html de una barra de fichas de categoría
 *   fila(p, opts)                → html de fila compacta de producto
 *     opts.sector {object}  (DEC-ROT-17) resultado de `core.rotacion.sector(...)`:
 *                           si viene (y NO es 'sin_dato'), la fila muestra debajo
 *                           del stock la lÍnea de sector con las palabras
 *                           aprobadas. Opcional y aditivo: sin el, la fila es
 *                           exactamente la de antes.
 *   sectorLinea(r, cantRef)      → texto compacto de UNA línea del sector
 *                                  (la frase la produce core.rotacion, acá se junta)
 *   panel(opts)                  → html del acordeón que se abre (botom)
 * ============================================================ */
(function (global) {
  'use strict';

  function _tok() { return global.FlujoStock.core.tokens; }

  /** Normaliza un string para búsqueda (minúsculas, sin acentos, sin '/'·'-') */
  function normalizar(s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /** Lista de categorías presentes en los productos, ordenadas (elimina sinsentido) */
  function categorias(lista) {
    var set = {};
    (lista || []).forEach(function (p) {
      var c = (p.categoria || '').trim();
      if (c) set[c] = true;
    });
    // "Todos" no es categoría del almacén; se maneja en el chip extra
    return Object.keys(set).sort(function (a, b) { return a.localeCompare(b); });
  }

  /** Devuelve los productos de una categoría concreta (o todos si es 'Todas') */
  function seleccionar(lista, categoria) {
    var l = lista || [];
    if (!categoria || categoria === 'Todas') return l.slice();
    return l.filter(function (p) {
      return (p.categoria || '').trim() === categoria;
    });
  }

  /**
   * Filtra por TEXTO, ignorando mayúsculas/acentos. Accesorio.
   *
   * DEC-C4-04 (2026-09-23): DELEGA en `core.busqueda.buscar` cuando está
   * cargado, para que los módulos que ya usan esta función (mod_ventas,
   * mod_carga, mod_catalogo, mod_solicitar) ganen la búsqueda multi-campo
   * (alias · código de barras · proveedor · categoría) y el orden por
   * relevancia SIN tener que cambiar cada módulo.
   * [DEC-007] Si `core.busqueda` no estuviera cargado, cae al filtro por nombre
   * de siempre: el módulo nunca revienta por una pieza ausente.
   */
  function buscar(lista, texto) {
    var _b = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.busqueda;
    if (_b && typeof _b.buscar === 'function') return _b.buscar(lista, texto);

    // —— respaldo (comportamiento histórico) ——
    var t = normalizar(texto).trim();
    if (!t) return (lista || []).slice();
    return (lista || []).filter(function (p) {
      return normalizar(p.nombre).indexOf(t) !== -1;
    });
  }

  /** ordena por nombre (estable, alfabético) */
  function ordenar(lista) {
    return (lista || []).slice().sort(function (a, b) {
      return (a.nombre || '').localeCompare(b.nombre || '');
    });
  }

  /**
   * Barra de CHIPS de categoría (navegación de estantería).
   * @param {Array<string>} cats categorías presentes
   * @param {string} activa categoría seleccionada ('Todas' si ninguna)
   * @returns {string} html de la barra de chips
   */
  function chips(cats, activa) {
    var todas = ['Todas'].concat(cats || []);
    var html = todas.map(function (c) {
      var on = (c === activa) ? ' on' : '';
      var etiqueta = (c === 'Todas') ? 'Todo' : c;
      return '<button class="cat-chip' + on + '" data-cat="' + c + '" tabindex="0">' + etiqueta + '</button>';
    }).join('');
    return '<div class="cat-chips" id="cat-chips">' + html + '</div>';
  }

  /** etiqueta del ícono de unidad */
  function etqUnidad(p) {
    return (p.unidad === 'granel_kg') ? 'KG' : 'UN';
  }

  /**
   * Fila COMPACTA de producto (estantería). Visualización:
   *   [em]  nombre            [stock/..]
   *  [precio c/u]        [chev ▾]
   * Pulsar expande el acordeón hacia abajo. `extras.derecha` puede
   * inyectar un botón de acción rápida (lo define el módulo).
   */
  function fila(p, opts) {
    opts = opts || {};
    var st = opts.stock === undefined ? 0 : opts.stock;
    var suf = p.unidad === 'granel_kg' ? ' kg' : ' un';
    var stockTxt = opts.sub || ('stock ' + (p.unidad === 'granel_kg' ? st + ' kg' : st + ' un'));
    var precio = opts.precio !== undefined ? opts.precio
      : (_tok() ? _tok().fmtCLP(p.precio) : p.precio);
    var derecha = opts.accion || '';
    // Clase de ROTACIÓN (flujo) del producto para un indicador de color sutil al
    // margen izquierdo (`::before`): A=rápido (danger), B=medio (warn), C=bajo
    // (brand-deep). Si el producto no tiene abc (p.abc falsy) no colorea.
    var flujo = (p.abc === 'A' || p.abc === 'B' || p.abc === 'C') ? (' flujo-' + p.abc.toLowerCase()) : '';
    // ---- LÍNEA DE SECTOR DE ROTACIÓN EN LA FILA (DEC-ROT-17, T3) -------------
    // Opcional (`opts.sector`): se pinta bajo el stock, en el mismo bloque de
    // texto. El CSS del sector (bloque `.sector` de css/main.css) está pensado
    // para ir a lo ANCHO de la fila (`.`bar` de alto completo + dos líneas de
    // texto); metido dentro de `.nm` aplasta la fila y descuadra la barra. Por
    // eso acá se usa un resumen COMPACTO en UNA línea (`.sector-lin`), que
    // conserva las mismas reglas de color por sector (DEC-ROT-04: intensidad de
    // tinta, nunca rojo/ámbar/verde) y las MISMAS palabras aprobadas.
    // Solo se pasa cuando el producto TIENE sector (`sin_dato` se omite): en una
    // lista de 200 productos, repetir «no hay ventas suficientes» 180 veces tapa
    // los números que sí importan. La ausencia no miente: no dice nada.
    var sectorTxt = '';
    if (opts.sector && opts.sector.sector !== 'sin_dato') {
      sectorTxt = '<span class="sector-lin rot-' + opts.sector.sector + '">' +
        '<i class="bar" aria-hidden="true"></i>' + sectorLinea(opts.sector) + '</span>';
    }
    return '' +
      '<div class="prod-fila' + flujo + '" data-id="' + p.id + '" data-abre="' + p.id + '" role="button" tabindex="0">' +
        '<span class="em">' + etqUnidad(p) + '</span>' +
        '<div class="nm"><b>' + p.nombre + '</b>' +
          '<span class="stock">' + stockTxt + '</span>' + sectorTxt + '</div>' +
        '<div class="precio"><b>' + precio + '</b>' +
          '<span>' + (p.unidad === 'granel_kg' ? '/kg' : 'c/u') + '</span></div>' +
        derecha +
        '<span class="chev" aria-hidden="true">▾</span>' +
      '</div>' +
      '<div class="prod-acordeon" data-acordeon="' + p.id + '">' +
        '<div class="prod-acordeon-caja"></div>' +
      '</div>';
  }

  /**
   * Texto COMPACTO de la línea de sector de una fila (DEC-ROT-17).
   *
   * ⚠ FUENTE ÚNICA DE LA FRASE: la produce `core.rotacion` (`sector(...).etiqueta`,
   * `.texto` y la cantidad por semana) — acá NO se reescribe ninguna palabra ni
   * umbral, solo se JUNTAN en una línea. Si mañana cambia un tramo, cambia en
   * `core/rotacion.js` y las cuatro pantallas dicen lo mismo.
   *
   * Formato: `Rotación alta · 14 por semana. Se vende mucho: no lo dejes faltar.`
   * Si el producto dejó de venderse, se agrega el aviso corto (`· hace 30 días
   * sin vender`), que es el dato que dispara la revisión. La version LARGA del
   * aviso («Vendía bien y hace N días que no vende: revisa por qué») vive en la
   * pantalla Rotación, que tiene el ancho para mostrarla completa.
   *
   * @param {object} r  resultado de `core.rotacion.sector(...)`
   * @param {number} [cantidadReferencia] unidades/semana a mostrar cuando el
   *   sector se conservó por la excepción «era rotación alta» (ahí la cantidad
   *   vigente ya está degradada por el silencio y mostrar esa contradiría la
   *   frase, el defecto que DEC-ROT-08 dejó documentado).
   */
  function sectorLinea(r, cantidadReferencia) {
    var n = (cantidadReferencia != null) ? cantidadReferencia : _cantMostrar(r);
    var cant = _cantLegible(n);
    var out = r.etiqueta + ' · ' + cant + ' por semana. ' + r.texto + '.';
    if (r.dejoDeVenderse && r.diasSinVender != null) {
      out += ' · hace ' + r.diasSinVender + ' días sin vender';
    }
    return out;
  }

  /** Cifra de venta semanal que corresponde mostrar. Delegada en
   *  `core.rotacion.unidadesSemanaMostrar` cuando está cargado (una sola fuente
   *  para el caso «se conservó el sector por la excepción era-alta»); respaldo
   *  local si no lo está (DEC-007: el core nunca revienta por una pieza ausente). */
  function _cantMostrar(r) {
    var R = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.rotacion;
    if (R && typeof R.unidadesSemanaMostrar === 'function') return R.unidadesSemanaMostrar(r);
    if (r && r.unidadesSemanaReferencia != null) return r.unidadesSemanaReferencia;
    return (r && r.unidadesSemana) || 0;
  }

  /** Formato de cifra de la casa: entero desde 10, si no un decimal. Misma
   *  delegación/en respaldo que `_cantMostrar`. */
  function _cantLegible(n) {
    var R = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.rotacion;
    if (R && typeof R.cantidadLegible === 'function') return R.cantidadLegible(n);
    var v = Number(n) || 0;
    return (v >= 10) ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
  }

  /**
   * Contenido estándar del acordeón para DETALLE (solo lectura, Catálogo):
   * devuelve el html interior del panel (datos del producto).
   */
  function panelDetalle(p, opts) {
    opts = opts || {};
    var st = opts.stock === undefined ? 0 : opts.stock;
    var cls = opts.abcCls || 'pill c';
    var abcTxt = opts.abcTxt || '';
    return '' +
      '<div class="acc-grid">' +
        '<span>Unidad</span><span>' + (p.unidad === 'granel_kg' ? 'Granel (kg)' : 'Unidad') + '</span>' +
        '<span>Stock</span><span>' + (p.unidad === 'granel_kg' ? st + ' kg' : st + ' un') + '</span>' +
        '<span>Precio venta</span><span>' + _tok().fmtCLP(p.precio) + '</span>' +
        '<span>Costo</span><span>' + _tok().fmtCLP(p.costo) + '</span>' +
        (abcTxt ? '<span>Clasif.</span><span><span class="' + cls + '">' + abcTxt + '</span></span>' : '') +
      '</div>' +
      '<div class="acc-note">' +
        'Proveedor: <b>' + (p.proveedor || p.proveedorId || 'sin asignar') + '</b>' +
      '</div>';
  }

  /* ============================= VENTA APROX POR SEMANA (core de la mini-etiqueta)
   * Fuente ÚNICA de la regla de negocio "venta ~X/sem" aprobada por el dueño 2026-09-09:
   *   - SEMANA DE CALENDARIO REAL (LUNES a DOMINGO), no una ventana móvil de 7 días:
   *     la etiqueta muestra lo vendido DESDE EL LUNES de la semana actual hasta hoy.
   *   - Regla de "1ª semana": en la primera semana calendario de vida del negocio
   *     (desde su primera venta) NO se muestra nada (dato aún parcial no representativo).
   *     Recién desde la 2ª semana natural en adelante aparece la venta de la semana en curso.
   *   - Si no vendió nada esta semana → no se muestra (evita un "0" falso).
   *   - Unidad → "venta ~14/sem" (entero); granel → "venta ~1,4 kg/sem" (kg, coma latina).
   * Lo usan mod_catalogo y mod_ventas (fila + panel) para NO divergir de formato/cálculo.
   * ============================= */

  /** Timestamp (segundos) del LUNES 00:00 LOCAL de la semana a la que pertenece tsS. */
  function inicioSemanaLocalS(tsS) {
    var d = new Date(Number(tsS) * 1000);          // ts en segundos → Date ms
    var offsetLun = (d.getDay() + 6) % 7;          // getDay: 0=domingo .. 6=sáb; (x+6)%7 → 0=lunes
    var lunes = new Date(d.getFullYear(), d.getMonth(), d.getDate() - offsetLun, 0, 0, 0, 0);
    return Math.floor(lunes.getTime() / 1000);
  }

  /** Venta (por productoId) DE LA SEMANA CALENDARIO ACTUAL, SOLO si el negocio ya pasó la
   *  primera semana natural (≥1 lunes previo con historial). Si solo lleva días (< un lunes),
   *  devuelve {} → la etiqueta no aparece (dato no representativo).
   *  @param {Array<{productoId,ts,qty}>} ventas
   *  @param {number} ahoraS  ts actual en segundos (tokens.ahora())
   *  @returns {Object<string,number>} {productoId: qtyVendidaEstaSemana} (solo >0) */
  function ventaSemanalPorId(ventas, ahoraS) {
    var out = {};
    ventas = ventas || [];
    if (!ventas.length) return out;                 // sin ninguna venta → nada

    // primera venta del negocio (más antigua) para decidir si ya superó la 1ª semana
    var primerTs = Infinity;
    ventas.forEach(function (v) { if (v && Number(v.ts) < primerTs) primerTs = Number(v.ts); });
    if (!isFinite(primerTs)) return out;

    // lunes de la semana actual (ventana de conteo)
    var lunesActual = inicioSemanaLocalS(ahoraS);
    // si la tienda arrancó esta MISMA semana (su 1ª venta es >= lunes actual) → aún 1ª semana: ocultar
    if (primerTs >= lunesActual) return out;

    var hoy = Number(ahoraS) || 0;
    ventas.forEach(function (v) {
      if (v && v.productoId) {
        var ts = Number(v.ts);
        var q = Number(v.qty) || 0;
        if (q > 0 && ts >= lunesActual && ts <= hoy) {
          out[v.productoId] = (out[v.productoId] || 0) + q;
        }
      }
    });
    return out;
  }

  /** Formatea una cifra de venta-semana para la mini-etiqueta: entero si es redonda,
   *  hasta 2 decimales con coma latina si no (granel kg). */
  function fmtVentaSem(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '0';
    var red = Math.round(n * 100) / 100;
    // si es redondo, sin decimales (12 -> "12", no "12,0")
    if (Math.floor(red) === red) return String(red);
    return String(red).replace('.', ',');
  }

  /** Mini-etiqueta "venta ~X/sem" de un producto ("" si no vendió en la última semana).
   *  @param {{unidad:string,ventaSem?:number}} p
   *  @param {number} [#] ventaSem opcional (si no viene, usa p.ventaSem)
   *  @returns {string} p.ej. "venta ~14/sem" | "venta ~1,4 kg/sem" | "" */
  function etiquetaVentaSem(p, ventaSem) {
    var v = ventaSem === undefined ? (p && p.ventaSem) : ventaSem;
    if (!v || Number(v) <= 0) return '';
    var esGranel = p && p.unidad === 'granel_kg';
    return 'venta ~' + fmtVentaSem(Number(v)) + (esGranel ? ' kg/sem' : '/sem');
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.lista = {
    categorias: categorias,
    seleccionar: seleccionar,
    buscar: buscar,
    ordenar: ordenar,
    chips: chips,
    fila: fila,
    sectorLinea: sectorLinea,
    panelDetalle: panelDetalle,
    ventaSemanalPorId: ventaSemanalPorId,
    fmtVentaSem: fmtVentaSem,
    etiquetaVentaSem: etiquetaVentaSem,
    _normalizar: normalizar,
    _etqUnidad: etqUnidad
  };
})(window);

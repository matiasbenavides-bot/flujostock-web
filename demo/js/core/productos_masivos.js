/* ============================================================
 * CORE / productos_masivos.js — Carga MASIVA de productos (DEC-C8)
 *
 * FlujoStock · Panel superadmin · 2026-09-28
 *
 * ── POR QUÉ EXISTE ────────────────────────────────────────────────────────
 * El Dueño ofrece, como parte del servicio, CARGARLE los datos al almacén que
 * contrata. Hasta hoy esa carga solo se podía hacer en la PWA, producto por
 * producto, con el celular: inviable para dar de alta un cliente.
 *
 * ── LA DECISIÓN DE DISEÑO: PARSEAR ES PURO, ESCRIBIR ES OTRA COSA ────────
 * Este archivo NO habla con la red ni con la base. Convierte TEXTO en FILAS
 * y devuelve además los AVISOS. Todo lo demás (permisos, transacción, cuál
 * empresa) es del servidor.
 *
 * Motivo: es la parte con más reglas finas (comas decimales chilenas, columnas
 * desordenadas, filas basura) y la que más va a cambiar. Aislada y pura se
 * puede probar sin navegador, sin base y sin red — y en este proyecto un
 * parser sin tests es un parser que miente.
 *
 * ── DECISIÓN DE NEGOCIO QUE ESTE ARCHIVO HACE CUMPLIR ────────────────────
 * «GANANCIA REAL» NO EXISTE para un producto nuevo.
 * `core.contable` calcula el margen desde las VENTAS (`margenDeVentas`), y un
 * producto recién cargado no tiene ninguna. Lo único afirmable es la
 * **GANANCIA ESPERADA = precio_venta − costo**.
 *
 * Y hay un detalle que SÍ importa: en este sistema **costo = 0 significa
 * «costo desconocido»**, y `contable.js` EXCLUYE esos productos del margen a
 * propósito. Si una carga masiva deja el costo en 0 en silencio, esos 200
 * productos desaparecen del margen y los reportes quedan limpios y FALSOS.
 * Por eso toda fila sin costo se MARCA y se CUENTA antes de guardar.
 *
 * API pública (window.FlujoStock.core.productos_masivos):
 *   parsear(texto, opc)      → {filas, avisos, resumen}
 *   parsearCSV(texto, opc)   → mismo formato (detecta , o ; o tab)
 *   normalizarMonto(x)       → number | null   ('$1.290' → 1290, '0,45' → 0)
 *   normalizarCantidad(x)    → number
 *   gananciaEsperada(precio, costo) → {monto, pct} | null
 *   CABECERAS                → mapa de sinónimos aceptados
 * ============================================================ */
(function (global) {
  'use strict';

  /* ---------- utilidades defensivas ---------- */

  function str(x) { return (x === null || x === undefined) ? '' : String(x); }

  function limpiar(x) {
    return str(x).replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ');
  }

  /**
   * Normaliza un CÓDIGO de barras para guardarlo (2026-09-28).
   *
   * Un lector de barras entrega `780 1234 567890`: si se guarda así, al volver a
   * escanear el producto NUNCA se encuentra (el índice busca la forma limpia).
   * Es el defecto que DEC-C4 ya documentó para el escáner de la PWA, así que aquí
   * se aplica la MISMA regla y desde la MISMA fuente cuando está disponible.
   *
   * Un QR NO pasa por acá: conserva sus separadores porque el punto es parte del
   * dato (`https://miweb.cl/p/123`). En esta carga masiva el campo es un código de
   * barras; si algún día se admite QR, debe respetarse esa distinción (DEC-C5).
   */
  function normalizarCodigoCarga(x) {
    var IDm = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.identificacion;
    if (IDm && typeof IDm.normalizarCodigo === 'function') {
      return str(IDm.normalizarCodigo(x));
    }
    // Fallback autónomo (mismo criterio) para cuando el módulo no está cargado.
    return str(x).toLowerCase().replace(/[\s\-._]/g, '');
  }

  /**
   * Convierte un monto escrito por una persona en Chile a entero de CLP.
   *
   * Los casos REALES que hay que aceptar (no inventados, así se escribe acá):
   *   '$1.290'  → 1290     el punto es separador de MILES
   *   '1290'    → 1290
   *   '1.290'   → 1290     (¡no 1,29!) — es la trampa central de este parser
   *   '1290,50' → 1291     la coma es DECIMAL
   *   '0,45'    → 0        menos de $1 no es un precio válido de CLP
   *   ''        → null     vacío NO es 0: es «no lo sé»
   *
   * @returns {number|null} entero de CLP, o null si no hay dato usable.
   */
  function normalizarMonto(x) {
    if (x === null || x === undefined) return null;
    if (typeof x === 'number') return isFinite(x) ? Math.round(x) : null;

    var s = limpiar(x).replace(/\$/g, '').replace(/\s/g, '');
    if (!s) return null;
    if (!/[0-9]/.test(s)) return null;          // 'N/A', '-', 'x' → no es monto

    var negativo = /^-/.test(s);
    s = s.replace(/^-/, '');

    var tieneComa = s.indexOf(',') !== -1;
    var puntos = (s.match(/\./g) || []).length;
    var comas = (s.match(/,/g) || []).length;

    var normalizado;
    if (tieneComa && comas === 1 && puntos === 0) {
      // '1290,50' → decimal con coma
      normalizado = s.replace(',', '.');
    } else if (tieneComa && comas >= 1 && puntos >= 1) {
      // '1.290,50' → miles con punto + decimal con coma (formato chileno completo)
      normalizado = s.replace(/\./g, '').replace(',', '.');
    } else if (puntos >= 1 && !tieneComa) {
      // '1.290' o '1.234.567' → SIEMPRE separador de MILES
      // (un monto de CLP con decimales escritos con punto no es un caso real acá;
      //  interpretarlo como decimal convertiría $1.290 en $1 y sería un descuadre)
      var partes = s.split('.');
      var ultima = partes[partes.length - 1];
      // '1290.50' con 2 decimales y sin más puntos: se acepta como decimal por
      // si viene de una planilla en formato inglés.
      if (partes.length === 2 && ultima.length === 2) normalizado = s;
      else normalizado = s.replace(/\./g, '');
    } else {
      normalizado = s.replace(/,/g, '');
    }

    var n = Number(normalizado);
    if (!isFinite(n)) return null;
    n = Math.round(n);
    return negativo ? -n : n;
  }

  /** Cantidad/stock: entero ≥ 0. Vacío → 0 (un producto sin stock cargado es 0). */
  function normalizarCantidad(x) {
    var n = normalizarMonto(x);
    if (n === null) return 0;
    return n < 0 ? 0 : n;
  }

  /**
   * GANANCIA ESPERADA = precio − costo. NO es la ganancia real (esa sale de las
   * ventas, core.contable). Devuelve null cuando no se puede afirmar.
   * @returns {{monto:number, pct:number|null, sinCosto:boolean}|null}
   */
  function gananciaEsperada(precio, costo) {
    var p = normalizarMonto(precio);
    var c = normalizarMonto(costo);
    if (p === null) return null;

    // Costo 0 o vacío = «costo desconocido» (criterio de core.contable):
    // el producto NO aporta al margen. Se dice, no se asume ganancia completa.
    if (c === null || c === 0) {
      return { monto: null, pct: null, sinCosto: true };
    }
    var monto = p - c;
    var pct = p > 0 ? Math.round((monto / p) * 1000) / 10 : null;
    return { monto: monto, pct: pct, sinCosto: false };
  }

  /* ---------- cabeceras aceptadas (español chileno real) ---------- */
  var CABECERAS = {
    nombre: ['nombre', 'producto', 'descripcion', 'descripción', 'articulo', 'artículo', 'item', 'detalle'],
    categoria: ['categoria', 'categoría', 'rubro', 'familia', 'seccion', 'sección', 'tipo'],
    precio: ['precio', 'precio_venta', 'precio venta', 'pvp', 'venta', 'valor'],
    costo: ['costo', 'costo_unitario', 'costo unitario', 'compra', 'precio_compra', 'precio costo'],
    cantidad: ['cantidad', 'stock', 'cant', 'cant stock', 'unidades', 'qty', 'existencia'],
    unidad: ['unidad', 'medida', 'formato'],
    alias: ['alias', 'nombre corto', 'nombre_corto', 'como le dicen'],
    codigo: ['codigo', 'código', 'codigo_barras', 'código de barras', 'codigo de barras', 'barra', 'ean'],
    proveedor: ['proveedor', 'distribuidor', 'marca']
  };

  /** ¿La celda es un encabezado? Compara contra los sinónimos aceptados. */
  function claveDeCabecera(celda) {
    var c = limpiar(celda).toLowerCase()
      .replace(/[°º#]/g, '')       // 'N°', 'Nº'
      .replace(/[.:]+$/, '')       // 'Cant.' → 'cant', 'Precio:' → 'precio'
      .replace(/\s+/g, ' ');
    if (!c) return null;
    for (var k in CABECERAS) {
      if (CABECERAS[k].indexOf(c) !== -1) return k;
    }
    return null;
  }

  /** ¿Es una fila de encabezados? (≥2 celdas reconocidas) */
  function esFilaCabecera(celdas) {
    var n = 0;
    for (var i = 0; i < celdas.length; i++) if (claveDeCabecera(celdas[i])) n++;
    return n >= 2;
  }

  /* ---------- parseo de líneas ---------- */

  /**
   * Divide una línea respetando comillas dobles (para nombres con coma).
   * «Coca-Cola 1,5 L» entre comillas NO debe partirse en dos columnas.
   */
  function dividirLinea(linea, sep) {
    var out = [];
    var actual = '';
    var entreComillas = false;
    for (var i = 0; i < linea.length; i++) {
      var ch = linea[i];
      if (ch === '"') {
        if (entreComillas && linea[i + 1] === '"') { actual += '"'; i++; }
        else entreComillas = !entreComillas;
        continue;
      }
      if (!entreComillas && ch === sep) { out.push(actual); actual = ''; continue; }
      actual += ch;
    }
    out.push(actual);
    return out.map(limpiar);
  }

  /** Detecta el separador de un texto tabular. Tab gana; luego ; y luego , */
  function detectarSeparador(texto) {
    var lineas = str(texto).split(/\r?\n/).filter(function (l) { return limpiar(l); });
    if (!lineas.length) return ',';
    var primera = lineas[0];
    if (primera.indexOf('\t') !== -1) return '\t';
    var ptos = (primera.match(/;/g) || []).length;
    var comas = (primera.match(/,/g) || []).length;
    if (ptos > comas) return ';';
    return ',';
  }

  /**
   * Parsea una LISTA pegada a mano o un CSV.
   *
   * Reglas:
   *  - Si la primera línea tiene ≥2 encabezados reconocidos, MANDA el orden
   *    que declare el usuario (así acepta cualquier orden de columnas).
   *  - Si no hay encabezado, se usa el orden convencional:
   *       nombre, precio, costo, cantidad, categoria
   *  - El NOMBRE es obligatorio: una fila sin nombre es basura y se reporta.
   *
   * @param {string} texto
   * @param {object} [opc] {sep, unidadPorDefecto, categoriaPorDefecto}
   * @returns {{filas:Array, avisos:Array, resumen:object, columnas:Array}}
   */
  function parsear(texto, opc) {
    opc = opc || {};
    var crudo = str(texto);
    var avisos = [];
    var filas = [];

    var lineas = crudo.split(/\r?\n/);
    var todas = [];
    for (var i = 0; i < lineas.length; i++) {
      if (limpiar(lineas[i])) todas.push({ n: i + 1, texto: lineas[i] });
    }
    if (!todas.length) {
      return { filas: [], avisos: [{ linea: 0, nivel: 'error', texto: 'No hay nada que cargar.' }],
               resumen: resumenDe([]), columnas: [] };
    }

    var sep = opc.sep || detectarSeparador(crudo);

    // ¿Hay encabezado?
    var primeraCeldas = dividirLinea(todas[0].texto, sep);
    var hayCabecera = esFilaCabecera(primeraCeldas);
    var idx = { nombre: 0, precio: 1, costo: 2, cantidad: 3, categoria: 4 };
    var columnas = ['nombre', 'precio', 'costo', 'cantidad', 'categoria'];
    var inicio = 0;

    if (hayCabecera) {
      columnas = primeraCeldas.map(claveDeCabecera);
      idx = {};
      for (var c = 0; c < columnas.length; c++) {
        if (columnas[c] && idx[columnas[c]] === undefined) idx[columnas[c]] = c;
      }
      inicio = 1;
      if (idx.nombre === undefined) {
        avisos.push({ linea: todas[0].n, nivel: 'error',
          texto: 'Los encabezados no incluyen una columna de NOMBRE. Se usó el orden por defecto.' });
        idx = { nombre: 0, precio: 1, costo: 2, cantidad: 3, categoria: 4 };
        columnas = ['nombre', 'precio', 'costo', 'cantidad', 'categoria'];
      }
    }

    // EXTENSIÓN RETROCOMPATIBLE (2026-09-28): si la fila trae MÁS de 5 celdas sin
    // cabecera, las posiciones 6 y 7 se leen como código de barras y alias.
    // Las 5 columnas históricas NO se mueven: una planilla vieja de 5 columnas
    // sigue entrando exactamente igual, y el panel «de a uno» puede mandarlos.
    // Solo aplica cuando NO hay cabecera: con cabecera manda el nombre de la columna.
    if (!hayCabecera) {
      idx.codigo = 5;
      idx.alias = 6;
    }

    for (var k = inicio; k < todas.length; k++) {
      var numLinea = todas[k].n;
      var celdas = dividirLinea(todas[k].texto, sep);
      if (celdas.length === 1 && !limpiar(celdas[0])) continue;   // línea vacía

      var nom = idx.nombre !== undefined ? limpiar(celdas[idx.nombre]) : '';
      if (!nom) {
        avisos.push({ linea: numLinea, nivel: 'error',
          texto: 'Fila sin nombre de producto; se omitió.' });
        continue;
      }

      var precio = normalizarMonto(idx.precio !== undefined ? celdas[idx.precio] : null);
      var costo = normalizarMonto(idx.costo !== undefined ? celdas[idx.costo] : null);
      var cant = normalizarCantidad(idx.cantidad !== undefined ? celdas[idx.cantidad] : null);
      var cat = idx.categoria !== undefined ? limpiar(celdas[idx.categoria]) : '';
      var uni = idx.unidad !== undefined ? limpiar(celdas[idx.unidad]).toLowerCase() : '';
      var alias = idx.alias !== undefined ? limpiar(celdas[idx.alias]) : '';
      var codigo = idx.codigo !== undefined ? normalizarCodigoCarga(celdas[idx.codigo]) : '';
      var prov = idx.proveedor !== undefined ? limpiar(celdas[idx.proveedor]) : '';

      // Unidad: solo dos válidas en el modelo. Cualquier otra cosa → unidad.
      var unidad = (/granel|kilo|kg/.test(uni)) ? 'granel_kg' : 'unidad';
      if (uni && !/granel|kilo|kg|unidad|un\b|u\b/.test(uni)) {
        avisos.push({ linea: numLinea, nivel: 'aviso',
          texto: 'Unidad "' + uni + '" no reconocida; se usó "unidad".' });
      }

      var g = gananciaEsperada(precio, costo);

      filas.push({
        linea: numLinea,
        nombre: nom,
        categoria: cat || str(opc.categoriaPorDefecto),
        unidad: unidad,
        precio: precio === null ? 0 : precio,
        costo: costo === null ? 0 : costo,
        cantidad: cant,
        alias: alias,
        codigoBarras: codigo,
        proveedor: prov,
        // Derivados para la vista previa. NO se envían al servidor: se recalculan
        // allá con core.contable para que el número mostrado y el reportado sean
        // el mismo por construcción.
        ganancia: g ? g.monto : null,
        gananciaPct: g ? g.pct : null,
        sinCosto: g ? g.sinCosto : true
      });
    }

    // Duplicados por nombre dentro de la MISMA carga: es un error real de tipeo
    // y hay que avisarlo (cargar la Coca dos veces infla el catálogo y confunde
    // al que vende).
    var vistos = {};
    filas.forEach(function (f) {
      var key = f.nombre.toLowerCase();
      if (vistos[key] !== undefined) {
        avisos.push({ linea: f.linea, nivel: 'aviso',
          texto: '«' + f.nombre + '» aparece más de una vez en esta carga (línea ' + vistos[key] + ').' });
      } else {
        vistos[key] = f.linea;
      }
    });

    // Sin costo = no aporta al margen. Se cuenta y se dice, NO se calla.
    var sinCosto = filas.filter(function (f) { return f.sinCosto; }).length;
    if (sinCosto > 0) {
      avisos.push({ linea: 0, nivel: 'aviso',
        texto: sinCosto + (sinCosto === 1 ? ' producto no tiene costo' : ' productos no tienen costo') +
          '. Van a quedar FUERA de tu ganancia hasta que les pongas el costo.' });
    }
    var sinPrecio = filas.filter(function (f) { return !f.precio; }).length;
    if (sinPrecio > 0) {
      avisos.push({ linea: 0, nivel: 'aviso',
        texto: sinPrecio + (sinPrecio === 1 ? ' producto quedó' : ' productos quedaron') +
          ' con precio $0.' });
    }

    return { filas: filas, avisos: avisos, resumen: resumenDe(filas), columnas: columnas };
  }

  /** Resumen para el encabezado de la vista previa. */
  function resumenDe(filas) {
    var conCosto = filas.filter(function (f) { return !f.sinCosto; }).length;
    var sinCosto = filas.length - conCosto;
    var valorStock = 0;
    var gananciaTotal = 0;
    filas.forEach(function (f) {
      valorStock += (Number(f.costo) || 0) * (Number(f.cantidad) || 0);
      if (!f.sinCosto && f.ganancia !== null) gananciaTotal += f.ganancia * (Number(f.cantidad) || 0);
    });
    return {
      total: filas.length,
      conCosto: conCosto,
      sinCosto: sinCosto,
      valorStock: valorStock,          // lo que vale el stock al costo
      gananciaPotencial: gananciaTotal // si se vende TODO al precio cargado
    };
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.productos_masivos = {
    parsear: parsear,
    normalizarMonto: normalizarMonto,
    normalizarCantidad: normalizarCantidad,
    gananciaEsperada: gananciaEsperada,
    detectarSeparador: detectarSeparador,
    dividirLinea: dividirLinea,
    resumenDe: resumenDe,
    CABECERAS: CABECERAS
  };
})(typeof window !== 'undefined' ? window : this);

/* ============================================================
 * MÓDULO 8 — mod_solicitar.js (SOLICITUD DE COMPRA)
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. NO importa otros módulos.
 *
 * RESPONSABILIDAD (pendiente #3 de ESTADO-AVANCE, 2026-08-31):
 *   Permitir al almacenero SOLICITAR mercadería a un proveedor
 *   ANTES de que llegue el camión. Es el paso previo a la
 *   reposición por gesto (mod_reposicion confirma la LLEGADA;
 *   aquí se PIDE).
 *
 * Flujo (Documento Maestro §4.5, decisión C dobble confirmación):
 *   1. Seleccionar productos del catálogo real (checkbox).
 *   2. Ajustar la cantidad a pedir de cada uno (modal teclado
 *      `.cifra-*`, misma UX que Carga — DEC-014 solo-escritura).
 *   3. Doble confirmación: "Agregar a solicitud" (puebla la
 *      canasta de solicitud) → "Confirmar solicitud (N productos)".
 *   4. Se persiste en la colección local `solicitud` (estado
 *      `pendiente`), se encola vía sync (offline-first, DEC-001)
 *      y se emite `solicitud.registrada` (mod_datos escucha).
 *   5. Historial: las solicitudes pendientes aparecen con
 *      acciones Confirmar/Cancelar (cambian estado + re-encolan).
 *
 * Entradas (lee): producto[], stock[]
 * Salidas (escribe): solicitud[], op_pendiente (via core.sync)
 *
 * DECISIÓN de diseño (aprobada por el dueño 2026-08-31):
 *   - La solicitud se guarda por PRODUCTO (el backend
 *     `solicitudes_compra` inserta una fila por producto).
 *   - El proveedor solo se usa como etiqueta de agrupación en el
 *     selector; no agrupa el guardado (sería sobre-ingeniería).
 *   - "Confirmar solicitud" marca estado → confirmada; la llegada
 *     física del camión la gestiona mod_reposicion como hoy.
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_solicitar';
  var core = null;

  // canasta de SOLICITUD (estado de UI transitorio, privado del módulo):
  // [{ productoId, nombre, qty, unidad, proveedorId }]
  var cesta = [];            // canasta de SOLICITUD (estado de UI transitorio, privado del módulo)
  var sel = {};        // productos seleccionados por fila: { [id]: true }
  var catActiva = 'Todas';   // chip de categoría activo (estantería)
  var busqueda = '';         // texto del buscador accesorio
  // [DEC-C9-01] Espejo del catálogo para resolver una lectura del escáner sin
  // ir al store por cada código. Se refresca al montar el módulo (fuente:
  // store) y lo usa el contexto 'seleccionar' para nombrar lo que entró.
  var catalogoSolicitud = [];

  function entradas() { return ['producto', 'stock']; }
  function salidas() { return ['solicitud']; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  // P2#2 (DEC-039): aviso propio de la app (core.aviso, modal .merma-modal) en
  // vez del nativo alert. Si la capa no está (test sin confirm.js) degrada al
  // alert nativo sin romper el flujo informado. Fire-and-forget.
  function avisar(mensaje, detalle) {
    if (core && typeof core.aviso === 'function') {
      core.aviso({ titulo: 'Aviso', mensaje: mensaje, detalle: detalle || undefined });
      return;
    }
    if (typeof alert === 'function') alert(mensaje);
  }

  /* ------------------------------------------------------------
   * ACTIVAR: selector de productos + canasta + historial
   * ---------------------------------------------------------- */
  function activar() {
    return '' +
      '<h2 class="sec">Solicitar al comprar</h2>' +
      '<p style="font-size:13px;color:var(--ink-soft);margin-bottom:8px">' +
      'Marca los productos que necesitas y pide la cantidad a tu proveedor. ' +
      'Cuando llegue el camión, confirma la llegada en "Reposición".</p>' +

      // Filtro: chips de CATEGORÍA (estantería del local, DEC-021, coherente
      // con Vender/Reposición). El vendedor navega por estante, no por texto.
      '<div id="soli-cat-chips"></div>' +
      // [DEC-C9-01] ESCANEAR: atajo para elegir producto sin buscarlo por nombre.
      // El caso real es una lista larga (catálogo de 200+) donde teclear el
      // nombre en un celular con un cliente esperando es inviable. Escanear
      // resuelve el producto por su código y entra a la solicitud.
      '<div class="soli-scan">' +
        '<button class="btn scan-soli" id="soli-escanear" type="button">' +
          '<span class="ico" aria-hidden="true">▣</span> Escanear producto</button>' +
      '</div>' +
      // Buscador accesorio (visible en "Todas")
      '<div class="busc" id="soli-busc-wrap" style="display:none">' +
        '<input id="soli-busca" type="text" placeholder="Buscar producto…" autocomplete="off" spellcheck="false">' +
      '</div>' +
      '<div id="soli-sec" class="est-sec"></div>' +
      '<div id="soli-lista"><p class="vacio">Cargando productos…</p></div>' +

      '<h2 class="sec">Solicitud en preparación</h2>' +
      '<div id="soli-caja" class="card pad" style="margin-bottom:10px">' +
      '<p class="vacio">Selecciona productos arriba y toca "Agregar a solicitud".</p></div>' +

      /*
       * DEC-FS-25 (2026-12-04) — «no se borra» al confirmar una solicitud.
       *
       * El Dueño reportó que después de confirmar seguía viendo las
       * solicitudes. NO era un defecto de datos: la cesta SÍ se limpiaba y la
       * solicitud SÍ se guardaba. Lo que veía era ESTE bloque, el HISTORIAL de
       * solicitudes pendientes, que quedaba arriba con sus propios botones
       * «Confirmar»/«Cancelar» — distintos al de la cesta.
       *
       * Dos cosas se corrigen:
       *  1. El título dice qué es: «Pendientes de confirmar» y una línea que
       *     aclara que ya están registradas (no son la cesta).
       *  2. Va PLEGADO: si hay pendientes, se puede abrir; si no interesa, no
       *     ocupa la pantalla ni se confunde con lo que se está preparando.
       */
      '<h2 class="sec">Pendientes de confirmar</h2>' +
      '<p style="font-size:12px;color:var(--ink-soft);margin:-4px 0 8px">' +
        'Estas ya quedaron registradas. Aquí se confirman al proveedor o se cancelan.</p>' +
      '<div id="soli-historial"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    pintarConteoChips();
    pintarLista();
    pintarCaja();
    pintarHistorial();
    // buscador accesorio (solo aporta en "Todas"; en vivo)
    var busca = document.getElementById('soli-busca');
    if (busca) busca.addEventListener('input', function () {
      busqueda = busca.value;
      pintarLista();
    });
    // [DEC-C9-01] Botón de escaneo: elegir producto por código, sin buscarlo
    // por nombre. Se enlaza SIEMPRE (misma regla que el respaldo manual del
    // escáner): si falta el módulo, `abrirEscanerSolicitud` avisa por la UI
    // propia y no revienta.
    var bScan = document.getElementById('soli-escanear');
    if (bScan && !bScan._soliScan) {
      bScan._soliScan = true;
      bScan.addEventListener('click', abrirEscanerSolicitud);
    }
  }

  /* ------------------------------------------------------------
   * [DEC-C9-01] ESCANEAR para solicitar (contexto 'seleccionar')
   *
   * POR QUÉ ESTE FLUJO EXISTE (hallazgo del dueño, 2026-09-30):
   *   En "Solicitar al comprar" el vendedor tiene que encontrar el
   *   producto en una lista que puede tener cientos de filas. La vía
   *   principal son los chips de categoría y el buscador de texto es
   *   ACCESORIO (y en una categoría ni se muestra). Teclear el nombre
   *   en un celular, con el camión esperando, es la fricción real.
   *
   * POR QUÉ ES UN CONTEXTO APARTE Y NO REUSA 'vender':
   *   Una solicitud NO cobra. Escanear acá debe marcar y acumular un
   *   PEDIDO, no una canasta de venta. Por eso este llamador trae su
   *   propio `pintarTanda`: el overlay de venta (con precio y «Cobrar»)
   *   no se toca ni se contamina. Si este flujo falla, la venta sigue
   *   intacta por construcción.
   * ---------------------------------------------------------- */
  function abrirEscanerSolicitud() {
    if (!core) return;
    // Sin el overlay centralizado no hay escáner. Se avisa; NO se rompe.
    if (!core.escaner_ui || typeof core.escaner_ui.abrir !== 'function') {
      avisar('El lector de códigos no está disponible. Marca el producto en la lista.');
      return;
    }
    // El catálogo se lee ANTES de abrir: el overlay resuelve el código
    // contra él, y este módulo vuelve a resolverlo para marcar/agregar.
    core.store.all('producto').then(function (productos) {
      core.escaner_ui.abrir({
        titulo: 'Escanear para solicitar',
        contexto: 'seleccionar',
        catalogo: productos || [],
        textoManual: 'O escribe el código',
        // Cada lectura entra a la solicitud (marca + acumula en la cesta).
        alAgregar: function (r) {
          return agregarEscaneadoASolicitud(r);
        },
        // Pintado PROPIO de este contexto (nunca el de venta).
        pintarTanda: pintarTandaSolicitud
      });
    }).catch(function (err) {
      console.error('[mod_solicitar] abrirEscanerSolicitud:', err);
      avisar('No se pudo abrir el escáner.');
    });
  }

  /**
   * [DEC-C9-02] Pinta la tarjeta de confirmación + el pie de la TANDA DE PEDIDO.
   *
   * DIFERENCIA CLAVE CON VENTA: aquí NO hay precio ni total. Un pedido a un
   * proveedor es una lista de cantidades; mostrar dinero sería una promesa que
   * el flujo no cumple (aún no se compró nada).
   *
   * @param r        resultado de la lectura (null = primer pintado al abrir)
   * @param estado   lo que devolvió `alAgregar` ({nombre, qty, unidad} o null)
   * @param pintarTarjeta/pintarPie/buscarProducto/decir  utilidades del overlay
   */
  function pintarTandaSolicitud(r, estado, pintarTarjeta, pintarPie, buscarProducto, decir) {
    // --- pie: cuántos productos lleva la solicitud ---
    var pie = document.querySelector('.scan-pie');
    if (pie) {
      if (!cesta.length) { pie.hidden = true; pie.innerHTML = ''; }
      else {
        pie.hidden = false;
        pie.innerHTML = '<div class="scan-pie-tanda">' +
            '<span class="scan-pie-it">En la solicitud: <b>' + cesta.length + '</b> ' +
              (cesta.length === 1 ? 'producto' : 'productos') + '</span>' +
          '</div>' +
          '<button class="cta scan-pie-cobrar" type="button" data-soli-scan-terminar>' +
            'Terminar de escanear</button>';
        var bFin = pie.querySelector('[data-soli-scan-terminar]');
        if (bFin) bFin.addEventListener('click', function () {
          // Cierra el overlay (apaga la cámara) y deja la vista lista.
          var cer = document.querySelector('[data-scan-cerrar]');
          if (cer) cer.click();
          pintarCaja();
          pintarLista();
        });
      }
    }

    // --- primer pintado (al abrir): no hay lectura que confirmar ---
    if (!r) { if (decir) decir('Apunta al código del producto que quieres pedir.'); return; }

    // --- tarjeta: confirmación de lo que acaba de entrar ---
    var tarjeta = document.querySelector('.scan-tarjeta');
    if (!tarjeta) return;

    if (r.estado === 'desconocido') {
      // [DEC-C9-03] Código no vinculado a ningún producto del catálogo: se
      // AVISA y se sigue. El alta del producto vive en "Carga" (DEC-007):
      // ofrecer crearlo acá duplicaría el camino de alta y lo desincronizaría.
      tarjeta.hidden = false;
      tarjeta.innerHTML = '<div class="scan-ok scan-no">' +
          '<div class="scan-ok-lb">No está en tu catálogo</div>' +
          '<div class="scan-ok-nom">' + esc(r.codigo) + '</div>' +
          '<div class="scan-ok-meta">Cárgalo en la sección <b>Carga</b> y vuelve a intentar.</div>' +
        '</div>';
      if (decir) decir('Ese código no está en tu catálogo. Sigue con el próximo.');
      return;
    }

    // Encontrado: se confirma con NOMBRE y CANTIDAD (nunca precio).
    var nom = (estado && estado.nombre) || '';
    if (!nom && typeof buscarProducto === 'function') {
      var p = buscarProducto(r.productoId);
      nom = p ? p.nombre : '';
    }
    var qty = (estado && Number(estado.qty)) || 1;
    var suf = (estado && estado.unidad === 'granel_kg') ? ' kg' : ' un.';

    tarjeta.hidden = false;
    tarjeta.innerHTML = '<div class="scan-ok">' +
        '<div class="scan-ok-lb">Agregado a la solicitud</div>' +
        '<div class="scan-ok-nom">' + esc(nom) + '</div>' +
        '<div class="scan-ok-meta">' +
          '<b class="scan-ok-qty">&times;' + qty + '</b>' +
          '<span class="scan-ok-sub">' + suf + ' a pedir</span>' +
        '</div>' +
      '</div>';
    if (decir) decir('Sigue con el próximo, o toca Terminar cuando termines.');
  }

  /**
   * [DEC-C9-04] Una lectura escaneada entra a la solicitud.
   *
   * REGLA DE NO DUPLICADO: si el producto YA está en la cesta (porque se
   * escaneó antes, o porque ya se había marcado a mano), se le SUMA 1 a la
   * cantidad en vez de crear una segunda fila. Escanear dos veces la misma
   * baranda significa "dos unidades", nunca "dos líneas iguales".
   *
   * @returns {object|null} estado para el pintado ({nombre, qty, unidad})
   */
  function agregarEscaneadoASolicitud(r) {
    if (!r || r.estado !== 'encontrado' || !r.productoId) return null;
    var pid = r.productoId;
    var ya = cesta.find(function (it) { return it.productoId === pid; });
    if (ya) {
      ya.qty = (Number(ya.qty) || 0) + 1;         // suma, NO duplica
      sel[pid] = true;
      pintarCaja(); pintarLista();
      return { nombre: ya.nombre, qty: ya.qty, unidad: ya.unidad };
    }
    // Primera vez: se resuelve el nombre desde el catálogo y entra con qty 1.
    var p = null;
    for (var i = 0; i < catalogoSolicitud.length; i++) {
      if (String(catalogoSolicitud[i] && catalogoSolicitud[i].id) === String(pid)) {
        p = catalogoSolicitud[i]; break;
      }
    }
    if (!p) {
      // [DEC-FS-04, 2026-10-01] El overlay lo resolvió pero no está en el espejo
      // local: se relee del store para no inventar datos ni perder la lectura.
      //
      // DEFECTO QUE ESTE `return` CORRIGE (reportado en auditoría): antes esta
      // rama terminaba en `return null;` DESPUÉS de lanzar el `store.get`. El
      // overlay espera la respuesta para pintar la tarjeta de confirmación: al
      // recibir `null` no confirmaba NADA, aunque el producto sí entraba a la
      // cesta. El usuario veía «escaneé y no pasó nada» en la solicitud.
      // Ahora se DEVUELVE LA PROMESA: el overlay espera y recibe el estado real
      // ({nombre, qty, unidad}) para confirmar en pantalla. Si el store no
      // devuelve el producto, resuelve `null` y la tarjeta simplemente no se
      // pinta (no se inventa nada, que es la regla del proyecto).
      return core.store.get('producto', pid).then(function (prod) {
        if (!prod) return null;
        empujarEscaneado(prod);
        pintarCaja(); pintarLista();
        return { nombre: prod.nombre, qty: 1, unidad: prod.unidad };
      });
    }
    empujarEscaneado(p);
    pintarCaja(); pintarLista();
    return { nombre: p.nombre, qty: 1, unidad: p.unidad };
  }

  /** Agrega (o suma) un producto ya resuelto a la cesta de solicitud. */
  function empujarEscaneado(prod) {
    var ya = cesta.find(function (it) { return it.productoId === prod.id; });
    if (ya) { ya.qty = (Number(ya.qty) || 0) + 1; sel[prod.id] = true; return; }
    cesta.push({
      productoId: prod.id,
      nombre: prod.nombre,
      qty: 1,                        // arranca en 1: se escaneó UNA unidad
      unidad: prod.unidad,
      proveedorId: prod.proveedorId || ''
    });
    sel[prod.id] = true;
  }

  // pinta la barra de chips de categoría + refresca listas de productos visibles
  function pintarConteoChips() {
    var store = core.store, L = core.lista;
    store.all('producto').then(function (productos) {
      var chipsEl = document.getElementById('soli-cat-chips');
      if (!chipsEl) return;
      chipsEl.innerHTML = L.chips(L.categorias(productos), catActiva);
      Array.prototype.forEach.call(chipsEl.querySelectorAll('.cat-chip'), function (chip) {
        if (chip._vinculado) return;
        chip._vinculado = true;
        chip.addEventListener('click', function () {
          catActiva = chip.dataset.cat;
          busqueda = '';
          var bI = document.getElementById('soli-busca');
          if (bI) bI.value = '';
          pintarConteoChips();
          pintarLista();
        });
      });
      // DEC-C4-04 (2026-09-23): el buscador queda visible también dentro de un
      // estante (antes se ocultaba y su texto se ignoraba).
      var bW = document.getElementById('soli-busc-wrap');
      if (bW) bW.style.display = '';
    }).catch(function () {});
  }

  // aplica el filtro combinado (categoría + búsqueda), como el resto de la app
  function productosVisibles(all) {
    var L = core.lista;
    var conjunto = L.seleccionar(all, catActiva);
    conjunto = L.ordenar(conjunto);
    // DEC-C4-04: la búsqueda aporta SIEMPRE (multi-campo: nombre/alias/código).
    if (busqueda.trim()) {
      conjunto = L.buscar(conjunto, busqueda);
    }
    return conjunto;
  }

  /* ------------------------------------------------------------
   * PINTAR catálogo con estantería (este es el selector)
   * Mismo lenguaje que Vender/Reposición (DEC-021): fila compacta
   * .prod-fila + fondo pastel de rotación (flujo-*). Aquí el toque
   * MARCA para pedir (no expande detalle), e inyecta un checkbox
   * táctil real en la derecha. Filtros de categoría/búsqueda.
   * ---------------------------------------------------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }
  // fila selectable .prod-fila (sin acordeón — aquí tocar = seleccionar)
  function filaSolicitar(p, marcado, stock) {
    var suf  = (p.unidad === 'granel_kg') ? ' kg' : ' un';
    var flujo = (p.abc === 'A' || p.abc === 'B' || p.abc === 'C')
      ? (' flujo-' + p.abc.toLowerCase()) : '';
    // etiqueta de unidad (abreviatura en el cuadro .em, igual que estantería)
    var etq = (p.unidad === 'granel_kg') ? 'KG' : 'UN';
    return '' +
      '<div class="prod-fila' + flujo + '" data-soli-prod="' + p.id + '" role="button" tabindex="0">' +
        '<span class="em">' + etq + '</span>' +
        '<div class="nm"><b>' + esc(p.nombre) + '</b>' +
          '<span class="stock">stock ' + stock + suf +
          (p.proveedor || p.proveedorId ? ' · ' + esc(p.proveedor || p.proveedorId) : '') + '</span></div>' +
        '<div class="precio"><b>' + core.tokens.fmtCLP(p.precio) + '</b>' +
          '<span>' + (p.unidad === 'granel_kg' ? '/kg' : 'c/u') + '</span></div>' +
        // checkbox táctil real (marca selección para la solicitud)
        // El .box no lleva style inline: su look lo define el CSS (.chk-incl .box),
        // igual que en Reposición; si se le fuerza width/height inline se anula el
        // estilo del cubo custom y aparece el checkbox nativo del navegador.
        '<label class="chk-incl" style="flex:none" data-soli-cajita="' + p.id + '">' +
          '<input type="checkbox" data-soli-check="' + p.id + '"' + (marcado ? ' checked' : '') + '>' +
          '<span class="box"></span>' +
        '</label>' +
      '</div>';
  }

  function pintarLista() {
    var lista = document.getElementById('soli-lista');
    if (!lista || !core) return;
    Promise.all([core.store.all('producto'), core.store.all('stock')])
      .then(function (r) {
        var productos = r[0], stocks = r[1];
        // [DEC-C9-01] Refresca el espejo del catálogo que usa el escáner. Se
        // toma de la MISMA fuente que la lista: si el catálogo cambió, el
        // espejo cambia con él (nunca queda desincronizado).
        catalogoSolicitud = productos || [];
        if (!productos.length) {
          lista.innerHTML = '<p class="vacio">Aún no hay productos. ' +
            'Carga tu catálogo en "Carga" primero.</p>';
          return;
        }
        var stockPorId = {};
        stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });

        var visibles = productosVisibles(productos);
        if (!visibles.length) {
          lista.innerHTML = '<p class="vacio">Sin productos en esta vista.</p>';
          return;
        }
        lista.innerHTML = visibles.map(function (p) {
          return filaSolicitar(p, !!sel[p.id], stockPorId[p.id] || 0);
        }).join('');

        // bind checkbox (marca; NO altera la cesta todavía, que es un paso aparte)
        Array.prototype.forEach.call(lista.querySelectorAll('[data-soli-check]'), function (chk) {
          if (chk._vinculado) return;
          chk._vinculado = true;
          chk.addEventListener('change', function () {
            if (chk.checked) sel[chk.dataset.soliCheck] = true;
            else delete sel[chk.dataset.soliCheck];
            pintarCaja();          // actualiza contador
          });
          // evita doble disparo si el toque de la fila también maneja
          chk.addEventListener('click', function (e) { e.stopPropagation(); });
        });

        // tocar la FILA abre el teclado numérico para fijar CUÁNTO pedir del producto
        // (flujo directo por producto, decisión del dueño 2026-09-04 — igual que
        // Reposición). Al confirmar una cantidad > 0, se marca y queda en la cesta.
        // El checkbox de la derecha sigue como atajo para marcar sin abrir el teclado.
        Array.prototype.forEach.call(lista.querySelectorAll('[data-soli-prod]'), function (fila) {
          if (fila._sec) return;
          fila._sec = true;
          fila.addEventListener('click', function () {
            var pid = fila.dataset.soliProd;
            if (!pid) return;
            pedirProducto(pid);
          });
          fila.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              var pid2 = fila.dataset.soliProd;
              if (pid2) pedirProducto(pid2);
            }
          });
          // estado visual añadido por selecciones previas
          if (sel[fila.dataset.soliProd]) fila.classList.add('marcado');
        });
      })
      .catch(function (err) {
        console.error('[mod_solicitar] error al listar productos:', err);
        lista.innerHTML = '<p class="vacio">No se pudieron cargar los productos.</p>';
      });
  }

  /* ------------------------------------------------------------
   * PEDIR un producto (flujo directo por toque, decisión dueño 2026-09-04)
   * Abre el teclado numérico (core.cifra) para escribir CUÁNTO pedir.
   * Al confirmar cantidad > 0: lo marca (sel) y lo deja en la cesta
   * con esa cantidad. Si ya estaba, edita su cantidad.
   * ------------------------------------------------------------ */
  function pedirProducto(pid) {
    if (!core || !pid) return;
    core.store.get('producto', pid).then(function (p) {
      if (!p) return;
      var existente = cesta.find(function (it) { return it.productoId === pid; });
      core.cifra.abrir({
        titulo: 'Cantidad a pedir · ' + (existente ? existente.nombre : p.nombre),
        // Arranca en 0 (placeholder limpio): el usuario digita CUÁNTO pedir y al
        // 1er dígito se reemplaza el 0 (cifra.js). NO parte con la qty previa
        // (bug dueño 2026-09-08: arrancaba con 1 → tecleando salía "12"/"15").
        valorInicial: 0,
        moneda: false,
        unidad: (p.unidad === 'granel_kg') ? 'kilogramos' : 'unidades'
      }).then(function (n) {
        if (n === null || n === undefined || !(n > 0)) return;   // canceló o 0
        if (existente) {
          existente.qty = n;
        } else {
          cesta.push({
            productoId: p.id, nombre: p.nombre, qty: n,
            unidad: p.unidad, proveedorId: p.proveedorId || ''
          });
        }
        sel[pid] = true;                       // queda marcado (feedback visual)
        pintarCaja();
        pintarLista();                          // refresca el marcado visual de la fila
      });
    }).catch(function (err) {
      console.error('[mod_solicitar] pedirProducto:', err);
      avisar('No se pudo abrir la cantidad a pedir.');
    });
  }

  /* ------------------------------------------------------------
   * PINTAR la cesta de solicitud (ítems marcados, con cantidad)
   * ---------------------------------------------------------- */
  function pintarCaja() {
    var caja = document.getElementById('soli-caja');
    if (!caja) return;

    // Botón de 1ª confirmación (decisión C): agregar la selección a la cesta.
    // Siempre visible para que el almacenero vea el flujo de 2 pasos.
    var nSel = Object.keys(sel).length;
    var btnAgregar = '<button class="btn" id="btn-agregar-soli" style="margin-bottom:10px">' +
      'Agregar a solicitud (' + nSel + ' seleccionados)</button>';

    if (!cesta.length) {
      caja.innerHTML = btnAgregar +
        '<p class="vacio">Marca productos arriba y toca "Agregar a solicitud".</p>';
      var agg0 = document.getElementById('btn-agregar-soli');
      if (agg0) agg0.addEventListener('click', agregarASolicitud);
      return;
    }
    var items = cesta.map(function (it) {
      var suf = it.unidad === 'granel_kg' ? 'kg' : 'un';
      // [DEC-C9-02] STEPPER INLINE (solo en la tanda de escaneo).
      //
      // POR QUÉ: escanear 3 productos y tener que abrir/aceptar el teclado por
      // cada uno deja la fricción intacta. Con el stepper, la cantidad se
      // ajusta en la MISMA fila: el gesto real del camión (llegó 1, llegaron
      // 6) se resuelve sin salir de la pantalla.
      //
      // GRANEL: los kg se PESAN (hasta 3 decimales). Un stepper de enteros no
      // puede expresar 0,450 kg, así que para granel se conserva el teclado
      // `core.cifra` con decimales. No se inventa una precisión que no existe.
      var esGranel = (it.unidad === 'granel_kg');
      var control = esGranel
        ? '<button class="soli-qty" data-soli-qty="' + it.productoId + '" data-name="' + esc(it.nombre) + '" ' +
            'title="Ingresar peso exacto">' + it.qty + ' kg ✎</button>'
        : '<div class="stepper" data-step="' + it.productoId + '">' +
            '<button class="step-b" data-soli-menos="' + it.productoId + '" type="button" aria-label="Quitar uno">−</button>' +
            '<b class="step-n">' + it.qty + '</b>' +
            '<button class="step-b" data-soli-mas="' + it.productoId + '" type="button" aria-label="Agregar uno">+</button>' +
          '</div>';
      return '<div class="canasta-it">' +
        '<span class="ci-nom">' + esc(it.nombre) +
          (esGranel ? '' : '<span class="ci-un"> · ' + suf + '</span>') + '</span>' +
        control +
        '<button class="canasta-quitar" data-soli-quitar="' + it.productoId + '" title="Quitar">×</button>' +
      '</div>';
    }).join('');

    caja.innerHTML =
      btnAgregar +
      '<div class="canasta-head"><b>Solicitud</b>' +
      '<span>' + cesta.length + ' productos</span></div>' +
      items +
      '<button class="cta" id="btn-confirmar-solicitud" style="margin-top:10px">' +
        'Confirmar solicitud (' + cesta.length + ' productos)</button>';

    var agg = document.getElementById('btn-agregar-soli');
    if (agg) agg.addEventListener('click', agregarASolicitud);
    // quitar un ítem de la cesta
    Array.prototype.forEach.call(caja.querySelectorAll('[data-soli-quitar]'), function (btn) {
      btn.addEventListener('click', function () {
        cesta = cesta.filter(function (it) { return it.productoId !== btn.dataset.soliQuitar; });
        pintarCaja();
      });
    });
    // editar la cantidad de un ítem (modal teclado .cifra-*)
    Array.prototype.forEach.call(caja.querySelectorAll('[data-soli-qty]'), function (btn) {
      btn.addEventListener('click', function () {
        abrirModalCifraSolicitud(btn.dataset.soliQty, btn.dataset.name);
      });
    });

    // [DEC-C9-02] STEPPER: +1 y −1 en la misma fila, sin abrir ningún overlay.
    // El tope inferior es 1: bajar de 1 QUITA el ítem (acción explícita) en vez
    // de dejar una cantidad 0 invisible que después nadie entiende por qué no
    // se pidió. Una cantidad 0 en un pedido no significa nada útil.
    Array.prototype.forEach.call(caja.querySelectorAll('[data-soli-mas]'), function (btn) {
      btn.addEventListener('click', function () {
        var it = cesta.find(function (x) { return x.productoId === btn.dataset.soliMas; });
        if (!it) return;
        it.qty = (Number(it.qty) || 0) + 1;
        pintarCaja();
      });
    });
    Array.prototype.forEach.call(caja.querySelectorAll('[data-soli-menos]'), function (btn) {
      btn.addEventListener('click', function () {
        var pid = btn.dataset.soliMenos;
        var it = cesta.find(function (x) { return x.productoId === pid; });
        if (!it) return;
        var n = (Number(it.qty) || 0) - 1;
        if (n < 1) {
          // Bajar de 1 = quitarlo. Se avisa qué pasó: el ítem desaparece de la
          // tanda y el usuario tiene que poder entender por qué.
          cesta = cesta.filter(function (x) { return x.productoId !== pid; });
          delete sel[pid];
          pintarCaja();
          pintarLista();
          avisar('Se quitó de la solicitud.');
          return;
        }
        it.qty = n;
        pintarCaja();
      });
    });

    var conf = document.getElementById('btn-confirmar-solicitud');
    if (conf) conf.addEventListener('click', confirmarSolicitud);
  }

  /* ------------------------------------------------------------
   * AGREGAR selección a la cesta (segunda confirmación explícita)
   * ---------------------------------------------------------- */
  function agregarASolicitud() {
    if (!core) return;
    var ids = Object.keys(sel);
    if (!ids.length) { avisar('Marca al menos un producto.'); return; }
    Promise.all(ids.map(function (id) { return core.store.get('producto', id); }))
      .then(function (productos) {
        var quedo = false;
        productos.forEach(function (p) {
          if (!p) return;
          var ya = cesta.find(function (it) { return it.productoId === p.id; });
          if (ya) { /* ya en cesta, no duplicar */ return; }
          cesta.push({
            productoId: p.id,
            nombre: p.nombre,
            qty: 1,                    // cantidad inicial a pedir
            unidad: p.unidad,
            proveedorId: p.proveedorId || ''
          });
          quedo = true;
        });
        pintarCaja();
        if (quedo) avisar('Se agregaron a la solicitud. Ajusta la cantidad de cada uno con ✎.');
      })
      .catch(function (err) {
        console.error('[mod_solicitar] error al agregar a solicitud:', err);
        avisar('No se pudo agregar a la solicitud.');
      });
  }

  /* ------------------------------------------------------------
   * MODAL cantidad a pedir (core.cifra central, DEC-014 — DRY)
   * Con moneda:false muestra un ENTERO (unidades/kg), no $CLP.
   * ---------------------------------------------------------- */
  function abrirModalCifraSolicitud(productoId, nombre) {
    var it = cesta.find(function (x) { return x.productoId === productoId; });
    if (!it || !core) return;
    var suf = (it.unidad === 'granel_kg') ? 'kg' : 'un';
    core.cifra.abrir({
      titulo: 'Cantidad a pedir',
      // Arranca en 0 (placeholder limpio, bug dueño 2026-09-08): NO reabre
      // arrastrando la qty ya cargada (partía con 1 → "12"/"15" al teclear).
      valorInicial: 0,
      moneda: false,               // cantidad, no dinero
      unidad: (it.unidad === 'granel_kg') ? 'kilogramos' : 'unidades'
    }).then(function (n) {
      if (n === null || n === undefined || n <= 0) return;   // canceló o 0
      it.qty = n;
      pintarCaja();
    });
  }

  /**
   * CONFIRMAR SOLICITUD (doble confirmación — decisión C)
   * Persiste cada ítem en `solicitud` (pendiente) + encola sync.
   * Emite `solicitud.registrada` para que Mis datos refresque.
   * Al confirmar, NAVEGA a Reposición (mod_reposicion) para confirmar la
   * LLEGADA del pedido — cierra el circuito Pedir→Recibir.
   *
   * UI 100% de la app (dec especial del dueño, 2026-09-06): reemplaza el
   * diálogo NATIVO del navegador (global.confirm/alert) por un modal propio
   * (.merma-modal / .cf-*), igual que el resto de pantallas de la app.
   * ---------------------------------------------------------- */
  function confirmarSolicitud() {
    if (!core || !cesta.length) return;
    var total = cesta.length;
    var listaResumen = cesta.map(function (it) {
      return it.nombre + ' · ' + it.qty + (it.unidad === 'granel_kg' ? ' kg' : ' un');
    }).join(' · ');

    // Confirmación con la UI PROPIA de la app (core.confirmar -> modal .merma-modal),
    // NO con el diálogo nativo del navegador. core.confirmar es inyectable, de modo
    // que los tests responden sin abrir un modal real. Retorna Promise<boolean>.
    var conf = core.confirmar || (global.FlujoStock.core && global.FlujoStock.core.confirmar);
    if (typeof conf !== 'function') { return; }  // sin confirmador: no activar
    conf({
      titulo: 'Confirmar solicitud',
      mensaje: '¿Confirmar la solicitud de ' + total + ' productos al proveedor?',
      detalle: listaResumen,
      confirmar: 'Confirmar solicitud',
      cancelar: 'Cancelar'
    }).then(function (ok) {
      if (ok) { ejecutarConfirmacion(total); }
    });
  }

  /* Persistencia real de la solicitud confirmada (cadena serial a la cola) +
     materializar llegada pendiente + emitir evento - y luego NAVEGAR a Reposición. */
  function ejecutarConfirmacion(total) {
    var store = core.store;
    var tokens = core.tokens;
    var promesa = Promise.resolve();
    cesta.forEach(function (it) {
      promesa = promesa.then(function () {
        var sid = tokens.idNuevo('sol');   // DEC-040: único por proceso; antes 'sol-<s>-<prod>' colisionaba si 2 solicitudes del mismo prod en el mismo segundo
        var solicitud = {
          id: sid,
          productoId: it.productoId,
          qty: it.qty,
          estado: 'pendiente',
          origen: 'manual',
          proveedorId: it.proveedorId || '',
          nombre: it.nombre,          // denormalizado para el historial/Mod datos
          unidad: it.unidad,
          ts: tokens.ahora()
        };
        return store.set('solicitud', solicitud)
          .then(function () {
            return core.sync.registrar({
              tipo: 'solicitud',
              entidad: 'solicitud',
              // Contrato HTTP (F1a, DEC-017): el backend lee `cantidad`,
              // NO `qty`. El payload sync se normaliza a `cantidad`.
              datos: { id: sid, productoId: it.productoId, cantidad: it.qty, estado: 'pendiente', origen: 'manual' }
            });
          });
      });
    });

    promesa
      .then(function () {
        // Decisión reversible (2026-09-04): materializar lo pedido como llegada
        // pendiente (pedido_sugerido por proveedor), que Reposición muestra y
        // borra al confirmar la llegada. Cierra Pedir→Recibir.
        return materializarPedidos(cesta);
      })
      .then(function () {
        core.events.emit('solicitud.registrada', { total: total });
        cesta = [];
        sel = {};
        pintarCaja();
        pintarLista();
        pintarHistorial();
        // Navegar a Reposición para confirmar la LLEGADA del pedido (antes NO
        // pasaba: el dueño veía el alert nativo y quedaba en Solicitar).
        // REDISEÑO v1 (2026-12-04): 'secc-reposicion' pasó a 'secc-inventario'.
        if (global.FlujoStock.navegarModulo) {
          global.FlujoStock.navegarModulo('secc-inventario', 'mod_reposicion');
        } else if (global.FlujoStock.navegar) {
          global.FlujoStock.navegar('secc-inventario');
        }
      })
      .catch(function (err) {
        console.error('[mod_solicitar] error al confirmar solicitud:', err);
        avisar('No se pudo registrar la solicitud.');
      });
  }


  /* ------------------------------------------------------------
   * MATERIALIZAR lo pedido como llegada pendiente por PROVEEDOR.
   * Agrupa la cesta por proveedorId y deja/actualiza el documento
   * `pedido_sugerido` de ese proveedor (id = proveedorId, la misma
   * estructura que escribe mod_prediccion y que consume mod_reposicion).
   * Evita duplicar productos ya presentes (suma la cantidad pedida).
   * ------------------------------------------------------------ */
  function materializarPedidos(cestaARecorrer) {
    var store = core.store;
    // agrupa ítems por proveedor
    var porProv = {};
    cestaARecorrer.forEach(function (it) {
      var k = it.proveedorId || 'Sin proveedor';
      (porProv[k] = porProv[k] || []).push(it);
    });
    var promesa = Promise.resolve();
    Object.keys(porProv).forEach(function (provId) {
      var itemsDeEste = porProv[provId];
      promesa = promesa.then(function () {
        return store.get('pedido_sugerido', provId).then(function (pedidoExistente) {
          // parto de items de un pedido existente (chips de sugerencia) si lo hay
          var items = [];
          var porId = {};
          (pedidoExistente && pedidoExistente.items || []).forEach(function (itv) {
            items.push(itv);
            porId[itv.productoId] = items.length - 1;
          });
          // agrega o actualiza lo pedido
          itemsDeEste.forEach(function (it) {
            var idx = porId[it.productoId];
            if (idx !== undefined) {
              items[idx].qty = (Number(items[idx].qty) || 0) + (Number(it.qty) || 0);
            } else {
              items.push({
                productoId: it.productoId, nombre: it.nombre,
                qty: Number(it.qty) || 0, unidad: it.unidad || 'unidad',
                origenManual: true
              });
            }
          });
          // solo guarda pedidos con ítems
          if (!items.length) return null;
          return store.set('pedido_sugerido', {
            id: provId,
            proveedorId: provId,
            proveedor: provId,
            items: items,
            origen: (pedidoExistente && pedidoExistente.origen) || 'solicitud'  // conserva origen previo si venía de sugerencia
          });
        });
      });
    });
    return promesa;
  }

  /* ------------------------------------------------------------
   * HISTORIAL de solicitudes (pendientes con acciones)
   * ---------------------------------------------------------- */
  function pintarHistorial() {
    var cont = document.getElementById('soli-historial');
    if (!cont || !core) return;
    core.store.all('solicitud').then(function (solicitudes) {
      // solo pendientes y confirmadas pendientes en el historial
      var lista = solicitudes.filter(function (s) {
        return s.estado === 'pendiente' || s.estado === 'confirmada';
      }).sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });

      if (!lista.length) {
        cont.innerHTML = '<p class="vacio">Sin solicitudes registradas.</p>';
        return;
      }
      cont.innerHTML = lista.map(function (s) {
        var suf = s.unidad === 'granel_kg' ? ' kg' : ' un';
        var etq = s.estado === 'confirmada' ? 'pill a' : 'pill b';
        var lbl = s.estado === 'confirmada' ? 'Confirmada' : 'Pendiente';
        var acciones = (s.estado === 'pendiente')
          ? '<button class="soli-acc go" data-soli-confirmar="' + s.id + '">Confirmar</button>' +
            '<button class="soli-acc danger" data-soli-cancelar="' + s.id + '">Cancelar</button>'
          : '';
        return '<div class="prod" style="cursor:default">' +
          '<div class="nm"><b>' + (s.nombre || s.productoId) + '</b>' +
            '<span>' + s.qty + suf +
              (s.proveedorId ? ' · ' + s.proveedorId : '') +
              ' · <span class="' + etq + '">' + lbl + '</span></span></div>' +
          '<div class="pr" style="text-align:right;flex-direction:column;align-items:flex-end">' + acciones + '</div>' +
        '</div>';
      }).join('');

      Array.prototype.forEach.call(cont.querySelectorAll('[data-soli-confirmar]'), function (b) {
        b.addEventListener('click', function () { cambiarEstado(b.dataset.soliConfirmar, 'confirmada'); });
      });
      Array.prototype.forEach.call(cont.querySelectorAll('[data-soli-cancelar]'), function (b) {
        b.addEventListener('click', function () { cambiarEstado(b.dataset.soliCancelar, 'cancelada'); });
      });
    }).catch(function (err) { console.error('[mod_solicitar] historial:', err); });
  }

  /** confirma o cancela una solicitud pendiente (actualiza + re-encola) */
  function cambiarEstado(sid, estado) {
    if (!core) return;
    core.store.get('solicitud', sid).then(function (s) {
      if (!s) return;
      return core.store.set('solicitud', Object.assign({}, s, { estado: estado }))
        .then(function () {
          return core.sync.registrar({
            tipo: 'solicitud',
            entidad: 'solicitud',
            // Contrato HTTP (F1a): el backend lee `cantidad`, NO `qty` (DEC-017).
            datos: { id: s.id, productoId: s.productoId, cantidad: s.qty, estado: estado, origen: s.origen || 'manual' }
          });
        })
        .then(function () {
          avisar('Solicitud ' + (estado === 'confirmada' ? 'confirmada' : 'cancelada') + '.');
          pintarHistorial();
        });
    }).catch(function (err) {
      console.error('[mod_solicitar] cambiar estado:', err);
      avisar('No se pudo actualizar la solicitud.');
    });
  }

  /* ---------- evento: reset de datos (`datos.limpios`) ----------
   * "Descartar datos de demo" borra el catálogo y emite 'datos.limpios'
   * (mod_datos → seed.limpiar). La cesta de solicitud y la marca de
   * selección (`cesta`/`sel`) son estado de UI en memoria conservado entre
   * navegaciones; si el reset ocurre con ítems de productos borrados, al
   * confirmar se materializaría un pedido de productos inexistentes. Al
   * recibir el reset vaciamos cesta + selección (ítem P2 #5). La vista
   * queda montada solo si el reset ocurre estando Solicitar visible; si no,
   * al navegar despuesMontar repinta con la cesta vacía (guard montada).
   */
  function onEvento(ev) {
    if (!core) return;
    if (ev.tema === 'datos.limpios') {
      cesta = [];
      sel = {};
      if (document.getElementById('soli-caja')) {
        pintarCaja();
        pintarLista();
        pintarConteoChips();
      }
    }
  }

  function desactivar() {
    // La cesta de solicitud es estado de UI transitorio. Por consistencia con
    // DEC-010 (canasta de venta conservada entre tabs), la conservamos en
    // memoria al cambiar de sección. Se pierde al recargar.
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Solicitar',
    icono: 'reposicion',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

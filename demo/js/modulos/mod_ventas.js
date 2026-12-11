/* ============================================================
 * MÓDULO 3 — mod_ventas.js
 * Registro de Ventas en Vivo — POR TANDA (DEC-010)
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. NO importa otros módulos.
 *
 * DEC-010 (venta por tanda): el toque NO registra la venta de
 * inmediato. Cada producto agregado se suma a una CANASTA visible;
 * al confirmar la tanda ("3 ítems · $3.700 · Confirmar") recién se
 * persisten todas las ventas. Evita toques accidentales SIN frenar
 * el ritmo de cobro (estilo POS).
 *
 * PATRÓN "ESTANTERÍA DEL LOCAL" (DEC-021 aplicado a Vender, DEC-028):
 *  - La lista de productos usa el componente compartido core.lista
 *    (fila compacta + acordeón) en lugar de las antiguas tarjetas
 *    .prod grandes que hacían scroll infinito al crecer el catálogo.
 *  - DOBLE FILTRO combinable, reflejo de cómo piensa el vendedor:
 *      . Filtro de ROTACIÓN (ABC: Todo/Alto/Medio/Bajo) — "lo que
 *        más rota"; fichas de color; conserva los contadores.
 *      . Filtro de CATEGORÍA (chips: Todo/Lácteos/Bebidas/…) — "el
 *        estante físico del local".
 *      . Buscador de texto ACCESORIO (visible en "Todas") para
 *        ubicar algo puntual sin mirar la estantería.
 *  - PULSAR una fila la EXPANDE (acordeón) con el DETALLE del
 *    producto y las ACCIONES: stepper de cantidad (unidades paso 1 /
 *    granel paso 0,25 kg) + botón "Agregar a la canasta" + acceso a
 *    "Descartar por pérdida". Una fila abierta a la vez.
 *  - CANASTA conservada al navegar (DEC-010/ref) y confirmación total
 *    por TANDA abajo.
 *
 * Responsabilidad:
 *  - TANDA: canasta + confirmación total (DEC-010).
 *  - GRANEL: stepper de kg (paso 0.25, DEC-009); se agregan los kg elegidos.
 *  - Unidades: stepper de cantidad (paso 1).
 *  - Al confirmar: persiste venta[] + descuenta stock + encola sync (cadena
 *    serial, contra-raza) + emite "venta.registrada" por ítem.
 *
 * Entradas: producto[], stock[] · Salidas: venta[], stock[]
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_ventas';
  var core = null;

  var DIAS_HISTORIAL = 14;          // [DEC-ROT-17] ventana de velocidad para el sector en
                                    // la fila de Vender. MISMO valor que usa mod_abc y
                                    // el default de core.avisoStock: si divergieran, la
                                    // misma venta daría dos cifras por semana distintas.
  var rotacionActiva = 'todo';      // filtro ABC ('todo'|'A'|'B'|'C')
  var categoriaActiva = 'Todas';    // chip de categoría ('Todas' si ninguna)
  var busqueda = '';                // texto del buscador accesorio
  var abierto = null;               // id del producto expandido (uno a la vez)
  var tanda = [];                   // CANASTA: [{prodId,qty,nombre,precio,unidad}]
  var idTanda = 0;                  // contador interno para la canasta
  var cantidadDelUltimo = 0;        // unidades del ÚLTIMO producto escaneado en la
                                    // canasta (el escáner muestra «×2»): 0 = sin dato
  var ventaSemPordId = {};          // unidad/kg vendidas x producto en utl. 7d (fila + panel)
  var sectorPorId = {};             // [DEC-ROT-17] resultado de core.rotacion.sector por
                                    // producto: velocidad REAL (motor único, DEC-ROT-09)
                                    // traducida a sector. Se puebla en productosVisibles()
                                    // junto con los demás datos de la lista — la fila y la
                                    // ficha leen de acá y no vuelven a consultar el store.
  var _ventasCache = [];            // [DEC-ROT-17] últimas ventas leídas del store, para
                                    // resolver el sector de un producto que no esté en la
                                    // lista filtrada sin volver a golpear la base local.

  function entradas() { return ['producto', 'stock', 'venta']; }
  function salidas() { return ['venta', 'stock']; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  // P2#2 (DEC-039): aviso propio de la app (core.aviso) en vez del nativo alert.
  function avisar(mensaje, detalle) {
    if (core && typeof core.aviso === 'function') {
      core.aviso({ titulo: 'Aviso', mensaje: mensaje, detalle: detalle || undefined });
      return;
    }
    if (typeof alert === 'function') alert(mensaje);
  }

  /* ==========================================================================
   * ESCÁNER DE CÓDIGO DE BARRAS (DEC-C4-05)
   *
   * El pedido del Dueño: "hacerlo rápido" al vender. Pero el respaldo manual
   * NUNCA se quita: si no hay cámara, no hay permiso o el navegador no sabe
   * leer códigos, se escribe el número a mano. La app jamás se queda sin salida.
   *
   * NOTA DE ORDEN: `escanerCatalogo` y `cargarCatalogoEscaner` se declaran ANTES
   * de `abrirEscaner` a propósito. Con `var`, la declaración se eleva pero el
   * valor NO: si el escáner se abriera antes de la asignación, vería `undefined`
   * y no encontraría NINGÚN producto (el bug clásico del hoisting).
   * ========================================================================== */

  /** Catálogo que ve el escáner (espejo del store al abrirlo). */
  var escanerCatalogo = [];

  /** Refresca el catálogo del escáner desde el store (fuente real, no cache viejo). */
  function cargarCatalogoEscaner() {
    if (!core || !core.store) return Promise.resolve([]);
    return core.store.all('producto').then(function (prods) {
      escanerCatalogo = prods || [];
      // [DEC-ROT-17 · T3] El sector de la ficha del acordeón sale de `sectorPorId`,
      // que se puebla en productosVisibles(). Pero el ESCÁNER abre fichas de
      // productos que pueden NO estar en la lista filtrada (buscó por código y la
      // lista sigue mostrando otra categoría). Si el mapa quedó viejo o vacío, el
      // respaldo de `_sectorDe` leería `_ventasCache` en RAM, también viejo.
      // Acá, que ya se está leyendo el catálogo del store, se refresca el dato de
      // ventas para que la ficha muestre el MISMO número que la pantalla Rotación.
      core.store.all('venta').then(function (vs) {
        _ventasCache = vs || [];
      }).catch(function () {});
      return escanerCatalogo;
    }).catch(function () {
      escanerCatalogo = [];
      return escanerCatalogo;
    });
  }

  /* ===================== ESCÁNER (DEC-C4-05 · DEC-C7-02) =====================
   * ANTES: este módulo tenía su PROPIA copia del overlay (~120 líneas) y el
   * `core/escaner_ui.js` tenía otra. Dos implementaciones del mismo componente
   * que iban a divergir en cuanto una cambiara — y de hecho pasó (DEC-C6-01
   * centralizó el componente, pero Vender siguió con su copia).
   *
   * AHORA: Vender CONSUME el componente central (DEC-007: los módulos usan el
   * core, no lo copian). Lo que este módulo aporta son SUS decisiones de
   * venta, que es lo que le corresponde:
   *   alAgregar → agrega a la canasta y devuelve el estado de la tanda
   *   leerTanda → cuántos ítems y cuánto hay en la canasta
   *   alCobrar  → abre el cobro (el mismo «Cobrar» de siempre)
   *
   * [DEC-C7-02] La diferencia de FONDO con lo anterior: escanear ya no cierra
   * la cámara ni obliga a ir a buscar el botón en el acordeón. Se apunta, se
   * confirma en el momento, y se sigue con el próximo producto.
   * ========================================================================= */
  function abrirEscaner() {
    if (!core || !core.escaner_ui || typeof core.escaner_ui.abrir !== 'function') {
      // [DEC-007] Degradación: sin el componente central, el buscador sigue
      // siendo el camino (y NUNCA se quita). Se dice, no se rompe.
      avisar('El lector de códigos no está disponible. Escribe el código en el buscador.');
      return;
    }

    // El catálogo se carga ANTES de abrir: el escáner debe poder resolver el
    // código ya desde el primer frame.
    cargarCatalogoEscaner().then(function (prods) {
      core.escaner_ui.abrir({
        titulo: 'Escanear y cobrar',
        contexto: 'vender',
        catalogo: prods || [],
        // [DEC-FS-12] Traza visible: en Vender queremos VER qué lee el detector
        // cuando un producto «no está en el catálogo», que es el reporte abierto.
        traza: true,
        // [DEC-C7-02] Cada lectura vuelve acá: se agrega a la canasta y se
        // responde con el estado de la tanda para que el overlay lo muestre.
        // Devuelve PROMESA: agregarATanda lee el producto del store, y el
        // overlay espera la respuesta para saber cuántos van de ese producto
        // (el «×2») en vez de suponerlo. Si el overlay no esperara, mostraría
        // un contador viejo justo en el dato que el Dueño mira para confirmar.
        alAgregar: function (r) {
          if (!(r.estado === 'encontrado' && r.productoId)) {
            return Promise.resolve(estadoParaEscaner());
          }
          sintetizarUltimaLectura(r.codigo);
          return agregarATanda(r.productoId, 1).then(function (res) {
            cantidadDelUltimo = (res && res.qty) || 0;
            return estadoParaEscaner();
          });
        },
        leerTanda: estadoParaEscaner,
        // [DEC-C7-04] «Cobrar» desde el escáner: la cámara ya se apagó, así que
        // el cobro (y su vuelto) es el MISMO camino de siempre. No hay copia.
        alCobrar: abrirPagoTanda,
        // [DEC-C7-05] Un código desconocido se puede guardar en un producto sin
        // dejarlo anotado en un papel: el escáner conserva el código y ofrece el
        // botón «Agregarlo a un producto».
        // ⚠ El salto DIRECTO al alta con el código ya puesto NO se hace todavía:
        // `navegarModulo(secc, modulo)` no transporta datos y `mod_carga` no
        // expone una entrada que reciba un código. Inventar ese enchufe sin
        // especificarlo sería adivinar. Hoy se lleva al Dueño AL formulario
        // (sin teclear nada) y el código queda a la vista en la tarjeta para
        // copiarlo. Queda como pieza pendiente, no como promesa falsa.
        alAsignar: function () {
          var navM = global.FlujoStock && global.FlujoStock.navegarModulo;
          if (typeof navM === 'function') {
            navM('productos', 'carga');
            avisar('Toca «Agregar producto» y pega ahí el código que leíste.');
            return;
          }
          avisar('Para guardarlo: Productos → Cargar → Agregar producto, y escribe el código.');
        }
      });
    });
  }

  /** Estado de la canasta para el pie del escáner (items + total cobrable). */
  function estadoParaEscaner() {
    return { items: tanda.length, total: totalTanda(), cantidadDelUltimo: cantidadDelUltimo };
  }

  /** Deja el código leído en el buscador de Vender (contexto de la venta). */
  function sintetizarUltimaLectura(codigo) {
    busqueda = codigo;
    var inp = document.getElementById('ventas-busca');
    if (inp) inp.value = codigo;
  }

  /** Lee un código tecleado a mano (mismo camino que el leído por cámara). */
  function productosVisibles() {
    var store = core.store;
    var L = core.lista;
    return Promise.all([store.all('producto'), store.all('stock'), store.all('venta')])
      .then(function (r) {
        var productos = r[0], stocks = r[1], ventas = r[2];
        _ventasCache = ventas;      // [DEC-ROT-17] para la ficha del escáner
        var stockPorId = {};
        stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });
        // venta aprox por semana: regla centralizada core.lista.ventaSemanalPorId (fuente
        // única con Catálogo). Guardamos el mapa para que abrirDetalle (panel) lo consulte.
        ventaSemPordId = L.ventaSemanalPorId(ventas, core.tokens.ahora());
        // [DEC-ROT-17 · T3] SECTOR DE ROTACIÓN por producto. La velocidad la calcula
        // UNA SOLA VEZ el motor único (core.avisoStock.velocidad, DEC-ROT-09) y
        // `core.rotacion.sector` solo la traduce — acá NO se recalcula velocidad
        // (hacerlo crearía el cuarto motor del proyecto, justo lo que DEC-ROT-01
        // prohíbe). Es EXACTAMENTE el patrón de mod_abc, para que Vender y la
        // pantalla Rotación no puedan mostrar números distintos.
        sectorPorId = {};
        if (core.rotacion && core.avisoStock && typeof core.avisoStock.velocidad === 'function') {
          var ahoraTs = core.tokens.ahora();
          var mv = core.avisoStock.velocidad({
            ventas: ventas, ahora: ahoraTs, diasHistorial: DIAS_HISTORIAL,
            diasSilencio: core.rotacion.DIAS_SILENCIO
          });
          productos.forEach(function (p) {
            sectorPorId[p.id] = core.rotacion.sector({
              velDia: (mv.unidadesPorId[p.id] || 0) / mv.diasObservados,
              stock: stockPorId[p.id] || 0,
              ahoraTs: ahoraTs,
              ultimaVentaTs: mv.ultimaVentaPorId[p.id] != null ? mv.ultimaVentaPorId[p.id] : null,
              velDiaAntesSilencio: mv.velAntesPorId[p.id]
            });
          });
        }
        var conStock = productos.map(function (p) {
          return Object.assign({}, p, { stock: stockPorId[p.id] || 0, ventaSem: ventaSemPordId[p.id] || 0 });
        });
        var conjunto = conStock;
        // REDISEÑO v1: si mod_abc nunca corrió, `abc` viene null y el semáforo
        // de Vender quedaría sin color. Se resuelve en memoria con su misma regla.
        if (rotacionActiva === 'todo') conjunto = asegurarAbc(conjunto);
        if (rotacionActiva !== 'todo') {
          conjunto = conjunto.filter(function (p) { return p.abc === rotacionActiva; });
        }
        conjunto = L.seleccionar(conjunto, categoriaActiva);
        conjunto = L.ordenar(conjunto);
        // DEC-C4-04 (2026-09-23): el buscador aporta SIEMPRE, también dentro de
        // un estante. Antes solo filtraba en "Todas": si el Dueño estaba parado
        // en "Bebidas" y escribía "coca", NO PASABA NADA — un defecto real, justo
        // cuando tiene el envase en la mano y el cliente delante. Al vaciar el
        // buscador vuelve el estante completo (core.busqueda devuelve todo).
        if (busqueda) {
          conjunto = L.buscar(conjunto, busqueda);
        }
        return conjunto;
      });
  }

  function activar() {
    return '' +
      '<h2 class="sec">Venta en vivo</h2>' +
      // Filtro 1: ROTACIÓN ABC (con contadores). Fichas compactas de color.
      '<div class="abc" id="ventas-rotacion">' +
        '<div class="card blk' + (rotacionActiva === 'todo' ? ' on' : '') + '" data-r="todo" style="border-left:4px solid var(--line)"><span class="sw" style="background:var(--line)"></span>Todo<br>·</div>' +
        '<div class="card blk' + (rotacionActiva === 'A' ? ' on' : '') + '" data-r="A" style="border-left:4px solid var(--danger)"><span class="sw" style="background:var(--danger)"></span>Alto<br>·</div>' +
        '<div class="card blk' + (rotacionActiva === 'B' ? ' on' : '') + '" data-r="B" style="border-left:4px solid var(--warn)"><span class="sw" style="background:var(--warn)"></span>Medio<br>·</div>' +
        '<div class="card blk' + (rotacionActiva === 'C' ? ' on' : '') + '" data-r="C" style="border-left:4px solid var(--brand-deep)"><span class="sw" style="background:var(--brand-deep)"></span>Bajo<br>·</div>' +
      '</div>' +
      // Filtro 2: CATEGORÍA (chips de la estantería)
      '<div id="ventas-cat-chips"></div>' +
      // Buscador + ESCÁNER (DEC-C4-05): buscar como siempre, o apuntar la cámara
      '<div class="busc" id="ventas-busc-wrap">' +
        '<input id="ventas-busca" type="text" placeholder="Buscar producto o código…" autocomplete="off" spellcheck="false">' +
        '<button class="busc-scan" id="ventas-escanear" type="button" aria-label="Escanear código de barras">' +
          '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' +
            '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" ' +
              'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
            '<path d="M7 8v8M10 8v8M13 8v8M16 8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
          '</svg>' +
        '</button>' +
      '</div>' +
      // [DEC-C7-01] Botón VISIBLE de permiso de cámara: en varios celulares el
      // aviso de permisos no aparece nunca, así que el control queda a la vista
      // y muestra el ESTADO REAL ('Permitir' / 'Bloqueada' / 'necesita https').
      '<div id="ventas-permiso-cam" class="permiso-cam-wrap"></div>' +
      '<div id="ventas-sec" class="est-sec"></div>' +
      '<div id="ventas-lista"><p class="vacio">Cargando productos…</p></div>' +
      '<div id="ventas-canasta" class="canasta vacia"></div>';
  }

  function despuesMontar() {
    pintarConteos();      // contadores de rotación + chips de categoría + estilos activos
    enlazarFiltros();
    pintarLista();
    pintarCanasta();

    // búsqueda (accesoria, en vivo — ahora multi-campo: nombre/alias/código)
    var busca = document.getElementById('ventas-busca');
    if (busca) busca.addEventListener('input', function () { busqueda = busca.value; pintarLista(); });

    // DEC-C4-05: abrir el ESCÁNER de cámara (o su respaldo manual)
    var bScan = document.getElementById('ventas-escanear');
    if (bScan && !bScan._vinculado) {
      bScan._vinculado = true;
      bScan.addEventListener('click', function () { abrirEscaner(); });
    }

    // [DEC-C7-01] Botón de PERMISO de cámara. Solo se muestra si el navegador
    // tiene el escáner disponible y aún NO está concedido: cuando ya está
    // permitida no hay nada que pedir, y un botón que no hace nada estorba.
    montarBotonPermiso();
  }

  function montarBotonPermiso() {
    var host = document.getElementById('ventas-permiso-cam');
    if (!host || host._montado) return;
    var PC = core.permiso_camara;
    if (!PC || typeof PC.boton !== 'function') return;

    PC.consultar().then(function (info) {
      // 'granted' → no se muestra (no hay nada que pedir).
      if (info.estado === 'granted') return;
      // Sin escáner en el navegador el permiso no cambia nada: no se promete.
      var EN = core.escaner;
      if (EN && typeof EN.soportado === 'function') {
        try { if (!EN.soportado()) return; } catch (e) {}
      }
      var b = PC.boton({ onCambio: function (st) {
        // Si el usuario lo habilita, el botón desaparece de la vista.
        if (st.estado === 'granted') host.innerHTML = '';
      } });
      host._montado = true;
      host.innerHTML = '';
      host.appendChild(b);
    });
  }

  /** Lee un código tecleado a mano (mismo camino que el leído por cámara). */
  function buscarCodigoTecleado(codigo) {
    var IDm = core.identificacion;
    var B = core.busqueda;
    if (B && B.pareceCodigo && B.pareceCodigo(codigo)) {
      busqueda = codigo;
      var inp = document.getElementById('ventas-busca');
      if (inp) inp.value = codigo;
      pintarLista();
      return true;
    }
    return false;
  }

  /* ---------- pinta contadores de rotación + chips de categoría ---------- */
  function pintarConteos() {
    if (!core) return;
    var store = core.store;
    var L = core.lista;
    store.all('producto').then(function (todos) {
      var c = { A: 0, B: 0, C: 0 };
      todos.forEach(function (p) { c[p.abc] = (c[p.abc] || 0) + 1; });
      [
        ['todo', 'Todo', todos.length, 'var(--line)'],
        ['A', 'Alto', c.A, 'var(--danger)'],
        ['B', 'Medio', c.B, 'var(--warn)'],
        ['C', 'Bajo', c.C, 'var(--brand-deep)']
      ].forEach(function (d) {
        var blk = document.querySelector('#ventas-rotacion [data-r="' + d[0] + '"]');
        if (blk) blk.innerHTML =
          '<span class="sw" style="background:' + d[3] + '"></span>' + d[1] +
          '<br>' + d[2];
      });

      // chips de categoría presentes (reflejo de la estantería del local)
      var chipsEl = document.getElementById('ventas-cat-chips');
      if (chipsEl) {
        chipsEl.innerHTML = L.chips(L.categorias(todos), categoriaActiva);
        Array.prototype.forEach.call(chipsEl.querySelectorAll('.cat-chip'), function (chip) {
          // evita re-vincular varias veces el mismo nodo al repintar
          if (chip._vinculado) return;
          chip._vinculado = true;
          chip.addEventListener('click', function () {
            categoriaActiva = chip.dataset.cat;
            abierto = null;
            pintarConteos();
            pintarLista();
          });
        });
        // DEC-C4-04 (2026-09-23): el buscador queda VISIBLE también dentro de un
        // estante (antes se ocultaba con display:none cuando había categoría
        // elegida, justificándolo con "dentro de un estante se filtra ya" — eso
        // dejaba al Dueño sin poder buscar justo cuando más lo necesita).
        var bW = document.getElementById('ventas-busc-wrap');
        if (bW) bW.style.display = '';
      }
    });
  }

  /* ---------- enlaza las fichas de rotación (ABC) ---------- */
  function enlazarFiltros() {
    var rot = document.getElementById('ventas-rotacion');
    if (!rot) return;
    Array.prototype.forEach.call(rot.children, function (blk) {
      if (blk._vinculado) return;
      blk._vinculado = true;
      blk.addEventListener('click', function () {
        rotacionActiva = blk.dataset.r || 'todo';
        abierto = null;
        pintarConteos();
        pintarLista();
      });
    });
  }

  /* ---------- fila compacta + acordeón (Estantería). El contenido del
     acordeón (detalle + acciones de venta) se inyecta al expandir. ---------- */
  function filaCompleta(p, stock) {
    var sub = 'stock ' + (p.unidad === 'granel_kg' ? stock + ' kg' : stock + ' un');
    // venta aprox por semana en la fila (visión fácil en Vender) — texto centralizado.
    var etq = core.lista.etiquetaVentaSem(p);
    if (etq) sub += ' · ' + etq;
    // [DEC-ROT-17 · T3] Línea de SECTOR de rotación bajo el stock: el lenguaje
    // explícito aprobado por el Dueño llega a la pantalla que más se usa.
    // `core.lista.fila` ignora `sector` si no viene o si es 'sin_dato'.
    return core.lista.fila(p, { stock: stock, sub: sub, sector: sectorPorId[p.id] || null });
  }

  /**
   * [DEC-ROT-17] Sector de un producto para la ficha (acordeón).
   *
   * Reutiliza el mapa que ya pobló `productosVisibles()`; si el producto no
   * estuviera ahí (p. ej. el escáner abrió la ficha de algo fuera de la lista
   * filtrada), se calcula del dato MÁS RECIENTE del store —velocidad por el
   * motor único— en vez de devolver un sector viejo de RAM. Si no se puede
   * (core.rotacion ausente), devuelve null y la ficha se pinta sin esa línea:
   * el sector es ADITIVO, nunca una pieza que rompa la pantalla (DEC-007).
   */
  function _sectorDe(pid, stock) {
    if (!core.rotacion) return null;
    if (sectorPorId[pid]) return sectorPorId[pid];
    try {
      var ahoraTs = core.tokens.ahora();
      var mv = core.avisoStock.velocidad({
        ventas: _ventasCache || [], ahora: ahoraTs, diasHistorial: DIAS_HISTORIAL,
        diasSilencio: core.rotacion.DIAS_SILENCIO
      });
      var r = core.rotacion.sector({
        velDia: (mv.unidadesPorId[pid] || 0) / mv.diasObservados,
        stock: Number(stock) || 0,
        ahoraTs: ahoraTs,
        ultimaVentaTs: mv.ultimaVentaPorId[pid] != null ? mv.ultimaVentaPorId[pid] : null,
        velDiaAntesSilencio: mv.velAntesPorId[pid]
      });
      sectorPorId[pid] = r;
      return r;
    } catch (e) { return null; }
  }

  function pintarLista() {
    var lista = document.getElementById('ventas-lista');
    var sec = document.getElementById('ventas-sec');
    if (!lista) return;
    productosVisibles().then(function (productos) {
      if (sec) {
        var etiquetas = [];
        if (rotacionActiva !== 'todo') etiquetas.push({ A: 'Alto', B: 'Medio', C: 'Bajo' }[rotacionActiva]);
        if (categoriaActiva !== 'Todas') etiquetas.push(categoriaActiva);
        else if (busqueda) etiquetas.push('«' + busqueda + '»');
        sec.innerHTML = etiquetas.length
          ? 'Vendiendo · <b>' + etiquetas.join('</b> · <b>') + '</b>'
          : 'Todos los productos de tu local';
      }

      if (!productos.length) {
        lista.innerHTML = '<p class="vacio">Sin productos aquí. Ve a "Productos → Carga".</p>';
        return;
      }
      // REDISEÑO v1 (2026-12-04): separar ALTO / MEDIO / BAJO con color y
      // cabecera de grupo. Antes cada fila traía su tinte pero no se veía
      // cuántos productos había en cada nivel. La rotación ya vive en `p.abc`
      // (la llena `productosVisibles()` desde core.rotacion); acá solo se agrupa.
      // Cuando hay un filtro activo (A/B/C específico), el grupo es uno solo.
      lista.innerHTML = agruparPorRotacion(productos);
      enlazarAcordeones(lista);
    });
  }

  /** Nombre legible de cada nivel de rotación ABC (mismo lenguaje que mod_abc). */
  var ROT_ETQ = { A: 'Rotación alta', B: 'Rotación media', C: 'Rotación baja' };

  /**
   * Agrupa las filas por nivel de rotación y les pone cabecera con color.
   * Orden: A (alto) → B (medio) → C (bajo) → sin dato (al final, sin cabecera).
   * Si un producto no tiene `abc` no se inventa un nivel: va aparte.
   * @param {Array} productos
   * @returns {string} HTML
   */
  function agruparPorRotacion(productos) {
    var orden = ['A', 'B', 'C'];
    var html = '';

    orden.forEach(function (nivel) {
      var grupo = productos.filter(function (p) { return p.abc === nivel; });
      if (!grupo.length) return;
      html +=
        '<div class="rot-grupo">' +
          '<div class="rot-hd ' + nivel.toLowerCase() + '">' +
            '<span class="dot" aria-hidden="true"></span>' +
            ROT_ETQ[nivel] +
            '<span class="n">' + grupo.length + '</span>' +
          '</div>' +
          grupo.map(function (p) { return filaCompleta(p, p.stock); }).join('') +
        '</div>';
    });

    // Sin nivel asignado: se listan tal cual, sin cabecera inventada.
    var sin = productos.filter(function (p) { return orden.indexOf(p.abc) === -1; });
    if (sin.length) {
      html += '<div class="rot-grupo">' +
        sin.map(function (p) { return filaCompleta(p, p.stock); }).join('') +
      '</div>';
    }

    return html;
  }

  /**
   * Asigna `abc` a productos que aún no lo tienen, EN MEMORIA (no escribe en el
   * store: eso es competencia de mod_abc, que es la fuente de verdad).
   *
   * POR QUÉ EXISTE (defecto detectado 2026-12-04 al implementar el semáforo):
   * `p.abc` lo calcula `mod_abc` por Pareto y lo PERSISTE. En un almacén recién
   * cargado nadie abrió "Rotación", así que TODOS los productos tienen abc=null
   * y la lista de Vender salía sin ningún color. El semáforo no se veía.
   *
   * Se usa la MISMA regla Pareto de mod_abc (70% / 90% del $ vendido) para que
   * Vender y la pantalla Rotación no puedan mostrar niveles distintos; y como
   * solo se calcula cuando el producto NO tiene letra, si mod_abc ya la puso se
   * respeta tal cual. Sin ventas todavía no se inventa un nivel: se deriva de la
   * venta semanal estimada, y si tampoco hay dato, el producto va a 'C' igual
   * que hace mod_abc con los que no vendieron.
   *
   * @param {Array} productos  productos con `ventaSem`
   * @returns {Array} los mismos productos con `abc` resuelto
   */
  function asegurarAbc(productos) {
    var faltan = productos.some(function (p) { return !p.abc; });
    if (!faltan) return productos;    // mod_abc ya los clasificó: se respeta

    // $ estimado por producto en una semana (no hay histórico de $ por venta acá)
    var valor = {};
    var total = 0;
    productos.forEach(function (p) {
      var v = (Number(p.ventaSem) || 0) * (Number(p.precio) || 0);
      valor[p.id] = v;
      total += v;
    });

    var umbralA = total * 0.70;
    var umbralB = total * 0.90;
    var ranking = productos.slice().sort(function (a, b) {
      return (valor[b.id] || 0) - (valor[a.id] || 0);
    });

    var acumulado = 0;
    var letraPorId = {};
    ranking.forEach(function (p) {
      var v = valor[p.id] || 0;
      if (v <= 0) { letraPorId[p.id] = 'C'; return; }
      acumulado += v;
      if (acumulado <= umbralA) letraPorId[p.id] = 'A';
      else if (acumulado <= umbralB) letraPorId[p.id] = 'B';
      else letraPorId[p.id] = 'C';
    });

    return productos.map(function (p) {
      if (p.abc) return p;    // respeta lo que ya decidió mod_abc
      return Object.assign({}, p, { abc: letraPorId[p.id] || 'C' });
    });
  }

  /* ---------- toque de fila: expande/colapsa su acordeón (uno a la vez) ---------- */
  function enlazarAcordeones(cont) {
    Array.prototype.forEach.call(cont.querySelectorAll('.prod-fila[data-abre]'), function (fila) {
      if (fila._vinculado) return;
      fila._vinculado = true;
      fila.addEventListener('click', function () {
        var pid = fila.dataset.abre;
        var caja = cont.querySelector('[data-acordeon="' + pid + '"]');
        if (!caja) return;

        if (abierto && abierto !== pid) {
          var previo = cont.querySelector('[data-acordeon="' + abierto + '"]');
          var prevFila = cont.querySelector('.prod-fila[data-id="' + abierto + '"]');
          if (previo) { previo.classList.remove('abierto'); limpiarCaja(previo); }
          if (prevFila) prevFila.classList.remove('open');
        }

        if (abierto === pid) {
          caja.classList.remove('abierto'); limpiarCaja(caja);
          fila.classList.remove('open');
          abierto = null;
        } else {
          abrirDetalle(pid, caja);
          caja.classList.add('abierto');
          fila.classList.add('open');
          abierto = pid;
          try { fila.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
        }
      });
    });
  }

  function limpiarCaja(caja) {
    var inner = caja.querySelector('.prod-acordeon-caja');
    if (inner) inner.innerHTML = '';
  }

  /* ---------- rellena el acordeón con detalle + acciones de venta ---------- */
  function abrirDetalle(pid, caja) {
    var store = core.store;
    Promise.all([store.get('producto', pid), store.get('stock', pid)]).then(function (rr) {
      var p = rr[0], s = rr[1];
      if (!p) return;
      var inner = caja.querySelector('.prod-acordeon-caja');
      if (!inner) return;
      var stock = s ? (Number(s.qty) || 0) : 0;
      var granel = p.unidad === 'granel_kg';
      var paso = granel ? 0.25 : 1;
      var sufijo = granel ? 'kg' : 'un';
      var idCant = 'ventas-cantidad-' + pid;
      var idValor = 'ventas-valor-' + pid;
      var idAgregar = 'ventas-agregar-' + pid;
      var idMermar = 'ventas-mermar-' + pid;

      // GRANEL REALISTA (2026-09-08): el granel se VENDE por peso de balanza tecleado.
      // Por eso, en lugar del stepper de 0,25 fijo (porciones irreales), el granel ofrece
      // un campo "Pesar kg" que abre el teclado para escribir el peso exacto del cliente.
      // Los productos de UNIDAD (unidad==1) conservan el stepper de cantidad normal.
      var controlVenta = granel
        ? '<span>Peso</span>' +
          '<button class="btn go" id="' + idAgregar + '">Pesar kg</button>'
        : '<span>Vender</span>' +
          '<span class="acc-cantidad" id="' + idCant + '">' +
            '<button class="stepp" data-rateo="-">−</button>' +
            '<b id="' + idValor + '">1</b>' +
            '<button class="stepp" data-rateo="+">+</button>' +
          '</span>';

      // venta aprox por semana en el PANEL expandido (visión fácil): línea chica del
      // detalle solo si el producto vendió algo en los 7 días. Fuente centralizada.
      var etqVenta = core.lista.etiquetaVentaSem(p, ventaSemPordId[pid] || 0);
      var filaVenta = etqVenta
        ? '<span>Venta/sem</span><span style="color:var(--ink-soft)">' + etqVenta + '</span>'
        : '';

      // [DEC-ROT-17, T3] SECTOR DE ROTACIÓN en la ficha del producto (el panel
      // que se abre al tocar la fila). Es donde el almacenero mira el producto
      // de a uno y decide cuánto llevar, así que es el lugar del lenguaje
      // explícito. Solo se agrega si el producto TIENE sector: un producto sin
      // ventas no recibe un tramo inventado (DEC-ROT-06).
      var rSec = _sectorDe(pid, stock);
      var filaSector = rSec
        ? '<span>Rotación</span><span><b>' + rSec.etiqueta + '</b> · ' +
            core.rotacion.cantidadLegible(core.rotacion.unidadesSemanaMostrar(rSec)) +
            ' por semana. <span style="color:var(--ink-soft)">' + rSec.texto + '</span>' +
            (rSec.dejoDeVenderse && rSec.diasSinVender != null
              ? ' <span style="color:var(--warn);font-weight:700">· hace ' + rSec.diasSinVender +
                ' días sin vender' + (rSec.sector === 'alta' ? ': revisa por qué' : '') + '</span>'
              : '') +
          '</span>'
        : '';

      inner.innerHTML =
        '<div class="acc-grid">' +
          '<span>Precio</span><span>' + core.tokens.fmtCLP(p.precio || 0) + (granel ? ' /kg' : ' c/u') + '</span>' +
          '<span>Stock</span><span>' + (granel ? stock + ' kg' : stock + ' un') + '</span>' +
          filaVenta +
          filaSector +
          controlVenta +
        '</div>' +
        '<div class="acc-acciones">' +
          '<button class="btn" id="' + idMermar + '">Descartar (pérdida)</button>' +
          (granel ? '' : '<button class="cta" id="' + idAgregar + '">Agregar a la canasta</button>') +
        '</div>';

      // estado de cantidad en el nodo (arranca en 1) — solo productos de unidad
      var valorEl = granel ? null : document.getElementById(idValor);
      if (valorEl) {
        valorEl.dataset.valorNum = '1';
        valorEl.dataset.unidad = sufijo;
        valorEl.dataset.paso = String(paso);
      }

      // stepper: − / + (unidades paso 1 · granel paso 0,25)
      var steppers = inner.querySelectorAll('[data-rateo]');
      Array.prototype.forEach.call(steppers, function (s) {
        s.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var act = Number(valorEl ? valorEl.dataset.valorNum : 1) || 1;
          var pasoN = Number(valorEl.dataset.paso || String(paso));
          var nuevo = s.dataset.rateo === '+'
            ? act + pasoN
            : Math.max(pasoN, +(act - pasoN).toFixed(2));
          nuevo = Math.round(nuevo * 100) / 100;
          if (valorEl) {
            valorEl.dataset.valorNum = String(nuevo);
            valorEl.textContent = String(nuevo).replace('.', ',');
          }
        });
      });

      // acceso a pérdida (DEC-008): abre el overlay de merma
      var mermarEl = document.getElementById(idMermar);
      if (mermarEl) mermarEl.addEventListener('click', function (ev) {
        ev.stopPropagation();
        abrirOverlayMerma(pid);
      });

      // agregar la cantidad/peso elegido a la canasta (DEC-010)
      // GRANEL REALISTA (2026-09-08): el granel se VENDE por peso de balanza tecleado
      // de forma exacta (abre el teclado con kg y decimales), NO por stepper de 0,25
      // fijo que no refleja el peso real que pidió el cliente. El total = kg × precio/kg.
      var agregarEl = document.getElementById(idAgregar);
      if (agregarEl) agregarEl.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (granel) {
          // Widget granel (core/peso): elegir GRAMOS o KILOS y ver en vivo el total a
          // cobrar (decena) mientras se teclea. Devuelve gramos exactos → kg.
          var pesoMod = core.peso;
          if (!pesoMod || !pesoMod.abrir) {
            core.cifra.abrir({
              titulo: p.nombre, valorInicial: 1, moneda: false, unidad: 'kg', decimales: true
            }).then(function (peso) {
              if (peso === null || peso === 0) return;
              agregarATanda(p.id, peso); // kg
            });
            return;
          }
          pesoMod.abrir({
            titulo: p.nombre,
            precioKg: Number(p.precio) || 0,
            valorInicialKg: 0, // el cliente indica el peso, se parte en 0
            unidadInicial: 'kg'
          }).then(function (r) {
            if (!r || r.g <= 0) return;
            agregarATanda(p.id, r.kg); // kg = g/1000 exacto
          });
          return;
        }
        var qty = Number(valorEl ? valorEl.dataset.valorNum : 1) || 1;
        agregarATanda(pid, qty);
      });
    });
  }

  /* ===================== CANASTA (DEC-010) ===================== */
  function agregarATanda(productoId, qty) {
    var store = core.store;
    // Normaliza el peso/cantidad. El granel se pesa en GRAMOS exactos, así que su
    // equivalente en kg admite hasta 3 decimales (333 g = 0,333 kg) para NO perder
    // gramos al sumar repetidos (0.1+0.2 float). Unidad (1) es entero. Nunca se
    // redondea el granel a 2 decimales (0,33) porque 3 g = pérdida en la balanza.
    qty = Math.round((Number(qty) || 0) * 1000) / 1000;
    if (qty <= 0) return Promise.resolve(null);
    // @returns {Promise<{qty:number}|null>} la cantidad que quedó de ESE producto
    // en la canasta (el escáner la usa para mostrar «×2» sin adivinar). Devuelve
    // PROMESA porque el producto se lee del store: quien la ignore no se rompe
    // (seguir sin await mantiene el comportamiento de antes).
    return store.get('producto', productoId).then(function (p) {
      if (!p) return null;
      var ya = tanda.find(function (t) { return t.productoId === p.id; });
      if (ya) {
        ya.qty += qty;
      } else {
        tanda.push({ id: 't' + (++idTanda), productoId: p.id, qty: qty, nombre: p.nombre, precio: p.precio, unidad: p.unidad });
      }
      pintarCanasta();
      return { productoId: p.id, qty: ya ? ya.qty : qty };
    });
  }

  /* ---------- monto cobrado de un ítem de la tanda (regla efectivo Chile) ----------
   * Regla (2026-09-08, decisión dueño): NO hay moneda de $5; la mínima es $10.
   * Por eso el GRANEL (peso × precio/kg suele dar decimales de $) se cobra a la
   * DECENA más cercana ($10) para poder cobrar en efectivo sin perder en el punto
   * medio (residuos ≥ $5 suben). Unidad (entero × precio entero) ya da $ sin
   * decimales; igual se normaliza a entero. Centralizado así para que la canasta,
   * el total y la venta persistida coincidan (una sola fuente).
   * @returns {number} CLP entero a cobrar por este ítem
   */
  function montoTandaItem(t) {
    var bruto = Number(t.precio) * Number(t.qty);
    if (t.unidad === 'granel_kg') return core.tokens.redondearDecenaCLP(bruto);
    return Math.round(bruto);
  }

  /* ---------- TOTAL de la tanda (DEC-049, 2026-09-13) ----------
   * El total de la venta se COBRA redondeado a la décima ($10, regla del
   * efectivo chileno: no hay moneda bajo $10). La suma de los montos por
   * ítem se re-redondea al múltiplo de $10 más cercano (0,5 sube), que es
   * lo que se le cobra al cliente y sobre lo que se calcula el VUELTO.
   * Fuente única: la usan la canasta (lo visible) y el cobro (lo cobrado),
   * para que nunca difieran. */
  function totalTanda() {
    var suma = tanda.reduce(function (a, t) { return a + montoTandaItem(t); }, 0);
    return core.tokens.redondearDecenaCLP(suma);
  }

  function pintarCanasta() {
    var caja = document.getElementById('ventas-canasta');
    if (!caja) return;
    // Vacía: oculta del todo (no deja una caja con borde a la vista).
    if (!tanda.length) { caja.innerHTML = ''; caja.classList.add('vacia'); return; }
    caja.classList.remove('vacia');

    var total = totalTanda();
    var items = tanda.map(function (t) {
      return '<div class="canasta-it">' +
        '<span>' + t.nombre + ' · ' + t.qty + (t.unidad === 'granel_kg' ? ' kg' : '') + '</span>' +
        '<span class="canasta-it-monto">' + core.tokens.fmtCLP(montoTandaItem(t)) + '</span>' +
        '<button class="canasta-quitar" data-quitar="' + t.id + '" title="Quitar">×</button>' +
      '</div>';
    }).join('');

    caja.innerHTML =
      '<div class="canasta-head"><b>Canasta</b><span>' + tanda.length + ' ítems</span></div>' +
      items +
      '<div class="canasta-total"><span>Total</span><b>' + core.tokens.fmtCLP(total) + '</b></div>' +
      '<button class="cta" id="btn-confirmar-tanda">Cobrar (' + core.tokens.fmtCLP(total) + ')</button>';

    Array.prototype.forEach.call(caja.querySelectorAll('[data-quitar]'), function (btn) {
      btn.addEventListener('click', function () {
        tanda = tanda.filter(function (t) { return t.id !== btn.dataset.quitar; });
        pintarCanasta();
      });
    });
    var confirmar = document.getElementById('btn-confirmar-tanda');
    if (confirmar) confirmar.addEventListener('click', abrirPagoTanda);
  }

  /* ===================== P A G O   Y   V U E L T O (CAJA-1.7) =====================
   * DEC-044/048/049. Al tocar "Cobrar" se abre el paso de PAGO: se elige el
   * medio y, en efectivo, cuánto entrega el cliente. La app calcula el
   * VUELTO y lo desglosa en billetes/monedas (para que el cajero sepa qué
   * devolver de un vistazo, como en el mesón). El vuelto NO se persiste
   * hasta confirmar: cancelar deja la canasta intacta (DEC-010).
   * El cálculo es PURO (core.caja); acá solo se dibuja. */
  var medioPago = 'efectivo';
  var recibidoEf = 0;

  /* ============ FIADO (DEC-FS-06/11/14, 2026-12-04) ============
   * Estado del cobro cuando el medio es 'fiado'. Vive acá, en el mismo lugar
   * que medioPago/recibidoEf: es estado TRANSITORIO de la UI, no del almacén.
   *
   * REGLA DEL DUEÑO: «la plata no debería de entrar a no ser que paguen mitad
   * o parcial». Por eso un fiado puede llevar `pagaAhora` > 0: el cliente deja
   * algo y el resto queda debiendo. `pagaAhora` es lo que ENTRA a la caja HOY;
   * `total − pagaAhora` es lo que queda como deuda.
   */
  var clienteFiado = null;   // {id, nombre} elegido o creado
  var pagaAhora = 0;         // lo que el cliente entrega en el acto (0 = todo fiado)

  function abrirPagoTanda() {
    if (!tanda.length) return;
    var total = totalTanda();
    var caja = core.caja;
    var t = core.tokens;

    /* Denominaciones rápidas (DEC-C3-05): el PAGO JUSTO + los billetes que la
     * gente REALMENTE entrega en el mesón. Antes se calculaban redondeando el
     * total al alza con múltiplos de 1000..20000, lo que NO ofrecía $500 ni
     * $10.000 explícitos y dejaba fuera el caso "paga con $500 / $1.000".
     * Ahora se muestran los billetes chilenos reales (500..20000) y el pago
     * justo siempre primero. Se filtra lo que no cubre el total. */
    var BILLETES = [500, 1000, 2000, 5000, 10000, 20000];
    var sugeridos = [total];
    BILLETES.forEach(function (b) {
      if (b > total && sugeridos.indexOf(b) === -1) sugeridos.push(b);
    });
    // si ningún billete cubre (total muy alto), se agrega el siguiente múltiplo de $10.000
    if (sugeridos.length === 1) {
      sugeridos.push(Math.ceil(total / 10000) * 10000);
    }
    sugeridos = sugeridos.slice(0, 7);

    var overlay = document.createElement('div');
    overlay.className = 'merma-modal';       // mismo overlay del proyecto (confirm.js)
    overlay.id = 'pago-overlay';

    /* BUG FIX (DEC-C3-03): `pintar()` reconstruía TODO el overlay en cada
     * tecla — incluido el <input> de "Recibido" — así que el campo se
     * recreaba, perdía el foco y BORRABA lo que se estaba escribiendo.
     * Ahora hay dos funciones separadas:
     *   - pintar()          → estructura completa (al abrir / cambiar medio)
     *   - actualizarVuelto()→ SOLO el resultado (vuelto / falta) y el botón
     * El <input> nunca se reemplaza mientras se escribe. */

    /** valor numérico recibido, desde el input o los atajos */
    function valorRecibido() { return recibidoEf; }

    /**
     * [DEC-C7-04] DETALLE de lo que se está cobrando: producto por producto, con
     * su cantidad y su monto. Es SOLO LECTURA a propósito: quitar un ítem se hace
     * en la canasta (Cancelar → quitar → Cobrar), para no tener DOS lugares donde
     * se edita la misma venta y que un descuadre pase desapercibido.
     * El desglose se deriva de la MISMA fuente que el total (`montoTandaItem`),
     * así que lo que se lista siempre suma lo que se cobra.
     */
    function htmlDetalleTanda() {
      if (!tanda.length) return '';
      var filas = tanda.map(function (x) {
        var u = (x.unidad === 'granel_kg') ? ' kg' : ' u.';
        return '<div class="pago-it">' +
            '<span class="pago-it-nom">' + x.nombre + '</span>' +
            '<span class="pago-it-cant">' + x.qty + u + '</span>' +
            '<span class="pago-it-mon">' + t.fmtCLP(montoTandaItem(x)) + '</span>' +
          '</div>';
      }).join('');
      return '<div class="pago-detalle">' +
          '<div class="pago-det-hd">' +
            '<span>Llevas</span>' +
            '<span>' + tanda.length + (tanda.length === 1 ? ' producto' : ' productos') + '</span>' +
          '</div>' + filas +
        '</div>';
    }

    /** recalcula y repinta SOLO el resultado (sin tocar el input) */
    function actualizarVuelto() {
      var v = caja.calcularVuelto(total, valorRecibido(), medioPago);
      var esEfectivo = medioPago === 'efectivo';

      // nodo del resultado (vuelto / falta / pago justo)
      var zVuelto = overlay.querySelector('#pago-vuelto');
      if (zVuelto) zVuelto.innerHTML = htmlVuelto(v, esEfectivo);

      // referencia formateada al lado del input (lo que escribiste, en CLP)
      var ref = overlay.querySelector('#pago-ref');
      if (ref) {
        var rec = valorRecibido();
        ref.textContent = rec > 0 ? t.fmtCLP(rec) : '';
      }

      // botón confirmar: se habilita solo si el pago es válido
      var okb = overlay.querySelector('#pago-confirmar');
      if (okb) okb.disabled = !v.valido;

      // marca el atajo activo según el monto actual
      Array.prototype.forEach.call(overlay.querySelectorAll('[data-monto]'), function (b) {
        b.classList.toggle('on', Number(b.dataset.monto) === valorRecibido());
      });
    }

    /**
     * BLOQUE DE FIADO: a quién se le fía y cuánto paga ahora.
     *
     * El Dueño eligió que se pueda dejar algo (mitad o parcial) y el resto
     * quede como deuda. Se escribe a mano en vez de usar `caja.calcularVuelto`
     * porque `core/caja.js` calcula VUELTO de un pago, y un fiado no es un
     * pago completo: es un pago PARCIAL con deuda. Meterlo ahí obligaría a
     * tocar el archivo del vuelto — que está sano y con 18 tests. El fiado
     * tiene su propia regla y su propio cálculo (más abajo, `resultadoFiado`).
     */
    function htmlBloqueFiado() {
      var t2 = core.tokens;
      var debe = Math.max(0, total - pagaAhora);

      return '<div class="pago-fiado" id="pago-fiado">' +
          '<div class="pago-fiado-hd">¿A quién se le fía?</div>' +
          '<input id="pago-fiado-cliente" class="pago-input" type="text" autocomplete="off" ' +
            'placeholder="Nombre del cliente" value="' +
            (clienteFiado ? String(clienteFiado.nombre).replace(/"/g, '&quot;') : '') + '">' +
          '<div class="pago-fiado-hd" style="margin-top:12px">¿Cuánto paga ahora?</div>' +
          '<div class="pago-sugeridos">' +
            [0, Math.round(total / 2), total].filter(function (x, i, a) { return a.indexOf(x) === i; }).map(function (s) {
              var et = s === 0 ? 'No paga nada' : (s === total ? 'Paga todo' : 'La mitad');
              return '<button class="pago-sug" data-paga="' + s + '" type="button">' + et + '</button>';
            }).join('') +
          '</div>' +
          '<div class="pago-recibido">' +
            '<label>Paga ahora</label>' +
            '<input id="pago-paga-input" class="pago-input" type="text" inputmode="numeric" ' +
              'autocomplete="off" value="' + (pagaAhora ? String(pagaAhora) : '') + '" placeholder="0">' +
            '<span class="pago-ref">' + (pagaAhora ? t2.fmtCLP(pagaAhora) : '') + '</span>' +
          '</div>' +
          '<div class="pago-fiado-resumen" id="pago-fiado-resumen">' +
            '<div class="pf-l"><span>Queda debiendo</span><b>' + t2.fmtCLP(debe) + '</b></div>' +
          '</div>' +
          (pagaAhora > total
            ? '<div class="pago-vuelto falta"><div class="pv-lbl">No puede pagar más que el total</div></div>'
            : '') +
        '</div>';
    }

    /**
     * Calcula el resultado de un fiado. PURO y testable (se expone en el módulo).
     *
     * QUÉ DEVUELVE Y POR QUÉ:
     *   `recibido` es la plata que ENTRA HOY (pagaAhora). El resto es DEUDA.
     *   Si paga todo, `montoFiado` es 0 y `formaPago` es 'contado' — no tiene
     *   sentido crear deuda de $0.
     *
     * DEC-FS-11: en fiado puro `recibido` es 0, NO null. Cero es un dato
     * (no entregó plata); null significa "no aplica" y acá SÍ aplica.
     *
     * @returns {{valido:boolean, motivo:string, recibido:number,
     *            montoFiado:number, formaPago:string, cliente:string}}
     */
    function resultadoFiado(tot, paga, cliente) {
      var res = {
        valido: false, motivo: '', recibido: 0,
        montoFiado: 0, formaPago: 'contado', cliente: ''
      };

      var t2 = Number(tot);
      if (!isFinite(t2) || t2 <= 0) { res.motivo = 'total inválido'; return res; }

      var nombre = (cliente === null || cliente === undefined) ? '' : String(cliente).trim();
      if (!nombre) { res.motivo = 'falta el nombre del cliente'; return res; }

      var p = Number(paga);
      if (!isFinite(p) || p < 0) { res.motivo = 'monto pagado inválido'; return res; }
      p = Math.round(p);

      if (p > t2) { res.motivo = 'no puede pagar más que el total'; return res; }

      var debe = t2 - p;
      res.valido = true;
      res.recibido = p;
      res.montoFiado = debe;
      res.cliente = nombre;
      // si paga todo, la venta es de contado: no se crea un fiado de $0
      res.formaPago = debe > 0 ? (p > 0 ? 'mixto' : 'fiado') : 'contado';
      return res;
    }

    /** HTML del bloque de resultado (vuelto grande con billetes, o "falta") */
    function htmlVuelto(v, esEfectivo) {
      if (esEfectivo && v.valido && v.vuelto > 0) {
        var des = caja.desgloseBilletes(v.vuelto);
        return '<div class="pago-vuelto">' +
            '<div class="pv-lbl">Vuelto</div>' +
            '<div class="pv-monto">' + t.fmtCLP(v.vuelto) + '</div>' +
            '<div class="pv-billetes">' + des.map(function (d) {
              return '<div class="pv-billete"><b>' + d.cantidad + '×</b><span>' + t.fmtCLP(d.valor) + '</span></div>';
            }).join('') + '</div>' +
          '</div>';
      }
      if (esEfectivo && v.valido) {
        return '<div class="pago-vuelto exacto"><div class="pv-lbl">Vuelto</div><div class="pv-monto">' + t.fmtCLP(0) + ' (pago justo)</div></div>';
      }
      if (esEfectivo) {
        return '<div class="pago-vuelto falta"><div class="pv-lbl">Falta</div><div class="pv-monto">' + t.fmtCLP(v.falta || total) + '</div></div>';
      }
      return '';
    }

    /**
     * Revalida el fiado SIN reconstruir el overlay.
     *
     * Mismo motivo que `actualizarVuelto` (DEC-C3-03): repintar en cada tecla
     * recrea los <input> y el cajero pierde el foco y lo escrito. Acá solo se
     * tocan el resumen de deuda y el botón de confirmar.
     */
    function actualizarFiado() {
      var t2 = core.tokens;
      var rf = resultadoFiado(total, pagaAhora, clienteFiado && clienteFiado.nombre);
      var debe = Math.max(0, total - (isFinite(pagaAhora) ? pagaAhora : 0));

      var z = overlay.querySelector('#pago-fiado-resumen');
      if (z) {
        z.innerHTML = '<div class="pf-l"><span>Queda debiendo</span><b' +
          (rf.motivo === 'no puede pagar más que el total' ? ' class="neg"' : '') + '>' +
          t2.fmtCLP(debe) + '</b></div>' +
          (rf.motivo ? '<div class="pf-l"><span class="neg">' + rf.motivo + '</span></div>' : '');
      }

      // atajos: marcar el activo
      Array.prototype.forEach.call(overlay.querySelectorAll('[data-paga]'), function (b) {
        b.classList.toggle('on', Number(b.dataset.paga) === pagaAhora);
      });

      var okb = overlay.querySelector('#pago-confirmar');
      if (okb) okb.disabled = !rf.valido;
    }

    function pintar() {
      var v = caja.calcularVuelto(total, valorRecibido(), medioPago);
      var esEfectivo = medioPago === 'efectivo';
      var esFiado = medioPago === 'fiado';
      var vueltoHtml = htmlVuelto(v, esEfectivo);

      overlay.innerHTML =
        '<div class="merma-modal-caja pago-card" role="dialog" aria-label="Cobrar venta">' +
          // [DEC-C7-04] DETALLE DE LA TANDA. El Dueño pidió «que salga el producto»:
          // al llegar al cobro, el último lugar donde veía QUÉ estaba cobrando era
          // la canasta de la pantalla de atrás. Acá queda a la vista, y si el
          // cliente pide «sácalo», la salida es Cancelar sin perder nada (DEC-010).
          htmlDetalleTanda() +
          '<div class="pago-total"><span>Total a cobrar</span><b>' + t.fmtCLP(total) + '</b></div>' +
          '<div class="pago-medios">' +
            [['efectivo', 'Efectivo'], ['transferencia', 'Transferencia'], ['tarjeta', 'Tarjeta'], ['fiado', 'Fiado']].map(function (m) {
              return '<button class="pago-medio' + (medioPago === m[0] ? ' on' : '') + '" data-medio="' + m[0] + '">' + m[1] + '</button>';
            }).join('') +
          '</div>' +
          (esFiado ? htmlBloqueFiado() : '') +
          (esEfectivo ?
            '<div class="pago-sugeridos">' +
              sugeridos.map(function (s) {
                return '<button class="pago-sug' + (recibidoEf === s ? ' on' : '') + '" data-monto="' + s + '" type="button">' + t.fmtCLP(s) + '</button>';
              }).join('') +
            '</div>' +
            '<div class="pago-recibido">' +
              '<label>Recibido</label>' +
              // DEC-C3-04: el input muestra DÍGITOS limpios (50000), no "$50.000":
              // formatear dentro de un input rompe el tipeo en móvil. El monto en
              // CLP se muestra al lado, en #pago-ref, actualizándose en vivo.
              '<input id="pago-input" class="pago-input" type="text" inputmode="numeric" ' +
                'autocomplete="off" value="' + (recibidoEf ? String(recibidoEf) : '') + '" placeholder="0">' +
              '<span class="pago-ref" id="pago-ref">' + (recibidoEf ? t.fmtCLP(recibidoEf) : '') + '</span>' +
            '</div>' : '') +
          '<div id="pago-vuelto">' + vueltoHtml + '</div>' +
          '<div class="pago-acciones">' +
            '<button class="btn" id="pago-cancelar" type="button">Cancelar</button>' +
            '<button class="btn go" id="pago-confirmar"' + (v.valido ? '' : ' disabled') + ' type="button">Confirmar venta</button>' +
          '</div>' +
        '</div>';

      // handlers
      Array.prototype.forEach.call(overlay.querySelectorAll('[data-medio]'), function (b) {
        b.addEventListener('click', function () {
          medioPago = b.dataset.medio;
          if (medioPago !== 'efectivo' && medioPago !== 'fiado') recibidoEf = total;   // electrónico: cubre exacto
          if (medioPago === 'fiado') recibidoEf = 0;   // el fiado NO cobra por el input de efectivo
          pintar();
        });
      });

      // ---------- FIADO (DEC-FS-14) ----------
      if (esFiado) {
        var inCli = overlay.querySelector('#pago-fiado-cliente');
        if (inCli) {
          inCli.addEventListener('input', function () {
            clienteFiado = inCli.value ? { nombre: inCli.value } : null;
            // solo se revalida el botón: repintar borraría el foco y lo escrito
            actualizarFiado();
          });
        }
        Array.prototype.forEach.call(overlay.querySelectorAll('[data-paga]'), function (b) {
          b.addEventListener('click', function () {
            pagaAhora = Number(b.dataset.paga) || 0;
            var ip = overlay.querySelector('#pago-paga-input');
            if (ip) ip.value = pagaAhora ? String(pagaAhora) : '';
            actualizarFiado();
          });
        });
        var inpPaga = overlay.querySelector('#pago-paga-input');
        if (inpPaga) {
          // Mismo cuidado que el input de efectivo (DEC-C3-03): NO repintar el
          // overlay en cada tecla o se pierde el foco y se borra lo escrito.
          inpPaga.addEventListener('input', function () {
            var soloDig = String(inpPaga.value).replace(/[^0-9]/g, '');
            pagaAhora = soloDig ? Number(soloDig) : 0;
            actualizarFiado();
          });
          inpPaga.addEventListener('blur', function () {
            inpPaga.value = pagaAhora > 0 ? String(pagaAhora) : '';
          });
        }
      }
      // Atajos de billete: actualizan el input y el resultado SIN repintar el
      // overlay (DEC-C3-03), para no perder el cursor si el cajero sigue escribiendo.
      Array.prototype.forEach.call(overlay.querySelectorAll('[data-monto]'), function (b) {
        b.addEventListener('click', function () {
          recibidoEf = Number(b.dataset.monto);
          var i = overlay.querySelector('#pago-input');
          if (i) i.value = String(recibidoEf);
          actualizarVuelto();
        });
      });
      var inp = overlay.querySelector('#pago-input');
      if (inp) {
        // BUG FIX (DEC-C3-03): antes acá se llamaba pintar(), que reconstruía
        // TODO el overlay (incluido este mismo <input>) → el campo se recreaba
        // en cada tecla, perdía el foco y BORRABA lo escrito. Ahora se llama
        // actualizarVuelto(), que solo toca el resultado. El input NO se toca.
        inp.addEventListener('input', function () {
          var soloDigitos = String(inp.value).replace(/[^0-9]/g, '');
          recibidoEf = soloDigitos ? Number(soloDigitos) : 0;
          actualizarVuelto();
        });
        // al salir del campo, se normaliza el valor mostrado (sin ceros a la izquierda)
        inp.addEventListener('blur', function () {
          inp.value = recibidoEf > 0 ? String(recibidoEf) : '';
        });
      }
      var c = overlay.querySelector('#pago-cancelar');
      if (c) c.addEventListener('click', cerrarPago);
      var okb = overlay.querySelector('#pago-confirmar');
      if (okb) okb.addEventListener('click', function () {
        // FIADO: se valida con su propia regla (pago parcial + deuda), no con
        // `calcularVuelto`, que asume pago completo. El botón ya está
        // habilitado solo si `resultadoFiado` da válido (ver actualizarFiado).
        if (esFiado) {
          var rf = resultadoFiado(total, pagaAhora, clienteFiado && clienteFiado.nombre);
          if (!rf.valido) {
            core.aviso({ mensaje: rf.motivo });
            return;
          }
          var datosFiado = {
            total: total,
            recibido: rf.recibido,        // lo que ENTRA hoy (0 si no pagó nada)
            vuelto: 0,                    // un fiado no lleva vuelto: no entregó de más
            medio: 'fiado',
            formaPago: rf.formaPago,
            montoFiado: rf.montoFiado,
            clienteNombre: rf.cliente
          };
          cerrarPago();
          confirmarTanda(datosFiado);
          return;
        }

        var v = caja.calcularVuelto(total, recibidoEf, medioPago);
        if (!v.valido) return;
        var datosPago = { total: v.totalCobrado, recibido: recibidoEf, vuelto: v.vuelto, medio: medioPago };
        cerrarPago();
        confirmarTanda(datosPago);
      });
    }

    function cerrarPago() {
      var o = document.getElementById('pago-overlay');
      if (o && o.parentNode) o.parentNode.removeChild(o);
      recibidoEf = 0;
      medioPago = 'efectivo';
      // estado del fiado: se limpia al cerrar para que la próxima venta no
      // herede el cliente de la anterior (sería fiarla a quien no corresponde)
      clienteFiado = null;
      pagaAhora = 0;
    }

    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) cerrarPago(); });
    (document.body || document.documentElement).appendChild(overlay);
    pintar();
  }

  /**
   * DEC-010 + DEC-044: persiste la TANDA (la boleta) con su pago y vuelto,
   * y sus ítems, en cadena serial (venta[] + descuento stock + encola).
   *
   * @param {{total:number, recibido:number, vuelto:number, medio:string}} pago
   *        Datos de cobro ya validados por core.caja. Si faltan (uso interno
   *        o tests antiguos) se asume pago exacto sin vuelto.
   */
  function confirmarTanda(pago) {
    if (!core || !tanda.length) return;
    var store = core.store;
    var tokens = core.tokens;

    var totalCobrado = totalTanda();
    var p = pago || { total: totalCobrado, recibido: totalCobrado, vuelto: 0, medio: 'efectivo' };
    var tandaId = tokens.idNuevo('vt');       // DEC-040: id único determinista
    var ts = tokens.ahora();

    var operaciones = tanda.slice();
    var itemsSync = [];      // ítems con su id, para el payload de la tanda
    var promesa = Promise.resolve();

    // 0) El COSTO por producto, leído UNA vez al momento del cobro (snapshot).
    //    DEC-C3-01 (híbrido): el dispositivo guarda el costo de CADA venta para
    //    que el contable (CAJA-3) funcione SIN señal; el servidor lo re-confirma
    //    como autoridad (DEC-047) y sirve para conciliar el histórico largo.
    //    Sin este snapshot, el margen se recalcularía con el costo ACTUAL cada
    //    vez que el Dueño cambie precios → la ganancia pasada mentiría.
    var costos = {};
    var promesaCostos = Promise.all(operaciones.map(function (t) {
      return store.get('producto', t.productoId).then(function (p) {
        costos[t.productoId] = (p && p.costo !== undefined && p.costo !== null)
          ? Number(p.costo) : null;   // null = sin costo conocido: NO se asume 0
      });
    }));

    // 1) La TANDA (la "boleta") primero: id, total, pago y vuelto + FOLIO.
    //    Se espera a tener los costos: si el snapshot fallara, la tanda se
    //    escribe igual (el contable la tratará como "sin costo histórico").
    //    DEC-C4-01: el FOLIO se reserva ANTES de escribir la tanda, leyendo el
    //    contador local. Es offline-first (DEC-001): el folio se asigna sin
    //    red. Si la lectura fallara, la tanda se graba SIN folio (comprobante
    //    sin número) en vez de perder la venta: la venta es el dato crítico.
    var folio = null;
    promesa = promesaCostos.catch(function () { return null; })
      .then(function () { return reservarFolio(); })
      .then(function (n) { folio = n; })
      .catch(function () { folio = null; })
      .then(function () {
        return store.set('venta_tanda', {
          id: tandaId,
          total: p.total,
          totalRecibido: p.recibido,
          // DEC-FS-06 (2026-12-04): el fiado vive en la BOLETA, no en la venta.
          // `formaPago` ausente en tandas viejas = 'contado' (retrocompatible,
          // sin backfill). `montoFiado` es lo que quedó debiendo el cliente.
          formaPago: p.formaPago || 'contado',
          montoFiado: p.montoFiado || 0,
          clienteNombre: p.clienteNombre || null,
          vuelto: p.vuelto,
          medioPago: p.medio,
          items: operaciones.length,
          folio: folio,
          ts: ts
        });
      });

    // 2) Cada ítem: descuento de stock + venta local + id para el payload.
    operaciones.forEach(function (t) {
      promesa = promesa.then(function () {
        // monto CLP a cobrar por este ítem: granel lo redondea a la decena ($10, regla
        // efectivo Chile); unidad normaliza a entero. Coincide con lo visible en canasta.
        var monto = montoTandaItem(t);
        return store.get('stock', t.productoId)
          .then(function (ss) {
            var actual = ss ? ss.qty : 0;
            return store.set('stock', { id: t.productoId, productoId: t.productoId, qty: Math.max(0, actual - t.qty) });
          })
          .then(function () {
            var venta = {
              id: tokens.idNuevo('v'),   // DEC-040: único por proceso (ms+contador); antes <s>-<prod> repetía id si 2 ventas del mismo prod en el mismo segundo → el server ON CONFLICT descartaba la 2ª (pérdida real)
              productoId: t.productoId,
              qty: t.qty,
              monto: monto,
              tandaId: tandaId,
              // DEC-C3-01/DEC-047: snapshot del costo del momento (para el contable
              // offline de CAJA-3). `null` = sin costo conocido; NUNCA se asume 0.
              costoUnitario: (costos[t.productoId] === undefined ? null : costos[t.productoId]),
              ts: ts
            };
            itemsSync.push({ id: venta.id, productoId: t.productoId, cantidad: t.qty, monto: monto });
            return store.set('venta', venta).then(function () {
              core.events.emit('venta.registrada', { productoId: t.productoId, qty: t.qty, monto: monto, tandaId: tandaId });
            });
          });
      });
    });

    // 3) Encolar la TANDA completa (un solo op: tipo 'venta_tanda').
    //    El server la graba idempotente y descuenta stock por ítem nuevo
    //    (offline-first: si no hay red, queda en la cola y sube después).
    promesa = promesa.then(function () {
      return core.sync.registrar({
        tipo: 'venta_tanda',
        entidad: 'venta_tanda',
        datos: {
          id: tandaId,
          total: p.total,
          totalRecibido: p.recibido,
          vuelto: p.vuelto,
          medioPago: p.medio,
          ts: ts,
          items: itemsSync
        }
      });
    });

    // Se RETORNA la promesa: los llamadores (p. ej. cobrarTanda) necesitan
    // saber cuándo la tanda quedó realmente persistida y encolada. Antes no
    // se retornaba (fire-and-forget), lo que hacía imposible encadenar.
    // 4) DEC-FS-06 (2026-12-04): el FIADO. Si quedó algo debiendo, se crea (o
    //    se reutiliza) el cliente y se registra la deuda ligada a esta boleta.
    //    Va DESPUÉS de las ventas: el fiado apunta a `tandaId`, así que la
    //    boleta y sus ítems ya tienen que existir. La mercadería ya salió
    //    (las ventas están escritas): si esto fallara, se avisa pero no se
    //    deshace la venta — el dato crítico es que la mercadería salió.
    if ((p.montoFiado || 0) > 0 && core.fiados) {
      promesa = promesa.then(function () {
        return core.fiados.registrar({
          store: store,
          tandaId: tandaId,
          monto: p.montoFiado,
          clienteNombre: p.clienteNombre,
          ts: ts
        }).then(function (f) {
          if (f && f.clienteId) {
            core.events.emit('fiado.registrado', {
              fiadoId: f.id, clienteId: f.clienteId, monto: p.montoFiado, tandaId: tandaId
            });
          }
        });
      }).catch(function (err) {
        // La venta YA está guardada: no se pierde. Se avisa que la deuda no.
        console.error('[mod_ventas] no se pudo registrar el fiado:', err);
        avisar('La venta quedó guardada, pero NO se pudo anotar el fiado. Anótalo en Fiados.');
      });
    }

    return promesa
      .then(function () {
        tanda = [];
        pintarCanasta();
        pintarConteos();
        pintarLista();
        core.events.emit('tanda.registrada', { tandaId: tandaId, total: p.total, vuelto: p.vuelto, medio: p.medio });
      })
      .catch(function (err) {
        console.error('[mod_ventas] error al confirmar tanda:', err);
        avisar('No se pudo confirmar la tanda.');
      });
  }

  /* ===================== M E R M A (desde ventas) ===================== */
  /* GRANEL REALISTA (2026-09-09): una MERMA/rotura de un producto a granel
   * (unidad 'granel_kg') se registra por PESO EXACTO — gramos o kg con coma —
   * con el MISMO widget de balanza que la venta (core/peso, DEC-014), en vez
   * del stepper −/+ de kilos ENTEROS (que impedía descartar 450 g / 0,43 kg).
   * La pérdida se valora al COSTO (lo que costó ese kilo), dato real del
   * negocio: el widget muestra "Costo: X /kg" y su monto NO se redondea a la
   * decena (montoExacto) — la decena es regla de COBRO en efectivo, no de
   * pérdida. El stock se descuenta en kg con hasta 3 decimales, igual que la
   * venta (agregarATanda/confirmarTanda), conservando gramos exactos.
   * Los productos de UNIDAD (unidad===1) conservan el stepper de cantidad. */
  function abrirOverlayMerma(productoId) {
    var store = core.store;
    store.get('producto', productoId).then(function (p) {
      if (!p) return;
      store.get('stock', productoId).then(function (stock) {
        var disp = stock ? stock.qty : 0;
        var granel = p.unidad === 'granel_kg';
        var costoKg = Number(p.costo) || 0;
        var overlay = document.createElement('div');
        overlay.className = 'merma-modal';
        overlay.innerHTML =
          '<div class="merma-modal-caja">' +
            '<div class="merma-modal-hd"><b>Descartar por pérdida</b>' +
              '<button class="merma-modal-cer" data-cerrar aria-label="Cerrar">×</button></div>' +
            '<p style="font-size:13px;color:var(--ink-soft)">' + p.nombre + ' · disponible: ' + disp +
              (granel ? ' kg' : ' un') + '</p>' +
            '<div class="merma-motivos">' +
              '<button class="btn go" data-motivo="rotura" data-activo="true">Rotura</button>' +
              '<button class="btn" data-motivo="vencimiento" data-activo="false">Vencimiento</button>' +
              '<button class="btn" data-motivo="consumo" data-activo="false">Consumo</button>' +
            '</div>' +
            (granel
              /* granel: peso exacto de balanza (g o kg con coma) vía core/peso */
              ? '<div class="merma-peso">' +
                  '<button class="btn go" id="ventas-merma-pesar">Ingresar peso (g / kg)</button>' +
                  '<span class="merma-peso-resumen" id="ventas-merma-peso-resumen"></span>' +
                '</div>'
              /* unidad: stepper de cantidad entera (sin cambio) */
              : '<div class="merma-cantidad">' +
                  '<button class="stepp" data-menos>−</button>' +
                  '<span class="valor" id="ventas-merma-qty">1</span>' +
                  '<button class="stepp" data-mas>+</button>' +
                '</div>') +
            '<button class="cta danger" id="ventas-confirmar-merma">Descartar y registrar pérdida</button>' +
          '</div>';

        overlay.addEventListener('click', function (ev) {
          if (ev.target === overlay || ev.target.getAttribute('data-cerrar') !== null) closeMerma();
        });
        var motivos = overlay.querySelectorAll('[data-motivo]');
        Array.prototype.forEach.call(motivos, function (b) {
          b.addEventListener('click', function () {
            Array.prototype.forEach.call(motivos, function (x) { x.classList.remove('go'); x.dataset.activo = 'false'; });
            b.classList.add('go'); b.dataset.activo = 'true';
          });
        });

        // --- cantidad: unidad (stepper) o granel (peso exacto) ---
        var qty = 1;            // unidades enteras (producto de unidad)
        var pesoKg = 0;         // kg exactos (producto granel); fuente de verdad
        var montoPeso = 0;      // costo × kg exacto devuelto por el widget
        if (!granel) {
          var qtySpan = overlay.querySelector('#ventas-merma-qty');
          var steppers = overlay.querySelectorAll('.merma-cantidad .stepp');
          Array.prototype.forEach.call(steppers, function (s) {
            s.addEventListener('click', function () {
              qty = s.hasAttribute('data-mas') ? qty + 1 : Math.max(1, qty - 1);
              qtySpan.textContent = qty;
            });
          });
        } else {
          var btnPesar = overlay.querySelector('#ventas-merma-pesar');
          var resumen = overlay.querySelector('#ventas-merma-peso-resumen');
          var pesoMod = core.peso;
          btnPesar.addEventListener('click', function () {
            pesoMod.abrir({
              titulo: p.nombre,
              precioKg: costoKg,          // valor por kg del descarte = COSTO
              etiquetaValor: 'Costo',     // mostrar "Costo: X /kg" (no precio de venta)
              montoExacto: true,          // pérdida exacta: sin redondeo a decena
              valorInicialKg: 0,          // el almacenero indica el peso perdido
              unidadInicial: 'g'          // la balanza chilena marca en gramos
            }).then(function (r) {
              if (!r || r.g <= 0) return;   // cancela o peso inválido
              pesoKg = r.kg;
              montoPeso = r.monto;
              resumen.textContent = 'Pérdida: ' + r.g + ' g ' +
                '(' + String(r.kg).replace('.', ',') + ' kg) · ' + fmtCLPMerma(r.monto);
            });
          });
        }

        overlay.querySelector('#ventas-confirmar-merma').addEventListener('click', function () {
          var motivo = 'rotura';
          var activo = overlay.querySelector('[data-motivo][data-activo="true"]');
          if (activo) motivo = activo.dataset.motivo;
          // granel: registrar el peso EXACTO y su monto al costo (o avisar si falta);
          // unidad: comportamiento previo (qty entera × costo).
          if (granel) {
            if (pesoKg <= 0) { avisar('Ingresa el peso descartado.'); return; }
            confirmarMerma(productoId, p, pesoKg, motivo, costoKg, montoPeso);
          } else {
            confirmarMerma(productoId, p, qty, motivo, p.costo || 0);
          }
        });
        document.body.appendChild(overlay);
      });
    });
  }

  /** formatea CLP para el resumen de pérdida (usa tokens si están). */
  function fmtCLPMerma(v) {
    var t = core && core.tokens;
    return t && t.fmtCLP ? t.fmtCLP(v) : ('$' + v);
  }

  function closeMerma() {
    var m = document.querySelector('.merma-modal');
    if (m) m.remove();
  }

  /**
   * Registra la merma: descuenta stock y guarda la entidad + sync.
   * @param {number} qty        unidades (unidad) o KG exactos (granel, ≤3 decimales)
   * @param {number} costo      costo por unidad / por kg
   * @param {number} [montoExacto] monto de pérdida ya calculado (granel: costo×kg
   *                             exacto, sin decena). Si se omite, se calcula costo×qty.
   */
  function confirmarMerma(productoId, p, qty, motivo, costo, montoExacto) {
    var store = core.store;
    var tokens = core.tokens;
    // normaliza el peso/cantidad: granel conserva hasta 3 decimales (333 g = 0,333 kg)
    // para no perder gramos; unidad queda entera. Igual regla que la venta.
    qty = Math.round((Number(qty) || 0) * 1000) / 1000;
    var monto = (typeof montoExacto === 'number' && isFinite(montoExacto))
      ? montoExacto
      : costo * qty;
    store.get('stock', productoId).then(function (s) {
      var actual = s ? s.qty : 0;
      return store.set('stock', { id: productoId, productoId: productoId, qty: Math.max(0, Math.round((actual - qty) * 1000) / 1000) });
    }).then(function () {
      var id = tokens.idNuevo('m');   // DEC-040: único; antes <s>-m-<prod> colisionaba si 2 mermas del mismo prod en el mismo segundo
      return store.set('merma', {
        id: id, productoId: productoId, motivo: motivo, qty: qty, monto: monto, ts: tokens.ahora()
      }).then(function () {
        return core.sync.registrar({ tipo: 'merma', entidad: 'merma', datos: { id: id, productoId: productoId, cantidad: qty, monto: monto, motivo: motivo } });
      });
    }).then(function () {
      core.events.emit('merma.registrada', { productoId: productoId, qty: qty, monto: monto });
      closeMerma();
      pintarLista();
    }).catch(function (err) {
      console.error('[mod_ventas] error al registrar merma:', err);
      avisar('No se pudo registrar la pérdida.');
    });
  }

  /* ---------- evento: reset de datos (`datos.limpios`) ----------
   * "Descartar datos de demo" (Mis datos → btn-reset-demo, seed.limpiar)
   * borra producto/stock/venta/merma del store y emite 'datos.limpios'.
   * La canasta (`tanda`) es estado de UI en memoria que DEC-010 conserva
   * entre navegaciones; si el reset se hace mientras la canasta tiene ítems
   * de productos recién borrados, al confirmar la tanda se crearía una venta
   * de un producto inexistente (estado corrupto + sync con ref huérfana).
   * Al recibir el reset vaciamos la canasta (ítem P2 #5). La vista queda
   * montada solo si el reset ocurre estando Vender visible; si no, al
   * navegar despuesMontar ya repinta con la canasta vacía (guard montada).
   */
  function onEvento(ev) {
    if (!core) return;
    if (ev.tema === 'datos.limpios') {
      tanda = [];
      idTanda = 0;
      if (document.getElementById('ventas-canasta')) {
        pintarCanasta();
        pintarLista();
      }
    }
  }

  function desactivar() {
    // reinicia filtros de la estantería al salir (no se conservan)
    rotacionActiva = 'todo';
    categoriaActiva = 'Todas';
    busqueda = '';
    abierto = null;
    // DEC-010/ref: la CANASTA sí se conserva entre navegaciones (estado
    // transitorio de UI en memoria); se pierde al confirmar o recargar.
  }

  /* ---------- API de COBRO para tests y usos internos (DEC-044) ----------
   * `cobrarTanda(medio, recibido)` ejecuta el cobro SIN pasar por el overlay
   * de pago (que es solo su dibujo). Devuelve el resultado de `core.caja`:
   *   { ok:false, motivo }            → el cobro no procede (no persiste nada)
   *   { ok:true, recibo:{...} }       → cobrado; la venta quedó encolada
   * Sirve para probar la lógica de cobro/persistencia sin DOM, y para que
   * futuros llamadores (p. ej. un lector de código de barras) cobren directo. */
  function cobrarTanda(medio, recibido) {
    if (!core || !tanda.length) return Promise.resolve({ ok: false, motivo: 'canasta vacía' });
    var m = medio || 'efectivo';
    var total = totalTanda();
    var r = Number(recibido);
    if (m !== 'efectivo' && (isNaN(r) || r !== total)) r = total;   // electrónico: exacto
    var v = core.caja.calcularVuelto(total, r, m);
    if (!v.valido) return Promise.resolve({ ok: false, motivo: v.motivo, falta: v.falta, total: v.totalCobrado });
    var recibo = { total: v.totalCobrado, recibido: Number(r), vuelto: v.vuelto, medio: m };
    return confirmarTanda(recibo).then(function () { return { ok: true, recibo: recibo }; });
  }

  /**
   * DEC-C4-01: reserva el próximo FOLIO de comprobante y avanza el contador.
   *
   * Es OFFLINE-FIRST (DEC-001): el folio se asigna sin red. La regla dura es que
   * el folio NO PUEDE repetirse ni retroceder — dos comprobantes con el mismo
   * número apuntando a ventas distintas arruinarían el respaldo del reclamo.
   * Por eso el contador se avanza en el mismo paso (una sola fila,
   * `folio_comprobante`/`folio`, guarda el último usado).
   *
   * Si el contador no existiera (local que ya vendió antes de este cambio), el
   * primer folio se deriva de las tandas ya existentes: arranca después de esa
   * cifra, para no repetir números sobre un histórico que no los tiene. Si algo
   * de esto falla, la venta se graba igual SIN folio: la venta es el dato
   * crítico y no se pierde por un número.
   *
   * [ANTI-RAZA] La reserva está SERIALIZADA con una cadena de promesas
   * (`cadenaFolio`): si dos cobros llegaran a solaparse (p. ej. un doble toque
   * muy rápido en "Confirmar", o un cobro disparado desde dos vistas), el
   * segundo ESPERA a que el primero termine de leer-y-avanzar el contador.
   * Sin esto, ambos leerían el MISMO `ultimo` y obtendrían el MISMO folio: dos
   * comprobantes con el mismo número apuntando a ventas distintas, que es
   * justamente lo que rompe el respaldo de un reclamo.
   * Es el MISMO patrón ya probado en este proyecto para la cola de sync
   * (`confirmarTanda` encola en cadena serial, lección DEC-016/DEC-010).
   *
   * @returns {Promise<number|null>} folio reservado, o null si no se pudo
   */
  var cadenaFolio = Promise.resolve(null);   // cola serial de reservas de folio

  function reservarFolio() {
    var store = core.store;
    var C = core.comprobante;
    if (!store || !C) return Promise.resolve(null);

    // Cada reserva se ENCADENA a la anterior: se espera a que termine (con
    // éxito o error) antes de leer el contador. Así nunca hay dos lecturas
    // simultáneas del mismo `ultimo`.
    var turno = cadenaFolio.catch(function () { return null; }).then(function () {
      return store.get('folio_comprobante', 'folio').then(function (reg) {
        var ultimo = (reg && reg.ultimo !== undefined) ? reg.ultimo : null;
        if (ultimo === null) {
          return store.all('venta_tanda').then(function (tandas) {
            return (tandas || []).length;
          }).catch(function () { return 0; });
        }
        return ultimo;
      }).then(function (ultimo) {
        var nuevo = C.folioSiguiente(ultimo);
        return store.set('folio_comprobante', { id: 'folio', ultimo: nuevo })
          .then(function () { return nuevo; });
      }).catch(function () { return null; });
    });

    // La cadena avanza SIEMPRE con este turno (aunque falle), para que un error
    // no deje la cola trabada y bloquee la venta siguiente.
    cadenaFolio = turno.catch(function () { return null; });
    return turno;
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Vender',
    icono: 'vender',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento,
    // API interna (no es UI): permite cobrar y consultar la canasta sin DOM.
    _cobrarTanda: cobrarTanda,
    _totalTanda: totalTanda,
    _canasta: function () { return tanda.slice(); },
    _vaciarCanasta: function () { tanda = []; },
    // Expuestos para test (BUG FIX DEC-C3-03: el bug del input de cobro solo se
    // puede probar montando el paso de PAGO y tecleando en el DOM real).
    _agregarATanda: agregarATanda,
    _abrirPagoTanda: abrirPagoTanda,
    // DEC-C4-01: reserva del folio del comprobante.
    _reservarFolio: reservarFolio
  });
})(window);

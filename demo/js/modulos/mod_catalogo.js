/* ============================================================
 * MÓDULO 8 — mod_catalogo.js (BASE DE DATOS DE PRODUCTOS)
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. Es SOLO LECTURA (reporte); el ALTA/EDICIÓN vive en
 * mod_carga.
 *
 * RESPONSABILIDAD (solicitud del dueño, 2026-08-31): mostrar la
 * BASE DE DATOS real de productos del almacén.
 *
 * VISTA "ESTANTERÍA DEL LOCAL" (DEC-021, 2026-09-01):
 *   - Barra de CATEGORÍAS (chips) fija arriba: "Todo" + cada
 *     categoría presente. Refleja la estantería física del local.
 *   - Al elegir una categoría, sus productos se muestran como
 *     FILAS COMPACTAS apiladas (siempre juntos, pocos → sin scroll
 *     infinito). Pulsar una fila la EXPANDE hacia abajo con el
 *     detalle completo (unidad/stock/precio/costo/ABC/proveedor).
 *   - El chip "Todo" + búsqueda de texto sirven de ACCESORIO para
 *     ubicar algo puntual cuando hace falta.
 *   - Sustituye la antigua lista de tarjetas .prod grandes.
 *
 * Usa el componente compartido `core/lista_productos.js` para la
 * lógica de categorías/filtro/fila.
 *
 * Entradas (lee): producto[], stock[]
 * Salidas (escribe): — (solo lectura)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_catalogo';
  var core = null;

  var ABC_ETQ = { A: 'Alto', B: 'Medio', C: 'Bajo' };
  var ABC_CLS = { A: 'pill a', B: 'pill b', C: 'pill c' };

  var categoriaActiva = 'Todas';   // chip seleccionado
  var stockActivo = 'todo';        // filtro por stock que queda ('todo'|'con'|'bajo'|'sin')
  var abierto = null;              // id del producto expandido (uno a la vez)
  var busqueda = '';               // texto del buscador accesorio

  function entradas() { return ['producto', 'stock']; }
  function salidas() { return []; }   // solo lectura

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  function activar() {
    return '' +
      '<h2 class="sec">Base de productos</h2>' +
      '<div class="card pad" style="text-align:center;margin-bottom:8px">' +
        '<div style="font-size:24px;font-weight:800;color:var(--brand-deep)" id="catb-total">—</div>' +
        '<div style="font-size:11px;color:var(--ink-soft)">productos en catálogo</div>' +
      '</div>' +
      // filtro por cantidad que queda (stock) — solicitado por el dueño 2026-09-04
      '<div class="fil-lab">Queda</div>' +
      '<div id="catb-stock-chips"></div>' +
      // estante: chips de categoría
      '<div class="fil-lab">Estante</div>' +
      '<div id="catb-chips"></div>' +
      // buscador accesorio: visible solo en "Todo"
      '<div class="busc" id="catb-busc-wrap" style="display:none">' +
        '<input id="catb-busca" type="text" placeholder="Buscar producto…" autocomplete="off" spellcheck="false">' +
      '</div>' +
      '<div id="catb-sec" class="est-sec"></div>' +
      '<div id="catb-lista"><p class="vacio">Cargando…</p></div>' +
      '<p class="vacio" style="padding:12px 0 4px">Para agregar o editar productos ve a <b>Carga</b>.</p>';
  }

  function despuesMontar() {
    pintar();

    // búsqueda accesoria (en vivo)
    var buscaEl = document.getElementById('catb-busca');
    if (buscaEl) {
      buscaEl.addEventListener('input', function () {
        busqueda = buscaEl.value;
        pintar();
      });
    }
  }

  function onEvento(ev) {
    // Refresca el estante (total, chips de categoría y filtro "Queda") ante
    // cambios del catálogo o del stock, estando la vista montada; pintar() se
    // autoprotege con getElementById cuando la vista no está en el DOM.
    // Ítem P2 #4 (refresco en vivo R2): también venta/merma/reposición cambian
    // el stock que este estante filtrado por "Queda" muestra.
    if (ev.tema === 'carga.completada' || ev.tema === 'venta.registrada' ||
        ev.tema === 'merma.registrada' || ev.tema === 'reposicion.registrada') {
      setTimeout(function () {
        if (document.getElementById('catb-total')) pintar();
      }, 60);
    }
  }

  /* ---------- criterio de stock bajo ----------
   * Reutiliza el umbral de reposición YA aprobado en el dominio
   * (mod_reposicion.sugerirCantidad): sugiere reponer si a un producto
   * le quedan menos de 6 unidades, o menos de 2 kg en granel. El filtro
   * lo refleja: "Bajo" = por debajo de ese mínimo. No inventa números. */
  function stockPorUnidad(p) {
    return (p.unidad === 'granel_kg') ? 2 : 6;   // mismo umbral que Reposición (kg/un)
  }
  // p ya viene enriquecido con .stock (númerico)
  function cumpleStock(p) {
    var s = p.stock;
    if (stockActivo === 'sin') return s <= 0;
    if (stockActivo === 'con') return s >= 1;
    if (stockActivo === 'bajo') { var min = stockPorUnidad(p); return s > 0 && s < min; }
    return true;   // 'todo'
  }
  /* etiqueta del chip de stock para el subtítulo */
  var STOCK_ETQ = { todo: 'todos', con: 'con stock', bajo: 'poco stock', sin: 'sin stock' };

  /* ---------- pinta los chips de "Queda" (filtro por stock) ---------- */
  function pintarFiltroStock() {
    var cEl = document.getElementById('catb-stock-chips');
    if (!cEl) return;
    var opciones = [
      ['todo', 'Todo'],
      ['con', 'Con stock'],
      ['bajo', 'Poco stock'],
      ['sin', 'Sin stock']
    ];
    cEl.innerHTML = opciones.map(function (o) {
      var on = (o[0] === stockActivo) ? ' on' : '';
      return '<button class="cat-chip' + on + '" data-stock="' + o[0] + '" tabindex="0">' + o[1] + '</button>';
    }).join('');
    Array.prototype.forEach.call(cEl.querySelectorAll('[data-stock]'), function (chip) {
      chip.addEventListener('click', function () {
        stockActivo = chip.dataset.stock;
        abierto = null;
        pintar();   // repinta chips activos + lista
      });
    });
  }

  /* ---------- render completo ---------- */
  function pintar() {
    if (!core) return;
    var store = core.store;
    var L = core.lista;
    var totalEl = document.getElementById('catb-total');
    var chipsEl = document.getElementById('catb-chips');
    var listaEl = document.getElementById('catb-lista');
    var secEl = document.getElementById('catb-sec');
    var buscWrap = document.getElementById('catb-busc-wrap');
    if (!totalEl || !chipsEl || !listaEl || !secEl) return;   // no montada

    Promise.all([store.all('producto'), store.all('stock'), store.all('venta')]).then(function (r) {
      var productos = r[0], stocks = r[1], ventas = r[2];
      totalEl.textContent = productos.length;

      if (!productos.length) {
        listaEl.innerHTML = '<p class="vacio">Aún no hay productos. Carga los primeros en la sección <b>Carga</b>.</p>';
        return;
      }

      var stockPorId = {};
      stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });

      // VENTA APROX DE LA ÚLTIMA SEMANA (7 días) por producto — regla centralizada en
      // core.lista.ventaSemanalPorId (fuente única con mod_ventas; no duplicar aquí).
      var ventaSemPorId = L.ventaSemanalPorId(ventas, core.tokens.ahora());

      // enriquece cada producto con su stock numérico (para el filtro "Queda")
      var conStock = productos.map(function (p) {
        return Object.assign({}, p, { stock: stockPorId[p.id] || 0, ventaSem: ventaSemPorId[p.id] || 0 });
      });

      // chips "Queda" (filtro por cuanto queda) — se pintan y enlazan de nuevo
      pintarFiltroStock();

      // categorías presentes para la barra de fichas
      var cats = L.categorias(productos);
      chipsEl.innerHTML = L.chips(cats, categoriaActiva);
      // bind de chips (delegado)
      Array.prototype.forEach.call(chipsEl.querySelectorAll('.cat-chip'), function (chip) {
        chip.addEventListener('click', function () {
          categoriaActiva = chip.dataset.cat;
          abierto = null;         // al cambiar de categoría cierra acordeón
          pintar();               // repinta chips activos + lista
        });
      });

      // DEC-C4-04 (2026-09-23): el buscador queda VISIBLE y ACTIVO también dentro
      // de una categoría. Antes se ocultaba y se ignoraba ("dentro de una
      // categoría se filtra ya"), lo que dejaba al Dueño sin poder buscar un
      // producto puntual estando parado en su estante.
      var dentroDeCategoria = categoriaActiva !== 'Todas';
      if (buscWrap) buscWrap.style.display = '';

      // conjunto a listar: combina el filtro "Queda" (stock) con el estante
      // (categoría) y la búsqueda — como Vender combina ABC+categoría.
      var paso = L.ordenar(L.seleccionar(conStock, categoriaActiva));
      if (busqueda) paso = L.buscar(paso, busqueda);   // aporta SIEMPRE
      var lista = paso.filter(cumpleStock);   // filtro por cuanto queda

      // subtítulo (informa los filtros activos)
      var parteEstante = dentroDeCategoria
        ? 'Estante <b>' + categoriaActiva + '</b>'
        : (busqueda ? 'Resultados para «' + busqueda + '»' : 'Todos los productos');
      if (dentroDeCategoria && busqueda) parteEstante += ' · «' + busqueda + '»';
      var parteStock = (stockActivo !== 'todo') ? ' · <b>' + STOCK_ETQ[stockActivo] + '</b>' : '';
      secEl.innerHTML = parteEstante + parteStock + ' · ' + lista.length + ' productos';

      if (!lista.length) {
        listaEl.innerHTML = '<p class="vacio">Sin productos' +
          (busqueda ? ' para «' + busqueda + '»' : (stockActivo !== 'todo' ? ' con ese estado' : ' en esta categoría')) +
          '.</p>';
        return;
      }

      // filas (dentro de categoría: directas; en "Todo" agrupadas con mini-etiqueta)
      var html;
      if (categoriaActiva === 'Todas') {
        html = lista.map(function (p) {
          return filaCompleta(p, p.stock, { conEtiquetaCat: true });
        }).join('');
      } else {
        html = lista.map(function (p) {
          return filaCompleta(p, p.stock, {});
        }).join('');
      }

      listaEl.innerHTML = html;
      enlazarAcordeones(listaEl);
    }).catch(function (err) {
      console.error('[mod_catalogo] error al pintar:', err);
    });
  }

  /** construye el html de UNA fila (siempre con caja de acordeón VACÍA;
      el contenido se inyecta en el toggle por DOM para evitar regex frágil) */
  function filaCompleta(p, stock, o) {
    o = o || {};
    var L = core.lista;
    var sub = 'stock ' + (p.unidad === 'granel_kg' ? stock + ' kg' : stock + ' un');
    // venta aprox de la última semana (decisión dueño): texto/regla centralizada en
    // core.lista.etiquetaVentaSem (retorna '' si 0/sin ventas → se oculta).
    var etq = L.etiquetaVentaSem(p);
    if (etq) sub += ' · ' + etq;
    if (o.conEtiquetaCat && p.categoria) sub += ' · ' + p.categoria;
    // fila + caja vacía (el detalle se inyecta al abrir, en el toggle)
    return core.lista.fila(p, { stock: stock, sub: sub });
  }

  /** tras render: toggle del acordeón al tocar una fila (uno a la vez) */
  function enlazarAcordeones(cont) {
    Array.prototype.forEach.call(cont.querySelectorAll('.prod-fila[data-abre]'), function (fila) {
      fila.addEventListener('click', function () {
        var pid = fila.dataset.abre;
        var caja = cont.querySelector('[data-acordeon="' + pid + '"]');
        if (!caja) return;
        var esAbrir = abierto !== pid;

        // cerrar la anterior (si la había y es distinta)
        if (abierto && abierto !== pid) {
          var prevCaja = cont.querySelector('[data-acordeon="' + abierto + '"]');
          var prevFila = cont.querySelector('.prod-fila[data-id="' + abierto + '"]');
          if (prevCaja) { prevCaja.classList.remove('abierto'); prevCaja.querySelector('.prod-acordeon-caja').innerHTML = ''; }
          if (prevFila) prevFila.classList.remove('open');
        }

        if (!esAbrir) {
          // cierra la misma
          caja.classList.remove('abierto');
          caja.querySelector('.prod-acordeon-caja').innerHTML = '';
          fila.classList.remove('open');
          abierto = null;
          return;
        }

        // abre (inyecta el detalle del producto)
        fillDetalle(pid, caja);
        caja.classList.add('abierto');
        fila.classList.add('open');
        abierto = pid;
        // auto-scroll suave hacia la fila si quedó fuera de vista
        try { fila.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
      });
    });
  }

  /** llena la caja del acordeón con el detalle de un producto (lee stock) */
  function fillDetalle(pid, caja) {
    var store = core.store;
    Promise.all([store.get('producto', pid), store.get('stock', pid)]).then(function (r) {
      var p = r[0], s = r[1];
      if (!p) return;
      if (caja.querySelector('.acc-grid')) return;   // ya lleno
      var stock = s ? (Number(s.qty) || 0) : 0;
      var cls = ABC_CLS[p.abc] || 'pill c';
      var etq = ABC_ETQ[p.abc] || 'Bajo';
      var box = caja.querySelector('.prod-acordeon-caja');
      if (box) box.innerHTML = core.lista.panelDetalle(p, { stock: stock, abcCls: cls, abcTxt: etq });
    });
  }

  function desactivar() {
    abierto = null;
    categoriaActiva = 'Todas';
    stockActivo = 'todo';
    busqueda = '';
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Catálogo',
    icono: 'carga',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

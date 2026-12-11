/* ============================================================
 * MÓDULO — mod_precios.js (REVISAR / ACTUALIZAR PRECIOS, DEC-029)
 *
 * Responsabilidad: consolidar una vista para REVISAR y ACTUALIZAR
 * el PRECIO DE VENTA y el COSTO de TODO el catálogo "a golpe",
 * sin pasar por el flujo de recepción (Carga). Si el precio/costo
 * ya vienen separados desde Carga (DEC-023), aquí se ajustan fila
 * a fila sobre una estantería filtrable (por categoria / búsqueda).
 *
 * Entrada táctil = SOLO ESCRITURA (DEC-014): tocar una fila de
 * precio o costo abre el modal numérico centralizado core.cifra.
 * Al confirmar, PERSISTE producto + ENCOLA sync en CADENA SERIAL
 * con los datos REALES releídos (last-write-wins: jamás mandar el
 * producto con ceros — lección pitfall 36 y DEC-README).
 *
 * Entradas (lee): producto[], stock[]
 * Salidas (escribe): producto[] (vía sync, texto y valores)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_precios';
  var core = null;

  var categoriaActiva = 'Todas';
  var busqueda = '';
  var guardando = null;   // id en curso (evita doble toque)

  function entradas() { return ['producto', 'stock']; }
  function salidas() { return ['producto']; }

  function init(_core) { core = _core; return Promise.resolve(); }

  function activar() {
    return '' +
      '<h2 class="sec">Precios · todo el catálogo</h2>' +
      '<p class="carga-hint">Toca un precio para ajustarlo. <b>Precio</b> = lo que ' +
        'cobras; <b>Costo</b> = lo que pagaste.</p>' +
      '<div id="prec-cats"></div>' +
      '<div class="busc" id="prec-busc-wrap" style="display:none">' +
        '<input id="prec-busca" type="text" placeholder="Buscar producto…" autocomplete="off" spellcheck="false">' +
      '</div>' +
      '<div id="prec-sec" class="est-sec"></div>' +
      '<div id="prec-lista"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    pintar();
    var b = document.getElementById('prec-busca');
    if (b) b.addEventListener('input', function () { busqueda = b.value; pintar(); });
  }

  function onEvento(ev) {
    if (ev.tema === 'carga.completada' || ev.tema === 'datos.limpios' || ev.tema === 'categorias.cambio') {
      if (document.getElementById('prec-lista')) pintar();
    }
  }

  /* ---------- render ---------- */
  function pintar() {
    if (!core) return;
    var L = core.lista;
    var catsEl = document.getElementById('prec-cats');
    var listaEl = document.getElementById('prec-lista');
    var secEl = document.getElementById('prec-sec');
    var bw = document.getElementById('prec-busc-wrap');
    if (!catsEl || !listaEl || !secEl || !bw) return;
    Promise.all([core.store.all('producto'), core.store.all('stock')]).then(function (r) {
      var productos = r[0], stocks = r[1];
      var stockPorId = {}; stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });

      if (!productos.length) {
        listaEl.innerHTML = '<p class="vacio">Aún no hay productos para asignar precio/costo. ' +
          'Cárgalos en la sección <b>Carga</b>.</p>';
        catsEl.innerHTML = '';
        secEl.innerHTML = '';
        return;
      }
      var cats = L.categorias(productos);
      catsEl.innerHTML = L.chips(cats, categoriaActiva);
      Array.prototype.forEach.call(catsEl.querySelectorAll('.cat-chip'), function (chip) {
        chip.addEventListener('click', function () {
          categoriaActiva = chip.dataset.cat;
          pintar();
        });
      });

      var dentro = categoriaActiva !== 'Todas';
      bw.style.display = dentro ? 'none' : '';
      var lista = dentro
        ? L.ordenar(L.seleccionar(productos, categoriaActiva))
        : L.buscar(L.ordenar(productos), busqueda);
      secEl.innerHTML = dentro
        ? 'Estante <b>' + categoriaActiva + '</b>'
        : 'Todos los productos' + (busqueda ? ' · filtro «' + busqueda + '»' : '');

      if (!lista.length) {
        listaEl.innerHTML = '<p class="vacio">Sin productos' + (busqueda ? ' para «' + busqueda + '»' : ' en esta categoría') + '.</p>';
        return;
      }
      listaEl.innerHTML = lista.map(function (p) {
        var st = stockPorId[p.id] || 0;
        return '' +
          '<div class="rec-card" data-pid="' + p.id + '">' +
            '<div class="lb"><b>' + p.nombre + '</b>' +
            '<span style="float:right;font-size:11px;color:var(--ink-soft)">' +
              'stock ' + (p.unidad === 'granel_kg' ? st + ' kg' : st + ' un') + '</span></div>' +
            '<div class="cifra-fila" data-edit="precio:' + p.id + '">' +
              '<span class="cifra-fila-etq">Precio de venta</span>' +
              '<span class="cifra-fila-val" id="prec-val-p-'+p.id+'">' + core.tokens.fmtCLP(Number(p.precio)||0) + '</span>' +
              '<span class="cifra-fila-accion">✎</span>' +
            '</div>' +
            '<div class="cifra-fila" data-edit="costo:' + p.id + '">' +
              '<span class="cifra-fila-etq">Costo (pagaste)</span>' +
              '<span class="cifra-fila-val" id="prec-val-c-'+p.id+'">' + core.tokens.fmtCLP(Number(p.costo)||0) + '</span>' +
              '<span class="cifra-fila-accion">✎</span>' +
            '</div>' +
          '</div>';
      }).join('');

      Array.prototype.forEach.call(listaEl.querySelectorAll('[data-edit]'), function (fila) {
        fila.addEventListener('click', function () { editarCifra(fila.dataset.edit); });
      });
    });
  }

  /* ---------- editar precio/costo de un producto ---------- */
  function editarCifra(clave) {
    if (!core) return;
    var sp = clave.split(':');
    var tipo = sp[0], pid = sp[1];
    core.store.get('producto', pid).then(function (p) {
      if (!p) return;
      var actual = tipo === 'precio' ? Number(p.precio) || 0 : Number(p.costo) || 0;
      var etq = tipo === 'precio' ? 'Precio de venta' : 'Costo (lo que pagaste)';
      core.cifra.abrir({ titulo: etq + ' · ' + p.nombre, valorInicial: actual }).then(function (num) {
        if (num === null) return;
        if (tipo === 'precio') p.precio = num; else p.costo = num;
        // persiste + encola sync en cadena con datos releídos (nunca ceros).
        var mejorado = {
          id: p.id, nombre: p.nombre, categoria: p.categoria || '',
          unidad: p.unidad || 'unidad',
          precioVenta: Number(p.precio) || 0, costo: Number(p.costo) || 0,
          proveedor: p.proveedor || p.proveedorId || ''
        };
        core.store.set('producto', p).then(function () {
          return core.sync.registrar({ tipo: 'producto', entidad: 'producto', datos: mejorado });
        }).then(function () {
          // actualiza el visual sin repintar toda la estantería
          var el = document.getElementById('prec-val-' + tipo.charAt(0) + '-' + pid);
          if (el) el.textContent = core.tokens.fmtCLP(num);
        }).catch(function (err) { console.error('[mod_precios] error guardando:', err); });
      });
    });
  }

  function desactivar() {
    categoriaActiva = 'Todas';
    busqueda = '';
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Precios',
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

/* ============================================================
 * MÓDULO — mod_categorias.js (LISTA MAESTRA DE CATEGORÍAS, DEC-029)
 *
 * Responsabilidad: gestionar la lista maestra de categorías del
 * almacén: agregar, RENOMBRAR (propaga el nuevo texto a los
 * productos que comparten el id — cambiar en un punto, no en N) y
 * ELIMINAR las que no tienen productos (evita categoria_id huérfano;
 * decisión MAS CONSERVADORA reversible, DEC-029).
 *
 * La categoría como ENTIDAD: cada `categoria` = { id:'cat-<ts>',
 * nombre }. Módulo puro de vista que usa `core.categorias`
 * (que persiste productos pero NO encola sync — arquitectura
 * ultra-modular DEC-007). AQUÍ, al renombrar, encolamos sync
 * `tipo:'producto'` (texto) para los productos afectados en CADENA
 * SERIAL (la cola op_pendiente es fila única — lección DEC-010/016).
 *
 * Entradas (lee): categoria[], producto[]
 * Salidas (escribe): categoria[], producto[] (texto) — vía core + sync
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_categorias';
  var core = null;

  function entradas() { return ['categoria', 'producto']; }
  function salidas() { return ['categoria', 'producto']; }

  function init(_core) { core = _core; return Promise.resolve(); }

  // P2#2 (DEC-039): aviso y confirmación con la UI PROPIA de la app
  // (core.aviso / core.confirmar -> modal .merma-modal) en vez de los nativos
  // alert/confirm del navegador. Si la capa no está disponible (test sin
  // confirm.js), degradan al nativo sin romper el flujo. Fire-and-forget.
  function avisar(mensaje, detalle) {
    if (core && typeof core.aviso === 'function') {
      core.aviso({ titulo: 'Aviso', mensaje: mensaje, detalle: detalle || undefined });
      return;
    }
    if (typeof alert === 'function') alert(mensaje);
  }
  // devuelve Promise<boolean> de una decisión sí/no (core.confirmar), o el
  // valor de la confirmación nativa si la capa no está. Reemplaza el bloqueo
  // síncrono que exigía el diálogo nativo de sí/no.
  function confirmarApp(mensaje, detalle) {
    if (core && typeof core.confirmar === 'function') {
      return core.confirmar({ titulo: 'Confirmar', mensaje: mensaje, detalle: detalle || undefined });
    }
    return Promise.resolve(typeof confirm === 'function' ? !!confirm(mensaje) : false);
  }

  function activar() {
    return '' +
      '<h2 class="sec">Categorías</h2>' +
      '<p class="carga-hint">Agrupa tus productos por estantería. ' +
        '<b>Renombrar</b> una categoría actualiza el nombre en todos sus productos ' +
        '(ya no uno a uno). Las categorías con productos no se pueden eliminar ' +
        'hasta reasignarlos.</p>' +
      '<button class="btn go" id="catg-nueva" style="width:100%;margin-bottom:10px">+ Nueva categoría</button>' +
      '<div id="catg-lista"></div>';
  }

  function despuesMontar() {
    pintar();
    var btnNueva = document.getElementById('catg-nueva');
    if (btnNueva) btnNueva.addEventListener('click', pedirNueva);
  }

  function onEvento(ev) {
    if (ev.tema === 'carga.completada' || ev.tema === 'datos.limpios' || ev.tema === 'categorias.cambio') {
      if (document.getElementById('catg-lista')) pintar();
    }
  }

  /* ---------- render ---------- */
  function pintar() {
    if (!core) return;
    var listaEl = document.getElementById('catg-lista');
    if (!listaEl) return;
    Promise.all([core.categorias.listar(), core.store.all('producto')]).then(function (r) {
      var cats = r[0], prods = r[1];
      var porCat = {};
      prods.forEach(function (p) {
        if (p.categoria_id) porCat[p.categoria_id] = (porCat[p.categoria_id] || 0) + 1;
        else if (p.categoria) {
          // producto legacy sin id ligado aún: cuenta por texto para ser honesto
          porCat['__' + p.categoria] = (porCat['__' + p.categoria] || 0) + 1;
        }
      });
      if (!cats.length) {
        listaEl.innerHTML = '<p class="vacio">Aún no hay categorías. Los productos cargados se ' +
          'agruparán aquí automáticamente según su texto.</p>';
        return;
      }
      listaEl.innerHTML = cats.map(function (c) {
        var n = porCat[c.id] || 0;
        return '' +
          '<div class="cat-fila" data-catid="' + c.id + '">' +
            '<span class="em">' + (n ? '' + n : '—') + '</span>' +
            '<div class="nm"><b>' + esc(c.nombre) + '</b>' +
              '<span class="u">' + (n === 1 ? '1 producto' : n + ' productos') +
                (n ? '' : ' · categoría libre') + '</span></div>' +
            '<div class="acc">' +
              '<button class="soli-acc" data-catg-ren="' + c.id + '">Renombrar</button>' +
              '<button class="soli-acc danger" data-catg-del="' + c.id + '"' +
                (n ? ' disabled title="Tiene productos — reasígnalos antes"' : '') + '>Eliminar</button>' +
            '</div>' +
          '</div>';
      }).join('');

      // bind
      Array.prototype.forEach.call(listaEl.querySelectorAll('[data-catg-ren]'), function (b) {
        b.addEventListener('click', function () { pedirRenombrar(b.dataset.catgRen); });
      });
      Array.prototype.forEach.call(listaEl.querySelectorAll('[data-catg-del]'), function (b) {
        b.addEventListener('click', function () {
          if (b.disabled) return;
          // P2#2: confirmar con la UI de la app (Promise sí/no), no nativo síncrono.
          confirmarApp('¿Eliminar la categoría?')
            .then(function (ok) { if (ok) eliminarCat(b.dataset.catgDel); });
        });
      });
    });
  }

  /* ---------- agregar ---------- */
  function pedirNueva() {
    if (!core) return;
    var overlay = document.createElement('div');
    overlay.className = 'merma-modal';
    overlay.innerHTML =
      '<div class="alta-modal">' +
        '<div class="merma-modal-hd"><b>+ Nueva categoría</b>' +
          '<button class="merma-modal-cer" data-catg-cerrar aria-label="Cerrar">×</button></div>' +
        '<label class="alta-lb" for="catg-nom">Nombre (ej: Congelados, Lácteos)</label>' +
        '<input class="alta-input" id="catg-nom" type="text" placeholder="Nombre de la categoría" autocomplete="off" spellcheck="false">' +
        '<div class="cifra-acciones" style="margin-top:14px">' +
          '<button class="btn" data-catg-cancelar>Cancelar</button>' +
          '<button class="cta" data-catg-guardar>Crear</button>' +
        '</div>' +
      '</div>';
    function cerrar() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
    overlay.querySelector('[data-catg-cerrar]').addEventListener('click', cerrar);
    overlay.querySelector('[data-catg-cancelar]').addEventListener('click', cerrar);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(); });
    overlay.querySelector('[data-catg-guardar]').addEventListener('click', function () {
      var inp = overlay.querySelector('#catg-nom');
      var nom = (inp.value || '').trim();
      if (!nom) { avisar('Escribe un nombre.'); return; }
      core.categorias.asegurar(nom)
        .then(function (catNueva) {
          // P1-n2 (Opción B, DEC-036): sincronizar la categoría como ENTIDAD al server.
          // Antes solo se guardaba local (lista maestra organizativa DEC-029) y la op
          // no salía → en multi-dispositivo la categoría recién creada no existía en el
          // servidor hasta que un PRODUCTO la propagara por texto. Encolamos una op
          // tipo:'categoria' (el server la upserta por nombre con el id local: semilla
          // de lista). Fire-and-forget: si falla la red, queda en la cola op_pendiente.
          core.sync.registrar({
            tipo: 'categoria', entidad: 'categoria',
            datos: { id: catNueva.id, nombre: catNueva.nombre }
          });
          cerrar();
          core.events.emit('categorias.cambio', { action: 'creada', nombre: nom });
          pintar();
        })
        .catch(function (err) { avisar(err && err.message ? err.message : 'No se pudo crear'); });
    });
    document.body.appendChild(overlay);
  }

  /* ---------- renombrar (propaga a productos + encola sync) ---------- */
  function pedirRenombrar(idCat) {
    if (!core) return;
    core.categorias.porId(idCat).then(function (cat) {
      if (!cat) return;
      var overlay = document.createElement('div');
      overlay.className = 'merma-modal';
      overlay.innerHTML =
        '<div class="alta-modal">' +
          '<div class="merma-modal-hd"><b>Renombrar categoría</b>' +
            '<button class="merma-modal-cer" data-catg-r-cerrar aria-label="Cerrar">×</button></div>' +
          '<label class="alta-lb" for="catg-r-nom">Nuevo nombre</label>' +
          '<input class="alta-input" id="catg-r-nom" type="text" value="' + esc(cat.nombre) + '" autocomplete="off" spellcheck="false">' +
          '<div class="cifra-acciones" style="margin-top:14px">' +
            '<button class="btn" data-catg-r-cancelar>Cancelar</button>' +
            '<button class="cta" data-catg-r-guardar>Renombrar</button>' +
          '</div>' +
        '</div>';
      function cerrar() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
      overlay.querySelector('[data-catg-r-cerrar]').addEventListener('click', cerrar);
      overlay.querySelector('[data-catg-r-cancelar]').addEventListener('click', cerrar);
      overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(); });
      overlay.querySelector('[data-catg-r-guardar]').addEventListener('click', function () {
        var inp = overlay.querySelector('#catg-r-nom');
        var nuevo = (inp.value || '').trim();
        if (!nuevo) { avisar('Escribe un nombre.'); return; }
        core.categorias.renombrar(idCat, nuevo).then(function (res) {
          // P1-n2 (Opción B, DEC-036): además de propagar el texto a los productos
          // (que ya sincronizan por tipo:'producto'), encolamos 1 op tipo:'categoria'
          // con el NOMBRE NUEVO para que el server conozca la categoría renombrada.
          // Crítico para renovar una categoría SIN productos (vacía): no hay producto
          // que lleve el texto nuevo → sin esta op el cambio quedaría solo local.
          core.sync.registrar({
            tipo: 'categoria', entidad: 'categoria',
            datos: { id: idCat, nombre: nuevo }
          });
          // Encola sync de los productos afectados en CADENA SERIAL con sus datos
          // REALES releídos (precio/costo/unidad vigentes locales), solo cambiando
          // el TEXTO categoria a la denominación nueva. NUNCA mandar campos a 0/'':
          // el case 'producto' del backend es last-write-wins y pisaría precio/costo.
          var cola = Promise.resolve();
          res.productos.forEach(function (pInfo) {
            cola = cola.then(function () { return core.store.get('producto', pInfo.id); })
              .then(function (pro) {
                if (!pro) return;
                return core.sync.registrar({
                  tipo: 'producto', entidad: 'producto',
                  datos: {
                    id: pro.id, nombre: pro.nombre, categoria: nuevo,
                    unidad: pro.unidad || 'unidad',
                    precioVenta: Number(pro.precio) || 0,
                    costo: Number(pro.costo) || 0,
                    proveedor: pro.proveedor || pro.proveedorId || ''
                  }
                });
              });
          });
          return cola;
        }).then(function () {
          cerrar();
          core.events.emit('categorias.cambio', { action: 'renombrada', id: idCat });
          pintar();
        }).catch(function (err) {
          avisar(err && err.message ? err.message : 'No se pudo renombrar');
        });
      });
      document.body.appendChild(overlay);
    });
  }

  /* ---------- eliminar ---------- */
  function eliminarCat(idCat) {
    core.categorias.eliminar(idCat).then(function (res) {
      if (!res.ok) { avisar(res.causa || 'No se pudo eliminar'); return; }
      core.events.emit('categorias.cambio', { action: 'eliminada', id: idCat });
      pintar();
    });
  }

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Categorías',
    icono: 'carga',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: function () {},
    onEvento: onEvento
  });
})(window);

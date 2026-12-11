/* ============================================================
 * MÓDULO — mod_editar.js (EDITAR PRODUCTO EXISTENTE, DEC-029)
 *
 * Responsabilidad: editar un producto YA registrado sin pasar por
 * el flujo de recepción (Carga). Acciones:
 *   - RENOMBRAR      (cambiar el nombre)  → producto.id intacto.
 *   - CAMBIAR CATEGORÍA  (elegir de la LISTA MAESTRA o dejar libre)
 *   - CAMBIAR UNIDAD (unidad ↔ granel_kg)
 * Antes de DEC-029 no existía edición de un producto fuera de Carga.
 *
 * Guarda: PERSISTE producto (actualiza `categoria` texto denormalizado
 * y `categoria_id` si eligió una categoría de la lista maestra) y
 * ENCOLA sync en CADENA SERIAL con los datos REALES releídos
 * (last-write-wins: jamás pisar precio/costo con ceros — pitfall 36).
 *
 * Entradas (lee): producto[], stock[], categoria[]
 * Salidas (escribe): producto[] (vía sync)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_editar';
  var core = null;

  var categoriaActiva = 'Todas';
  var busqueda = '';

  function entradas() { return ['producto', 'stock', 'categoria']; }
  function salidas() { return ['producto']; }

  function init(_core) { core = _core; return Promise.resolve(); }

  // P2#2 (DEC-039): aviso propio de la app (core.aviso) en vez del nativo alert.
  function avisar(mensaje, detalle) {
    if (core && typeof core.aviso === 'function') {
      core.aviso({ titulo: 'Aviso', mensaje: mensaje, detalle: detalle || undefined });
      return;
    }
    if (typeof alert === 'function') alert(mensaje);
  }

  function activar() {
    return '' +
      '<h2 class="sec">Editar producto</h2>' +
      '<p class="carga-hint">Elige un producto para renombrarlo, cambiarle la ' +
        'categoría o la unidad (granel/unidad).</p>' +
      '<div id="edit-cats"></div>' +
      '<div class="busc" id="edit-busc-wrap" style="display:none">' +
        '<input id="edit-busca" type="text" placeholder="Buscar producto…" autocomplete="off" spellcheck="false">' +
      '</div>' +
      '<div id="edit-sec" class="est-sec"></div>' +
      '<div id="edit-lista"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    pintar();
    var b = document.getElementById('edit-busca');
    if (b) b.addEventListener('input', function () { busqueda = b.value; pintar(); });
  }

  function onEvento(ev) {
    if (ev.tema === 'carga.completada' || ev.tema === 'datos.limpios' || ev.tema === 'categorias.cambio') {
      if (document.getElementById('edit-lista')) pintar();
    }
  }

  /* ---------- render: estantería seleccionable ---------- */
  function pintar() {
    if (!core) return;
    var L = core.lista;
    var catsEl = document.getElementById('edit-cats');
    var listaEl = document.getElementById('edit-lista');
    var secEl = document.getElementById('edit-sec');
    var bw = document.getElementById('edit-busc-wrap');
    if (!catsEl || !listaEl || !secEl || !bw) return;
    Promise.all([core.store.all('producto'), core.store.all('stock')]).then(function (r) {
      var productos = r[0], stocks = r[1];
      var stockPorId = {}; stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });
      if (!productos.length) {
        listaEl.innerHTML = '<p class="vacio">Aún no hay productos para editar.</p>';
        catsEl.innerHTML = ''; secEl.innerHTML = '';
        return;
      }
      var cats = L.categorias(productos);
      catsEl.innerHTML = L.chips(cats, categoriaActiva);
      Array.prototype.forEach.call(catsEl.querySelectorAll('.cat-chip'), function (chip) {
        chip.addEventListener('click', function () { categoriaActiva = chip.dataset.cat; pintar(); });
      });
      var dentro = categoriaActiva !== 'Todas';
      bw.style.display = dentro ? 'none' : '';
      var lista = dentro
        ? L.ordenar(L.seleccionar(productos, categoriaActiva))
        : L.buscar(L.ordenar(productos), busqueda);
      secEl.innerHTML = dentro ? 'Elige un producto de <b>' + categoriaActiva + '</b>' : 'Todos los productos';
      if (!lista.length) {
        listaEl.innerHTML = '<p class="vacio">Sin productos' + (busqueda ? ' para «' + busqueda + '»' : ' en esta categoría') + '.</p>';
        return;
      }
      listaEl.innerHTML = lista.map(function (p) {
        var st = stockPorId[p.id] || 0;
        var subTxt = 'stock ' + (p.unidad === 'granel_kg' ? st + ' kg' : st + ' un') +
          (p.categoria ? ' · ' + p.categoria : '');
        return core.lista.fila(p, { stock: st, sub: subTxt,
          accion: '<button class="soli-acc go" data-edit2="' + p.id + '" style="position:static">Editar</button>' });
      }).join('');
      listaEl.innerHTML += '<div id="edit-modal-host" style="display:none"></div>';
      Array.prototype.forEach.call(listaEl.querySelectorAll('[data-edit2]'), function (b) {
        b.addEventListener('click', function (e) { e.stopPropagation(); abrirEditar(b.dataset.edit2); });
      });
    });
  }

  /* ---------- modal de edición ---------- */
  function abrirEditar(pid) {
    if (!core) return;
    Promise.all([core.store.get('producto', pid), core.categorias.listar()]).then(function (r) {
      var p = r[0]; var cats = r[1];
      if (!p) return;
      var estado = { nombre: p.nombre, categoria_id: p.categoria_id || '', unidad: p.unidad || 'unidad' };
      var overlay = document.createElement('div');
      overlay.className = 'merma-modal form-screen';
      overlay.innerHTML =
        '<div class="form-pant">' +
          '<div class="form-hd"><b>Editar · ' + esc(p.nombre) + '</b>' +
            '<button class="merma-modal-cer" data-ed-cerrar aria-label="Cerrar">×</button></div>' +
          '<div class="form-sub">Cambia los datos y guarda.</div>' +
          '<label class="campo-form">' +
            '<span class="lb">Nombre <span class="req">*</span></span>' +
            '<input class="campo-input" id="ed-nombre" type="text" value="' + esc(p.nombre) + '" autocomplete="off" spellcheck="false">' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Unidad</span>' +
            '<span class="alta-unidad" id="ed-unidad">' +
              '<button class="seg" data-edu="unidad">Unidad</button>' +
              '<button class="seg" data-edu="granel_kg">Granel (kg)</button>' +
            '</span>' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Categoría</span>' +
            '<span class="alta-cats" id="ed-cats"></span>' +
            '<div id="ed-cat-libre" style="margin-top:8px;display:none">' +
              '<input class="campo-input" id="ed-categoria-libre" placeholder="Categoría libre (si no está en la lista)…">' +
            '</div>' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Nombre corto <span class="opt">(opcional)</span></span>' +
            '<input class="campo-input" id="ed-alias" type="text" value="' + esc(p.alias || '') + '" ' +
              'placeholder="Como le dices tú: Ej. coca de 3" autocomplete="off" spellcheck="false">' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Código de barras <span class="opt">(opcional)</span></span>' +
            '<input class="campo-input" id="ed-codigo" type="text" value="' + esc(p.codigoBarras || '') + '" ' +
              'placeholder="Escríbelo o escanéalo aquí" autocomplete="off" spellcheck="false">' +
            // DEC-C6-01: mismo botón que en el alta. Sin esto, un producto ya
            // creado no podía recibir su código de barras/QR (teclearlo a mano
            // es inviable en un teléfono).
            '<button type="button" class="esc-campo-btn" data-ed-escanear>' +
              '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
                '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" ' +
                  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
                '<path d="M7 8v8M10 8v8M13 8v8M16 8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
              '</svg> Escanear' +
            '</button>' +
            '<span class="ayuda" id="ed-codigo-aviso"></span>' +
          '</label>' +
          '<button class="form-acc sec" data-ed-cancelar>Cancelar</button>' +
          '<button class="form-acc" data-ed-guardar style="margin-top:8px">Guardar cambios</button>' +
        '</div>';

      function marcarUnidad() {
        Array.prototype.forEach.call(overlay.querySelectorAll('[data-edu]'), function (seg) {
          seg.classList.toggle('on', seg.dataset.edu === estado.unidad);
        });
      }
      function pintarCatsSeleccion() {
        var cont = overlay.querySelector('#ed-cats');
        var chips = (cats || []).map(function (c) {
          var on = c.id === estado.categoria_id ? ' on' : '';
          return '<button class="mini-chip' + on + '" data-edcat="' + c.id + '">' + esc(c.nombre) + '</button>';
        });
        cont.innerHTML = chips.join('');
        // vincula
        Array.prototype.forEach.call(cont.querySelectorAll('[data-edcat]'), function (ch) {
          ch.addEventListener('click', function () {
            estado.categoria_id = ch.dataset.edcat;
            estado.libre = '';
            var lb = overlay.querySelector('#ed-categoria-libre'); if (lb) lb.value = '';
            overlay.querySelector('#ed-cat-libre').style.display = 'none';
            Array.prototype.forEach.call(cont.querySelectorAll('[data-edcat]'), function (x) { x.classList.remove('on'); });
            ch.classList.add('on');
          });
        });
      }

      function cerrar() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
      overlay.querySelector('[data-ed-cerrar]').addEventListener('click', cerrar);
      overlay.querySelector('[data-ed-cancelar]').addEventListener('click', cerrar);
      overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(); });
      // unidad
      marcarUnidad();
      Array.prototype.forEach.call(overlay.querySelectorAll('[data-edu]'), function (seg) {
        seg.addEventListener('click', function () { estado.unidad = seg.dataset.edu; marcarUnidad(); });
      });
      // categorías de la lista maestra + opción libre
      pintarCatsSeleccion();
      /* si la categoría actual del producto no está en la lista maestra,
         muestra un input libre preseleccionado con su texto (migración transparente) */
      var catActualEnLista = (cats || []).some(function (c) {
        return c.id === p.categoria_id || c.nombre === p.categoria;
      });
      if (!catActualEnLista && p.categoria) { estado.libre = p.categoria; }
      if (estado.libre !== undefined) {
        var contLibre = overlay.querySelector('#ed-cat-libre');
        contLibre.style.display = '';
        var inpL = overlay.querySelector('#ed-categoria-libre'); if (inpL) inpL.value = estado.libre || '';
      }
      // DEC-C4-03: aviso en vivo del código (no bloquea; solo informa).
      var inpCodEd = overlay.querySelector('#ed-codigo');
      var avisoCodEd = overlay.querySelector('#ed-codigo-aviso');
      if (inpCodEd) {
        inpCodEd.addEventListener('input', function () {
          if (!avisoCodEd) return;
          if (!core.identificacion) { avisoCodEd.textContent = ''; return; }
          var c = core.identificacion.normalizarCodigo(inpCodEd.value);
          if (!c) { avisoCodEd.textContent = ''; return; }
          if (!core.identificacion.validarEAN(c) && !core.identificacion.esCodigoDeBalanza(c)) {
            avisoCodEd.textContent = 'Aviso: el código no cuadra con el estándar. Se guarda igual.';
          } else {
            avisoCodEd.textContent = '';
          }
        });
      }

      // ---- DEC-C6-01: escanear DIRECTO al campo (mismo overlay que el alta) ----
      // El código se acepta TAL CUAL: normalizarCodigo borraría el punto de la URL
      // de un QR y el código guardado no volvería a coincidir jamás al leerlo.
      var bEscEd = overlay.querySelector('[data-ed-escanear]');
      if (bEscEd) {
        bEscEd.addEventListener('click', function () {
          if (!core.escaner_ui) {
            if (avisoCodEd) avisoCodEd.textContent = 'El lector no está disponible. Escribe el código a mano.';
            return;
          }
          core.escaner_ui.abrir({
            titulo: 'Escanear para este producto',
            contexto: 'campo',
            catalogo: [],
            alEscribir: function (cod) {
              if (!inpCodEd) return;
              inpCodEd.value = cod;
              try { inpCodEd.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
              if (avisoCodEd) avisoCodEd.textContent = 'Código leído. Se guarda al confirmar.';
            }
          });
        });
      }

      overlay.querySelector('[data-ed-guardar]').addEventListener('click', function () {
        var inpNom = overlay.querySelector('#ed-nombre');
        if (!inpNom) return;
        var nom = (inpNom.value || '').trim();
        if (!nom) { avisar('El nombre no puede quedar vacío.'); return; }
        if (overlay.querySelector('#ed-cat-libre').style.display === '') {
          var inpLibre = overlay.querySelector('#ed-categoria-libre');
          if (inpLibre && inpLibre.value && inpLibre.value.trim()) {
            // categoría libre (texto): la ligamos a la lista maestra vía asegurar
            estado.libreTxt = inpLibre.value.trim();
            estado.categoria_id = '';
          }
        }
        // DEC-C4-02: nombre corto y código de barras (opcionales).
        var inpAliasEd = overlay.querySelector('#ed-alias');
        estado.alias = idAlias(inpAliasEd && inpAliasEd.value);
        estado.codigoBarras = idCodigo(inpCodEd && inpCodEd.value);
        // DEC-C4-03.3: el código no se roba a otro producto (se avisa a quién
        // pertenece). Se permite CONSERVAR el propio (editar sin romper).
        guardarCambios(p, estado, nom).then(cerrar).catch(function (err) { avisar(err && err.message ? err.message : 'No se pudo guardar'); });
      });
      document.body.appendChild(overlay);
    });
  }

  /* DEC-C4-02, con DEGRADACIÓN ELEGANTE (DEC-007): si core.identificacion no
   * estuviera cargado, editar un producto debe seguir funcionando (sin esos
   * campos) en vez de reventar. '' = sin dato. */
  function idAlias(x) {
    return (core.identificacion && core.identificacion.normalizarAlias)
      ? core.identificacion.normalizarAlias(x) : String(x || '').trim();
  }
  function idCodigo(x) {
    // [DEC-C6-01] Misma regla que en el alta (mod_carga): una BARRA se normaliza
    // (separadores = ruido); un QR es TEXTO LIBRE y conserva su forma, porque en
    // `https://miweb.cl/p/123` el punto es parte del dato y limpiarlo haría que
    // el código guardado no vuelva a coincidir con lo leído por la cámara.
    // Se distingue por CONTENIDO: si tras quitar separadores queda solo dígitos,
    // es barra; si no, es texto libre.
    var s = String(x === null || x === undefined ? '' : x).replace(/^\s+|\s+$/g, '');
    if (!s) return '';
    if (core.identificacion && core.identificacion.normalizarCodigo) {
      var limpio = core.identificacion.normalizarCodigo(s);
      if (/^\d+$/.test(limpio)) return limpio;
      return s;
    }
    var simple = s.toLowerCase().replace(/[\s\-._]/g, '');
    if (/^\d+$/.test(simple)) return simple;
    return s;
  }

  /* ---------- persistir + sync ---------- */
  function guardarCambios(p, estado, nuevoNombre) {
    var store = core.store;
    // construir categoría final
    var resolveCat;
    if (estado.categoria_id) {
      resolveCat = core.categorias.porId(estado.categoria_id).then(function (c) { return c; });
    } else if (estado.libreTxt && String(estado.libreTxt).trim()) {
      resolveCat = core.categorias.asegurar(String(estado.libreTxt).trim());
    } else {
      resolveCat = Promise.resolve(null);
    }
    return resolveCat.then(function (cat) {
      var catNombre = cat ? cat.nombre : '';
      var catId = cat ? cat.id : '';
      if (catId) {
        p.categoria_id = catId;
        p.categoria = catNombre;
      } else {
        // sin categoría elegida: quita ligado previo
        p.categoria_id = '';
        p.categoria = '';
      }
      p.nombre = nuevoNombre;
      p.unidad = estado.unidad;
      // DEC-C4-02: identificación rápida (aditivo, retrocompatible).
      p.alias = idAlias(estado.alias);
      p.codigoBarras = idCodigo(estado.codigoBarras);
      // DEC-C4-03.3: si el código ya es de OTRO producto, se avisa y NO se guarda.
      // (Conservar el propio sí se permite: es el caso de editar sin romper.)
      return core.store.all('producto').then(function (todos) {
        if (p.codigoBarras && core.identificacion && !core.identificacion.codigoLibre(todos, p.codigoBarras, p.id)) {
          var dueno = null;
          (todos || []).forEach(function (x) {
            if (!dueno && x && x.id !== p.id &&
                idCodigo(x.codigoBarras) === p.codigoBarras) dueno = x;
          });
          throw new Error('Ese código ya está en "' + ((dueno && dueno.nombre) || 'otro producto') +
            '". Quítaselo primero a ese producto o usa otro código.');
        }
        var mejorado = {
          id: p.id, nombre: p.nombre, categoria: p.categoria || '',
          unidad: p.unidad || 'unidad',
          precioVenta: Number(p.precio) || 0, costo: Number(p.costo) || 0,
          proveedor: p.proveedor || p.proveedorId || '',
          alias: p.alias, codigoBarras: p.codigoBarras
        };
        return store.set('producto', p).then(function () {
          return core.sync.registrar({ tipo: 'producto', entidad: 'producto', datos: mejorado });
        });
      });
    });
  }

  function desactivar() { categoriaActiva = 'Todas'; busqueda = ''; }

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Editar',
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

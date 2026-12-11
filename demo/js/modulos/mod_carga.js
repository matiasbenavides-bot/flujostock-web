/* ============================================================
 * MÓDULO 1 — mod_carga.js
 * Recepción de mercadería (selección de lo que llega)
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. No importa otros módulos.
 *
 * RESPONSABILIDAD (DEC-021 + DEC-023, 2026-09-02):
 *  - Flujo de RECEPCIÓN de mercadería en la sección "Productos".
 *    El dueño describió (2026-09-02): "en productos/carga debe
 *    salir una sección para SELECCIONAR productos, luego seleccionar
 *    precios y si es a granel o unidad. Y por último se resetea y
 *    se va a otra sección para CONFIRMAR LLEGADA".
 *  - Paso 1 (seleccionar): estantería de los productos del catálogo
 *    (chips de categoría + filas). Tocar una fila la MARCA para este
 *    lote (no la duplica). Si aún no existe el producto de una
 *    categoría, la categoría vacía ofrece crear uno al marcarlo
 *    (opcional en esta iteración; lo esencial es marcar existentes).
 *  - Paso 2 (precio/tipo): para cada seleccionado, fijar PRECIO DE
 *    VENTA, COSTO (separado) y si es UNIDAD o GRANEL (kg).
 *  - Confirmar : guarda el LOTE en colección `recepcion` (pendiente),
 *    RESETEA la selección y NAVEGA a Reposición (sección) para que el
 *    dueño CONFIRME LA LLEGADA y fije la CANTIDAD recibida (ahí se
 *    suma al stock real). Esto conecta el alta de Carga con el gesto
 *    de reposición.
 *
 * DECISIÓN DE PRECIOS: `precio` = lo que cobra al cliente; `costo` =
 * lo que paga a la distribuidora (mermas/capital del local usan costo).
 * Ambos van separados y son obligatorios de fijar en el paso 2 del lote.
 *
 * Salidas (contrato de datos §5.5):
 *   producto[]  → actualiza precio/costo/unidad de los seleccionados
 *   recepcion[] → escribe el lote pendiente (a confirmar en Reposición)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_carga';
  var core = null;

  // categorías sugeridas para crear un producto nuevo (chips del modal)
  var CATEGORIAS = ['Panadería', 'Lácteos', 'Bebidas', 'Cecinas', 'Abarrotes', 'Limpieza', 'Otros'];

  // escapa texto para insertarlo seguro en HTML del overlay de alta
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  // estado del flujo de selección
  var categoriaActiva = 'Todas';  // chip de estantería activo
  var busqueda = '';              // texto del buscador accesorio
  var seleccion = [];             // ids de productos marcados en este lote
  var paso = 1;                   // 1=seleccionar, 2=precios
  var editadosEnLote = {};        // P1-n3: {productoId:true} de los que toqué precio/
                                  // costo/unidad en ESTE lote (para sincronizar los
                                  // cambios al confirmar — solo los editados, DEC-036)

  function entradas() { return ['producto', 'stock', 'recepcion']; }
  function salidas() { return ['producto', 'recepcion']; }

  function init(_core) { core = _core; return Promise.resolve(); }

  // P2#2: aviso PROPIO de la app (core.aviso -> modal .merma-modal, DEC-039) en
  // vez del nativo. Si core.aviso no está disponible (entorno de test sin
  // confirm.js), degrada al alert nativo (stub en tests / nativo en browser) para
  // no romper el flujo informado. Fire-and-forget.
  function avisar(mensaje, detalle) {
    if (core && typeof core.aviso === 'function') {
      core.aviso({ titulo: 'Aviso', mensaje: mensaje, detalle: detalle || undefined });
      return;
    }
    if (typeof alert === 'function') alert(mensaje);
  }

  function idNuevo(prefix) { return prefix + '-' + Date.now().toString(36); }

  /* ---------------- VISTA (2 pasos, muestro/oculto por JS) ---------------- */
  function activar() {
    return '' +
      // ===== CARGA RÁPIDA POR ESCANEO (2026-12-04) =====
      // Va ARRIBA de todo a propósito: es la forma más rápida de dar de alta
      // un producto (escanea → confirma → listo) y es la que hace viable
      // cargar un almacén de 800 SKU en horas y no en días.
      // Si el código ya es tuyo NO duplica; si el código está en la
      // biblioteca, autocompleta nombre y categoría.
      '<div class="card" id="rec-rapida-card">' +
        '<div class="t">Carga rápida</div>' +
        '<p class="carga-hint" style="margin-bottom:9px">Escanea el código de barras y confirma. ' +
          'Es la forma más rápida de agregar un producto.</p>' +
        '<button class="btn go" id="rec-scan-alta" style="width:100%">Escanear y agregar producto</button>' +
        '<div class="busc" style="margin-top:9px;display:flex">' +
          '<input id="rec-scan-manual" type="text" placeholder="o escribe el código…" ' +
            'autocomplete="off" spellcheck="false" inputmode="numeric">' +
          '<button class="busc-scan" id="rec-scan-manual-go" type="button" aria-label="Buscar código">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' +
              '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" ' +
                'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
            '</svg>' +
          '</button>' +
        '</div>' +
      '</div>' +

      '<h2 class="sec">Recepción · 1 de 2 · Selecciona lo que llega</h2>' +
      '<p class="carga-hint">Marca los productos que vas a recibir. ' +
        'Luego fija su precio de venta y costo, y finaliza para confirmar la llegada.</p>' +

      // ---- PASO 1: seleccionar (estantería) ----
      '<div id="rec-paso1">' +
        '<button class="btn go" id="rec-agregar-nuevo" style="width:100%;margin-bottom:8px">+ Producto que no aparece</button>' +
        '<button class="cta" id="rec-ir-precios" style="margin-top:2px;display:none">' +
          'Continuar a precios (<span id="rec-n">0</span>) →</button>' +
        '<div id="rec-chips"></div>' +
        '<div class="busc" id="rec-busc-wrap" style="display:none">' +
          '<input id="rec-busca" type="text" placeholder="Buscar producto…" autocomplete="off" spellcheck="false">' +
        '</div>' +
        '<div id="rec-sec" class="est-sec"></div>' +
        '<div id="rec-lista"><p class="vacio">Cargando…</p></div>' +
      '</div>' +

      // ---- PASO 2: precios/tipo ----
      '<div id="rec-paso2" style="display:none">' +
        '<p class="carga-hint">Define como venderás lo recibido. Precio = lo que ' +
          'cobras; Costo = lo que pagaste por cada unidad.</p>' +
        '<div id="rec-precios"></div>' +
        '<button class="cta" id="rec-confirmar">Confirmar y pasar a recibir</button>' +
      '</div>' +

      // ================= DIAGNÓSTICO DEL ESCÁNER (DEC-FS-09, 2026-10-01) ========
      // POR QUÉ EXISTE: el Dueño reportó «el escáner detecta pero dice que no es
      // registrado» y «no se guarda por alguna razón», y no había forma de ver
      // DÓNDE se rompía la cadena (leer → guardar → encontrar). Sin esto, la
      // única salida era adivinar desde el código. Esta pantalla hace visible el
      // ESTADO REAL en el aparato: qué códigos están guardados de verdad, y una
      // prueba que dice por qué un código no se encuentra.
      // =========================================================================
      '<h2 class="sec">Diagnóstico del escáner</h2>' +
      '<details class="diag-box" id="diag-esc">' +
        '<summary>Ver si los códigos quedaron guardados</summary>' +
        '<div id="diag-resumen" class="diag-resumen"><p class="vacio">Calculando…</p></div>' +
        '<div class="diag-prueba">' +
          '<label class="campo-form">' +
            '<span class="lb">Probar un código</span>' +
            '<input class="campo-input" id="diag-inp" type="text" ' +
              'placeholder="Escanea o pega el código aquí" autocomplete="off" spellcheck="false">' +
            '<button type="button" class="esc-campo-btn" id="diag-escanear">' +
              '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
                '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" ' +
                  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
              '</svg> Escanear' +
            '</button>' +
          '</label>' +
          '<div id="diag-resultado"></div>' +
        '</div>' +
        '<div id="diag-lista"></div>' +
      '</details>';
  }

  function despuesMontar() {
    pintarPaso1();

    // ===== CARGA RÁPIDA POR ESCANEO (2026-12-04) =====
    var bScanAlta = document.getElementById('rec-scan-alta');
    if (bScanAlta && !bScanAlta._v) {
      bScanAlta._v = true;
      bScanAlta.addEventListener('click', function () { escanearParaAlta(); });
    }
    var bScanGo = document.getElementById('rec-scan-manual-go');
    if (bScanGo && !bScanGo._v) {
      bScanGo._v = true;
      bScanGo.addEventListener('click', function () {
        var i = document.getElementById('rec-scan-manual');
        var cod = i ? String(i.value || '').trim() : '';
        if (!cod) return;
        if (i) i.value = '';
        altaPorCodigo(cod);
      });
    }
    var iManual = document.getElementById('rec-scan-manual');
    if (iManual && !iManual._v) {
      iManual._v = true;
      iManual.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter') return;
        var cod = String(iManual.value || '').trim();
        if (!cod) return;
        iManual.value = '';
        altaPorCodigo(cod);
      });
    }

    // buscador accesorio (paso 1)
    var b = document.getElementById('rec-busca');
    if (b) b.addEventListener('input', function () { busqueda = b.value; pintarPaso1(); });

    // "continuar a precios"
    var ir = document.getElementById('rec-ir-precios');
    if (ir) ir.addEventListener('click', irAPrecios);

    // "+ Producto que no aparece" → alta de un producto nuevo
    var agregar = document.getElementById('rec-agregar-nuevo');
    if (agregar) agregar.addEventListener('click', pedirProductoNuevo);

    // "confirmar lote"
    var conf = document.getElementById('rec-confirmar');
    if (conf) conf.addEventListener('click', confirmarLote);

    // Diagnóstico del escáner (DEC-FS-09): se pinta al abrir el desplegable.
    montarDiagnostico();
  }

  /* ==========================================================================
   * DIAGNÓSTICO DEL ESCÁNER (DEC-FS-09, 2026-10-01)
   *
   * POR QUÉ EXISTE: el Dueño reportó «el escáner detecta el producto pero dice
   * que no es registrado» y «no se guarda por alguna razón». El código se veía
   * correcto en cada pieza por separado, así que seguir leyendo fuente no
   * resolvía nada: hacía falta VER el estado real en el aparato. Esta pantalla
   * muestra la cadena completa —leer → guardar → encontrar— y dice dónde se
   * rompe, sin adivinar.
   * ========================================================================== */

  function montarDiagnostico() {
    var caja = document.getElementById('diag-esc');
    if (!caja || caja._montado) return;
    caja._montado = true;

    // La prueba se recalcula al abrir (el catálogo cambia con cada carga).
    caja.addEventListener('toggle', function () { if (caja.open) pintarDiagnostico(); });
    pintarDiagnostico();

    var inp = document.getElementById('diag-inp');
    if (inp) inp.addEventListener('input', function () { probarCodigo(inp.value); });

    var bE = document.getElementById('diag-escanear');
    if (bE && !bE._diagScan) {
      bE._diagScan = true;
      bE.addEventListener('click', function () {
        if (!core.escaner_ui || typeof core.escaner_ui.abrir !== 'function') {
          avisar('El lector no está disponible en este dispositivo.');
          return;
        }
        core.escaner_ui.abrir({
          titulo: 'Probar código',
          contexto: 'campo',
          catalogo: [],
          // [DEC-FS-08] alEscribir se llama tanto por cámara como a mano.
          alEscribir: function (cod) {
            if (inp) { inp.value = cod; probarCodigo(cod); }
          }
        });
      });
    }
  }

  /** Resumen: cuántos productos hay y cuántos tienen código guardado DE VERDAD. */
  function pintarDiagnostico() {
    var resumen = document.getElementById('diag-resumen');
    var lista = document.getElementById('diag-lista');
    if (!resumen || !core) return;

    core.store.all('producto').then(function (todos) {
      var conCodigo = [], sinCodigo = [];
      (todos || []).forEach(function (p) {
        var c = String(p.codigoBarras || '').trim();
        if (c) conCodigo.push({ p: p, c: c }); else sinCodigo.push(p);
      });

      var total = (todos || []).length;
      var clase = conCodigo.length ? 'good' : (total ? 'med' : '');
      resumen.innerHTML =
        '<div class="alert ' + (clase || 'med') + '" style="margin:0 0 8px">' +
          '<div><b>' + conCodigo.length + ' de ' + total + ' productos tienen código guardado</b>' +
          '<span>' + (sinCodigo.length
            ? 'Los ' + sinCodigo.length + ' sin código NO se pueden encontrar al escanear.'
            : 'Todos se pueden encontrar al escanear.') + '</span></div>' +
        '</div>';

      if (!lista) return;
      if (!total) { lista.innerHTML = ''; return; }

      // La lista muestra el CÓDIGO que quedó guardado (lo que el escáner busca).
      // Verlo es lo que responde «¿se guardó o no?» sin adivinar.
      lista.innerHTML =
        '<h3 class="diag-h">Códigos guardados</h3>' +
        (conCodigo.length
          ? conCodigo.map(function (x) {
              return '<div class="diag-fila"><b>' + esc(x.p.nombre) + '</b>' +
                '<code>' + esc(x.c) + '</code></div>';
            }).join('')
          : '<p class="vacio">Todavía ningún producto tiene código.</p>') +
        (sinCodigo.length
          ? '<h3 class="diag-h">Sin código (' + sinCodigo.length + ')</h3>' +
            sinCodigo.slice(0, 30).map(function (p) {
              return '<div class="diag-fila sin-cod"><b>' + esc(p.nombre) + '</b>' +
                '<span>sin código</span></div>';
            }).join('') +
            (sinCodigo.length > 30 ? '<p class="vacio">y ' + (sinCodigo.length - 30) + ' más…</p>' : '')
          : '');
    }).catch(function () {
      resumen.innerHTML = '<p class="vacio">No se pudo leer el catálogo.</p>';
    });
  }

  /**
   * Prueba un código contra el catálogo guardado y EXPLICA el resultado.
   * Es el corazón del diagnóstico: no dice solo «no está», dice POR QUÉ.
   */
  function probarCodigo(codigo) {
    var res = document.getElementById('diag-resultado');
    if (!res) return;
    var limpio = String(codigo || '').trim();
    if (!limpio) { res.innerHTML = ''; return; }

    if (!core.identificacion) { res.innerHTML = '<p class="vacio">Falta el módulo de identificación.</p>'; return; }

    core.store.all('producto').then(function (todos) {
      var IDm = core.identificacion;
      var idx = IDm.indicePorCodigo(todos);
      var comoBarra = IDm.normalizarCodigo(limpio);
      var comoTexto = IDm.normalizarTextoQR(limpio);
      var esQR = !/^\d+$/.test(comoBarra);
      var pid = IDm.buscarPorCodigo(idx, limpio);

      if (pid) {
        var p = (todos || []).filter(function (x) { return String(x.id) === String(pid); })[0];
        res.innerHTML = '<div class="alert good"><div><b>Encontrado</b>' +
          '<span>Este código es de «' + esc(p ? p.nombre : pid) + '».</span></div></div>';
        return;
      }

      // No está. Antes de decir «no está», se busca si algún producto guardado
      // tiene un código PARECIDO (mismos dígitos sin separadores, o contención).
      // Eso distingue «el producto no existe» de «existe pero la clave quedó
      // distinta» — que es el defecto que buscamos y no se ve mirando el índice.
      var parecidos = [];
      (todos || []).forEach(function (p) {
        var c = String(p.codigoBarras || '');
        if (!c) return;
        var cb = IDm.normalizarCodigo(c);
        var ct = IDm.normalizarTextoQR(c);
        if (cb === comoBarra || ct === comoTexto || cb === comoTexto ||
            (comoBarra && (cb.indexOf(comoBarra) !== -1 || comoBarra.indexOf(cb) !== -1))) {
          parecidos.push({ nombre: p.nombre, guardado: c });
        }
      });

      var extra = '';
      if (parecidos.length) {
        // Esto es un HALLAZGO: el producto SÍ tiene el código, pero guardado de
        // otra forma. Es exactamente el caso «registrado y no encontrado».
        extra = '<div class="alert med" style="margin-top:6px"><div>' +
          '<b>Pero hay ' + parecidos.length + ' producto(s) con un código parecido</b>' +
          '<span>' + parecidos.map(function (x) {
            return '«' + esc(x.nombre) + '» guardado como <code>' + esc(x.guardado) + '</code>';
          }).join('<br>') + '</span></div></div>' +
          '<p class="diag-nota">El código SÍ está guardado, pero con otra forma: ' +
          'por eso el escáner no lo encuentra. Copiá cómo quedó guardado para el reporte.</p>';
      } else {
        extra = '<p class="diag-nota">Si el producto existe pero sale «sin código» arriba, ' +
          'falta guardarlo: ábrelo, toca «Escanear» junto al campo Código y guarda.</p>';
      }

      res.innerHTML = '<div class="alert med"><div><b>No está en tu catálogo</b>' +
        '<span>Se buscó <code>' + esc(comoBarra.slice(0, 40)) + '</code>' +
        (comoTexto !== comoBarra ? ' y como texto <code>' + esc(comoTexto.slice(0, 40)) + '</code>' : '') +
        '. Ningún producto guardado tiene esa clave.</span></div></div>' + extra;
    });
  }

  function onEvento(ev) {
    if (ev.tema === 'carga.completada' || ev.tema === 'datos.limpios') {
      if (document.getElementById('rec-lista')) pintarPaso1();
    }
  }

  /* ---------- PASO 1: listar productos por categoría + marcar ---------- */
  function pintarPaso1() {
    if (!core) return;
    var L = core.lista;
    Promise.all([core.store.all('producto'), core.store.all('stock')]).then(function (r) {
      var productos = r[0], stocks = r[1];
      var chipsEl = document.getElementById('rec-chips');
      var secEl = document.getElementById('rec-sec');
      var listaEl = document.getElementById('rec-lista');
      var bW = document.getElementById('rec-busc-wrap');
      if (!chipsEl || !listaEl) return;

      // stock por producto
      var stockPorId = {};
      stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });

      var cats = L.categorias(productos);
      // si aún no hay ninguna categoría, ponemos sugeridas para que se pueda
      // "ver" un lienzo (los productos reales vienen de producto[]).
      chipsEl.innerHTML = L.chips(cats, categoriaActiva);
      Array.prototype.forEach.call(chipsEl.querySelectorAll('.cat-chip'), function (chip) {
        chip.addEventListener('click', function () {
          categoriaActiva = chip.dataset.cat;
          pintarPaso1();
        });
      });

      var dentro = categoriaActiva !== 'Todas';
      // DEC-C4-04 (2026-09-23): el buscador queda visible dentro del estante.
      bW.style.display = '';

      // lista (sin categoría = todos con busqueda; con categoría = filtro + búsqueda)
      var lista = L.ordenar(L.seleccionar(productos, categoriaActiva));
      if (busqueda) lista = L.buscar(lista, busqueda);   // aporta SIEMPRE (multi-campo)

      var subTitulo = (categoriaActiva === 'Todas')
        ? 'Todos tus productos' + (busqueda ? ' · filtro «' + busqueda + '»' : '')
        : 'Estante <b>' + categoriaActiva + '</b>' + (busqueda ? ' · «' + busqueda + '»' : '');
      secEl.innerHTML = subTitulo;

      if (!lista.length) {
        listaEl.innerHTML = '<p class="vacio">No hay productos todavía. ' +
          'Agrega el primero con el alta de producto (sección habilitada para ello) o ' +
          'marca los que ya existen.</p>';
        return;
      }

      listaEl.innerHTML = lista.map(function (p) {
        var enSel = seleccion.indexOf(p.id) !== -1;
        var stock = stockPorId[p.id] || 0;
        var sub = 'stock ' + (p.unidad === 'granel_kg' ? stock + ' kg' : stock + ' un') +
          (p.precio ? ' · ' + core.tokens.fmtCLP(p.precio) : ' · sin precio');
        return '' +
          '<div class="rec-item' + (enSel ? ' on' : '') + '" data-rec="' + p.id + '" role="button" tabindex="0">' +
            '<span class="chk-rec">' + (enSel ? '✓' : '+') + '</span>' +
            '<div class="nm"><b>' + p.nombre + '</b><span class="stock">' + sub + '</span></div>' +
          '</div>';
      }).join('');

      // bind toques en cada fila
      Array.prototype.forEach.call(listaEl.querySelectorAll('[data-rec]'), function (f) {
        f.addEventListener('click', function () { toggleSeleccion(f.dataset.rec); });
      });
    });
  }

  /** marca/desmarca un producto para este lote y actualiza el contador */
  function toggleSeleccion(pid) {
    var i = seleccion.indexOf(pid);
    if (i === -1) seleccion.push(pid); else seleccion.splice(i, 1);
    var n = document.getElementById('rec-n'); if (n) n.textContent = seleccion.length;
    var ir = document.getElementById('rec-ir-precios');
    if (ir) ir.style.display = seleccion.length ? '' : 'none';
    pintarPaso1();  // refleja marcas visualmente
  }

  /** Alta de producto como PANTALLA (formulario estandarizado `.campo-form`).
   *  "Una interfaz para cada función que rellena datos" (enfoque B aprobado
   *  2026-09-03): al ser un formulario LARGO (nombre/categoría/unidad/precio/
   *  costo) se muestra en una pantalla de texto clara (no modal pequeño que se
   *  apile sobre la estantería), con scroll y campos legibles para el teclado.
   *  Se cierra guardando el producto con guardarNuevo (persist + sync) y lo
   *  marca para incluir en el lote (como antes). */
  /* ============================================================
   * CARGA RÁPIDA POR ESCANEO (2026-12-04)
   *
   * PROBLEMA QUE RESUELVE: cargar un almacén de 800 SKU a mano son ~4,4
   * horas. Es el muro de adopción: sin datos la app no sirve, y si cargarla
   * cuesta una jornada entera, el almacenero no la usa.
   *
   * SE VERIFICÓ con APIs reales que la biblioteca NO se puede descargar:
   * OpenFoodFacts devuelve "product not found" para todos los EAN chilenos
   * probados (prefijo 780) y UPCitemdb rechaza el formato. Por eso la
   * estrategia es Camino 3 (aprobada por el Dueño): la biblioteca se
   * construye como SUBPRODUCTO del trabajo real, no antes de tener clientes.
   *
   * TRES CASOS, tres comportamientos distintos:
   *   1) código NUEVO        → formulario con el código puesto
   *   2) código YA TUYO      → avisa y NO duplica (un código repetido haría
   *                            que el escáner agregue el producto equivocado
   *                            a la canasta = venta mal cobrada, DEC-C4-03.3)
   *   3) código en BIBLIOTECA→ autocompleta nombre y categoría
   * ============================================================ */

  /** Abre la cámara y, al leer, sigue con el alta. */
  function escanearParaAlta() {
    if (!core || !core.escaner_ui || typeof core.escaner_ui.abrir !== 'function') {
      avisar('Este teléfono no tiene escáner disponible. Escribe el código a mano.');
      return;
    }
    core.escaner_ui.abrir({
      titulo: 'Escanear producto nuevo',
      // La API real del escáner entrega un OBJETO con {estado, codigo, ...},
      // no el texto pelado. Se comprueba `estado` antes de usar el código:
      // si el lector falla, se avisa en vez de seguir con basura.
      onCodigo: function (r) {
        if (!r || !r.codigo) {
          avisar('No se pudo leer el código. Inténtalo otra vez o escríbelo a mano.');
          return;
        }
        if (r.estado === 'encontrado' && r.productoId) {
          // Ya existe en el catálogo: el escáner ya lo resolvió.
          avisar('Este código ya está en tu catálogo. No se agregó de nuevo.');
          return;
        }
        altaPorCodigo(r.codigo);
      }
    });
  }

  /**
   * Punto de entrada del alta por código (venga de cámara o de tecleado).
   * Decide cuál de los tres casos aplica.
   */
  function altaPorCodigo(codigoBruto) {
    var cod = idCodigo(codigoBruto);
    if (!cod) return;

    Promise.all([core.store.all('producto'), cargarBiblioteca()]).then(function (r) {
      var productos = r[0] || [];
      var bib = r[1] || [];

      // ---- CASO 2: el código YA ES TUYO → no duplicar ----
      var dueno = null;
      for (var i = 0; i < productos.length; i++) {
        var pc = productos[i].codigoBarras ? idCodigo(productos[i].codigoBarras) : '';
        if (pc && pc === cod) { dueno = productos[i]; break; }
      }
      if (dueno) {
        avisar('Este código ya es tuyo: ' + dueno.nombre + '. No se agregó de nuevo.');
        return;
      }

      // ---- CASO 3: está en la biblioteca → autocompletar ----
      var conocida = null;
      if (core.biblioteca) conocida = core.biblioteca.buscar(bib, cod);

      // ---- CASO 1 / 3: formulario ----
      abrirFormularioAlta(cod, conocida, productos);
    });
  }

  /** Lee la biblioteca guardada en este dispositivo (array de items). */
  function cargarBiblioteca() {
    return core.store.get('sesion', 'biblioteca')
      .then(function (fila) { return (fila && Array.isArray(fila.items)) ? fila.items : []; })
      .catch(function () { return []; });
  }

  /** Última categoría usada: se precarga para no reescribirla 40 veces. */
  function ultimaCategoria() {
    return core.store.get('sesion', 'ultima_categoria')
      .then(function (f) { return (f && f.nombre) ? f.nombre : ''; })
      .catch(function () { return ''; });
  }

  /**
   * Formulario COMPLETO (nombre + categoría + precio + costo), con la
   * categoría precargada por la última usada. Decisión del Dueño: el costo
   * se pide acá y no después, porque sin costo la ganancia no se calcula.
   */
  function abrirFormularioAlta(cod, conocida, productos) {
    ultimaCategoria().then(function (catPrevia) {
      var estado = {
        nombre: conocida ? String(conocida.nombre || '') : '',
        categoria: conocida ? String(conocida.categoria || '') : catPrevia,
        unidad: (conocida && conocida.unidad === 'granel_kg') ? 'granel_kg' : 'unidad',
        precio: 0,
        costo: null
      };

      var overlay = document.createElement('div');
      overlay.className = 'merma-modal form-screen';
      overlay.innerHTML =
        '<div class="form-hd"><b>Producto nuevo</b>' +
          '<span class="cod">Código ' + esc(cod) + '</span></div>' +
        (conocida
          ? '<div class="nota ok" style="margin:0 0 10px"><b>Estaba en tu biblioteca</b>' +
              'Nombre y categoría completados solos. Revisa y pon el precio.</div>'
          : '') +
        '<div class="campo-form">' +
          '<span class="lb">¿Qué producto es?</span>' +
          '<input class="campo-input" id="fa-nombre" type="text" ' +
            'placeholder="Ej: Coca-Cola 1.5L" autocomplete="off" value="' + esc(estado.nombre) + '">' +
        '</div>' +
        '<div class="campo-form">' +
          '<span class="lb">Categoría</span>' +
          '<input class="campo-input" id="fa-categoria" type="text" ' +
            'placeholder="Ej: Bebidas" autocomplete="off" value="' + esc(estado.categoria) + '">' +
          '<div class="fa-cats" id="fa-cats"></div>' +
        '</div>' +
        '<div class="campo-form">' +
          '<span class="lb">Precio de venta</span>' +
          '<button type="button" class="repo-costo-val vacio" id="fa-precio">escribir</button>' +
        '</div>' +
        '<div class="campo-form">' +
          '<span class="lb">Costo (lo que pagaste)</span>' +
          '<button type="button" class="repo-costo-val vacio" id="fa-costo">escribir</button>' +
          '<p class="carga-hint" style="margin-top:4px">Sin costo, la venta de este producto ' +
            'no cuenta para la ganancia.</p>' +
        '</div>' +
        '<button class="btn" id="fa-guardar" style="width:100%">Guardar producto</button>' +
        '<button class="btn sec" id="fa-cancelar" style="width:100%">Cancelar</button>';

      document.body.appendChild(overlay);

      // chips de categorías ya usadas: un toque en vez de escribir
      var cats = [];
      (productos || []).forEach(function (p) {
        var c = String(p.categoria || '').trim();
        if (c && cats.indexOf(c) === -1) cats.push(c);
      });
      var contCats = overlay.querySelector('#fa-cats');
      if (contCats && cats.length) {
        contCats.innerHTML = cats.slice(0, 8).map(function (c) {
          return '<button type="button" class="cat-chip" data-fa-cat="' + esc(c) + '">' + esc(c) + '</button>';
        }).join('');
        Array.prototype.forEach.call(contCats.querySelectorAll('[data-fa-cat]'), function (b) {
          b.addEventListener('click', function () {
            var i = overlay.querySelector('#fa-categoria');
            if (i) i.value = b.dataset.faCat;
          });
        });
      }

      function pedirNumero(campo, titulo, esMoneda) {
        core.cifra.abrir({
          titulo: titulo,
          valorInicial: estado[campo] || 0,
          moneda: !!esMoneda,
          unidad: esMoneda ? 'pesos' : '',
          decimales: false
        }).then(function (n) {
          if (n === null) return;
          estado[campo] = Number(n);
          var b = overlay.querySelector('#fa-' + campo);
          if (b) {
            b.textContent = esMoneda
              ? core.tokens.fmtCLP(Number(n))
              : String(n);
            b.classList.remove('vacio');
          }
        });
      }

      overlay.querySelector('#fa-precio').addEventListener('click', function () {
        pedirNumero('precio', 'Precio de venta', true);
      });
      overlay.querySelector('#fa-costo').addEventListener('click', function () {
        pedirNumero('costo', 'Costo (lo que pagaste)', true);
      });

      function cerrar() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
      overlay.querySelector('#fa-cancelar').addEventListener('click', cerrar);

      overlay.querySelector('#fa-guardar').addEventListener('click', function () {
        var nom = String(overlay.querySelector('#fa-nombre').value || '').trim();
        var cat = String(overlay.querySelector('#fa-categoria').value || '').trim();
        if (!nom) { avisar('Escribe el nombre del producto.'); return; }
        if (!(Number(estado.precio) > 0)) { avisar('Falta el precio de venta.'); return; }

        guardarNuevo({
          nombre: nom,
          categoria: cat,
          unidad: estado.unidad,
          precio: Number(estado.precio),
          // El costo se guarda tal como se escribió: null = no se sabe,
          // 0 = regalado. Nunca se inventa un número.
          costo: (estado.costo === null || estado.costo === undefined) ? null : Number(estado.costo),
          codigoBarras: cod
        }).then(function () {
          // Recordar la categoría para la próxima (no reescribir 40 veces)
          core.store.set('sesion', { id: 'ultima_categoria', nombre: cat }).catch(function () {});
          cerrar();
          avisar('Producto agregado: ' + nom);
          pintarPaso1();
        }).catch(function (err) {
          console.error('[mod_carga] alta por escaneo:', err);
          avisar('No se pudo guardar el producto. Inténtalo otra vez.');
        });
      });
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  function pedirProductoNuevo() {
    if (!core) return;
    core.categorias.listar().then(function (cats) {
      // COSTO en NULL, no en 0 (2026-12-04).
      //
      // POR QUÉ: `0` significa "este producto me costó cero" (me lo regalaron,
      // lo traje de mi casa). Mientras se está DANDO DE ALTA no sabemos el
      // costo, y esa es una información DISTINTA: "no lo sé".
      // Antes el alta ponía 0, y `core.contable` lo tomaba como un costo
      // conocido → margen = ingresos − 0 = ingresos. La pantalla "Ganancia"
      // mostraba TODO lo vendido como ganancia. Un margen inventado es peor
      // que ningún margen: el almacenero decide compras con ese número.
      // Con null, `contable` (DEC-047) EXCLUYE esas ventas del margen e
      // informa qué porcentaje quedó fuera. Si el Dueño escribe 0 a mano,
      // se guarda 0 y se respeta como costo real.
      var estado = { categoria_id: '', unidad: 'unidad', precio: 0, costo: null };

      var overlay = document.createElement('div');
      overlay.className = 'merma-modal form-screen';
      overlay.innerHTML =
        '<div class="form-pant">' +
          '<div class="form-hd">' +
            '<b>+ Producto nuevo</b>' +
            '<button class="merma-modal-cer" data-pn-cerrar aria-label="Cerrar">×</button>' +
          '</div>' +
          '<div class="form-sub">Completa los datos del producto que no está en tu catálogo.</div>' +
          '<label class="campo-form">' +
            '<span class="lb">Nombre del producto <span class="req">*</span></span>' +
            '<input class="campo-input" data-pn-nombre type="text" ' +
              'placeholder="Ej: Arroz Grado 1 (1 kg)" autocomplete="off" spellcheck="false">' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Categoría</span>' +
            '<span class="alta-cats" data-pn-cats></span>' +
            '<input class="campo-input" data-pn-cat-libre type="text" placeholder="Sugerida o escribe otra…" ' +
              'autocomplete="off" spellcheck="false" style="margin-top:8px">' +
            '<span class="ayuda">¿No aparece? Déjalo en blanco si no aplica.</span>' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Unidad</span>' +
            '<span class="alta-unidad"><button class="seg on" data-pn-un="unidad">Unidad</button>' +
              '<button class="seg" data-pn-un="granel_kg">Granel (kg)</button></span>' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Nombre corto <span class="opt">(opcional)</span></span>' +
            '<input class="campo-input" data-pn-alias type="text" ' +
              'placeholder="Como le dices tú: Ej. coca de 3" autocomplete="off" spellcheck="false">' +
            '<span class="ayuda">Sirve para encontrarlo rápido escribiendo como tú lo llamas.</span>' +
          '</label>' +
          '<label class="campo-form">' +
            '<span class="lb">Código de barras <span class="opt">(opcional)</span></span>' +
            '<input class="campo-input" data-pn-codigo type="text" ' +
              'placeholder="Escríbelo o escanéalo aquí" autocomplete="off" spellcheck="false">' +
            // DEC-C6-01: el botón que faltaba. Un código de barras tiene 13 dígitos
            // y un QR trae una URL de 34 caracteres: teclearlos en un teléfono es
            // imposible en la práctica. El campo existía SIN forma de llenarlo
            // con la cámara, así que el Dueño no podía registrar sus códigos.
            '<button type="button" class="esc-campo-btn" data-pn-escanear>' +
              '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">' +
                '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" ' +
                  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
                '<path d="M7 8v8M10 8v8M13 8v8M16 8v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
              '</svg> Escanear' +
            '</button>' +
            '<span class="ayuda" data-pn-codigo-aviso></span>' +
          '</label>' +
          '<div class="campo-form">' +
            '<span class="lb">Precio y costo (los ajustas también en Precios)</span>' +
            '<div class="cifra-fila" data-pn-campo="precio">' +
              '<span class="cifra-fila-etq">Precio de venta</span>' +
              '<span class="cifra-fila-val" data-pn-val="precio">$0</span>' +
              '<span class="cifra-fila-accion">✎</span>' +
            '</div>' +
            '<div class="cifra-fila" data-pn-campo="costo">' +
              '<span class="cifra-fila-etq">Costo (pagaste)</span>' +
              '<span class="cifra-fila-val" data-pn-val="costo">$0</span>' +
              '<span class="cifra-fila-accion">✎</span>' +
            '</div>' +
          '</div>' +
          '<button class="form-acc sec" data-pn-cancel>Cancelar</button>' +
          '<button class="form-acc" data-pn-guardar style="margin-top:8px">Guardar producto</button>' +
        '</div>';

      // ---- categorías: de la lista maestra (no solo sugerencias fijas) ----
      var catsCont = overlay.querySelector('[data-pn-cats]');
      if (catsCont) {
        // chips = categorías reales (con id) + sugerencias del canon que aún no
        // existen (id '') para usarlas como atajos de texto al crear.
        var presentes = {};
        (cats || []).forEach(function (c) { presentes[c.nombre] = true; });
        var lista = (cats || []).map(function (c) { return { id: c.id, nombre: c.nombre }; })
          .concat(CATEGORIAS
            .filter(function (n) { return !presentes[n]; })
            .map(function (n) { return { id: '', nombre: n }; }));
        catsCont.innerHTML = lista.map(function (c) {
          var on = estado.categoria_id === c.id && c.id ? ' on' : '';
          return '<button class="mini-chip' + on + '" data-pncat="' + c.id + '" data-name="' + esc(c.nombre) + '">' + esc(c.nombre) + '</button>';
        }).join('') + '<div class="pn-note" style="margin-top:4px;font-size:11px;color:var(--ink-soft)">Toca una para usarla, o escribe otra abajo.</div>';
        Array.prototype.forEach.call(catsCont.querySelectorAll('[data-pncat]'), function (b) {
          b.addEventListener('click', function () {
            estado.categoria_id = b.dataset.pncat;
            estado.nombreCat = b.dataset.name;
            Array.prototype.forEach.call(catsCont.querySelectorAll('[data-pncat]'), function (x) { x.classList.remove('on'); });
            b.classList.add('on');
          });
        });
      }

      // ---- unidad y campos precio/costo ----
      Array.prototype.forEach.call(overlay.querySelectorAll('[data-pn-un]'), function (b) {
        b.addEventListener('click', function () {
          estado.unidad = b.dataset.pnUn;
          Array.prototype.forEach.call(overlay.querySelectorAll('[data-pn-un]'), function (x) { x.classList.toggle('on', x.dataset.pnUn === estado.unidad); });
        });
      });
      function valEl(tipo) { return overlay.querySelector('[data-pn-val="' + tipo + '"]'); }
      Array.prototype.forEach.call(overlay.querySelectorAll('[data-pn-campo]'), function (el) {
        el.addEventListener('click', function () {
          var tipo = el.dataset.pnCampo;
          core.cifra.abrir({ titulo: (tipo === 'precio' ? 'Precio de venta' : 'Costo (pagaste)'), valorInicial: estado[tipo] || 0 })
            .then(function (n) {
              if (n === null) return;
              estado[tipo] = n;
              var v = valEl(tipo); if (v) v.textContent = core.tokens.fmtCLP(n);
            });
        });
      });

      // ---- código de barras: aviso en vivo de DV y de duplicado (DEC-C4-03) ----
      var inpCod = overlay.querySelector('[data-pn-codigo]');
      var avisoCod = overlay.querySelector('[data-pn-codigo-aviso]');
      if (inpCod) {
        inpCod.addEventListener('input', function () {
          var IDm = core.identificacion;
          if (!avisoCod) return;
          // Sin el módulo (degradación DEC-007) no hay aviso que dar.
          if (!IDm) { avisoCod.textContent = ''; return; }
          var c = IDm.normalizarCodigo(inpCod.value);
          if (!c) { avisoCod.textContent = ''; return; }
          // Un código de balanza no lleva aviso: es un interno legítimo del comercio.
          if (!IDm.validarEAN(c) && !IDm.esCodigoDeBalanza(c)) {
            avisoCod.textContent = 'Aviso: el código no cuadra con el estándar. Se guarda igual.';
          } else {
            avisoCod.textContent = '';
          }
        });
      }

      // ---- DEC-C6-01: escanear DIRECTO al campo del formulario ----
      // Cierra el hueco real destapado el 2026-09-24: el campo existía pero sin
      // forma de llenarlo con la cámara. Contexto 'campo' => el escáner NO toca
      // la canasta de venta: rellenar un campo no es vender.
      // El código se acepta TAL CUAL (normalizarCodigo borraría el punto de una
      // URL de QR y el código guardado no coincidiría nunca al volver a leerlo).
      var bEsc = overlay.querySelector('[data-pn-escanear]');
      if (bEsc) {
        bEsc.addEventListener('click', function () {
          if (!core.escaner_ui) {
            if (avisoCod) avisoCod.textContent = 'El lector no está disponible. Escribe el código a mano.';
            return;
          }
          core.escaner_ui.abrir({
            titulo: 'Escanear para este producto',
            contexto: 'campo',
            catalogo: [],
            alEscribir: function (cod) {
              if (!inpCod) return;
              inpCod.value = cod;
              // Dispara el aviso de formato igual que si lo hubieran tecleado.
              try { inpCod.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
              if (avisoCod) {
                var esQR = (core.identificacion && core.identificacion.normalizarTextoQR)
                  && core.identificacion.normalizarTextoQR(cod) !== core.identificacion.normalizarCodigo(cod);
                avisoCod.textContent = esQR
                  ? 'Código leído (QR). Se guarda tal cual.'
                  : 'Código leído. Se guarda al confirmar.';
              }
            }
          });
        });
      }

      // ---- botones ----
      function cerrar() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }
      var bCerr = overlay.querySelector('[data-pn-cerrar]'); if (bCerr) bCerr.addEventListener('click', cerrar);
      var bC = overlay.querySelector('[data-pn-cancel]'); if (bC) bC.addEventListener('click', cerrar);
      overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(); });

      var bGuardar = overlay.querySelector('[data-pn-guardar]');
      if (bGuardar) bGuardar.addEventListener('click', function () {
        var inpNom = overlay.querySelector('[data-pn-nombre]');
        var nom = (inpNom && inpNom.value && inpNom.value.trim()) || '';
        if (!nom) {
          avisar('Escribe el nombre del producto.');
          if (inpNom) inpNom.focus();
          return;
        }
        // categoría: chip elegido, o texto libre, o ''
        var libreInp = overlay.querySelector('[data-pn-cat-libre]');
        var libreTxt = (libreInp && libreInp.value && libreInp.value.trim()) || '';
        var catFinal = estado.nombreCat || libreTxt || '';
        // DEC-C4-02: nombre corto (alias) y código de barras, ambos opcionales.
        var inpAlias = overlay.querySelector('[data-pn-alias]');
        var alias = idAlias(inpAlias && inpAlias.value);
        var codigo = idCodigo(inpCod && inpCod.value);
        // precio/costo 0 permitido (se ajustan después en Precios); el alta no
        // obliga a teclear cifras al crear (acción de recepción).
        // DEC-C4-03.3: un código ya asignado NO se roba en silencio. Se le dice al
        // Dueño a qué producto pertenece y NO se guarda duplicado (un código
        // repetido haría que el escáner agregue el producto equivocado a la
        // canasta = venta mal cobrada). Se consulta el catálogo real, no un cache.
        var guardar = function () {
          return guardarNuevo({ nombre: nom, categoria: catFinal, unidad: estado.unidad,
            precio: estado.precio, costo: estado.costo, proveedor: '',
            alias: alias, codigoBarras: codigo });
        };
        var promesaGuardar;
        if (codigo) {
          promesaGuardar = core.store.all('producto').then(function (todos) {
            if (!(core.identificacion ? core.identificacion.codigoLibre(todos, codigo, null) : true)) {
              var dueno = null;
              (todos || []).forEach(function (p) {
                if (!dueno && p && idCodigo(p.codigoBarras) === codigo) dueno = p;
              });
              throw new Error('Ese código ya está en "' + ((dueno && dueno.nombre) || 'otro producto') +
                '". Ábrelo y edítalo, o usa otro código.');
            }
            return guardar();
          });
        } else {
          promesaGuardar = guardar();
        }
        promesaGuardar
          .then(function () { return core.store.all('producto'); })
          .then(function (todos) {
            var nuevo = todos.filter(function (p) { return p.nombre === nom; })
              .sort(function (a, b) { return (b.id > a.id ? 1 : -1); })[0];
            if (nuevo) toggleSeleccion(nuevo.id);
            cerrar();
          })
          .catch(function (err) { avisar(err && err.message ? err.message : 'No se pudo crear'); });
      });

      document.body.appendChild(overlay);
      // foco en el primero
      try { overlay.querySelector('[data-pn-nombre]').focus(); } catch (e) {}
    });
  }

  /* ---------- PASO 2: fijar precio/costo y unidad por seleccionado ---------- */
  function irAPrecios() {
    if (!seleccion.length) return;
    var cont = document.getElementById('rec-precios');
    if (!cont) return;
    Promise.all(seleccion.map(function (id) { return core.store.get('producto', id); }))
      .then(function (prods) {
        var validos = prods.filter(Boolean);
        if (!validos.length) return;
        cont.innerHTML = validos.map(function (p) {
          return '' +
            '<div class="rec-card" data-pcard="' + p.id + '">' +
              '<div class="lb"><b>' + p.nombre + '</b></div>' +
              '<div class="rec-unidad">' +
                '<button class="seg' + (p.unidad === 'unidad' ? ' on' : '') + '" data-u="' + p.id + ':unidad">Unidad</button>' +
                '<button class="seg' + (p.unidad === 'granel_kg' ? ' on' : '') + '" data-u="' + p.id + ':granel_kg">Granel (kg)</button>' +
              '</div>' +
              '<div class="cifra-fila" data-v="' + p.id + '" data-tipo="precio">' +
                '<span class="cifra-fila-etq">Precio de venta</span>' +
                '<span class="cifra-fila-val" data-val="precio:' + p.id + '">' + core.tokens.fmtCLP(Number(p.precio)||0) + '</span>' +
                '<span class="cifra-fila-accion">✎</span>' +
              '</div>' +
              '<div class="cifra-fila" data-v="' + p.id + '" data-tipo="costo">' +
                '<span class="cifra-fila-etq">Costo (pagaste)</span>' +
                '<span class="cifra-fila-val" data-val="costo:' + p.id + '">' + core.tokens.fmtCLP(Number(p.costo)||0) + '</span>' +
                '<span class="cifra-fila-accion">✎</span>' +
              '</div>' +
            '</div>';
        }).join('');

        // toques de segmento unidad
        Array.prototype.forEach.call(cont.querySelectorAll('[data-u]'), function (b) {
          b.addEventListener('click', function () {
            var sp = b.dataset.u.split(':');
            var pid = sp[0], uni = sp[1];
            core.store.get('producto', pid).then(function (p) {
              if (!p) return;
              p.unidad = uni;
              core.store.set('producto', p);
              // P1-n3: unidad editada en este lote → se sincronizará al confirmar
              editadosEnLote[pid] = true;
            });
            // actualiza visual en esta tarjeta
            Array.prototype.forEach.call(cont.querySelectorAll('[data-u^="' + pid + ':"]'), function (x) {
              x.classList.remove('on');
            });
            b.classList.add('on');
          });
        });

        // toques de precio y costo (filas)
        Array.prototype.forEach.call(cont.querySelectorAll('.cifra-fila[data-v]'), function (fila) {
          fila.addEventListener('click', function () {
            abrirModalPrecioCosto(fila.dataset.v, fila.dataset.tipo, cont);
          });
        });

        // confirmar (global) queda atado fuera (rec-confirmar)
        document.getElementById('rec-paso1').style.display = 'none';
        document.getElementById('rec-paso2').style.display = '';
        paso = 2;
      });
  }

  /* modal teclado numérico para precio o costo de un producto del lote */
  function abrirModalPrecioCosto(pid, tipo, cont) {
    var etq = (tipo === 'precio') ? 'Precio de venta' : 'Costo (lo que pagaste)';
    var overlay = document.createElement('div');
    overlay.className = 'merma-modal';
    overlay.innerHTML =
      '<div class="merma-modal-caja cifra-modal">' +
        '<div class="merma-modal-hd"><b>✎ ' + etq + '</b>' +
          '<button class="merma-modal-cer" data-c-cerrar aria-label="Cerrar">×</button></div>' +
        '<div class="cifra-pantalla" data-cifra-pantalla>$0</div>' +
        '<div class="cifra-unidad">pesos chilenos</div>' +
        '<div class="cifra-teclado">' +
          ('1 2 3 4 5 6 7 8 9 ⌫ 0 C').split(' ').map(function (k) {
            var cls = k === '⌫' ? 'acc' : k === 'C' ? 'acc del' : 'num';
            return '<button class="cifra-tecla ' + cls + '" data-cifra-tecla="' + k + '">' + k + '</button>';
          }).join('') +
        '</div>' +
        '<div class="cifra-acciones">' +
          '<button class="btn" data-c-cancelar>Cancelar</button>' +
          '<button class="cta" data-c-listo>Listo</button>' +
        '</div>' +
      '</div>';

    var pantalla = overlay.querySelector('[data-cifra-pantalla]');
    var digitos = '';
    function repintar() { pantalla.textContent = core.tokens.fmtCLP(parseInt(digitos, 10) || 0); }
    function cerrar() { if (overlay.parentNode) overlay.parentNode.removeChild(overlay); }

    overlay.querySelectorAll('[data-cifra-tecla]').forEach(function (t) {
      t.addEventListener('click', function () {
        var k = t.dataset.cifraTecla;
        if (k === 'C') digitos = '';
        else if (k === '⌫') digitos = digitos.slice(0, -1);
        else digitos = (digitos + k).slice(0, 9);
        repintar();
      });
    });
    overlay.querySelector('[data-c-cerrar]').addEventListener('click', cerrar);
    overlay.querySelector('[data-c-cancelar]').addEventListener('click', cerrar);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) cerrar(); });
    overlay.querySelector('[data-c-listo]').addEventListener('click', function () {
      var num = parseInt(digitos, 10);
      if (isNaN(num) || num <= 0) { pantalla.textContent = 'Revisa el número'; return; }
      core.store.get('producto', pid).then(function (p) {
        if (!p) return;
        p[tipo] = num;
        core.store.set('producto', p);
        // P1-n3: precio o costo editado en este lote → se sincronizará al confirmar
        editadosEnLote[pid] = true;
        // actualiza el valor visible en el paso 2
        var vEl = cont.querySelector('[data-val="' + tipo + ':' + pid + '"]');
        if (vEl) vEl.textContent = core.tokens.fmtCLP(num);
      });
      cerrar();
    });
    document.body.appendChild(overlay);
  }

  /* ---------- CONFIRMAR LOTE: guarda recepción y navega a Reposición ---------- */
  function confirmarLote() {
    if (!seleccion.length || !core) return;
    var store = core.store;
    Promise.all(seleccion.map(function (id) { return store.get('producto', id); }))
      .then(function (prods) {
        var validos = prods.filter(Boolean);
        if (!validos.length) return;
        var items = validos.map(function (p) {
          return {
            productoId: p.id,
            nombre: p.nombre,
            unidad: p.unidad || 'unidad',
            precio: Number(p.precio) || 0,
            // costo null = "no se sabe" (2026-12-04). Se conserva hasta que el
            // Dueño lo escriba al confirmar la llegada en Reposición.
            costo: (p.costo === null || p.costo === undefined || p.costo === '') ? null : Number(p.costo),
            cantidad: 0    // la CANTIDAD SE FIJA AL CONFIRMAR LLEGADA en Reposición
          };
        });
        return store.set('recepcion', { id: 'pendiente', estado: 'pendiente', fecha: Date.now(), items: items });
      })
      .then(function () {
        // P1-n3 (DEC-036): sincronizar al server SOLO los productos cuyo precio/
        // costo/unidad se editó en este lote (rastreados en `editadosEnLote`).
        // Antes esos ajustes de Carga quedaban solo-locales (no encolaban sync) y
        // el backend seguía con el valor viejo. Releemos el producto con sus datos
        // REALES y encolamos tipo:'producto' (last-write-wins, mismo payload que
        // Precios/Editar). En cadena serial (la cola es fila única, DEC-017).
        // Solo los ids editados Y presentes en la selección; no re-sincroniza el
        // catálogo entero de la recepción (los marcas para recibir stock siguen
        // su curso normal en Reposición).
        var editados = Object.keys(editadosEnLote)
          .filter(function (id) { return seleccion.indexOf(id) !== -1; });
        editadosEnLote = {};   // ya se resolvió; reset para la próxima sesión
        if (!editados.length) return;
        return editados.reduce(function (cola, pid) {
          return cola.then(function () { return core.store.get('producto', pid); })
            .then(function (p) {
              if (!p) return;
              return core.sync.registrar({
                tipo: 'producto', entidad: 'producto',
                datos: {
                  id: p.id, nombre: p.nombre, categoria: p.categoria || '',
                  unidad: p.unidad || 'unidad',
                  precioVenta: Number(p.precio) || 0,
                  // null = sin dato de costo; no se envía como 0 para no
                  // convertir "no sé" en "cuesta cero" (2026-12-04).
                  costo: (p.costo === null || p.costo === undefined || p.costo === '') ? null : Number(p.costo),
                  proveedor: p.proveedor || p.proveedorId || ''
                }
              });
            });
        }, Promise.resolve());
      })
      .then(function () {
        // notifica que se armó un lote; se confirmará en Reposición
        core.events.emit('carga.completada', { productos: seleccion.length, tipo: 'recepcion' });
        // RESET de la selección (empezar limpio la próxima vez)
        seleccion = [];
        paso = 1;
        if (document.getElementById('rec-paso2')) document.getElementById('rec-paso2').style.display = 'none';
        if (document.getElementById('rec-paso1')) document.getElementById('rec-paso1').style.display = '';
        var n = document.getElementById('rec-n'); if (n) n.textContent = '0';
        var ir = document.getElementById('rec-ir-precios'); if (ir) ir.style.display = 'none';
        // Navega directo al módulo Reposición (confirmar llegada) de la sección
        // Reposición (DEC-023). Si no está disponible la navegación a submódulo,
        // cae a la sección (abre en su módulo por defecto).
        // REDISEÑO v1 (2026-12-04): 'secc-reposicion' pasó a 'secc-inventario'.
        if (typeof global.FlujoStock.navegarModulo === 'function') {
          global.FlujoStock.navegarModulo('secc-inventario', 'mod_reposicion');
        } else if (typeof global.FlujoStock.navegar === 'function') {
          global.FlujoStock.navegar('secc-inventario');
        }
      });
  }

  function desactivar() {
    // El flujo es transitorio: al salir de Carga a mitad de una selección,
    // resetamos para no arrastrar al volver (el lote no confirmado se pierde,
    // decisión conservadora: no se guarda un "borrador" persistente aquí).
    seleccion = [];
    paso = 1;
    categoriaActiva = 'Todas';
    busqueda = '';
    editadosEnLote = {};   // P1-n3: si sales sin confirmar, no arrastras editados
  }

  // exposición de guardarNuevo: crea UN producto nuevo en el catálogo (si aún
  // no existe) y encola su sync. Lo usa "pedirProductoNuevo" del paso 1 y por
  // reuso/test. El sync (producto+stock) es en CADENA SERIAL y con el contrato
  // backend (precioVenta/costo/proveedor; cantidad) — DEC-022/A2/DEC-017.
  /** Alias y código de barras del producto (DEC-C4-02), con DEGRADACIÓN ELEGANTE
   *  (DEC-007): si core.identificacion no estuviera cargado, el alta debe seguir
   *  funcionando (sin esos campos) en vez de reventar. Devuelve '' en ese caso. */
  function idAlias(x) {
    return (core.identificacion && core.identificacion.normalizarAlias)
      ? core.identificacion.normalizarAlias(x) : String(x || '').trim();
  }
  function idCodigo(x) {
    // [DEC-C6-01] DOS TIPOS DE CÓDIGO, DOS REGLAS DE GUARDADO:
    //
    //   BARRA  (`780 1234 567890`, `780-1234-567890`) → los separadores son RUIDO.
    //          Se normaliza a dígitos juntos, igual que el índice del escáner.
    //          Así una barra tecleada con espacios encuentra el producto.
    //
    //   QR     (`https://miweb.cl/p/123`, `LOTE-2026-09`) → es TEXTO LIBRE.
    //          Los puntos y guiones son PARTE DEL DATO. Si se limpiaran se
    //          guardaría `https://miwebcl/p/123` y al volver a escanearlo por
    //          cámara NUNCA coincidiría. Se conserva tal cual (solo sin bordes).
    //
    // La regla para distinguirlos NO es "¿cambió al limpiar?" —una barra con
    // espacios también cambia y DEBE normalizarse—. Es: **¿queda solo dígitos
    // después de quitar separadores?** Si sí, es barra. Si no, es texto libre.
    var s = String(x === null || x === undefined ? '' : x).replace(/^\s+|\s+$/g, '');
    if (!s) return '';
    if (core.identificacion && core.identificacion.normalizarCodigo) {
      var limpio = core.identificacion.normalizarCodigo(s);
      if (/^\d+$/.test(limpio)) return limpio;   // barra → normalizada
      return s;                                   // texto libre (QR) → tal cual
    }
    var simple = s.toLowerCase().replace(/[\s\-._]/g, '');
    if (/^\d+$/.test(simple)) return simple;
    return s;
  }

  function guardarNuevo(p) {
    var store = core.store;
    var pid = p.id || idNuevo('p');
    var categoriaTexto = p.categoria || '';
    // Resuelve categoria_id desde la lista maestra (DEC-029): si el texto dado ya
    // existe como categoría (asegurada) la liga; si no existe, la crea (asegurar)
    // para que el alta quede coherente con la lista maestra.
    var garantizaCat = categoriaTexto.trim()
      ? core.categorias.asegurar(categoriaTexto)
      : Promise.resolve(null);
    return garantizaCat.then(function (cat) {
      var categoriaId = (cat && cat.id) || '';
      // COSTO: se preserva null (2026-12-04).
      //
      // `Number(null) || 0` convertía "no sé el costo" en "cuesta cero",
      // que es justo lo que hacía mentir al contable (margen = ingresos).
      // Regla: null/'' → null (sin dato). Cualquier número, incluido 0,
      // se respeta tal cual: 0 es un costo REAL (producto regalado).
      var costoNum = (p.costo === null || p.costo === undefined || p.costo === '')
        ? null
        : Number(p.costo);
      if (costoNum !== null && !isFinite(costoNum)) costoNum = null;
      var producto = {
        id: pid,
        nombre: p.nombre,
        categoria: categoriaTexto,
        categoria_id: categoriaId,
        unidad: p.unidad || 'unidad',
        precio: Number(p.precio) || 0,
        costo: costoNum,
        abc: 'C',
        proveedorId: p.proveedor || '',
        // DEC-C4-02 (2026-09-23): identificación rápida. Ambos opcionales y
        // aditivos; un producto viejo simplemente no los trae (retrocompatible).
        alias: idAlias(p.alias),
        codigoBarras: idCodigo(p.codigoBarras)
      };
      var stockNuevo = { id: pid, productoId: pid, qty: 0 };
      return store.set('producto', producto)
        .then(function () { return store.set('stock', stockNuevo); })
        .then(function () {
          // encola sync en cadena serial (la cola es fila única)
          var cola = Promise.resolve();
          cola = cola.then(function () {
            return core.sync.registrar({
              tipo: 'producto', entidad: 'producto',
              datos: { id: pid, nombre: p.nombre, categoria: categoriaTexto, unidad: p.unidad || 'unidad',
                precioVenta: Number(p.precio) || 0, costo: Number(p.costo) || 0, proveedor: p.proveedor || '',
                // DEC-C4-02: los campos de identificación viajan al servidor para que
                // el otro dispositivo (o el mismo tras reinstalar) los recupere.
                alias: idAlias(p.alias),
                codigoBarras: idCodigo(p.codigoBarras) }
            });
          }).then(function () {
            return core.sync.registrar({
              tipo: 'stock', entidad: 'stock', datos: { productoId: pid, cantidad: 0 }
            });
          });
          return cola;
        })
        .then(function () { return core.session.guardar({ instalado: true }); });
    });
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Carga',
    icono: 'carga',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento,
    guardarAlta: guardarNuevo
  });
})(window);

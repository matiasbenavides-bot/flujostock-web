/* ============================================================
 * MÓDULO 4 — mod_reposicion.js (DEC-030, 2026-09-04) — REDISEÑO
 * Reposición = UN flujo de LLEGADA unificada por TANDA DE PROVEEDOR
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa el
 * CORE. NO importa otros módulos.
 *
 * Responsabilidad (rediseño aprobado por el dueño 2026-09-04):
 *  - Mostrar lo que "llega al almacén" como UNA serie de tandas
 *    (cada proveedor/camión, o la recepción pendiente marcada en
 *    Carga). Por cada ítem: MARCAR/desmarcar si realmente llegó,
 *    y fijar la CANTIDAD con TECLADO NUMÉRICO (core.cifra) — no a
 *    golpes de "+" 24 veces. "Confirmar llegada" por TANDA suma el
 *    stock local (solo de los incluidos con cantidad>0) y encola
 *    sync {tipo:'stock'} en cadena serial.
 *
 * Qué NO cambia (contrato): entradas/salidas; sumar stock + sync
 * serial; la recepción de Carga se limpia al confirmar/Cancelar lote.
 * FIX de robustez: el estado (incluido/cantidad) vive en objetos RAM
 * por tanda/item, NO se relee por índice de `.sw` del DOM (regla
 * frágil previa del DEC-023).
 *
 * Entradas (lee): recepcion[], pedido_sugerido[], proveedor[],
 *                 producto[], stock[]
 * Salidas (escribe): stock[], recepcion (limpia), op_pendiente
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_reposicion';
  var core = null;

  function entradas() { return ['recepcion', 'pedido_sugerido', 'proveedor', 'producto', 'stock']; }
  function salidas() { return ['stock', 'recepcion']; }

  function init(_core) { core = _core; return Promise.resolve(); }

  // P2#2 (DEC-039): aviso y confirmación con la UI PROPIA de la app
  // (core.aviso / core.confirmar -> modal .merma-modal) en vez de los nativos
  // alert/confirm del navegador. Si la capa no está (test sin confirm.js)
  // degradan al nativo sin romper el flujo. Fire-and-forget / Promise<boolean>.
  function avisar(mensaje, detalle) {
    if (core && typeof core.aviso === 'function') {
      core.aviso({ titulo: 'Aviso', mensaje: mensaje, detalle: detalle || undefined });
      return;
    }
    if (typeof alert === 'function') alert(mensaje);
  }
  function confirmarApp(mensaje, detalle) {
    if (core && typeof core.confirmar === 'function') {
      return core.confirmar({ titulo: 'Confirmar', mensaje: mensaje, detalle: detalle || undefined });
    }
    return Promise.resolve(typeof confirm === 'function' ? !!confirm(mensaje) : false);
  }

  // Estado de la "llegada en curso" por tanda (sesión): los ítems mutables que
  // el dueño edita (cantidad escrita, incluido) viven aquí para que NO se
  // re-deriven de la fuente en cada repintado. Se conserva mientras el módulo
  // está vivo en la vista (sobrevive al navegar entre tabs de la sección) y se
  // resetea al confirmar/descartar una tanda o tras un evento de datos. Es
  // transitorio de UI: si la app se recarga a mitad, la recepción persiste SÓLO
  // en `recepcion` (colección) para el lote de Carga; un proveedor a medio editar
  // se re-deriva de su pedido (sin stock sumado) — no hay pérdida destructiva.
  var estadoTandas = null;

  /** resetea el cache de estado mutable (tras confirmar/descartar/limpiar datos). */
  function resetEstado() { estadoTandas = null; }

  /* ==========================================================================
   * CARGA DE TANDAS (lo que llega hoy)
   * ========================================================================== */
  /** la recepción pendiente de Carga: tanda única tarjeta especial */
  function recepciónComoTanda() {
    var store = core.store;
    return store.get('recepcion', 'pendiente').then(function (r) {
      if (!r || !r.items || !r.items.length) return null;
      // para cada ítem del lote recupera el stock actual real
      var prods = r.items.map(function (it) { return it.productoId; });
      var bases = r.items.map(function (it) { return it; });
      return store.all('stock').then(function (stocks) {
        var stockPorId = {};
        stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });
        return {
          id: 'recep',
          origen: 'carga',
          titulo: 'Lote marcado en Carga',
          proveedorId: null,
          puedeCancelar: true,
          items: bases.map(function (it) {
            return {
              productoId: it.productoId,
              nombre: it.nombre,
              unidad: it.unidad === 'granel_kg' ? 'granel_kg' : 'unidad',
              cantidad: Number(it.cantidad) || 0,   // 0 inicial: se fija aquí
              incluido: true,
              stockActual: stockPorId[it.productoId] || 0,
              // COSTO (2026-12-04): el anterior, para mostrar si subió.
              costoAnterior: (it.costo === null || it.costo === undefined) ? null : Number(it.costo),
              // costoNuevo arranca en el anterior: si el Dueño no lo toca, se
              // mantiene el que ya conocía. null = todavía no hay dato.
              costoNuevo: (it.costo === null || it.costo === undefined) ? null : Number(it.costo)
            };
          })
        };
      });
    });
  }

  /** tandas por PROVEEDOR (camiones que llegan por separado).
   *  Derivado de pedido_sugerido por proveedor, o (si no hay proveedores
   *  formales) agrupado por el proveedorId de los productos. La cantidad
   *  inicial = sugerida (pedido real o mín.) pero es EDITABLE por teclado. */
  function tandasPorProveedor() {
    var store = core.store;
    return Promise.all([store.all('proveedor'), store.all('pedido_sugerido'),
      store.all('producto'), store.all('stock')]).then(function (r) {
      var proveedores = r[0], pedidos = r[1], productos = r[2], stocks = r[3];
      var stockPorId = {};
      stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });
      var prodPorId = {};
      productos.forEach(function (p) { prodPorId[p.id] = p; });

      // (1) pedidos_sugerido presentes: son la fuente por proveedor
      if (pedidos.length || proveedores.length) {
        return pedidos.map(function (ped) {
          var prov = proveedores.find(function (pr) { return pr.id === ped.proveedorId; });
          // P2-n1 (convención del proyecto: cero azar en ids / sin datos
          // fabricados): el id de la tanda NO debe ser aleatorio. Comparte UNA
          // fuente con proveedorId/titulo: el proveedor formal si existe, si no el
          // proveedorId del pedido — que los productores (mod_prediccion/
          // mod_solicitar) normalizan al literal 'Sin proveedor' cuando el
          // producto no tiene proveedor —, con saneo a 'Sin proveedor' por si
          // llegara vacío (nunca aleatorio). La colección pedido_sugerido es
          // monokey (id = proveedorId), así 'prov-'+claveProv es único y estable
          // por construcción. Antes, el id iba desacoplado del proveedorId: si
          // ped.proveedorId viniera vacío, el id tomaba un valor al azar y
          // proveedorId/titulo quedaban rotos (y al consumir, L443 derivaba ese id
          // y hacía store.del de un pedido inexistente).
          var claveProv = prov ? prov.id : (ped.proveedorId || 'Sin proveedor');
          return {
            id: 'prov-' + claveProv,
            origen: 'proveedor',
            titulo: prov ? prov.nombre : (ped.proveedorId || 'Sin proveedor'),
            proveedorId: claveProv,
            puedeCancelar: false,
            items: (ped.items || []).map(function (it) {
              var p = prodPorId[it.productoId]; var u = p ? p.unidad : 'unidad';
              return {
                productoId: it.productoId,
                nombre: p ? p.nombre : it.productoId,
                unidad: u === 'granel_kg' ? 'granel_kg' : 'unidad',
                cantidad: Number(it.qty) || 0,
                incluido: true,
                stockActual: stockPorId[it.productoId] || 0,
                // COSTO (2026-12-04): viene del producto real del catálogo.
                costoAnterior: (p && p.costo !== null && p.costo !== undefined) ? Number(p.costo) : null,
                costoNuevo: (p && p.costo !== null && p.costo !== undefined) ? Number(p.costo) : null
              };
            })
          };
        }).filter(function (t) { return t.items.length; });
      }

      // (2) SIN modelo: NO inventamos "camiones" agrupando el catálogo entero por
      // proveedor. Ese fallback hacía que cada proveedor con productos apareciera
      // como llegada pendiente aunque no hubiera pedido real, y al confirmarla no
      // había nada que consumir ⇒ la tarjeta no desaparecía ("algunos no se borran").
      // Reposición solo muestra LLEGADAS REALES: un `pedido_sugerido` (solicitado en
      // Solicitar o sugerido por Predicción) o la recepción marcada en Carga. Si no
      // hay nada, se muestra el estado vacío. (Decisión reversible, dueño 2026-09-04.)
      return [];
    });
  }

  /** todas las tandas del día: recepción (Carga) + proveedores. Determinista por id.
   *  Cachea la estructura MUTABLE (estadoTandas): las ediciones del usuario se
   *  aplican sobre la misma estructura y sobreviven al repintado SIN re-derivar de
   *  la fuente (force=true fuerza recarga — tras confirmar o cambio de datos). */
  function cargarTandas(force) {
    if (estadoTandas && !force) return Promise.resolve(estadoTandas);
    var store = core.store;
    return Promise.all([recepciónComoTanda(), tandasPorProveedor(), store.all('producto')])
      .then(function (res) {
        var tandas = [];
        if (res[0]) tandas.push(res[0]);          // tarjeta Carga (arriba)
        tandas = tandas.concat(res[1]);           // tarjetas proveedor
        // enriquece cada ítem con su CATEGORÍA (para el filtro por estante
        // dentro de la tarjeta); los ítems de tandas ya la traen, los que no,
        // se rellenan desde el catálogo (id → producto.categoria).
        var prodPorId = {};
        (res[2] || []).forEach(function (p) { prodPorId[p.id] = p; });
        tandas.forEach(function (t) {
          t.fc = t.fc || 'Todas';      // filtro de categoría de la tarjeta (UI)
          t.bus = t.bus || '';         // texto del buscador de la tarjeta (UI)
          (t.items || []).forEach(function (it) {
            if (!it.categoria) {
              var p = prodPorId[it.productoId];
              it.categoria = p ? (p.categoria || '') : '';
            }
          });
        });
        estadoTandas = tandas;
        return tandas;
      });
  }

  /* ==========================================================================
   * VISTA
   * ========================================================================== */
  function activar() {
    return '' +
      '<h2 class="sec">Reposición · Llegada del camión</h2>' +
      '<p class="carga-hint">Cuando llega lo que pediste, toca cada producto y ' +
        'escribe <b>cuánto llegó</b>. Desmarca lo que no vino. Luego confirma ' +
        'cada proveedor/camión por separado — suma directo al stock.</p>' +
      '<div id="repo-tandas"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    // Releer la FUENTE (store) al entrar/montar el módulo, NO el cache mutable
    // `estadoTandas` (que persiste en RAM entre montajes mientras la página no
    // recarga). Si otra pieza cambió la fuente mientras este módulo estuvo sin
    // montarse —p. ej. mod_solicitar confirma una solicitud y materializa un
    // pedido_sugerido, o Carga navega con un lote nuevo—, volver a Reposición
    // con pintar(false) servía el cache viejo y el pedido NUNCA aparecía hasta
    // recargar (bug reportado por el dueño). La intención declarada en el propio
    // diseño (2026-09-04) es re-derivar de la fuente. Fix Opción 1.
    pintarRefrescado();
  }

  function onEvento(ev) {
    // datos de fuera que invalidan lo que pintamos: si Carga armó un lote nuevo
    // (navega a Reposición), o se descartaron datos de demo → recarga desde fuente.
    // NO escuchamos sync.pendiente (repintaría y resettaría un lote a medio digitar).
    if ((ev.tema === 'carga.completada' || ev.tema === 'datos.limpios') &&
        document.getElementById('repo-tandas')) {
      pintarRefrescado();
    }
  }

  // render central (force=true recarga de la fuente; false reusa el estado mutable)
  function pintar(force) {
    var cont = document.getElementById('repo-tandas');
    if (!cont) return;
    cargarTandas(!!force).then(function (tandas) {
      if (!tandas || !tandas.length) {
        cont.innerHTML = '<p class="vacio">Sin mercadería por recibir ahora.<br>' +
          '<span style="font-size:12px">Marca un lote en <b>Carga</b> o configura ' +
          'un pedido por proveedor.</span></p>';
        return;
      }
      cont.innerHTML = tandas.map(renderTarjeta).join('');
      Array.prototype.forEach.call(cont.querySelectorAll('[data-tanda]'), function (tarj) {
        ligarTarjeta(tarj);
      });
    }).catch(function (err) { console.error('[mod_reposicion] pintar:', err); });
  }

  function pintarTandas() { pintar(false); }
  function pintarRefrescado() { resetEstado(); pintar(true); }

  // categorías únicas presentes en los ítems de una tanda (ordenadas)
  function categoriasDeTanda(t) {
    var set = {};
    (t.items || []).forEach(function (it) { var c = (it.categoria || '').trim(); if (c) set[c] = true; });
    return Object.keys(set).sort(function (a, b) { return a.localeCompare(b); });
  }

  // aplica el doble filtro SOLO para VISUALIZAR (no toca incluido/cantidad)
  function itemsVisibles(t) {
    var lista = (t.items || []).filter(function (it) {
      if (it.categoria && t.fc && t.fc !== 'Todas' && it.categoria !== t.fc) return false;
      return true;
    });
    var q = (t.bus || '').trim().toLowerCase();
    if (q) lista = lista.filter(function (it) { return (it.nombre || '').toLowerCase().indexOf(q) !== -1; });
    return lista;
  }

  function renderTarjeta(t) {
    var visible = itemsVisibles(t);
    var ocultos = (t.items ? t.items.length : 0) - visible.length;

    // ¿mostrar filtro? solo cuando la tanda es grande o hay más de una categoría
    var cats = categoriasDeTanda(t);
    var grande = (t.items && t.items.length > 8) || cats.length > 1;

    var filtro = '';
    if (grande) {
      var chipsHtml = ['Todas'].concat(cats).map(function (c) {
        var on = (!t.fc && c === 'Todas') || (t.fc === c) ? ' on' : '';
        var etq = (c === 'Todas') ? 'Todo' : c;
        return '<button class="cat-chip slim' + on + '" data-fc="' + c + '" tabindex="0">' + esc(etq) + '</button>';
      }).join('');
      filtro = '<div class="repo-filtro">' +
        '<div class="cat-chips slim-chips">' + chipsHtml + '</div>' +
        '<div class="busc slim-busc"><input type="text" placeholder="Buscar en esta tanda…" data-bus="1" value="' + esc(t.bus || '') + '"></div>' +
      '</div>';
    }

    var activos = t.items.filter(function (it) { return it.incluido && Number(it.cantidad) > 0; }).length;
    return '' +
      '<div class="repo-tarjeta" data-tanda="' + t.id + '">' +
        '<div class="hd"><b>' + esc(t.titulo) + '</b>' +
          '<span>' + t.items.length + ' ítems · ' + (t.origen === 'carga' ? 'de Carga' : 'sugerido') + '</span></div>' +
        filtro +
        '<div class="repo-cuerpo">' +
        visible.map(function (it, k) {
          var suf = it.unidad === 'granel_kg' ? 'kg' : 'un.';
          // índice real en t.items para mutar el estado correcto
          var j = t.items.indexOf(it);
          return '' +
            '<div class="repo-it" data-it="' + j + '" data-prod="' + it.productoId + '">' +
              '<label class="chk-incl"><input type="checkbox" data-incl="' + j + '"' + (it.incluido ? ' checked' : '') + '>' +
                '<span class="box"></span></label>' +
              '<div class="nm"><b>' + esc(it.nombre) + '</b>' +
                (it.categoria ? '<span class="sub">' + esc(it.categoria) + '</span>' : '') +
                '<span class="sub">Stock actual: <b>' + it.stockActual + ' ' + suf + '</b>' +
                  (t.origen === 'carga' ? ' · precio/costo vistos en Carga' : ' · sugerido ' + it.cantidad + ' ' + suf) + '</span></div>' +
              '<div class="qty' + (it.incluido ? '' : ' off') + '" data-cant="' + j + '">' +
                '<b>' + (Number(it.cantidad) > 0 ? it.cantidad + ' ' + suf : '—') + '</b>' +
                '<button class="stepp" data-edcant="' + j + '" aria-label="digitar">✎</button>' +
              '</div>' +
              // ---- COSTO AL RECIBIR (2026-12-04) ----
              // El costo es lo que hace que el margen exista: sin él, la
              // pantalla "Ganancia" no puede calcular nada (DEC-047). Hasta
              // hoy la llegada del camión sumaba stock pero NO recogía el
              // costo, así que el dato nunca entraba al sistema.
              // Se muestra el costo anterior para que el Dueño VEA si subió.
              '<div class="repo-costo' + (it.incluido ? '' : ' off') + '">' +
                '<span class="lb">Costo c/u</span>' +
                '<button class="repo-costo-val' +
                  ((it.costoNuevo === null || it.costoNuevo === undefined) ? ' vacio' : '') +
                  '" data-edcosto="' + j + '">' +
                  (it.costoNuevo === null || it.costoNuevo === undefined
                    ? 'escribir'
                    : fmtCLP(it.costoNuevo)) +
                '</button>' +
                (it.costoAnterior !== null && it.costoAnterior !== undefined
                  ? '<span class="prev">antes ' + fmtCLP(it.costoAnterior) +
                      (it.costoNuevo !== null && it.costoNuevo !== undefined && it.costoNuevo !== it.costoAnterior
                        ? ' · ' + (it.costoNuevo > it.costoAnterior ? 'subió ' : 'bajó ') +
                          fmtCLP(Math.abs(it.costoNuevo - it.costoAnterior))
                        : '') +
                    '</span>'
                  : '<span class="prev">sin costo conocido</span>') +
              '</div>' +
            '</div>';
        }).join('') +
        (ocultos > 0 ? '<div class="repo-ocultos">' + ocultos + ' ítems ocultos por el filtro</div>' : '') +
        '</div>' +
        '<div class="foot">' +
          (t.puedeCancelar
            ? '<button class="btn" data-descarta-lote="1">Descartar lote de Carga</button>'
            : '<button class="btn" data-grupo-ajustar="1">Quitar este camión</button>') +
          '<button class="btn go" data-confirma="1">Confirmar llegada · ' + activos + ' ítems</button>' +
        '</div>' +
      '</div>';
  }

  /* -------- comportamiento de una tarjeta -------- */
  function ligarTarjeta(tarj) {
    var tid = tarj.dataset.tanda;
    var local;                  // la tanda en RAM corriente
    // re-lee la última persistida por id (idempotente respecto al DOM)
    function getTanda() {
      /*
       * ⚠️ DEFECTO CORREGIDO 2026-12-04 (reporte del Dueño: «igual con la
       * llegada de productos», «no se borra»).
       *
       * `cargarTandas()` SIN `force` devuelve `estadoTandas`, que es un CACHÉ
       * en RAM. Si el pedido se creó o cambió DESPUÉS de ese caché, la tanda
       * ya no se encuentra, `local` queda undefined, y el handler hacía
       * `if (!t) return;` — **salía en silencio**: ni aviso, ni error, ni
       * cambio en pantalla. El Dueño tocaba «Confirmar llegada» y no pasaba
       * nada; al tocar otra vez tampoco, porque el pedido seguía ahí.
       *
       * Además el caché hacía que el PRIMER clic en una sesión recién abierta
       * sí funcionara (sumaba stock) y el SEGUNDO no borrara nada, dejando la
       * tarjeta en pantalla con el stock ya sumado: el peor de los mundos.
       *
       * Ahora se fuerza la recarga desde el store (`true`): la fuente es el
       * store, no la RAM. Es una lectura extra de IndexedDB, despreciable al
       * lado de confirmar una llegada.
       */
      return cargarTandas(true).then(function (ts) {
        local = ts.find(function (x) { return x.id === tid; });
        if (!local) {
          // Marcar la tarjeta y DECIRLO. Antes: `if (!t) return` silencioso.
          tarj.style.opacity = '0.5';
          avisar('Esta llegada ya no está pendiente. Actualizando la lista…');
          // repintar desde la fuente para que la tarjeta fantasma desaparezca
          pintarRefrescado();
        }
        return local;
      });
    }

    // (re)hace el render interior de una fila tras teclear (eficiente: repinta todo)
    function refrescar() {
      if (document.getElementById('repo-tandas')) pintarTandas();
    }

    /* marcar / desmarcar ítem */
    Array.prototype.forEach.call(tarj.querySelectorAll('[data-incl]'), function (cb) {
      cb.addEventListener('change', function () {
        getTanda().then(function (t) {
          if (!t) return;
          t.items[Number(cb.dataset.incl)].incluido = cb.checked;
          refrescar();
        });
      });
    });

    /* teclear cantidad exacta (SI NO a golpes de "+") */
    Array.prototype.forEach.call(tarj.querySelectorAll('[data-edcant]'), function (b) {
      b.addEventListener('click', function () {
        getTanda().then(function (t) {
          if (!t) return;
          var it = t.items[Number(b.dataset.edcant)];
          if (!it) return;
          core.cifra.abrir({
            titulo: 'Cantidad recibida',
            // Arranca en 0 (placeholder limpio, bug dueño 2026-09-08): NO reabre
            // con la cantidad pedida previa (it.cantidad solía venir de la qty del
            // pedido sugerido = 1 → al teclear salía "12"/"15"). El usuario digita
            // lo que de VERDAD llegó; el 1er dígito reemplaza el 0 (cifra.js).
            valorInicial: 0,
            moneda: false,   // cantidad entregada, no dinero (DEC-014 formato)
            unidad: it.unidad === 'granel_kg' ? 'kg' : 'unidades',
            decimales: it.unidad === 'granel_kg' // granel se pesa: kg con decimales exactos
          })
            .then(function (n) {
              if (n === null) return;
              it.cantidad = n;
              refrescar();
            });
        });
      });
    });

    /* teclear el COSTO unitario (2026-12-04) */
    Array.prototype.forEach.call(tarj.querySelectorAll('[data-edcosto]'), function (b) {
      b.addEventListener('click', function () {
        getTanda().then(function (t) {
          if (!t) return;
          var it = t.items[Number(b.dataset.edcosto)];
          if (!it) return;
          core.cifra.abrir({
            titulo: 'Costo de cada uno',
            // Arranca con el costo que YA conocía (si lo hay) para no
            // rehacer el trabajo; si no hay dato, en 0 y se ve vacío.
            valorInicial: (it.costoNuevo === null || it.costoNuevo === undefined)
              ? 0 : Number(it.costoNuevo),
            moneda: true,          // es dinero (CLP)
            unidad: it.unidad === 'granel_kg' ? 'por kg' : 'por unidad',
            decimales: false       // CLP sin decimales
          })
            .then(function (n) {
              if (n === null) return;   // canceló: no se toca nada
              // Un costo escrito SIEMPRE es un dato conocido, aunque sea 0
              // (producto regalado). null significa "no se sabe" y solo se
              // mantiene mientras nadie escriba.
              it.costoNuevo = Number(n);
              refrescar();
            });
        });
      });
    });

    /* confirmar llegada (suma SOLO ítems incluidos con cantidad>0) */
    var bConf = tarj.querySelector('[data-confirma]');
    if (bConf) bConf.addEventListener('click', function () {
      /*
       * DEFECTO CORREGIDO 2026-12-04: antes era
       *     if (!t) return;
       * y el botón quedaba MUERTO SIN EXPLICACIÓN. El Dueño tocaba, no pasaba
       * nada, y no había forma de saber si la app estaba lenta, rota, o si el
       * dato ya no existía. Un botón que no responde es peor que uno que dice
       * «no se puede», porque no deja al usuario decidir qué hacer.
       *
       * `getTanda()` ahora avisa y repinta cuando no encuentra la tanda, así
       * que acá solo queda el caso de doble toque muy rápido: se ignora sin
       * volver a sumar stock (la 2ª vez la tanda ya se consumió).
       */
      if (bConf.disabled) return;          // doble toque: ya se está confirmando
      bConf.disabled = true;               // evita sumar stock DOS veces
      getTanda().then(function (t) {
        if (!t) { bConf.disabled = false; return; }   // getTanda ya avisó
        return confirmarTanda(t, tarj);
      }).catch(function (err) {
        console.error('[mod_reposicion] confirmar llegada:', err);
        avisar('No se pudo confirmar la llegada.');
        bConf.disabled = false;
      });
    });

    /* descartar lote de Carga (solo origen 'carga') */
    var bDesc = tarj.querySelector('[data-descarta-lote]');
    if (bDesc) bDesc.addEventListener('click', function () {
      confirmarApp('¿Descartar el lote marcado en Carga? Se pierde la selección.')
        .then(function (ok) { if (ok) core.store.del('recepcion', 'pendiente').then(function () { pintarRefrescado(); }); });
    });

    /* quitar este camión (proveedor): lo saca de la sesión sin confirmar */
    var bQuitar = tarj.querySelector('[data-grupo-ajustar]');
    if (bQuitar) bQuitar.addEventListener('click', function () {
      getTanda().then(function (t) {
        if (!t) return;
        if (estadoTandas) {
          estadoTandas = estadoTandas.filter(function (x) { return x.id !== t.id; });
        }
        pintar(false);   // repinta ya sin esa tarjeta (estado mutable sin esa tanda)
      });
    });

    /* filtro por categoría (chips dentro de la tarjeta) */
    Array.prototype.forEach.call(tarj.querySelectorAll('[data-fc]'), function (chip) {
      if (chip._fcb) return;
      chip._fcb = true;
      chip.addEventListener('click', function () {
        getTanda().then(function (t) {
          if (!t) return;
          t.fc = chip.dataset.fc;
          refrescar();
        });
      });
    });

    /* buscador dentro de la tarjeta */
    var busca = tarj.querySelector('[data-bus]');
    if (busca && !busca._busbind) {
      busca._busbind = true;
      busca.addEventListener('input', function () {
        getTanda().then(function (t) {
          if (!t) return;
          t.bus = busca.value;
          refrescar();   // repinta en vivo; t.bus conserva el texto
        });
      });
    }
  }

  /* ---------- confirmar una tanda: suma stock + sync serial ---------- */
  function confirmarTanda(t, tarj) {
    var store = core.store;
    var aRecibir = t.items.filter(function (it) { return it.incluido && Number(it.cantidad) > 0; });
    if (!aRecibir.length) { avisar('Marca productos y escribe cuánto llegó de ellos.'); return; }

    var promesasStock = aRecibir.map(function (it) {
      return store.get('stock', it.productoId).then(function (s) {
        var actual = s ? (Number(s.qty) || 0) : 0;
        return store.set('stock', { id: it.productoId, productoId: it.productoId, qty: actual + Number(it.cantidad) });
      });
    });

    // ---- COSTO AL RECIBIR (2026-12-04) ----
    // Aquí es donde entra el costo al sistema. Sin esto, `producto.costo`
    // seguía en null y la pantalla "Ganancia" no podía calcular el margen
    // (DEC-047). Se escribe el costo que el Dueño confirmó en la tarjeta.
    // Regla: si `costoNuevo` es null NO se toca el producto → nunca se
    // borra un costo conocido por no haberlo reescrito.
    var promesasCosto = aRecibir.map(function (it) {
      if (it.costoNuevo === null || it.costoNuevo === undefined) return Promise.resolve(null);
      return store.get('producto', it.productoId).then(function (p) {
        if (!p) return null;
        var nuevo = Number(it.costoNuevo);
        if (!isFinite(nuevo)) return null;
        if (Number(p.costo) === nuevo) return null;   // sin cambio: no se escribe
        return store.set('producto', Object.assign({}, p, { costo: nuevo }));
      }).catch(function () { return null; });
    });

    return Promise.all(promesasStock.concat(promesasCosto)).then(function () {
      /*
       * ⚠️ DEFECTO CORREGIDO 2026-12-04 — «no hace nada» / «no se borra».
       *
       * MEDIDO en el navegador con la app real:
       *   escritura LOCAL del stock ................    5 ms
       *   `core.sync.registrar()` completo ........ 2.610 ms
       *
       * 522 veces más lento, porque `registrar` intenta contactar el servidor
       * (`http://192.168.100.137:8081`, que en la demo NO existe) y espera
       * el timeout ANTES de continuar. Como el borrado del pedido y el
       * repintado venían DESPUÉS en la cadena, el Dueño tocaba «Confirmar
       * llegada» y la pantalla no cambiaba durante ~3 segundos. Tocaba otra
       * vez, y tampoco. Conclusión razonable del usuario: «no hace nada».
       *
       * LA REGLA (DEC-001, offline-first): la cola de sync NO puede bloquear
       * la interfaz. El dato se escribe LOCAL primero (`store.push` en
       * `op_pendiente`), la pantalla se actualiza, y el envío al servidor es
       * un trabajo aparte que ocurre cuando la red lo permita.
       *
       * Ahora: se encola en `op_pendiente` (5 ms, sin red) y se DISPARA el
       * intento de subida sin esperarlo. Si el servidor no está, la op se
       * queda en la cola para el próximo intento — que es exactamente el
       * comportamiento offline-first que el proyecto ya tiene probado.
       */
      var colaLocal = Promise.resolve();
      aRecibir.forEach(function (it) {
        colaLocal = colaLocal.then(function () {
          return core.store.push('op_pendiente', 'cola', {
            tipo: 'stock', entidad: 'stock', ts: core.tokens.ahora(),
            datos: {
              id: core.tokens.idNuevo('rep'),
              productoId: it.productoId,
              cantidad: Number(it.cantidad)
            }
          });
        });
      });
      return colaLocal.then(function () {
        // Intentar subir AHORA, pero sin bloquear: si falla o tarda, el dato
        // ya está guardado y el usuario no espera.
        try {
          if (core.sync && typeof core.sync.sincronizar === 'function') {
            var p = core.sync.sincronizar();
            if (p && typeof p.catch === 'function') { p.catch(function () {}); }
          }
        } catch (e) { /* sin red: la op queda en cola, no es un error */ }
        return { origen: t.origen, proveedorId: t.proveedorId, id: t.id };
      });
    }).then(function (info) {
      // Consumir la llegada para que NO vuelva a sumar en la próxima carga:
      //  - origen 'carga'    → se limpia el lote pendiente de Carga (ya recibido).
      //  - origen 'proveedor'→ si corresponde a un pedido_sugerido persistido
      //    (id = proveedorId), se elimina: el pedido ya llegó. Sin esto, al
      //    repintar desde la fuente la tanda del mismo proveedor reaparece y
      //    re-suma stock indefinidamente (bug reportado por el dueño 2026-09-04).
      if (info.origen === 'carga') {
        return store.del('recepcion', 'pendiente');
      }
      if (info.origen === 'proveedor') {
        // La clave del pedido_sugerido en el store es el proveedorId REAL (sin
        // prefijo), el que construye mod_prediccion como id=proveedorId. La
        // tarjeta lo trae en `proveedorId`; solo si viniera vacío usamos el
        // t.id recortando su prefijo 'prov-'. Un store.del con id inexistente
        // es inocuo, así que cubre tandas derivadas del catálogo sin pedido.
        var provId = info.proveedorId;
        if (!provId) { provId = String(info.id || '').replace(/^prov-/, ''); }
        if (!provId) return Promise.resolve();
        return store.get('pedido_sugerido', provId).then(function (pedido) {
          if (pedido) {
            return store.del('pedido_sugerido', provId);
          }
          return undefined;
        });
      }
      return Promise.resolve();
    }).then(function () {
      core.events.emit('reposicion.registrada', { proveedorId: t.proveedorId || t.id, items: aRecibir.length });
      // tras confirmar, recarga desde la fuente (borra la tarjeta, resetea estado)
      resetEstado();
      pintar(true);
      // BLOQUE E (2026-12-04): la mercadería llegó, pero la factura NO está
      // anotada en ningún lado. Este es el único momento en que el almacenero
      // tiene el papel a mano: en la puerta del camión. Preguntar acá es la
      // diferencia entre una deuda registrada y una deuda olvidada.
      // NO bloquea: si dice que no, se sigue como siempre.
      ofrecerFactura(t, aRecibir);
    }).catch(function (err) {
      console.error('[mod_reposicion] confirmar:', err);
      avisar('No se pudo confirmar la llegada.');
    });
  }

  /**
   * BLOQUE E — «¿Anotamos la factura?».
   *
   * Se ofrece SOLO si la llegada viene de un proveedor con identidad
   * (`proveedorId`). Una carga genérica desde el catálogo no tiene a quién
   * endosarle la factura, y preguntar ahí sería ruido.
   *
   * El monto arranca vacío a propósito: NO se estima desde el costo ×
   * cantidad. Ese número es el costo del sistema, no lo que dice el papel
   * del proveedor, y prellenarlo invita a confirmar una cifra equivocada.
   */
  function ofrecerFactura(t, aRecibir) {
    var provId = t.proveedorId;
    if (!provId) return;                       // sin proveedor: no hay a quién cobrarle

    var esc = function (s) {
      return String(s === null || s === undefined ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    };

    // La tanda expone el nombre del proveedor en `titulo` (ver
    // `tandasPorProveedor`: titulo = prov.nombre). NO en `proveedorNombre`,
    // que no existe — usarlo dejaba el modal diciendo «la factura de el
    // proveedor», que es como no decir nada.
    var nombre = esc(t.titulo || t.proveedorNombre || t.nombre || 'tu proveedor');
    var nombreArt = 'de ' + nombre;

    // La estructura y las clases se copian de `mod_porpagar.anotarFactura`,
    // que es la que ya está estilada y probada. No se inventa un modal nuevo.
    var el = document.createElement('div');
    el.className = 'merma-modal';
    el.id = 'rep-fac-overlay';
    el.innerHTML =
      '<div class="merma-modal-caja">' +
        '<div class="merma-modal-hd"><b>¿Anotamos la factura ' + nombreArt + '?</b>' +
          '<button class="merma-modal-cer" data-cerrar aria-label="Cerrar">×</button></div>' +
        '<p style="font-size:13px;color:var(--ink-soft);margin:0 0 10px">' +
          'La mercadería ya está en el estante. Si anotas la factura ahora, ' +
          'la app te avisa antes de que venza.' +
        '</p>' +
        '<label style="font-size:12px">Monto de la factura (con IVA)</label>' +
        '<input id="rep-fac-monto" class="pago-input" type="text" inputmode="numeric" ' +
          'placeholder="Lo que dice el papel" autocomplete="off" style="width:100%">' +
        '<label style="font-size:12px;margin-top:8px;display:block">Número de factura</label>' +
        '<input id="rep-fac-folio" class="pago-input" type="text" ' +
          'placeholder="Opcional" autocomplete="off" style="width:100%">' +
        '<label style="font-size:12px;margin-top:8px;display:block">Días para pagar</label>' +
        '<input id="rep-fac-dias" class="pago-input" type="text" inputmode="numeric" ' +
          'placeholder="Vacío = sin fecha" style="width:100%">' +
        '<div class="pago-acciones" style="margin-top:12px">' +
          '<button class="btn" id="rep-fac-no" type="button">Ahora no</button>' +
          '<button class="btn go" id="rep-fac-si" type="button">Anotar factura</button>' +
        '</div>' +
      '</div>';

    (document.body || document.documentElement).appendChild(el);

    function cerrar() { if (el.parentNode) el.parentNode.removeChild(el); }

    el.querySelector('[data-cerrar]').addEventListener('click', function () {
      cerrar();
      avisar('Llegada confirmada. La factura queda sin anotar.');
    });
    el.querySelector('#rep-fac-no').addEventListener('click', function () {
      cerrar();
      avisar('Llegada confirmada. La factura queda sin anotar.');
    });
    el.addEventListener('click', function (ev) { if (ev.target === el) cerrar(); });

    el.querySelector('#rep-fac-si').addEventListener('click', function () {
      var txt = String(el.querySelector('#rep-fac-monto').value || '').replace(/[^0-9]/g, '');
      var monto = txt ? Number(txt) : 0;
      if (!monto || monto <= 0) {
        avisar('Escribe el monto de la factura. Si no lo sabes, toca «Ahora no».');
        return;
      }

      var diasTxt = String(el.querySelector('#rep-fac-dias').value || '').replace(/[^0-9]/g, '');
      var plazo = diasTxt ? Number(diasTxt) : null;
      var ahora = core.tokens.ahora();
      var folio = String(el.querySelector('#rep-fac-folio').value || '').trim();

      // MISMO contrato que `mod_porpagar.anotarFactura`, campo por campo.
      // En particular `iva` va SEPARADO del monto: es el crédito fiscal del
      // F29 (DEC-FS-22). Sin él la factura pierde el crédito.
      // ⚠ El id lleva `Date.now()` a propósito y NO un valor al azar: el
      // proyecto lo prohíbe en ids (P2-n1, misma regla que en
      // `tandasPorProveedor`). Dos facturas en el mismo milisegundo son una
      // colisión teórica; un id aleatorio es un defecto que la suite caza
      // (`tests/tanda-id-fuente.test.js` barre js/modulos y js/core).
      var factura = {
        id: 'fac-' + Date.now().toString(36),
        proveedorId: provId,
        folio: folio || null,
        monto: monto,
        iva: (core.tributario && typeof core.tributario.ivaDeTotal === 'function')
          ? core.tributario.ivaDeTotal(monto) : null,
        noDeducible: false,
        pagado: 0,
        pagos: [],
        estado: 'pendiente',
        tsEmision: ahora,
        // DEC-FS-17: sin plazo escrito NO se inventa vencimiento.
        tsVence: (plazo !== null && plazo > 0) ? ahora + plazo * 86400 : null,
        ts: ahora
      };

      core.store.set('factura_proveedor', factura).then(function () {
        cerrar();
        avisar('Factura anotada por ' + core.tokens.fmtCLP(monto) + '.');
        core.events.emit('factura.registrada', { facturaId: factura.id, monto: monto });
      }).catch(function (err) {
        console.error('[mod_reposicion] factura:', err);
        avisar('No se pudo guardar la factura. No se anotó nada.');
      });
    });
  }

  function desactivar() {}

  /** Formato CLP para el costo. Usa el token del core si está; si no, arma a mano. */
  function fmtCLP(n) {
    if (core && core.tokens && typeof core.tokens.fmtCLP === 'function') {
      return core.tokens.fmtCLP(Number(n) || 0);
    }
    return '$' + Math.round(Number(n) || 0).toLocaleString('es-CL');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Reposición',
    icono: 'reposicion',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento,
    // llave de TEST / reuso interno: confirma una TANDA construida en memoria
    // (para el flujo de llegada) sin depender de que esté montada en el DOM.
    __confirmarTanda: confirmarTanda
  });
})(window);

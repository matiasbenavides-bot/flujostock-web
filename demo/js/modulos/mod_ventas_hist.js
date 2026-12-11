/* ============================================================
 * MÓDULO — mod_ventas_hist.js (CAJA Fase 2: HISTORIAL DE VENTAS)
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa el CORE.
 * NO importa otros módulos (no llama a mod_ventas).
 *
 * RESPONSABILIDAD (DEC-C2-01..06):
 *   Mostrar el HISTORIAL de lo vendido, LEÍDO DEL STORE LOCAL.
 *   DEC-C2-01: offline-first (DEC-001) — el historial funciona SIN señal.
 *              El servidor (GET /api/caja/tandas) es respaldo del histórico
 *              largo, nunca la fuente.
 *   DEC-C2-02: se listan TANDAS (la "boleta"), agrupadas por día. Las ventas
 *              anteriores a CAJA-1 (sin boleta) van en su propio bloque.
 *   DEC-051:   compartir por WhatsApp/texto.
 *
 * Toda la lógica de armado vive en core/historial.js (PURO, testeado).
 * Este módulo SOLO pinta y maneja eventos de UI.
 *
 * Entradas (lee): venta_tanda[], venta[], producto[]
 * Salidas (escribe): — (solo lectura)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_ventas_hist';
  var core = null;

  /* estado de la vista (en memoria, se pierde al desmontar: correcto) */
  var cache = { tandas: [], ventas: [], nombres: {}, cargado: false };
  var filtroActual = { etiqueta: 'hoy', desde: null, hasta: null, texto: '' };
  var detalleAbiertoId = null;

  function entradas() { return ['venta_tanda', 'venta', 'producto']; }
  function salidas() { return []; }   // solo lectura

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  /* ===================== carga de datos (LOCAL, offline-first) ===================== */

  /**
   * Carga una sola vez las tandas y ventas locales, y arma el índice de
   * nombres. HALLAZGO H3: el store NO tiene índices → una pasada y a memoria.
   */
  function cargarLocal() {
    var store = core.store;
    return Promise.all([
      store.all('venta_tanda'),
      store.all('venta'),
      store.all('producto')
    ]).then(function (r) {
      var nombres = {};
      (r[2] || []).forEach(function (p) { if (p && p.id) nombres[p.id] = p.nombre; });
      cache.tandas = r[0] || [];
      cache.ventas = r[1] || [];
      cache.nombres = nombres;
      cache.cargado = true;
      return cache;
    });
  }

  /* ===================== vista ===================== */

  function activar() {
    return '' +
      '<h2 class="sec">Ventas</h2>' +
      '<div id="hist-total" class="total-loss"><b>Vendido hoy</b><span class="val" id="hist-total-val">—</span></div>' +
      '<div class="subtab" id="hist-filtros">' +
        '<button class="subtab-btn on" data-rango="hoy">Hoy</button>' +
        '<button class="subtab-btn" data-rango="ayer">Ayer</button>' +
        '<button class="subtab-btn" data-rango="semana">7 días</button>' +
        '<button class="subtab-btn" data-rango="mes">Este mes</button>' +
      '</div>' +
      '<div class="card pad" style="margin-bottom:12px">' +
        '<input id="hist-buscar" class="hist-buscar" type="search" inputmode="search" ' +
          'placeholder="Buscar por producto…" autocomplete="off">' +
      '</div>' +
      '<div id="hist-lista"><p class="vacio">Cargando…</p></div>' +
      '<div id="hist-detalle"></div>';
  }

  function despuesMontar() {
    var buscar = document.getElementById('hist-buscar');
    var filtros = document.getElementById('hist-filtros');

    if (filtros) {
      filtros.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('[data-rango]') : null;
        if (!btn) return;
        Array.prototype.forEach.call(filtros.children, function (b) { b.classList.remove('on'); });
        btn.classList.add('on');
        filtroActual.etiqueta = btn.dataset.rango;
        pintarLista();
      });
    }
    if (buscar) {
      // input en vivo; sin debounce es aceptable (el filtrado es en memoria)
      buscar.addEventListener('input', function () {
        filtroActual.texto = buscar.value || '';
        pintarLista();
      });
    }

    cargarLocal().then(pintarTodo).catch(function (err) {
      console.error('[mod_ventas_hist] error al cargar:', err);
      var el = document.getElementById('hist-lista');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer el historial.</p>';
    });
  }

  function pintarTodo() {
    pintarLista();
    pintarDetalle();
  }

  /** rango de fechas (SEGUNDOS) según el filtro activo */
  function rangoDe(etiqueta) {
    var ahora = new Date();
    var hoyIni = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
    var seg = function (d) { return Math.floor(d.getTime() / 1000); };
    var finHoy = seg(hoyIni) + 86399;

    switch (etiqueta) {
      case 'ayer': {
        var ayerIni = new Date(hoyIni.getTime() - 86400000);
        return { desde: seg(ayerIni), hasta: seg(hoyIni) - 1 };
      }
      case 'semana':
        return { desde: seg(hoyIni) - 6 * 86400, hasta: finHoy };
      case 'mes':
        return { desde: seg(new Date(ahora.getFullYear(), ahora.getMonth(), 1)), hasta: finHoy };
      case 'hoy':
      default:
        return { desde: seg(hoyIni), hasta: finHoy };
    }
  }

  /* ===================== lista ===================== */

  function pintarLista() {
    var el = document.getElementById('hist-lista');
    var elTotal = document.getElementById('hist-total-val');
    if (!el) return;

    var H = core.historial;
    var rango = rangoDe(filtroActual.etiqueta);

    // 1) filtro por rango + texto (lógica pura)
    var tandas = H.filtrar(
      cache.tandas,
      { desde: rango.desde, hasta: rango.hasta, texto: filtroActual.texto },
      cache.ventas, cache.nombres
    );

    // 2) total de lo mostrado
    var total = tandas.reduce(function (a, t) { return a + (Number(t.total) || 0); }, 0);
    if (elTotal) elTotal.textContent = core.tokens.fmtCLP(total);

    // 3) bloque de ventas SIN boleta (anteriores a CAJA-1, DEC-C2-02)
    var sinBoleta = H.ventasSinBoleta(cache.ventas).filter(function (v) {
      return Number(v.ts) >= rango.desde && Number(v.ts) <= rango.hasta;
    });

    if (!tandas.length && !sinBoleta.length) {
      el.innerHTML = '<p class="vacio">' +
        (filtroActual.texto ? 'Sin ventas que coincidan.' : 'Sin ventas en este período.') +
        '</p>';
      return;
    }

    // 4) agrupar por día y pintar
    var dias = H.agruparPorDia(tandas, cache.ventas, Math.floor(Date.now() / 1000));
    var html = dias.map(function (g) {
      var filas = g.tandas.map(filaTanda).join('');
      return '<h2 class="sec">' + esc(g.etiqueta) + ' · ' + core.tokens.fmtCLP(g.totalDia) + '</h2>' + filas;
    }).join('');

    // 5) ventas sin boleta: se muestran APARTE, sin inventar vuelto ni medio
    if (sinBoleta.length) {
      var sumaSin = sinBoleta.reduce(function (a, v) { return a + (Number(v.monto) || 0); }, 0);
      html += '<h2 class="sec">Ventas anteriores (sin boleta) · ' + core.tokens.fmtCLP(sumaSin) + '</h2>' +
        '<div class="card pad" style="margin-bottom:10px">' +
          '<p style="font-size:11.5px;color:var(--ink-soft)">' +
          'Ventas registradas antes de que existiera el cobro con vuelto: no tienen medio de pago ni vuelto.' +
          '</p></div>' +
        sinBoleta.slice().sort(function (a, b) { return Number(b.ts) - Number(a.ts); })
          .slice(0, 50).map(function (v) {
            var nom = cache.nombres[v.productoId] || v.productoId;
            return '<div class="merma">' +
              '<span class="em">' + (core.icons.reloj || '·') + '</span>' +
              '<div class="nm"><b>' + esc(nom) + '</b>' +
                '<span>' + fmtHora(v.ts) + ' · ' + esc(v.qty) + ' un</span></div>' +
              '<div class="amt">' + core.tokens.fmtCLP(v.monto) + '</div>' +
            '</div>';
          }).join('');
    }

    el.innerHTML = html;

    // 6) clic en una tanda → detalle
    el.querySelectorAll('[data-tanda]').forEach(function (nodo) {
      nodo.addEventListener('click', function () {
        detalleAbiertoId = nodo.dataset.tanda;
        pintarDetalle();
      });
    });
  }

  /* ---------- COMPROBANTE con degradación elegante (DEC-C4-01 + DEC-007) ----------
   * El módulo del historial existía ANTES del comprobante, y debe seguir
   * funcionando si core.comprobante no estuviera cargado. Estas 3 funciones
   * encapsulan el acceso con respaldo, para que la vista NUNCA reviente por una
   * pieza ausente del core (romper eso haría que el Dueño no pudiera ver sus
   * ventas, que es la función que sí o sí tiene que andar).
   * --------------------------------------------------------------------------- */
  function compFormatearFolio(n) {
    var C = core.comprobante;
    if (C && typeof C.formatearFolio === 'function') return C.formatearFolio(n);
    var v = Number(n);
    if (!isFinite(v) || v < 0) v = 1;
    var s = String(Math.floor(v));
    while (s.length < 4) s = '0' + s;
    return s;
  }
  function compAvisoLegal() {
    var C = core.comprobante;
    if (C && typeof C.avisoLegal === 'function') return C.avisoLegal();
    return '';
  }
  /** ¿El producto tiene folio? (null/'' = venta anterior a los comprobantes) */
  function tieneFolio(t) {
    return !!(t && t.folio !== null && t.folio !== undefined && t.folio !== '');
  }

  /** fila de una tanda (la "boleta") */
  function filaTanda(t) {
    var H = core.historial;
    var d = H.detalleTanda(t, cache.ventas, cache.nombres);
    var medio = etiquetaMedio(t.medioPago);
    var vuelto = (t.vuelto === null || t.vuelto === undefined || Number(t.vuelto) === 0)
      ? '' : ' · vuelto ' + core.tokens.fmtCLP(t.vuelto);

    // [GUARD] descuadre visible: nunca se oculta (P0 §9.4)
    var aviso = d.cuadra ? '' :
      ' <span class="pill a">' + d.itemsEncontrados + ' de ' + d.itemsDeclarados + ' ítems</span>';

    // DEC-C4-01: el FOLIO es lo primero que pide un cliente con un reclamo
    // ("tengo la boleta 42"). Se muestra junto a la hora. Las ventas anteriores
    // a este cambio no tienen folio: se marcan como tal, NO se les inventa uno.
    var folioTxt = (t.folio !== null && t.folio !== undefined && t.folio !== '')
      ? 'N° ' + compFormatearFolio(t.folio) + ' · '
      : '';

    // El monto se muestra UNA sola vez (a la derecha). A la izquierda va la hora,
    // que es lo que el dueño necesita para ubicar una venta en el día.
    return '<div class="merma hist-fila" data-tanda="' + esc(t.id) + '" role="button" tabindex="0">' +
      '<span class="em">' + (core.icons.bien || '·') + '</span>' +
      '<div class="nm"><b>' + esc(folioTxt) + fmtHora(t.ts) + aviso + '</b>' +
        '<span>' + esc(medio) + ' · ' + (Number(t.items) || 0) +
        ' ítem' + (Number(t.items) === 1 ? '' : 's') + esc(vuelto) + '</span></div>' +
      '<div class="amt">' + core.tokens.fmtCLP(t.total) + '</div>' +
    '</div>';
  }

  /* ===================== detalle de una venta (reclamo) ===================== */

  function pintarDetalle() {
    var el = document.getElementById('hist-detalle');
    if (!el) return;
    if (!detalleAbiertoId) { el.innerHTML = ''; return; }

    var tanda = cache.tandas.find(function (t) { return String(t.id) === String(detalleAbiertoId); });
    if (!tanda) { el.innerHTML = ''; return; }

    var H = core.historial;
    var d = H.detalleTanda(tanda, cache.ventas, cache.nombres);

    var items = d.items.map(function (it) {
      return '<div class="hist-item">' +
        '<span class="cant">' + it.qty + '×</span>' +
        '<span class="nom">' + esc(it.nombre) + '</span>' +
        '<span class="mon">' + core.tokens.fmtCLP(it.monto) + '</span>' +
      '</div>';
    }).join('') || '<p class="vacio">Sin ítems asociados.</p>';

    var aviso = d.cuadra ? '' :
      '<p class="hist-aviso">⚠ Registrada con ' + d.itemsDeclarados + ' ítem(s) pero se encontraron ' +
      d.itemsEncontrados + '.</p>';

    var filasPago =
      '<div class="hist-item"><span class="nom">Medio de pago</span><span class="mon">' + esc(etiquetaMedio(tanda.medioPago)) + '</span></div>' +
      (tanda.totalRecibido !== null && tanda.totalRecibido !== undefined
        ? '<div class="hist-item"><span class="nom">Recibido</span><span class="mon">' + core.tokens.fmtCLP(tanda.totalRecibido) + '</span></div>'
        : '') +
      '<div class="hist-item"><span class="nom">Vuelto</span><span class="mon">' + core.tokens.fmtCLP(tanda.vuelto) + '</span></div>' +
      '<div class="hist-item total"><span class="nom">Total</span><span class="mon">' + core.tokens.fmtCLP(d.total) + '</span></div>';

    // DEC-C4-01: cabecera con FOLIO + datos del negocio que existan (los que no
    // están, simplemente no se imprimen: no se inventan).
    var neg = datosNegocio();
    var cabecera = '';
    if (neg.nombre) cabecera += '<div class="comp-neg">' + esc(neg.nombre) + '</div>';
    if (neg.rut) cabecera += '<div class="comp-sub">RUT ' + esc(neg.rut) + '</div>';
    if (neg.direccion) cabecera += '<div class="comp-sub">' + esc(neg.direccion) + '</div>';
    var folioHtml = (tanda.folio !== null && tanda.folio !== undefined && tanda.folio !== '')
      ? '<div class="comp-folio">Comprobante N° ' + esc(compFormatearFolio(tanda.folio)) + '</div>'
      : '<div class="comp-folio sin-folio">Venta sin folio (anterior a los comprobantes)</div>';

    var avisoLegalHtml = '';
    var _av = compAvisoLegal();
    if (_av) avisoLegalHtml = '<p class="comp-legal">' + esc(_av) + '</p>';

    el.innerHTML = '' +
      '<div class="merma-modal" id="hist-modal">' +
        '<div class="merma-modal-caja">' +
          '<div class="merma-modal-hd">' +
            '<b>Venta ' + fmtFechaHora(d.ts) + '</b>' +
            '<button class="merma-modal-cer" id="hist-cerrar" aria-label="Cerrar">×</button>' +
          '</div>' +
          // --- comprobante (lo que se le muestra/entrega al cliente) ---
          '<div class="comp-cab">' + cabecera + folioHtml + '</div>' +
          aviso +
          '<div class="hist-items">' + items + '</div>' +
          '<h2 class="sec">Pago</h2>' +
          '<div class="hist-items">' + filasPago + '</div>' +
          avisoLegalHtml +
          '<button class="cta" id="hist-compartir">Compartir por WhatsApp</button>' +
          '<button class="form-acc sec" id="hist-queja" style="margin-top:8px">Registrar queja del cliente</button>' +
          '<div id="hist-queja-caja"></div>' +
        '</div>' +
      '</div>';

    var cerrar = document.getElementById('hist-cerrar');
    if (cerrar) cerrar.addEventListener('click', function () { detalleAbiertoId = null; pintarDetalle(); });

    var compartir = document.getElementById('hist-compartir');
    if (compartir) compartir.addEventListener('click', function () { compartirWhatsApp(tanda, d); });

    var bQueja = document.getElementById('hist-queja');
    if (bQueja) bQueja.addEventListener('click', function () { abrirQueja(tanda, d); });
  }

  /** Datos del negocio desde la sesión, SIN inventar los que falten.
   *  DEC-C4-01: si no hay datos, el comprobante se emite igual (sin encabezado). */
  function datosNegocio() {
    var out = { nombre: '', rut: '', direccion: '' };
    try {
      if (core.session && typeof core.session.datos === 'function') {
        var s = core.session.datos() || {};
        out.nombre = s.nombreLocal || s.local || s.nombre || '';
        out.rut = s.rut || '';
        out.direccion = s.direccion || '';
      }
    } catch (e) { /* sin sesión: comprobante sin encabezado */ }
    return out;
  }

  /* ===================== REGISTRO DE QUEJA (DEC-C4-01, Pilar E) =====================
   * El Dueño lo pidió así: "en caso de queja queda un registro (más adelante)".
   * Se implementa la BASE: la queja queda LIGADA a la boleta (folio + tanda),
   * que es lo que la hace útil —saber qué se vendió, cuándo y por cuánto—.
   * Una queja suelta no serviría para resolver nada.
   * ================================================================= */

  function abrirQueja(tanda, detalle) {
    var caja = document.getElementById('hist-queja-caja');
    if (!caja || !core.comprobante) return;

    var folioTxt = (tanda.folio !== null && tanda.folio !== undefined && tanda.folio !== '')
      ? compFormatearFolio(tanda.folio) : null;

    caja.innerHTML =
      '<div class="queja-caja">' +
        '<div class="lb"><b>Registrar queja</b>' +
          (folioTxt ? ' · comprobante N° ' + esc(folioTxt) : '') + '</div>' +
        '<label class="campo-form">' +
          '<span class="lb">¿Qué pasó?</span>' +
          '<input class="campo-input" id="queja-motivo" type="text" ' +
            'placeholder="Ej: producto vencido, faltó vuelto…" autocomplete="off">' +
        '</label>' +
        '<label class="campo-form">' +
          '<span class="lb">Detalle (opcional)</span>' +
          '<input class="campo-input" id="queja-detalle" type="text" ' +
            'placeholder="Qué dijo el cliente" autocomplete="off">' +
        '</label>' +
        '<label class="campo-form">' +
          '<span class="lb">Cliente (opcional)</span>' +
          '<input class="campo-input" id="queja-cliente" type="text" ' +
            'placeholder="Nombre o teléfono" autocomplete="off">' +
        '</label>' +
        '<button class="form-acc" id="queja-guardar">Guardar queja</button>' +
      '</div>';

    var bG = document.getElementById('queja-guardar');
    if (bG) bG.addEventListener('click', function () {
      var m = (document.getElementById('queja-motivo') || {}).value || '';
      var dt = (document.getElementById('queja-detalle') || {}).value || '';
      var cl = (document.getElementById('queja-cliente') || {}).value || '';
      var q = core.comprobante.crearQueja({
        folio: tanda.folio, tandaId: tanda.id, motivo: m, detalle: dt, cliente: cl
      });
      if (!q) {
        if (core.aviso) core.aviso({ mensaje: 'No se pudo registrar: falta el vínculo con la boleta.' });
        return;
      }
      // Se persiste local (offline-first, DEC-001) y se marca la boleta.
      core.store.set('queja', {
        id: 'q-' + String(tanda.id) + '-' + String(core.tokens.ahora()),
        folio: q.folio, tandaId: q.tandaId, motivo: q.motivo,
        detalle: q.detalle, cliente: q.cliente,
        estado: q.estado, resuelta: false, ts: core.tokens.ahora()
      }).then(function () {
        if (core.aviso) core.aviso({ mensaje: 'Queja registrada. Queda ligada a este comprobante.' });
        detalleAbiertoId = null;
        pintarDetalle();
      }).catch(function () {
        if (core.aviso) core.aviso({ mensaje: 'No se pudo guardar la queja.' });
      });
    });
  }

  /* ===================== compartir (DEC-051 + DEC-C4-01) ===================== */

  /**
   * Comparte el COMPROBANTE: si el core.comprobante está disponible, arma el
   * documento con folio, datos del negocio y aviso legal (DEC-C4-01). Si no,
   * cae al texto histórico del historial (degradación elegante, DEC-007).
   */
  function compartirWhatsApp(tanda, detalle) {
    var neg = datosNegocio();
    var texto;

    if (core.comprobante && tanda) {
      var comp = core.comprobante.armar({
        tanda: tanda,
        ventas: cache.ventas,
        nombres: cache.nombres,
        negocio: neg,
        folio: (tanda.folio === null || tanda.folio === undefined) ? null : tanda.folio,
        hoyTs: core.tokens.ahora()
      });
      texto = core.comprobante.textoCompartir(comp);
    } else {
      // Respaldo: el texto de CAJA-2 (sin folio). Si tampoco estuviera el
      // historial, se comparte un texto mínimo en vez de reventar (DEC-007).
      if (core.historial && typeof core.historial.textoCompartir === 'function') {
        texto = core.historial.textoCompartir(detalle, { negocio: neg.nombre || '' });
      } else {
        texto = 'Venta ' + core.tokens.fmtCLP((detalle && detalle.total) || 0);
      }
    }

    var url = 'https://wa.me/?text=' + encodeURIComponent(texto);

    // Se intenta abrir WhatsApp; si el navegador bloquea la apertura, se avisa.
    var win = global.open(url, '_blank');
    if (!win) {
      if (core.aviso) core.aviso({ mensaje: 'No se pudo abrir WhatsApp. Texto copiado.' });
    }
    copiar(texto);   // siempre dejamos el texto en el portapapeles como respaldo
  }

  function copiar(texto) {
    try {
      if (global.navigator && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(texto);
      }
    } catch (e) { /* portapapeles no disponible: no es crítico */ }
  }

  /* ===================== helpers de vista ===================== */

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function etiquetaMedio(m) {
    return m === 'efectivo' ? 'Efectivo'
         : m === 'transferencia' ? 'Transferencia'
         : m === 'tarjeta' ? 'Tarjeta' : (m || '—');
  }

  /** hora local "15:40" desde ts en SEGUNDOS */
  function fmtHora(ts) {
    var n = Number(ts);
    if (!isFinite(n) || n <= 0) return '';
    if (n > 1e11) n = Math.floor(n / 1000);
    var d = new Date(n * 1000);
    if (isNaN(d.getTime())) return '';
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  /** fecha+hora corta para el encabezado del detalle */
  function fmtFechaHora(ts) {
    var n = Number(ts);
    if (!isFinite(n) || n <= 0) return '';
    return core.tokens.fmtFecha(n) + ' ' + fmtHora(n);
  }

  /* ===================== eventos ===================== */

  function onEvento(ev) {
    if (!core) return;
    // Al cobrarse una tanda nueva, si ESTA vista está montada, se refresca.
    if (ev.tema === 'tanda.registrada' || ev.tema === 'datos.limpios') {
      setTimeout(function () {
        if (!document.getElementById('hist-lista')) return;   // vista no montada
        cargarLocal().then(pintarTodo).catch(function (e) {
          console.error('[mod_ventas_hist] refresco por evento:', e);
        });
      }, 60);
    }
  }

  function desactivar() {
    detalleAbiertoId = null;
    cache = { tandas: [], ventas: [], nombres: {}, cargado: false };
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Historial',
    icono: 'reloj',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

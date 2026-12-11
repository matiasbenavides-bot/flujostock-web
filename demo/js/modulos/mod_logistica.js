/* ============================================================
 * MOD / mod_logistica.js — B3.5 · Pantalla: «¿Qué me llegó?»
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: que el bodeguero registre y confirme la llegada de
 * mercadería SIN que nadie le explique nada.
 *
 * Habla con /api/logistica (B3.2–B3.4). No calcula: muestra y envía.
 *
 * ══════════════════════════════════════════════════════════════
 * EL LENGUAJE MANDA (la regla de esta pantalla):
 *
 *   El bodeguero NO piensa en «documentos logísticos» ni en «estados».
 *   Piensa: «¿qué salió?», «¿va en camino?», «¿qué llegó?», «faltaron 3».
 *
 *   Por eso los estados se muestran traducidos:
 *     despachado  → «Salió»
 *     en_transito → «Va en camino»
 *     recibido    → «Llegó»
 *     anulado     → «Anulado»
 *
 *   Y los errores del backend se traducen a lo que él puede hacer.
 *
 * INTERFAZ PARA TRABAJADOR DE OFICIO:
 *   - Toques ≥44px (se usan las clases existentes .btn / .prod).
 *   - Letra ≥16px en los campos de cantidad (se pincha en la calle).
 *   - Lo primero que se ve es LO QUE HAY QUE HACER, no un reporte.
 *   - Si falta un dato, se dice qué hacer; nunca un código de error.
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_logistica';
  var core = null;
  var documentos = [];
  var docAbierto = null;   // documento que se está recibiendo

  var ETIQUETA_ESTADO = {
    despachado: 'Salió',
    en_transito: 'Va en camino',
    recibido: 'Llegó',
    anulado: 'Anulado'
  };

  function entradas() { return []; }
  function salidas() { return []; }   // escribe contra la API, no al store local

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  /* ---------- utilidades ---------- */

  function esc(t) {
    return String(t === null || t === undefined ? '' : t)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clp(n) {
    var v = Number(n) || 0;
    try { return '$' + v.toLocaleString('es-CL'); } catch (e) { return '$' + v; }
  }

  /** Traduce el error del backend a algo que el bodeguero pueda hacer. */
  function traducirError(err) {
    var m = (err && (err.error || err.message)) || '';
    if (!m) return 'No se pudo completar. Revisa la conexión y vuelve a intentar.';
    if (m.indexOf('No se puede recibir') !== -1) return 'Este despacho todavía no va en camino. Primero marca «Ya salió».';
    if (m.indexOf('No se puede enviar') !== -1) return 'Este despacho ya salió. No se puede volver a enviar.';
    if (m.indexOf('No se puede anular') !== -1) return 'Este despacho ya llegó. No se puede anular.';
    if (m.indexOf('más unidades de las despachadas') !== -1) return 'Llegaron MÁS de las que salieron. Revisa el número antes de confirmar.';
    if (m.indexOf('No encontrado') !== -1) return 'No encontramos este despacho.';
    if (m.indexOf('conexión') !== -1 || m.indexOf('fetch') !== -1) return 'Sin conexión. Intenta cuando vuelva la señal.';
    return m;
  }

  function api(metodo, ruta, cuerpo) {
    var t = core.transporte;
    if (!t) return Promise.reject(new Error('Sin conexión con el servidor'));
    if (metodo === 'GET') return t.getAutenticado(ruta);
    if (metodo === 'POST') {
      if (typeof t.postAutenticado === 'function') return t.postAutenticado(ruta, cuerpo || {});
      return Promise.reject(new Error('La app no puede enviar datos al servidor'));
    }
    return Promise.reject(new Error('Método no soportado'));
  }

  /* ---------- vista principal ---------- */

  function activar() {
    var h = '';

    h += '<h2 class="sec">¿Qué me llegó?</h2>';

    h += '<div class="card pad" style="margin-bottom:10px">' +
           '<p style="margin:0 0 10px;font-size:14px;color:var(--ink-soft)">' +
             'Registra la mercadería que sale y confirma lo que llega. ' +
             'Si falta algo, la app lo anota sola.' +
           '</p>' +
           '<button class="btn" id="log-nuevo" style="width:100%;min-height:48px;font-size:16px">' +
             'Registrar mercadería que salió' +
           '</button>' +
         '</div>';

    h += '<div id="log-lista"><p style="font-size:13px;color:var(--ink-soft)">Cargando…</p></div>';

    h += '<div id="log-detalle"></div>';

    return h;
  }

  /* ---------- lista ---------- */

  function pintarLista() {
    var cont = document.getElementById('log-lista');
    if (!cont) return;

    if (!documentos.length) {
      cont.innerHTML = '<div class="vacio">' +
        '<p>Todavía no hay mercadería registrada.</p>' +
        '<p style="font-size:13px;color:var(--ink-soft)">Cuando llegue algo del proveedor, ' +
        'márcalo con el botón de arriba.</p></div>';
      return;
    }

    var h = '<div style="font-weight:700;font-size:13px;margin:14px 0 8px;color:var(--ink-soft)">' +
            'ÚLTIMOS MOVIMIENTOS</div>';

    documentos.forEach(function (d) {
      var etiqueta = ETIQUETA_ESTADO[d.estado] || d.estado;
      var clase = d.estado === 'recibido' ? 'pill a' :
                  d.estado === 'anulado' ? 'pill c' : 'pill b';
      var puedeRecibir = d.estado === 'en_transito';
      var puedeEnviar = d.estado === 'despachado';

      h += '<div class="prod" data-doc="' + esc(d.id) + '" style="padding:12px">' +
             '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
               '<div style="flex:1;min-width:0">' +
                 '<div style="font-weight:700;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
                   esc(d.proveedor_id || d.origen || 'Mercadería') +
                 '</div>' +
                 '<div style="font-size:12.5px;color:var(--ink-soft)">' +
                   esc(d.destino || '') +
                 '</div>' +
               '</div>' +
               '<span class="' + clase + '">' + esc(etiqueta) + '</span>' +
             '</div>' +
             (puedeEnviar
               ? '<button class="btn log-enviar" data-doc="' + esc(d.id) + '" ' +
                 'style="width:100%;min-height:48px;font-size:16px;margin-top:10px">Ya salió</button>'
               : '') +
             (puedeRecibir
               ? '<button class="btn log-abrir" data-doc="' + esc(d.id) + '" ' +
                 'style="width:100%;min-height:48px;font-size:16px;margin-top:10px">Confirmar lo que llegó</button>'
               : '') +
           '</div>';
    });

    cont.innerHTML = h;

    Array.prototype.forEach.call(cont.querySelectorAll('.log-enviar'), function (b) {
      b.onclick = function () { enviar(b.dataset.doc); };
    });
    Array.prototype.forEach.call(cont.querySelectorAll('.log-abrir'), function (b) {
      b.onclick = function () { abrirRecibo(b.dataset.doc); };
    });
  }

  /* ---------- acciones ---------- */

  function enviar(docId) {
    api('POST', '/api/logistica/' + encodeURIComponent(docId) + '/enviar', {})
      .then(function () { return cargarLista(); })
      .then(function () { if (core.aviso) core.aviso('Marcado como «va en camino»'); })
      .catch(function (e) { if (core.aviso) core.aviso(traducirError(e)); });
  }

  function abrirRecibo(docId) {
    api('GET', '/api/logistica/' + encodeURIComponent(docId))
      .then(function (r) {
        docAbierto = r;
        pintarRecibo(r);
      })
      .catch(function (e) { if (core.aviso) core.aviso(traducirError(e)); });
  }

  /**
   * Formulario de recibo: una fila por producto.
   * La cantidad recibida viene PRE-LLENADA con lo despachado, porque el caso
   * normal es que llegue todo. Si faltó algo, el bodeguero lo corrige hacia
   * abajo y la app calcula la diferencia en vivo.
   */
  function pintarRecibo(r) {
    var cont = document.getElementById('log-detalle');
    if (!cont) return;

    var items = (r && r.items) || [];
    if (!items.length) {
      cont.innerHTML = '<div class="card pad"><p>Este despacho no tiene productos.</p></div>';
      return;
    }

    var h = '<div class="card pad" style="margin-top:12px">' +
            '<div style="font-weight:700;font-size:16px;margin-bottom:4px">¿Cuánto llegó?</div>' +
            '<p style="font-size:13px;color:var(--ink-soft);margin:0 0 12px">' +
              'Viene marcado lo que salió. Si faltó algo, baja el número.' +
            '</p>';

    items.forEach(function (it, i) {
      h += '<div style="margin-bottom:14px">' +
             '<div style="font-size:15px;font-weight:600">' + esc(it.nombre) + '</div>' +
             '<div style="font-size:12.5px;color:var(--ink-soft);margin-bottom:6px">' +
               'Salieron: <b>' + esc(it.cantidad_despachada) + '</b> ' + esc(it.unidad || '') +
             '</div>' +
             '<label style="display:block;font-size:12.5px;margin-bottom:4px">Llegaron:</label>' +
             '<input type="number" class="log-cant" data-prod="' + esc(it.producto_id) + '" ' +
               'data-idx="' + i + '" data-desp="' + esc(it.cantidad_despachada) + '" ' +
               'value="' + esc(it.cantidad_despachada) + '" min="0" ' +
               'max="' + esc(it.cantidad_despachada) + '" inputmode="decimal" ' +
               'style="width:100%;min-height:48px;font-size:18px;padding:8px 12px;' +
               'border:1px solid var(--line,#ddd);border-radius:10px">' +
             '<div class="log-falta" data-idx="' + i + '" ' +
               'style="font-size:13px;margin-top:4px;color:var(--danger,#c00)"></div>' +
           '</div>';
    });

    h += '<button class="btn" id="log-confirmar" style="width:100%;min-height:52px;font-size:17px">' +
           'Confirmar llegada' +
         '</button>' +
         '<button class="btn" id="log-cancelar" style="width:100%;min-height:48px;font-size:16px;margin-top:8px">' +
           'Cancelar' +
         '</button>' +
         '</div>';

    cont.innerHTML = h;

    // Cálculo en vivo de lo que falta: el bodeguero VE la merma antes de confirmar.
    Array.prototype.forEach.call(cont.querySelectorAll('.log-cant'), function (inp) {
      inp.oninput = function () {
        var desp = Number(inp.dataset.desp) || 0;
        var rec = Number(inp.value);
        if (isNaN(rec)) rec = 0;
        var falta = Math.round((desp - rec) * 100) / 100;
        var el = cont.querySelector('.log-falta[data-idx="' + inp.dataset.idx + '"]');
        if (!el) return;
        if (falta > 0) {
          el.textContent = 'Faltaron ' + falta + ' — se anotará como merma';
        } else if (falta < 0) {
          el.textContent = 'Llegaron más de las que salieron. Revisa el número.';
        } else {
          el.textContent = '';
        }
      };
    });

    var btn = document.getElementById('log-confirmar');
    if (btn) btn.onclick = confirmarRecibo;

    var btnCan = document.getElementById('log-cancelar');
    if (btnCan) {
      btnCan.onclick = function () {
        var c = document.getElementById('log-detalle');
        if (c) c.innerHTML = '';
        docAbierto = null;
      };
    }
  }

  function confirmarRecibo() {
    if (!docAbierto) return;
    var cont = document.getElementById('log-detalle');
    var items = [];
    var invalido = null;

    Array.prototype.forEach.call(cont.querySelectorAll('.log-cant'), function (inp) {
      var desp = Number(inp.dataset.desp) || 0;
      var rec = Number(inp.value);
      if (isNaN(rec) || rec < 0) { invalido = 'Revisa los números: no puede haber cantidades negativas.'; return; }
      if (rec > desp) { invalido = 'Llegaron más de las que salieron. Corrige antes de confirmar.'; return; }
      items.push({ producto_id: inp.dataset.prod, cantidad_recibida: rec });
    });

    if (invalido) { if (core.aviso) core.aviso(invalido); return; }
    if (!items.length) { if (core.aviso) core.aviso('No hay productos para confirmar.'); return; }

    var id = docAbierto.documento.id;
    api('POST', '/api/logistica/' + encodeURIComponent(id) + '/recibir', { items: items })
      .then(function (r) {
        var mermas = (r && r.mermas) || [];
        var conFalta = mermas.filter(function (m) { return Number(m.cantidad) > 0; });
        var totalMerma = conFalta.reduce(function (a, m) { return a + (Number(m.monto) || 0); }, 0);

        var msg = 'Llegada confirmada.';
        if (conFalta.length) {
          var u = conFalta.reduce(function (a, m) { return a + Number(m.cantidad); }, 0);
          msg = 'Confirmado. Faltaron ' + u + ' (' + clp(totalMerma) + '), anotado como merma.';
        }
        var avisoMerma = conFalta.filter(function (m) { return m.aviso; })[0];
        if (avisoMerma) msg += ' ' + avisoMerma.aviso;

        if (core.aviso) core.aviso(msg);
        var c = document.getElementById('log-detalle');
        if (c) c.innerHTML = '';
        docAbierto = null;
        return cargarLista();
      })
      .catch(function (e) { if (core.aviso) core.aviso(traducirError(e)); });
  }

  /* ---------- nuevo despacho ---------- */

  /**
   * Formulario mínimo: producto + cantidad.
   * No se pide proveedor obligatorio ni destino: en el almacén de barrio esa
   * información muchas veces no se tiene a mano y bloquearía el registro.
   */
  function pintarNuevo() {
    var cont = document.getElementById('log-detalle');
    if (!cont) return;

    var prods = [];
    try { prods = core.store ? core.store.all('producto') : []; } catch (e) { prods = []; }
    prods = (prods || []).filter(function (p) { return p && p.activo !== false; });

    var h = '<div class="card pad" style="margin-top:12px">' +
            '<div style="font-weight:700;font-size:16px;margin-bottom:4px">Mercadería que salió</div>' +
            '<p style="font-size:13px;color:var(--ink-soft);margin:0 0 12px">' +
              'Del proveedor hacia tu almacén.' +
            '</p>';

    if (!prods.length) {
      h += '<p style="font-size:13px;color:var(--danger,#c00)">' +
           'No hay productos cargados. Carga uno en Inventario primero.</p>';
    } else {
      h += '<label style="display:block;font-size:13px;margin-bottom:4px">Producto</label>' +
           '<select id="log-prod" style="width:100%;min-height:48px;font-size:16px;padding:8px 12px;' +
             'border:1px solid var(--line,#ddd);border-radius:10px">';
      prods.forEach(function (p) {
        h += '<option value="' + esc(p.id) + '">' + esc(p.nombre) + '</option>';
      });
      h += '</select>' +
           '<label style="display:block;font-size:13px;margin:12px 0 4px">¿Cuántas salieron?</label>' +
           '<input type="number" id="log-cant-nueva" min="1" value="1" inputmode="decimal" ' +
             'style="width:100%;min-height:48px;font-size:18px;padding:8px 12px;' +
             'border:1px solid var(--line,#ddd);border-radius:10px">' +
           '<label style="display:block;font-size:13px;margin:12px 0 4px">¿Quién lo manda? (opcional)</label>' +
           '<input type="text" id="log-proveedor" placeholder="Proveedor" ' +
             'style="width:100%;min-height:48px;font-size:16px;padding:8px 12px;' +
             'border:1px solid var(--line,#ddd);border-radius:10px">' +
           '<button class="btn" id="log-crear" style="width:100%;min-height:52px;font-size:17px;margin-top:14px">' +
             'Guardar' +
           '</button>';
    }

    h += '<button class="btn" id="log-cerrar-nuevo" style="width:100%;min-height:48px;font-size:16px;margin-top:8px">' +
           'Cancelar</button></div>';

    cont.innerHTML = h;

    var btnCrear = document.getElementById('log-crear');
    if (btnCrear) {
      btnCrear.onclick = function () {
        var sel = document.getElementById('log-prod');
        var cant = document.getElementById('log-cant-nueva');
        var prov = document.getElementById('log-proveedor');
        var n = Number(cant.value);
        if (!sel || !sel.value) { if (core.aviso) core.aviso('Elige un producto.'); return; }
        if (isNaN(n) || n <= 0) { if (core.aviso) core.aviso('La cantidad tiene que ser mayor que 0.'); return; }

        api('POST', '/api/logistica', {
          proveedor_id: (prov && prov.value) ? prov.value.trim() : null,
          items: [{ producto_id: sel.value, cantidad: n }]
        })
          .then(function () {
            var c = document.getElementById('log-detalle');
            if (c) c.innerHTML = '';
            if (core.aviso) core.aviso('Registrado. Cuando salga, marca «Ya salió».');
            return cargarLista();
          })
          .catch(function (e) { if (core.aviso) core.aviso(traducirError(e)); });
      };
    }

    var btnCerrar = document.getElementById('log-cerrar-nuevo');
    if (btnCerrar) {
      btnCerrar.onclick = function () {
        var c = document.getElementById('log-detalle');
        if (c) c.innerHTML = '';
      };
    }
  }

  /* ---------- carga ---------- */

  function cargarLista() {
    return api('GET', '/api/logistica')
      .then(function (r) {
        documentos = Array.isArray(r) ? r : (r && r.rows) || [];
        pintarLista();
      })
      .catch(function (e) {
        documentos = [];
        var cont = document.getElementById('log-lista');
        if (cont) {
          cont.innerHTML = '<div class="card pad"><p style="font-size:13px;color:var(--danger,#c00)">' +
                           esc(traducirError(e)) + '</p></div>';
        }
      });
  }

  function despuesMontar() {
    var btn = document.getElementById('log-nuevo');
    if (btn) btn.onclick = pintarNuevo;
    return cargarLista();
  }

  function desactivar() {
    documentos = [];
    docAbierto = null;
  }

  global.FlujoStock = global.FlujoStock || {};
  global.FlujoStock.modulos = global.FlujoStock.modulos || [];
  global.FlujoStock.modulos.push({
    id: idDelModulo,
    nombre: 'Llegó mercadería',
    grupo: 'Compras',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar
  });
})(window);

/* ============================================================
 * MOD / mod_patrimonio.js — BLOQUE B · La plata del dueño
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: MOSTRAR y REGISTRAR retiros y aportes.
 * No calcula: delega en `core/patrimonio` (puro, 16 tests).
 *
 * ══════════════════════════════════════════════════════════════
 * LA PREGUNTA QUE ESTA PANTALLA RESPONDE (y que la app no sabía contestar):
 *
 *   «¿CUÁNTO PUEDO SACAR SIN QUEDARME SIN MERCADERÍA?»
 *
 * Y la que NO responde, a propósito: «¿cuánto gané?». Eso es otra pantalla.
 * La clase TP semana 2 lo dice con el caso del taller mecánico: utilidad
 * $8.400.000, banco $1.200.000, y el dueño preguntando dónde están los otros
 * siete millones. No desaparecieron: estaban en bodega, en cheques por cobrar
 * y en una máquina.
 *
 * Para un almacén eso es: en el ESTANTE (stock), FIADO a clientes, y en el
 * CAJÓN (caja). Por eso el disponible resta lo comprometido.
 *
 * ══════════════════════════════════════════════════════════════
 * DEC-FS-20: el retiro NO es gasto. Baja la plata disponible, NO la ganancia.
 * Si se registrara como gasto, el negocio parecería peor de lo que es.
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_patrimonio';
  var core = null;
  var cache = { movimientos: [], ventas: [], mermas: [], facturas: [], fiados: [] };

  function entradas() { return ['movimiento_patrimonio', 'venta', 'merma', 'factura_proveedor', 'fiado']; }
  function salidas() { return ['movimiento_patrimonio']; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  function cargar() {
    var store = core.store;
    return Promise.all([
      store.all('movimiento_patrimonio'),
      store.all('venta'),
      store.all('merma'),
      store.all('factura_proveedor'),
      store.all('fiado')
    ]).then(function (r) {
      cache.movimientos = r[0] || [];
      cache.ventas = r[1] || [];
      cache.mermas = r[2] || [];
      cache.facturas = r[3] || [];
      cache.fiados = r[4] || [];
      return cache;
    });
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fecha(ts) {
    if (!ts) return '';
    var d = new Date(Number(ts) * 1000);
    if (isNaN(d.getTime())) return '';
    return d.getDate() + '/' + (d.getMonth() + 1);
  }

  /* ===================== vista ===================== */

  function activar() {
    return '<h2 class="sec">Tu plata</h2>' +
      '<div id="pat-cuerpo"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    cargar().then(pintar).catch(function (err) {
      console.error('[mod_patrimonio] error al cargar:', err);
      var el = document.getElementById('pat-cuerpo');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer los datos.</p>';
    });
  }

  function onEvento(ev) {
    if (!ev || /^patrimonio\.|^tanda\.registrada|^factura\./.test(ev.tipo || '')) {
      cargar().then(pintar).catch(function () {});
    }
  }

  /* ===================== pintado ===================== */

  /**
   * Calcula el disponible con lo que la app SABE.
   *
   * `comprometido` = lo que se debe al proveedor (plata que ya no es libre).
   * NO se incluye el stock como comprometido: reponer mercadería es una
   * decisión del Dueño, no una deuda contraída. Metirlo acá inventaría una
   * obligación que nadie firmó.
   */
  function calcular() {
    var P = core.patrimonio;
    var C = core.contable;

    var hoy = core.tokens.ahora();
    var rango = C.rangoDe('mes', hoy);
    var res = C.resumenPeriodo(cache.ventas, cache.mermas, rango);

    // lo que se debe al proveedor: plata comprometida, no disponible
    var porPagar = core.porpagar ? core.porpagar.totalPorPagar(cache.facturas) : 0;

    return {
      periodo: res,
      porPagar: porPagar,
      disp: P.disponible(res.margen, cache.movimientos, { comprometido: porPagar }),
      balance: P.balance(cache.movimientos, rango),
      balanceTotal: P.balance(cache.movimientos, {}),
      porMes: P.porMes(cache.movimientos)
    };
  }

  function pintar() {
    var el = document.getElementById('pat-cuerpo');
    if (!el) return;

    var t = core.tokens;
    var d = calcular();
    var disp = d.disp.disponible;

    // ---------- el número grande ----------
    var bloqueDisp;
    if (disp === null) {
      bloqueDisp =
        '<div class="card pad" style="text-align:center;margin-bottom:12px">' +
          '<div style="font-size:13px;color:var(--ink-soft);font-weight:600;margin-bottom:6px">' +
            'No se puede calcular tu plata libre</div>' +
          '<p style="font-size:13px;color:var(--ink-soft);margin:0">' +
            'Todavía no hay ganancia afirmable este mes (faltan costos). ' +
            'Sin eso, decir un número sería inventarlo.</p>' +
        '</div>';
    } else {
      var neg = disp < 0;
      bloqueDisp =
        '<div class="card pad" style="text-align:center;margin-bottom:12px">' +
          '<div style="font-size:13px;color:var(--ink-soft);font-weight:600;margin-bottom:6px">' +
            (neg ? 'Has sacado MÁS de lo que ganaste' : 'Puedes sacar sin descapitalizarte') + '</div>' +
          '<div class="val ' + (neg ? 'neg' : 'pos') + '" id="pat-disponible" ' +
            'style="font-size:30px;font-weight:800;letter-spacing:-1px">' +
            t.fmtCLP(Math.abs(disp)) + '</div>' +
          '<p style="font-size:12px;color:var(--ink-soft);margin:8px 0 0">' +
            (neg
              ? 'Sale negativo porque los retiros superan lo que el negocio generó. ' +
                'Esa plata salió del capital, no de la ganancia.'
              : 'Es lo que el negocio generó, más lo que pusiste, menos lo que sacaste ' +
                'y menos lo que debes al proveedor.') +
          '</p>' +
        '</div>';
    }

    // ---------- de dónde sale el número ----------
    var detalle =
      '<h2 class="sec">Cómo se calcula</h2>' +
      '<div class="card pad">' +
        '<div class="cont-linea"><span>Ganancia del mes</span><b>' +
          (d.disp.ganancia === null ? 'no se sabe' : t.fmtCLP(d.disp.ganancia)) + '</b></div>' +
        (d.disp.aportes ? '<div class="cont-linea"><span>+ Plata que pusiste</span><b class="pos">' +
          t.fmtCLP(d.disp.aportes) + '</b></div>' : '') +
        (d.disp.retiros ? '<div class="cont-linea"><span>− Plata que sacaste</span><b class="neg">' +
          t.fmtCLP(d.disp.retiros) + '</b></div>' : '') +
        (d.disp.comprometido ? '<div class="cont-linea"><span>− Debes al proveedor</span><b class="neg">' +
          t.fmtCLP(d.disp.comprometido) + '</b></div>' : '') +
        (disp !== null && disp < 0
          ? '<div class="cont-linea total"><span>Sale del capital</span><b class="neg">' +
            t.fmtCLP(Math.abs(disp)) + '</b></div>'
          : '') +
      '</div>' +
      '<div class="cont-aviso">' +
        '<b>Ganancia y plata no son lo mismo</b>' +
        '<span>Lo que ganaste puede estar en el estante o fiado a clientes. ' +
        'Esta pantalla resta lo que debes al proveedor, pero NO lo que tienes en ' +
        'mercadería: reponer es una decisión tuya, no una deuda.</span>' +
      '</div>';

    // ---------- botones ----------
    var botones =
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0">' +
        '<button class="btn go" id="pat-retiro" style="padding:12px">Sacar plata</button>' +
        '<button class="btn" id="pat-aporte" style="padding:12px">Puse plata</button>' +
      '</div>';

    // ---------- historial ----------
    var meses = d.porMes.slice(0, 6);
    var historial = meses.length
      ? '<h2 class="sec">Lo que sacaste y pusiste</h2>' +
        meses.map(function (m) {
          var filas = m.items.slice(0, 6).map(function (it) {
            var esRetiro = it.tipo === 'retiro';
            return '<div class="cont-linea">' +
                '<span>' + (esRetiro ? 'Sacaste' : 'Pusiste') +
                  (it.motivo ? ' · ' + esc(it.motivo) : '') +
                  ' <span style="color:var(--ink-soft);font-size:11px">' + fecha(it.ts) + '</span></span>' +
                '<b class="' + (esRetiro ? 'neg' : 'pos') + '">' + t.fmtCLP(it.monto) + '</b>' +
              '</div>';
          }).join('');
          return '<div class="card pad" style="margin-bottom:8px">' +
              '<div class="cont-linea total" style="border:0;padding:0 0 6px">' +
                '<span><b>' + m.etiqueta + '</b></span>' +
                '<span style="font-size:12px;color:var(--ink-soft)">' +
                  (m.retiros ? 'sacaste ' + t.fmtCLP(m.retiros) : '') +
                  (m.retiros && m.aportes ? ' · ' : '') +
                  (m.aportes ? 'pusiste ' + t.fmtCLP(m.aportes) : '') +
                '</span>' +
              '</div>' + filas +
            '</div>';
        }).join('')
      : '<div class="card pad" style="text-align:center">' +
          '<p style="font-size:13px;color:var(--ink-soft);margin:0">' +
          'Todavía no registraste retiros ni aportes.</p></div>';

    el.innerHTML = bloqueDisp + detalle + botones + historial;

    var br = document.getElementById('pat-retiro');
    var ba = document.getElementById('pat-aporte');
    if (br) br.addEventListener('click', function () { abrir('retiro'); });
    if (ba) ba.addEventListener('click', function () { abrir('aporte'); });
  }

  /* ===================== registrar ===================== */

  function abrir(tipo) {
    var P = core.patrimonio;
    var esRetiro = tipo === P.TIPOS.RETIRO;
    var t = core.tokens;

    var el = document.createElement('div');
    el.className = 'merma-modal';
    el.innerHTML =
      '<div class="merma-modal-caja">' +
        '<div class="merma-modal-hd"><b>' + (esRetiro ? 'Sacar plata del almacén' : 'Poner plata tuya') + '</b>' +
          '<button class="merma-modal-cer" data-cerrar aria-label="Cerrar">×</button></div>' +
        '<p style="font-size:13px;color:var(--ink-soft);margin:0 0 10px">' +
          (esRetiro
            ? 'Para uso personal. NO es un gasto del negocio: no baja la ganancia, baja la plata disponible.'
            : 'Plata que pones de tu bolsillo al almacén. No es una venta: no sube la ganancia.') +
        '</p>' +
        '<div class="pago-fiado-hd">Monto</div>' +
        '<input id="pat-monto" class="pago-input" type="text" inputmode="numeric" autocomplete="off" placeholder="0">' +
        '<div class="pago-fiado-hd" style="margin-top:12px">Para qué (opcional)</div>' +
        '<input id="pat-motivo" class="pago-input" type="text" autocomplete="off" ' +
          'placeholder="' + (esRetiro ? 'Para la casa, luz, colegio…' : 'Para comprar mercadería…') + '">' +
        '<div class="pago-acciones">' +
          '<button class="btn" id="pat-cancelar" type="button">Cancelar</button>' +
          '<button class="btn go" id="pat-guardar" type="button">Registrar</button>' +
        '</div>' +
      '</div>';

    (document.body || document.documentElement).appendChild(el);

    function cerrar() { if (el.parentNode) el.parentNode.removeChild(el); }
    el.querySelector('[data-cerrar]').addEventListener('click', cerrar);
    el.querySelector('#pat-cancelar').addEventListener('click', cerrar);
    el.addEventListener('click', function (ev) { if (ev.target === el) cerrar(); });

    el.querySelector('#pat-guardar').addEventListener('click', function () {
      var txt = String(el.querySelector('#pat-monto').value || '').replace(/[^0-9]/g, '');
      var monto = txt ? Number(txt) : 0;
      if (!monto) {
        core.aviso({ mensaje: 'Escribe un monto mayor que cero.' });
        return;
      }

      var mov = P.crear(tipo, monto, {
        motivo: el.querySelector('#pat-motivo').value,
        ts: t.ahora()
      });
      if (!mov) {
        core.aviso({ mensaje: 'No se pudo registrar el movimiento.' });
        return;
      }

      core.store.set('movimiento_patrimonio', mov).then(function () {
        cerrar();
        core.aviso({
          mensaje: (esRetiro ? 'Anotado: sacaste ' : 'Anotado: pusiste ') + t.fmtCLP(monto) + '.'
        });
        core.events.emit('patrimonio.registrado', { tipo: tipo, monto: monto });
        return cargar();
      }).then(pintar).catch(function (err) {
        console.error('[mod_patrimonio] error al guardar:', err);
        core.aviso({ mensaje: 'No se pudo guardar. No se registró nada.' });
      });
    });
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Tu plata',
    icono: 'dinero',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: function () {},
    onEvento: onEvento
  });
})(window);

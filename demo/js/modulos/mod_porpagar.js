/* ============================================================
 * MOD / mod_porpagar.js — MÓDULO 4 · Pantalla: LO QUE DEBES AL PROVEEDOR
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: MOSTRAR las facturas por pagar y PAGARLAS.
 * No calcula: delega en `core.porpagar` (lógica pura, 19 tests).
 *
 * ══════════════════════════════════════════════════════════════
 * EL ESPEJO DE LOS FIADOS: fiados = lo que te deben · por pagar = lo que debes.
 * Misma forma, sentido contrario. Por eso la pantalla es calcada a la de
 * fiados en vez de inventar otro patrón (menos superficie donde equivocarse).
 *
 * LO QUE ESTA PANTALLA **NO** HACE, a propósito:
 *   - No crea ganancia ni pérdida. La mercadería YA se contó con su costo al
 *     recibirla en `mod_reposicion`. Pagar la factura solo registra CUÁNDO
 *     sale la plata; contarlo en el margen contaría el costo dos veces.
 *   - No inventa fechas de vencimiento. Si la factura no tiene `tsVence`,
 *     se muestra sin vencimiento — afirmar "vencida" sin plazo sería inventar
 *     una condición que el Dueño nunca puso (mismo criterio que los fiados).
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_porpagar';
  var core = null;
  var cache = { facturas: [], proveedores: [] };
  var proveedorAbierto = null;

  function entradas() { return ['factura_proveedor', 'proveedor']; }
  function salidas() { return ['factura_proveedor']; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  function cargar() {
    var store = core.store;
    return Promise.all([
      store.all('factura_proveedor'),
      store.all('proveedor')
    ]).then(function (r) {
      cache.facturas = r[0] || [];
      cache.proveedores = r[1] || [];
      return cache;
    });
  }

  function nombreProv(proveedorId) {
    var p = cache.proveedores.filter(function (x) { return x && x.id === proveedorId; })[0];
    return p ? p.nombre : 'Proveedor sin nombre';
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
    return '<h2 class="sec">Por pagar</h2>' +
      '<div id="pp-cuerpo"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    cargar().then(pintar).catch(function (err) {
      console.error('[mod_porpagar] error al cargar:', err);
      var el = document.getElementById('pp-cuerpo');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer los datos.</p>';
    });
  }

  function onEvento(ev) {
    if (!ev || ev.tipo === 'factura.registrada' || ev.tipo === 'factura.pagada' || ev.tipo === 'recepcion.confirmada') {
      cargar().then(pintar).catch(function () {});
    }
  }

  /* ===================== pintado ===================== */

  function pintar() {
    var el = document.getElementById('pp-cuerpo');
    if (!el) return;

    var PP = core.porpagar;
    var tokens = core.tokens;
    var r = PP.resumen(cache.facturas);
    var hoy = tokens.ahora();
    var venc = PP.vencidas(cache.facturas, hoy);
    var deudaVencida = PP.totalPorPagar(venc);

    // ---------- sin facturas ----------
    if (!r.total) {
      el.innerHTML =
        '<div class="card pad" style="text-align:center">' +
          '<p style="font-size:14px;color:var(--ink-soft);margin:0 0 6px">' +
          'No tienes facturas anotadas.</p>' +
          '<p style="font-size:13px;color:var(--ink-soft);margin:0">' +
          'Se anotan al confirmar la llegada de mercadería, o desde Proveedores.</p>' +
        '</div>' +
        '<button class="btn go" id="pp-nueva" style="width:100%;margin-top:12px">+ Anotar una factura</button>';
      enlazarNueva();
      return;
    }

    // ---------- totales ----------
    var cabecera =
      '<div class="cont-res"><b>Debes</b><span class="val" id="pp-total">' +
        tokens.fmtCLP(r.deuda) + '</span></div>' +
      '<div class="cont-linea"><span>Facturas sin pagar</span><b>' + r.pendientes + '</b></div>';

    if (deudaVencida > 0) {
      // El vencido va en ROJO y ARRIBA: es lo único de esta pantalla que exige
      // acción hoy. Si se mezclara con el total, se pierde.
      cabecera +=
        '<div class="cont-linea"><span>De eso, ya vencido</span><b class="neg" id="pp-vencido">' +
          tokens.fmtCLP(deudaVencida) + '</b></div>' +
        '<div class="cont-aviso" style="border-color:var(--danger)">' +
          '<b>' + venc.length + ' factura(s) vencida(s)</b>' +
          '<span>Pasó la fecha de pago. Ordenadas arriba.</span>' +
        '</div>';
    }

    // ---------- BLOQUE E (2026-12-04): lo que viene ----------
    // El vencido ya avisa arriba. Lo que faltaba era el aviso ANTES: un
    // almacenero que se entera el día que vence ya perdió el pronto pago.
    // Se muestra la semana por delante, en orden de urgencia.
    var V = core.vencimientos;
    if (V && typeof V.porTramo === 'function') {
      var tramos = V.porTramo(cache.facturas, hoy);
      var porVencer = tramos.hoy.length + tramos.pronto.length + tramos.semana.length;

      if (porVencer > 0) {
        var en7 = tramos.hoy.concat(tramos.pronto, tramos.semana);
        cabecera +=
          '<div class="cont-aviso" id="pp-porvencer" style="border-color:var(--warn)">' +
            '<b>' + porVencer + ' factura(s) vencen esta semana</b>' +
            '<span>' + en7.slice(0, 3).map(function (f) {
              return esc(nombreProv(f.proveedorId)) + ' · ' + V.textoPlazo(f, hoy);
            }).join(' · ') + (en7.length > 3 ? ' · y ' + (en7.length - 3) + ' más' : '') +
            '</span>' +
          '</div>';
      }

      // Sin plazo NO se avisa como urgencia, pero se dice que existe: sin
      // esto el almacenero cree que su lista de deudas está completa.
      if (tramos.sinPlazo.length > 0) {
        cabecera +=
          '<div class="cont-linea" id="pp-sinplazo"><span>' +
            tramos.sinPlazo.length + ' factura(s) sin fecha de pago' +
          '</span><b>' + tokens.fmtCLP(tramos.totales.sinPlazo) + '</b></div>';
      }
    }

    // ---------- facturas: vencidas primero ----------
    var ordenadas = cache.facturas.slice().filter(function (f) { return PP.saldo(f) > 0; })
      .sort(function (a, b) {
        var da = PP.diasParaVencer(a, hoy), db = PP.diasParaVencer(b, hoy);
        // sin fecha al final; vencidas (negativo) primero
        if (da === null && db === null) return 0;
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db;
      });

    var filas = ordenadas.map(function (f) {
      var d = PP.diasParaVencer(f, hoy);
      var estado, claseDia = '';
      if (d === null) { estado = 'sin fecha de pago'; }
      else if (d < 0) { estado = 'venció hace ' + Math.abs(d) + (Math.abs(d) === 1 ? ' día' : ' días'); claseDia = 'neg'; }
      else if (d === 0) { estado = 'vence hoy'; claseDia = 'neg'; }
      else { estado = 'vence en ' + d + (d === 1 ? ' día' : ' días'); }

      return '<div class="fia-cli">' +
          '<div class="fia-hd" style="cursor:default">' +
            '<span class="fia-nom">' + esc(nombreProv(f.proveedorId)) +
              (f.folio ? ' <span style="font-weight:400;color:var(--ink-soft);font-size:12px">· ' + esc(f.folio) + '</span>' : '') +
            '</span>' +
            '<span class="fia-mon">' + tokens.fmtCLP(PP.saldo(f)) + '</span>' +
          '</div>' +
          '<div class="fia-sub ' + claseDia + '" style="padding-bottom:10px">' + estado +
            (f.tsEmision ? ' · emitida ' + fecha(f.tsEmision) : '') +
          '</div>' +
          '<div style="padding:0 14px 12px">' +
            '<button class="btn go" data-pagar="' + f.id + '" style="width:100%">Pagar</button>' +
          '</div>' +
        '</div>';
    }).join('');

    // ---------- pagadas (para ver el histórico sin tapar lo pendiente) ----------
    var pagadas = cache.facturas.filter(function (f) { return PP.saldo(f) <= 0; });
    var bloquePagadas = pagadas.length
      ? '<h2 class="sec">Ya pagadas</h2>' +
        '<div class="card pad">' +
          pagadas.slice(0, 8).map(function (f) {
            return '<div class="cont-linea">' +
                '<span>' + esc(nombreProv(f.proveedorId)) + (f.folio ? ' · ' + esc(f.folio) : '') + '</span>' +
                '<b>' + tokens.fmtCLP(Number(f.monto) || 0) + '</b>' +
              '</div>';
          }).join('') +
        '</div>'
      : '';

    el.innerHTML = cabecera +
      '<h2 class="sec">Facturas</h2>' + filas +
      '<button class="btn" id="pp-nueva" style="width:100%;margin-top:10px">+ Anotar una factura</button>' +
      bloquePagadas;

    enlazarPagar();
    enlazarNueva();
  }

  function enlazarPagar() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-pagar]'), function (b) {
      b.addEventListener('click', function () { pagar(b.dataset.pagar); });
    });
  }

  function enlazarNueva() {
    var b = document.getElementById('pp-nueva');
    if (!b) return;
    b.addEventListener('click', nuevaFactura);
  }

  /* ===================== pagar ===================== */

  function pagar(facturaId) {
    var PP = core.porpagar;
    var f = cache.facturas.filter(function (x) { return x && x.id === facturaId; })[0];
    if (!f) return;

    var saldo = PP.saldo(f);
    var nombre = nombreProv(f.proveedorId);

    core.cifra.abrir({
      titulo: 'Pagar a ' + nombre + ' (debes ' + core.tokens.fmtCLP(saldo) + ')',
      valorInicial: saldo
    }).then(function (monto) {
      if (monto === null || monto === undefined) return;

      var r = PP.pagar(f, monto, { ts: core.tokens.ahora() });
      if (!r.ok) {
        core.aviso({ mensaje: r.motivo || 'No se pudo registrar el pago.' });
        return;
      }

      core.store.set('factura_proveedor', r.factura).then(function () {
        var msg = 'Pagado ' + core.tokens.fmtCLP(Number(monto));
        if (r.saldoDespues > 0) msg += '. Queda debiendo ' + core.tokens.fmtCLP(r.saldoDespues);
        else msg += '. Factura saldada.';
        core.aviso({ mensaje: msg });
        core.events.emit('factura.pagada', { facturaId: f.id, cerrada: r.cerrada });
        return cargar();
      }).then(pintar).catch(function (err) {
        console.error('[mod_porpagar] error al pagar:', err);
        core.aviso({ mensaje: 'No se pudo guardar el pago. No se registró nada.' });
      });
    });
  }

  /**
   * Anota una factura nueva a mano.
   *
   * Por qué existe: la factura llega CON la mercadería, pero el Dueño a veces
   * la anota después (o le llega la factura del mes por lo ya recibido). Si
   * solo se pudiera crear desde la reposición, esa factura no tendría dónde
   * entrar y quedaría fuera de la cuenta.
   *
   * Usa los proveedores ya cargados. Si no hay ninguno, lo dice en vez de
   * mostrar un campo de texto libre: el módulo 4 es justamente para dejar de
   * guardar proveedores como texto suelto.
   */
  function nuevaFactura() {
    if (!cache.proveedores.length) {
      core.aviso({
        mensaje: 'Primero crea un proveedor en la tarjeta «Proveedores». ' +
                 'La factura necesita saber a quién se le debe.'
      });
      return;
    }

    var el = document.createElement('div');
    el.className = 'merma-modal';
    el.id = 'pp-nueva-overlay';
    el.innerHTML =
      '<div class="merma-modal-caja">' +
        '<div class="merma-modal-hd"><b>Anotar factura</b>' +
          '<button class="merma-modal-cer" data-cerrar aria-label="Cerrar">×</button></div>' +
        '<div class="pago-fiado-hd">Proveedor</div>' +
        '<select id="pp-prov" class="pago-input" style="width:100%">' +
          cache.proveedores.map(function (p) {
            return '<option value="' + esc(p.id) + '">' + esc(p.nombre) + '</option>';
          }).join('') +
        '</select>' +
        '<div class="pago-fiado-hd" style="margin-top:12px">Número de factura (opcional)</div>' +
        '<input id="pp-folio" class="pago-input" type="text" autocomplete="off" placeholder="F-1024">' +
        '<div class="pago-fiado-hd" style="margin-top:12px">Monto</div>' +
        '<input id="pp-monto" class="pago-input" type="text" inputmode="numeric" autocomplete="off" placeholder="0">' +
        // DEC-FS-19/22 (2026-12-04): el monto de la factura es con IVA
        // incluido. Se muestra en vivo cuánto de eso es IVA crédito, para que
        // el Dueño VEA el número que va a descontar del F29 (semana 11: «si no
        // se puede descontar, es costo»).
        '<div class="pago-ref" id="pp-iva-calc" style="padding:4px 0 0 2px"></div>' +
        '<label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;color:var(--ink-soft)">' +
          '<input type="checkbox" id="pp-nodeduc"> El IVA de esta factura NO lo puedo descontar' +
        '</label>' +
        '<div class="pago-fiado-hd" style="margin-top:12px">Días para pagar (opcional)</div>' +
        '<input id="pp-plazo" class="pago-input" type="text" inputmode="numeric" autocomplete="off" placeholder="30">' +
        '<div class="pago-acciones">' +
          '<button class="btn" id="pp-cancelar" type="button">Cancelar</button>' +
          '<button class="btn go" id="pp-guardar" type="button">Guardar factura</button>' +
        '</div>' +
      '</div>';

    (document.body || document.documentElement).appendChild(el);

    function cerrar() {
      if (el.parentNode) el.parentNode.removeChild(el);
    }
    el.querySelector('[data-cerrar]').addEventListener('click', cerrar);
    el.querySelector('#pp-cancelar').addEventListener('click', cerrar);
    el.addEventListener('click', function (ev) { if (ev.target === el) cerrar(); });

    // IVA en vivo mientras se escribe el monto (DEC-FS-19): el Dueño ve cuánto
    // de la factura es crédito ANTES de guardar. Si no lo ve, no lo relaciona
    // con el F29 y lo trata como si el monto completo fuera costo.
    var inMonto = el.querySelector('#pp-monto');
    var inNoDed = el.querySelector('#pp-nodeduc');
    var refIva = el.querySelector('#pp-iva-calc');
    function refrescarIva() {
      var txt = String(inMonto.value || '').replace(/[^0-9]/g, '');
      var monto = txt ? Number(txt) : 0;
      if (!monto) { refIva.textContent = ''; return; }
      var iva = core.tributario.ivaDeTotal(monto);
      var neto = monto - iva;
      refIva.textContent = inNoDed.checked
        ? 'Neto ' + core.tokens.fmtCLP(neto) + ' + IVA ' + core.tokens.fmtCLP(iva) +
          ' (no descontable: cuenta como costo)'
        : 'Neto ' + core.tokens.fmtCLP(neto) + ' + IVA crédito ' + core.tokens.fmtCLP(iva);
    }
    inMonto.addEventListener('input', refrescarIva);
    inNoDed.addEventListener('change', refrescarIva);

    el.querySelector('#pp-guardar').addEventListener('click', function () {
      var provId = el.querySelector('#pp-prov').value;
      var folio = String(el.querySelector('#pp-folio').value || '').trim();
      var montoTxt = String(el.querySelector('#pp-monto').value || '').replace(/[^0-9]/g, '');
      var plazoTxt = String(el.querySelector('#pp-plazo').value || '').replace(/[^0-9]/g, '');

      var monto = montoTxt ? Number(montoTxt) : 0;
      if (!monto || monto <= 0) {
        core.aviso({ mensaje: 'El monto de la factura debe ser mayor que cero.' });
        return;
      }

      var ts = core.tokens.ahora();
      var plazo = plazoTxt ? Number(plazoTxt) : null;
      var noDeduc = el.querySelector('#pp-nodeduc').checked === true;
      var factura = {
        // ⚠ Sin azar en el id: el proyecto lo prohíbe (P2-n1).
        // Ver `tests/tanda-id-fuente.test.js`, que barre js/modulos y js/core.
        id: 'fac-' + Date.now().toString(36),
        proveedorId: provId,
        folio: folio || null,
        monto: monto,
        // DEC-FS-22 (2026-12-04): el IVA se guarda SEPARADO del monto. Es el
        // crédito fiscal del F29 (semana 11). Se calcula acá una vez y queda
        // fijo, así el crédito histórico no cambia si la tasa cambia después.
        iva: core.tributario.ivaDeTotal(monto),
        noDeducible: noDeduc,
        pagado: 0,
        pagos: [],
        estado: 'pendiente',
        tsEmision: ts,
        // DEC-FS-17 aplicado a facturas: sin plazo escrito NO se inventa
        // vencimiento. null = no vence, se muestra sin fecha.
        tsVence: (plazo !== null && plazo > 0) ? ts + plazo * 86400 : null,
        ts: ts
      };

      core.store.set('factura_proveedor', factura).then(function () {
        cerrar();
        core.aviso({ mensaje: 'Factura anotada por ' + core.tokens.fmtCLP(monto) + '.' });
        core.events.emit('factura.registrada', { facturaId: factura.id, monto: monto });
        return cargar();
      }).then(pintar).catch(function (err) {
        console.error('[mod_porpagar] error al anotar factura:', err);
        core.aviso({ mensaje: 'No se pudo guardar la factura.' });
      });
    });
  }

  function desactivar() { proveedorAbierto = null; }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Por pagar',
    icono: 'caja',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

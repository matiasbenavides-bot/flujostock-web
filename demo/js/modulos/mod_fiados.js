/* ============================================================
 * MOD / mod_fiados.js — MÓDULO 5 · Pantalla: QUIÉN TE DEBE
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: MOSTRAR la deuda y COBRAR. No calcula: delega en
 * `core.fiados` (la lógica pura, con sus 26 tests).
 *
 * ══════════════════════════════════════════════════════════════
 * LA REGLA DEL DUEÑO (2026-12-04), que esta pantalla hace visible:
 *   «la plata no debería de entrar a no ser que paguen mitad o parcial»
 *   «ingresos sigue siendo ingresos si te llega la mitad»
 *
 * Por eso la pantalla está construida alrededor de COBRAR:
 *   - arriba, lo que te deben HOY (no es plata todavía)
 *   - al cobrar, se registra un ABONO y una COBRANZA con su fecha
 *   - el abono es lo que ENTRA; el resto sigue debiendo
 *
 * SIN TOPE (DEC-FS-12): la pantalla NUNCA bloquea a quién fiarle. Muestra
 * la deuda por cliente para que el Dueño decida con el dato a la vista.
 * Un tope automático sería inventarle una regla de negocio que no pidió.
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_fiados';
  var core = null;
  var cache = { fiados: [], cobranzas: [], clientes: [] };
  var clienteAbierto = null;   // clienteId de la ficha desplegada

  function entradas() { return ['fiado', 'cobranza', 'cliente']; }
  function salidas() { return ['fiado', 'cobranza']; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  function cargar() {
    var store = core.store;
    return Promise.all([
      store.all('fiado'),
      store.all('cobranza'),
      store.all('cliente')
    ]).then(function (r) {
      cache.fiados = r[0] || [];
      cache.cobranzas = r[1] || [];
      cache.clientes = r[2] || [];
      return cache;
    });
  }

  function nombreDe(clienteId) {
    var c = cache.clientes.filter(function (x) { return x && x.id === clienteId; })[0];
    return c ? c.nombre : 'Cliente sin nombre';
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ===================== vista ===================== */

  function activar() {
    return '<h2 class="sec">Fiados</h2>' +
      '<div id="fia-cuerpo"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    cargar().then(pintar).catch(function (err) {
      console.error('[mod_fiados] error al cargar:', err);
      var el = document.getElementById('fia-cuerpo');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer los datos.</p>';
    });
  }

  function onEvento(ev) {
    if (!ev || ev.tipo === 'fiado.registrado' || ev.tipo === 'fiado.pagado' || ev.tipo === 'tanda.registrada') {
      cargar().then(pintar).catch(function () {});
    }
  }

  /* ===================== pintado ===================== */

  function pintar() {
    var el = document.getElementById('fia-cuerpo');
    if (!el) return;

    var F = core.fiados;
    var tokens = core.tokens;
    var r = F.resumen(cache.fiados);

    // ---------- sin fiados ----------
    if (!r.total) {
      el.innerHTML =
        '<div class="card pad" style="text-align:center">' +
          '<p style="font-size:14px;color:var(--ink-soft);margin:0 0 6px">' +
          'No le has fiado a nadie.</p>' +
          '<p style="font-size:13px;color:var(--ink-soft);margin:0">' +
          'Cuando fíes algo, se anota solo al cobrar la venta con el botón «Fiado».</p>' +
        '</div>';
      return;
    }

    // ---------- total arriba (lo que NO es plata todavía) ----------
    var cabecera =
      '<div class="cont-res"><b>Te deben</b><span class="val" id="fia-total">' +
        tokens.fmtCLP(r.deuda) + '</span></div>' +
      '<div class="cont-linea"><span>Clientes que deben</span><b>' + r.clientes + '</b></div>' +
      '<div class="cont-linea"><span>Fiados sin pagar</span><b>' + r.pendientes + '</b></div>' +
      '<div class="cont-aviso">' +
        '<b>Esto todavía NO es plata en tu bolsillo</b>' +
        '<span>Entra a la caja cuando el cliente paga, y solo por lo que paga.</span>' +
      '</div>';

    // ---------- deudores, el que más debe primero ----------
    var porCliente = F.porCliente(cache.fiados).filter(function (c) { return c.deuda > 0; });

    var filas = porCliente.map(function (c) {
      var nombre = nombreDe(c.clienteId);
      var abierto = (clienteAbierto === c.clienteId);
      var dias = '';
      if (c.masViejo) {
        var d = Math.floor((core.tokens.ahora() - c.masViejo) / 86400);
        if (d > 0) dias = ' · debe desde hace ' + d + (d === 1 ? ' día' : ' días');
      }

      var detalle = '';
      if (abierto) {
        var suyos = cache.fiados.filter(function (f) {
          return f.clienteId === c.clienteId && F.deuda(f) > 0;
        }).sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });

        detalle = '<div class="fia-detalle">' +
          suyos.map(function (f) {
            var df = Math.floor((core.tokens.ahora() - (f.ts || 0)) / 86400);
            return '<div class="fia-fila">' +
                '<div class="fia-fila-info">' +
                  '<b>' + tokens.fmtCLP(F.deuda(f)) + '</b>' +
                  '<span>' + (df <= 0 ? 'hoy' : 'hace ' + df + (df === 1 ? ' día' : ' días')) + '</span>' +
                '</div>' +
                '<button class="btn go" data-cobrar="' + f.id + '">Cobrar</button>' +
              '</div>';
          }).join('') +
          '</div>';
      }

      return '<div class="fia-cli' + (abierto ? ' on' : '') + '">' +
          '<button class="fia-hd" data-cliente="' + c.clienteId + '">' +
            '<span class="fia-nom">' + esc(nombre) + '</span>' +
            '<span class="fia-mon">' + tokens.fmtCLP(c.deuda) + '</span>' +
          '</button>' +
          '<div class="fia-sub">' + c.fiados + (c.fiados === 1 ? ' boleta' : ' boletas') + dias + '</div>' +
          detalle +
        '</div>';
    }).join('');

    // ---------- lo cobrado (esto SÍ entró) ----------
    var cobradoHoy = F.cajaDelDia(cache.cobranzas, core.contable.rangoDe('hoy', core.tokens.ahora()));

    el.innerHTML = cabecera +
      '<h2 class="sec">Quién te debe</h2>' + filas +
      '<h2 class="sec">Cobrado hoy</h2>' +
      '<div class="card pad">' +
        '<div class="cont-linea"><span>Cobros de fiado recibidos</span>' +
          '<b class="pos">' + tokens.fmtCLP(cobradoHoy.entro) + '</b></div>' +
        '<div class="cont-linea"><span>Cantidad de cobros</span><b>' + cobradoHoy.cobros + '</b></div>' +
      '</div>';

    enlazar();
  }

  function enlazar() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-cliente]'), function (b) {
      b.addEventListener('click', function () {
        clienteAbierto = (clienteAbierto === b.dataset.cliente) ? null : b.dataset.cliente;
        pintar();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-cobrar]'), function (b) {
      b.addEventListener('click', function () { cobrar(b.dataset.cobrar); });
    });
  }

  /* ===================== cobrar ===================== */

  /**
   * Cobra (total o parcialmente) un fiado.
   *
   * Usa `core.cifra` (el teclado numérico del proyecto) para que el monto se
   * escriba igual que en el resto de la app. Arranca con la deuda COMPLETA
   * como valor inicial: el caso normal es que paguen todo, y así se confirma
   * con un toque.
   *
   * Al confirmar:
   *   1. `core.fiados.abonar` calcula el nuevo estado (puro)
   *   2. se escribe el fiado actualizado
   *   3. se escribe la fila de `cobranza` ← ESTO es lo que cuenta como ingreso
   */
  function cobrar(fiadoId) {
    var F = core.fiados;
    var f = cache.fiados.filter(function (x) { return x && x.id === fiadoId; })[0];
    if (!f) return;

    var deuda = F.deuda(f);
    var nombre = nombreDe(f.clienteId);

    core.cifra.abrir({
      titulo: 'Cobrar a ' + nombre + ' (debe ' + core.tokens.fmtCLP(deuda) + ')',
      valorInicial: deuda
    }).then(function (monto) {
      if (monto === null || monto === undefined) return;   // canceló

      var r = F.abonar(f, monto, { ts: core.tokens.ahora() });
      if (!r.ok) {
        core.aviso({ mensaje: r.motivo || 'No se pudo registrar el cobro.' });
        return;
      }

      var store = core.store;
      store.set('fiado', r.fiado).then(function () {
        return store.set('cobranza', r.cobranza);
      }).then(function () {
        var msg = 'Cobrado ' + core.tokens.fmtCLP(r.cobranza.monto);
        if (r.excedente > 0) {
          // Se le devuelve al Dueño la diferencia: si cobró de más, tiene que
          // dar vuelto. Guardarlo como saldo a favor inventaría una obligación.
          msg += '. Te pagó ' + core.tokens.fmtCLP(r.excedente) + ' de más: devuélvele el vuelto.';
        }
        if (!r.cerrado) {
          msg += '. Queda debiendo ' + core.tokens.fmtCLP(r.deudaDespues);
        } else {
          msg += '. Quedó al día.';
        }
        core.aviso({ mensaje: msg });
        core.events.emit('fiado.pagado', { fiadoId: f.id, monto: r.cobranza.monto, cerrado: r.cerrado });
        return cargar();
      }).then(pintar).catch(function (err) {
        console.error('[mod_fiados] error al cobrar:', err);
        core.aviso({ mensaje: 'No se pudo guardar el cobro. No se registró nada.' });
      });
    });
  }

  function desactivar() { clienteAbierto = null; }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Fiados',
    icono: 'lista',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

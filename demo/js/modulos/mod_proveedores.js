/* ============================================================
 * MOD / mod_proveedores.js — MÓDULO 4 · Pantalla: LA ENTIDAD PROVEEDOR
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: MOSTRAR y EDITAR proveedores.
 * No calcula: delega en `core.proveedores` (puro, 22 tests).
 *
 * ══════════════════════════════════════════════════════════════
 * POR QUÉ EXISTE ESTA PANTALLA (hallazgo de auditoría 2026-09-29):
 * `proveedor` NUNCA fue una entidad: era un STRING suelto dentro de cada
 * producto (`mod_carga.js:418` guardaba `proveedor: ''`; `seed.js:92` usaba
 * el NOMBRE como si fuera ID). Consecuencia medida: «CCU» y «ccu» eran DOS
 * camiones distintos para el motor de predicción, y no había dónde guardar
 * «qué día pasa el camión» ni «a cuántos días paga».
 *
 * Esta pantalla es donde esos dos datos —que antes no tenían lugar— se
 * escriben. Sin ella, `core.proveedores` tendría la capacidad pero nadie
 * podría cargarla.
 *
 * DÍA DE CAMIÓN: se guarda como NÚMERO 0-6 (0=lunes), no como texto, para
 * que «lunes», «Lunes» y «lun» sean el mismo día sin normalizar en cada
 * comparación. Ver `core.proveedores.normalizar`.
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_proveedores';
  var core = null;
  var cache = { proveedores: [], productos: [] };

  function entradas() { return ['proveedor', 'producto']; }
  function salidas() { return ['proveedor']; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  function cargar() {
    var store = core.store;
    return Promise.all([
      store.all('proveedor'),
      store.all('producto')
    ]).then(function (r) {
      cache.proveedores = r[0] || [];
      cache.productos = r[1] || [];
      return cache;
    });
  }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** cuántos productos de la app mencionan este proveedor (por nombre o id) */
  function productosDe(prov) {
    var P = core.proveedores;
    var clave = prov.nombreNormalizado || P.normalizar(prov.nombre);
    return cache.productos.filter(function (p) {
      if (!p) return false;
      var suyo = P.normalizar(p.proveedorId || p.proveedor);
      return suyo && suyo === clave;
    }).length;
  }

  /* ===================== vista ===================== */

  function activar() {
    return '<h2 class="sec">Proveedores</h2>' +
      '<div id="prov-cuerpo"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    cargar().then(pintar).catch(function (err) {
      console.error('[mod_proveedores] error al cargar:', err);
      var el = document.getElementById('prov-cuerpo');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer los datos.</p>';
    });
  }

  function onEvento(ev) {
    if (!ev || ev.tipo === 'proveedor.actualizado' || ev.tipo === 'carga.completada') {
      cargar().then(pintar).catch(function () {});
    }
  }

  /* ===================== pintado ===================== */

  function pintar() {
    var el = document.getElementById('prov-cuerpo');
    if (!el) return;

    var P = core.proveedores;
    var lista = cache.proveedores.slice().sort(function (a, b) {
      return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    });

    var cabecera =
      '<div class="card pad">' +
        '<div class="cont-linea"><span>Proveedores registrados</span><b>' + lista.length + '</b></div>' +
        '<div class="cont-linea"><span>Con día de camión</span><b>' +
          lista.filter(function (p) { return p.diaCamion !== null && p.diaCamion !== undefined; }).length +
        '</b></div>' +
      '</div>';

    var cuerpo;
    if (!lista.length) {
      cuerpo =
        '<div class="card pad" style="text-align:center">' +
          '<p style="font-size:14px;color:var(--ink-soft);margin:0 0 6px">' +
          'Todavía no tienes proveedores.</p>' +
          '<p style="font-size:13px;color:var(--ink-soft);margin:0">' +
          'Créalos una vez y quedan: con día de camión y plazo de pago.</p>' +
        '</div>';
    } else {
      cuerpo = lista.map(function (p) {
        var dia = P.nombreDia(p.diaCamion);
        var plazo = (p.plazoDias === null || p.plazoDias === undefined)
          ? null
          : (p.plazoDias === 0 ? 'paga al contado' : 'paga a ' + p.plazoDias + ' días');
        var nProd = productosDe(p);

        var detalles = [];
        if (dia) detalles.push('camión los ' + dia.toLowerCase());
        if (plazo) detalles.push(plazo);
        if (nProd) detalles.push(nProd + (nProd === 1 ? ' producto' : ' productos'));

        return '<div class="fia-cli">' +
            '<button class="fia-hd" data-editar="' + esc(p.id) + '">' +
              '<span class="fia-nom">' + esc(p.nombre) + '</span>' +
              '<span style="font-size:12px;color:var(--ink-soft)">editar</span>' +
            '</button>' +
            '<div class="fia-sub" style="padding-bottom:12px">' +
              (detalles.length ? detalles.join(' · ') : 'sin día de camión ni plazo') +
            '</div>' +
          '</div>';
      }).join('');
    }

    el.innerHTML = cabecera +
      '<button class="btn go" id="prov-nuevo" style="width:100%;margin-bottom:12px">+ Agregar proveedor</button>' +
      cuerpo;

    Array.prototype.forEach.call(document.querySelectorAll('[data-editar]'), function (b) {
      b.addEventListener('click', function () { editar(b.dataset.editar); });
    });
    var nb = document.getElementById('prov-nuevo');
    if (nb) nb.addEventListener('click', function () { editar(null); });
  }

  /* ===================== alta / edición ===================== */

  /**
   * Abre el formulario. `provId === null` = alta nueva.
   *
   * El nombre es lo único obligatorio. Día de camión y plazo se pueden dejar
   * vacíos y se guardan como `null` — «no se sabe» es un dato válido y NO se
   * rellena con un valor por defecto (mismo criterio que el costo null).
   */
  function editar(provId) {
    var P = core.proveedores;
    var actual = provId
      ? cache.proveedores.filter(function (x) { return x && x.id === provId; })[0]
      : null;

    var el = document.createElement('div');
    el.className = 'merma-modal';
    el.innerHTML =
      '<div class="merma-modal-caja">' +
        '<div class="merma-modal-hd"><b>' + (actual ? 'Editar proveedor' : 'Nuevo proveedor') + '</b>' +
          '<button class="merma-modal-cer" data-cerrar aria-label="Cerrar">×</button></div>' +

        '<div class="pago-fiado-hd">Nombre</div>' +
        '<input id="prov-nombre" class="pago-input" type="text" autocomplete="off" ' +
          'placeholder="CCU, Watt\'s, Carozzi…" value="' + (actual ? esc(actual.nombre) : '') + '">' +

        '<div class="pago-fiado-hd" style="margin-top:12px">Día que pasa el camión</div>' +
        '<div class="pago-sugeridos" id="prov-dias">' +
          [['', 'No sé'], ['0', 'Lun'], ['1', 'Mar'], ['2', 'Mié'], ['3', 'Jue'], ['4', 'Vie'], ['5', 'Sáb'], ['6', 'Dom']]
            .map(function (d) {
              var on = (actual && String(actual.diaCamion === null ? '' : actual.diaCamion) === d[0]) ||
                       (!actual && d[0] === '');
              return '<button class="pago-sug' + (on ? ' on' : '') + '" data-dia="' + d[0] + '" type="button">' + d[1] + '</button>';
            }).join('') +
        '</div>' +

        '<div class="pago-fiado-hd" style="margin-top:12px">Días para pagar la factura</div>' +
        '<input id="prov-plazo" class="pago-input" type="text" inputmode="numeric" autocomplete="off" ' +
          'placeholder="30 (vacío = no se sabe)" value="' +
          (actual && actual.plazoDias !== null && actual.plazoDias !== undefined ? String(actual.plazoDias) : '') + '">' +

        '<div class="pago-acciones">' +
          '<button class="btn" id="prov-cancelar" type="button">Cancelar</button>' +
          '<button class="btn go" id="prov-guardar" type="button">Guardar</button>' +
        '</div>' +
      '</div>';

    (document.body || document.documentElement).appendChild(el);

    var diaElegido = actual ? (actual.diaCamion === null || actual.diaCamion === undefined ? '' : String(actual.diaCamion)) : '';

    function marcarDia(v) {
      diaElegido = v;
      Array.prototype.forEach.call(el.querySelectorAll('[data-dia]'), function (b) {
        b.classList.toggle('on', b.dataset.dia === v);
      });
    }
    Array.prototype.forEach.call(el.querySelectorAll('[data-dia]'), function (b) {
      b.addEventListener('click', function () { marcarDia(b.dataset.dia); });
    });

    function cerrar() { if (el.parentNode) el.parentNode.removeChild(el); }
    el.querySelector('[data-cerrar]').addEventListener('click', cerrar);
    el.querySelector('#prov-cancelar').addEventListener('click', cerrar);
    el.addEventListener('click', function (ev) { if (ev.target === el) cerrar(); });

    el.querySelector('#prov-guardar').addEventListener('click', function () {
      var nombre = String(el.querySelector('#prov-nombre').value || '').trim();
      if (!nombre) {
        core.aviso({ mensaje: 'El proveedor necesita un nombre.' });
        return;
      }

      var plazoTxt = String(el.querySelector('#prov-plazo').value || '').replace(/[^0-9]/g, '');
      var plazo = plazoTxt ? Number(plazoTxt) : null;

      // Si el nombre ya existe (normalizado) y es ALTA nueva, se avisa en vez
      // de duplicar: dos «CCU» con deuda repartida es exactamente el defecto
      // que este módulo viene a cerrar.
      var ya = !actual ? P.buscar(cache.proveedores, nombre) : null;
      if (ya) {
        core.aviso({
          mensaje: 'Ya tienes un «' + ya.nombre + '» con ese nombre. ' +
                   'Lo escribiste distinto, pero es el mismo proveedor.'
        });
        return;
      }

      var obj = P.crear(nombre, {
        id: actual ? actual.id : undefined,
        diaCamion: diaElegido === '' ? null : Number(diaElegido),
        plazoDias: plazo,
        ts: actual ? actual.ts : undefined
      });

      if (!obj) {
        core.aviso({ mensaje: 'No se pudo crear el proveedor.' });
        return;
      }

      core.store.set('proveedor', obj).then(function () {
        cerrar();
        core.aviso({ mensaje: (actual ? 'Proveedor actualizado.' : 'Proveedor «' + obj.nombre + '» agregado.') });
        core.events.emit('proveedor.actualizado', { proveedorId: obj.id });
        return cargar();
      }).then(pintar).catch(function (err) {
        console.error('[mod_proveedores] error al guardar:', err);
        core.aviso({ mensaje: 'No se pudo guardar el proveedor.' });
      });
    });
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Proveedores',
    icono: 'reposicion',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: function () {},
    onEvento: onEvento
  });
})(window);

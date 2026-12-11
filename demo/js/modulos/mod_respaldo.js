/* ============================================================
 * MÓDULO — mod_respaldo.js (RESPALDO Y RESTAURACIÓN)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007): módulo aislado;
 * solo usa el CORE. NO importa otros módulos.
 *
 * RESPONSABILIDAD:
 *   - CREAR un archivo de respaldo con los datos del almacén.
 *   - RESTAURAR un respaldo, mostrando ANTES qué se gana y qué se pierde.
 *
 * Toda la lógica (construir, validar, comparar) vive en
 * `core/respaldo.js` (PURO y testeado). Este módulo SOLO pinta, lee el
 * store, escribe el archivo y maneja los eventos de la pantalla.
 *
 * DECISIÓN DEL DUEÑO (2026-12-04):
 *   A1+A2 → archivo JSON descargable (funciona sin red) y, más adelante,
 *           copia al servidor. Hoy se implementa A1.
 *   B3    → la restauración REEMPLAZA, pero con confirmación explícita
 *           que muestra cuántos registros se pierden. Nunca borra a
 *           ciegas. Restaurar es la ÚNICA operación de la app que puede
 *           destruir datos.
 *
 * Entradas (lee): todas las colecciones del store
 * Salidas (escribe): todas (solo al RESTAURAR, y solo al confirmar)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_respaldo';
  var core = null;

  var resumenActual = null;    // conteos de lo que hay HOY en el almacén
  var nombreAlmacen = '';

  function entradas() { return core && core.respaldo ? core.respaldo.COLECCIONES_EXPORTADAS.slice() : []; }
  function salidas() { return core && core.respaldo ? core.respaldo.COLECCIONES_REEMPLAZADAS.slice() : []; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  /* ===================== carga desde el store ===================== */

  /**
   * Lee las 12 colecciones exportables. Devuelve {} si el store falla,
   * para que la pantalla muestre "no se pudo leer" en vez de caerse.
   */
  function leerColecciones() {
    var R = core.respaldo;
    var nombres = R.COLECCIONES_EXPORTADAS;
    return Promise.all(nombres.map(function (n) {
      return core.store.all(n).catch(function () { return []; });
    })).then(function (listas) {
      var out = {};
      nombres.forEach(function (n, i) { out[n] = listas[i] || []; });
      return out;
    });
  }

  /** Nombre del almacén para el encabezado del archivo (best-effort). */
  function nombreDelAlmacen() {
    try {
      var s = core.session && core.session.datos ? core.session.datos() : {};
      return s.nombreEmpresa || s.nombreLocal || 'Mi Almacén';
    } catch (e) { return 'Mi Almacén'; }
  }

  /* ===================== vista ===================== */

  function activar() {
    return '' +
      '<h2 class="sec">Respaldo</h2>' +
      '<div class="card" id="resp-card-estado">' +
        '<p class="vacio">Leyendo tus datos…</p>' +
      '</div>' +
      '<div class="card">' +
        '<div class="t">Copia de tus datos</div>' +
        '<p class="resp-ayuda">Guarda un archivo con todo tu almacén. Si se pierde o se rompe ' +
          'el teléfono, con ese archivo recuperas tus productos, tus ventas y tus números.</p>' +
        '<button class="btn" id="resp-crear">Crear respaldo</button>' +
        '<button class="btn sec" id="resp-restaurar">Restaurar respaldo</button>' +
        '<input type="file" id="resp-file" accept=".json,application/json" style="display:none">' +
      '</div>' +
      '<div class="nota">' +
        '<b>Cómo funciona</b>' +
        'El respaldo es un archivo que se guarda en tu teléfono o donde tú elijas. ' +
        'No se sube a ningún lado y funciona sin internet.' +
      '</div>' +
      // ===== BIBLIOTECA DE PRODUCTOS (2026-12-04) =====
      // Subproducto del trabajo real (Camino 3): al cargar un almacén se
      // acumulan los productos CON código, y ese archivo sirve para que el
      // siguiente almacén cargue mucho más rápido.
      '<div class="card">' +
        '<div class="t">Biblioteca de productos</div>' +
        '<p class="resp-ayuda">Los productos que ya cargaste con su código de barras. ' +
          'Si cargas otro almacén, importa este archivo y los productos repetidos ' +
          'se completan solos: no los tienes que escribir otra vez.</p>' +
        '<button class="btn sec" id="resp-bib-exportar">Exportar mi biblioteca</button>' +
        '<button class="btn sec" id="resp-bib-importar">Importar biblioteca</button>' +
        '<input type="file" id="resp-bib-file" accept=".json,application/json" style="display:none">' +
      '</div>' +
      '<div id="resp-aviso"></div>';
  }

  function despuesMontar() {
    nombreAlmacen = nombreDelAlmacen();

    var bCrear = document.getElementById('resp-crear');
    if (bCrear && !bCrear._v) { bCrear._v = true; bCrear.addEventListener('click', crear); }

    var bRest = document.getElementById('resp-restaurar');
    if (bRest && !bRest._v) { bRest._v = true; bRest.addEventListener('click', pedirArchivo); }

    var inp = document.getElementById('resp-file');
    if (inp && !inp._v) { inp._v = true; inp.addEventListener('change', alElegirArchivo); }

    // ===== BIBLIOTECA (2026-12-04) =====
    var bBibEx = document.getElementById('resp-bib-exportar');
    if (bBibEx && !bBibEx._v) { bBibEx._v = true; bBibEx.addEventListener('click', exportarBiblioteca); }

    var bBibIm = document.getElementById('resp-bib-importar');
    if (bBibIm && !bBibIm._v) {
      bBibIm._v = true;
      bBibIm.addEventListener('click', function () {
        var f = document.getElementById('resp-bib-file');
        if (f) { f.value = ''; f.click(); }
      });
    }
    var fBib = document.getElementById('resp-bib-file');
    if (fBib && !fBib._v) { fBib._v = true; fBib.addEventListener('change', alElegirBiblioteca); }

    pintarEstado();
  }

  /* ===================== BIBLIOTECA ===================== */

  /**
   * Exporta los productos CON código del almacén como biblioteca.
   * Solo viaja lo que identifica al producto (código, nombre, categoría,
   * unidad): el precio de un almacén no es el de otro y el stock es dato
   * privado del local.
   */
  function exportarBiblioteca() {
    core.store.all('producto').then(function (productos) {
      var ts = core.tokens.ahora();
      var bib = core.biblioteca.construir(productos, { almacen: nombreAlmacen, ts: ts });
      if (!bib.items.length) {
        mostrarError('Todavía no tienes productos con código de barras. ' +
          'Cárgalos escaneando y vuelve a intentarlo.');
        return;
      }
      var nombre = 'biblioteca-' + core.respaldo.nombreArchivo(ts).replace('flujostock-', '');
      descargarJSON(bib, nombre);
      mostrarExito('Biblioteca exportada: <b>' + nombre + '</b><br>' +
        bib.items.length + ' productos con código');
    }).catch(function (err) {
      console.error('[mod_respaldo] exportar biblioteca:', err);
      mostrarError('No se pudo exportar la biblioteca.');
    });
  }

  /**
   * Importa una biblioteca: AGREGA los productos que faltan.
   * Nunca sobrescribe uno existente — el nombre que puso el dueño manda.
   */
  function alElegirBiblioteca(ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var lector = new FileReader();
    lector.onerror = function () { mostrarError('No se pudo leer el archivo.'); };
    lector.onload = function () {
      var v = core.biblioteca.validar(String(lector.result || ''));
      if (!v.ok) {
        mostrarError('Esa biblioteca no sirve:<br>' +
          v.errores.map(function (e) { return '· ' + e; }).join('<br>'));
        return;
      }
      core.store.all('producto').then(function (actuales) {
        var r = core.biblioteca.fusionar(actuales, v.biblioteca.items);
        if (!r.agregados.length) {
          mostrarExito('No había nada nuevo: los ' + r.repetidos +
            ' productos de la biblioteca ya están en tu almacén.');
          return;
        }
        // Se guardan en `sesion` como biblioteca local del dispositivo.
        // No se crean productos: se usan para AUTOCOMPLETAR al escanear.
        core.store.get('sesion', 'biblioteca').then(function (fila) {
          var previos = (fila && Array.isArray(fila.items)) ? fila.items : [];
          var merge = previos.slice();
          var yaHay = Object.create(null);
          merge.forEach(function (x) { yaHay[core.biblioteca.codigoDe(x)] = true; });
          r.agregados.forEach(function (x) {
            var c = core.biblioteca.codigoDe(x);
            if (c && !yaHay[c]) { yaHay[c] = true; merge.push(x); }
          });
          return core.store.set('sesion', { id: 'biblioteca', items: merge });
        }).then(function () {
          mostrarExito('Biblioteca importada.<br><b>' + r.agregados.length +
            '</b> productos nuevos para autocompletar al escanear' +
            (r.repetidos ? ' · ' + r.repetidos + ' ya existían' : ''));
        });
      });
    };
    lector.readAsText(file);
  }

  /** Descarga cualquier objeto como archivo JSON. Mismo mecanismo que el respaldo. */
  function descargarJSON(obj, nombre) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /** Pinta el resumen de lo que hay hoy (para que el dueño vea qué respalda). */
  function pintarEstado() {
    var host = document.getElementById('resp-card-estado');
    if (!host) return;
    leerColecciones().then(function (cols) {
      resumenActual = core.respaldo.resumenDe(cols);
      var r = resumenActual;
      host.innerHTML =
        '<div class="t">Lo que tienes ahora</div>' +
        '<div class="linea"><span>Productos</span><b>' + r.productos + '</b></div>' +
        '<div class="linea"><span>Ventas</span><b>' + r.ventas + '</b></div>' +
        '<div class="linea"><span>Boletas</span><b>' + r.tandas + '</b></div>' +
        '<div class="linea"><span>Pérdidas</span><b>' + r.mermas + '</b></div>' +
        '<div class="linea"><span>Categorías</span><b>' + r.categorias + '</b></div>';
    }).catch(function () {
      host.innerHTML = '<p class="vacio">No se pudieron leer tus datos.</p>';
    });
  }

  /* ===================== CREAR RESPALDO ===================== */

  function crear() {
    var aviso = document.getElementById('resp-aviso');
    if (aviso) aviso.innerHTML = '';

    leerColecciones().then(function (cols) {
      var ts = core.tokens.ahora();
      var obj = core.respaldo.construir(cols, { almacen: nombreAlmacen, ts: ts });
      var nombre = core.respaldo.nombreArchivo(ts);
      var json = JSON.stringify(obj, null, 2);

      // Descarga por Blob + <a download>: no necesita servidor ni red.
      var blob = new Blob([json], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = nombre;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // Revocar tarde: si se revoca inmediato, algunos navegadores
      // de Android cancelan la descarga.
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);

      mostrarExito('Respaldo creado: <b>' + nombre + '</b><br>' +
        obj.resumen.productos + ' productos · ' + obj.resumen.ventas + ' ventas');
    }).catch(function (err) {
      console.error('[mod_respaldo] crear:', err);
      mostrarError('No se pudo crear el respaldo. Inténtalo otra vez.');
    });
  }

  /* ===================== RESTAURAR (B3) ===================== */

  function pedirArchivo() {
    var aviso = document.getElementById('resp-aviso');
    if (aviso) aviso.innerHTML = '';
    var inp = document.getElementById('resp-file');
    if (inp) { inp.value = ''; inp.click(); }   // reset: permite elegir el MISMO archivo dos veces
  }

  function alElegirArchivo(ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;

    var lector = new FileReader();
    lector.onerror = function () { mostrarError('No se pudo leer el archivo.'); };
    lector.onload = function () {
      var texto = String(lector.result || '');
      var v = core.respaldo.validar(texto);
      if (!v.ok) {
        mostrarError('Ese archivo no sirve como respaldo:<br>' +
          v.errores.map(function (e) { return '· ' + e; }).join('<br>'));
        return;
      }
      confirmarRestauracion(v.respaldo);
    };
    lector.readAsText(file);
  }

  /**
   * Muestra el resumen comparado y espera confirmación EXPLÍCITA.
   * Nada se escribe en el store hasta que este callback se ejecute.
   */
  function confirmarRestauracion(respaldo) {
    leerColecciones().then(function (actuales) {
      var cmp = core.respaldo.comparar(actuales, respaldo.colecciones);

      var filas = cmp.detalle.map(function (d) {
        var marca = d.delta === 0
          ? '<span class="resp-sin">igual</span>'
          : d.delta > 0
            ? '<span class="resp-mas">+' + d.delta + '</span>'
            : '<span class="resp-menos">' + d.delta + '</span>';
        return '<div class="resp-fila">' +
          '<span class="resp-lb">' + d.etiqueta + '</span>' +
          '<span class="resp-hoy">' + d.hoy + '</span>' +
          '<span class="resp-nuevo">' + d.respaldo + '</span>' +
          marca +
        '</div>';
      }).join('');

      var alerta = cmp.pierde > 0
        ? '<div class="nota crit" style="margin:10px 0 0">' +
            '<b>Atención</b>Vas a <b>perder ' + cmp.pierde + ' registro(s)</b> que tienes hoy y ' +
            'no están en este respaldo. Esta acción no se puede deshacer.' +
          '</div>'
        : '<div class="nota" style="margin:10px 0 0">' +
            '<b>Sin pérdidas</b>Este respaldo trae todo lo que tienes hoy.</div>';

      var aviso = document.getElementById('resp-aviso');
      if (!aviso) return;
      aviso.innerHTML =
        '<div class="card">' +
          '<div class="t">Qué va a pasar</div>' +
          '<div class="resp-cab"><span class="resp-lb"></span>' +
            '<span class="resp-hoy">Tienes</span>' +
            '<span class="resp-nuevo">Respaldo</span>' +
            '<span></span></div>' +
          filas +
          alerta +
          '<div style="display:flex;gap:9px;margin-top:12px">' +
            '<button class="btn sec" id="resp-cancelar" style="margin:0">Cancelar</button>' +
            '<button class="btn" id="resp-confirmar" style="margin:0">Sí, reemplazar</button>' +
          '</div>' +
        '</div>';

      var bC = document.getElementById('resp-cancelar');
      if (bC) bC.addEventListener('click', function () {
        aviso.innerHTML = '';
        mostrarExito('No se cambió nada.');
      });

      var bOk = document.getElementById('resp-confirmar');
      if (bOk) bOk.addEventListener('click', function () { ejecutar(respaldo); });
    });
  }

  /** Escribe el respaldo en el store. SOLO se llama tras confirmación. */
  function ejecutar(respaldo) {
    var R = core.respaldo;
    var aviso = document.getElementById('resp-aviso');

    // 1) Borrar los registros actuales de las 12 colecciones.
    var borrados = R.COLECCIONES_REEMPLAZADAS.map(function (col) {
      return core.store.all(col).then(function (lista) {
        return Promise.all((lista || []).map(function (o) {
          return core.store.del(col, o.id).catch(function () { return null; });
        }));
      }).catch(function () { return null; });
    });

    // 2) Escribir el respaldo. Se espera el borrado ANTES de escribir
    //    para que un id que ya existía no quede mezclado con el nuevo.
    Promise.all(borrados).then(function () {
      var escrituras = [];
      R.COLECCIONES_REEMPLAZADAS.forEach(function (col) {
        var lista = respaldo.colecciones[col] || [];
        lista.forEach(function (o) {
          if (o && o.id !== undefined) {
            escrituras.push(core.store.set(col, o).catch(function () { return null; }));
          }
        });
      });
      return Promise.all(escrituras);
    }).then(function () {
      if (aviso) aviso.innerHTML = '';
      mostrarExito('Respaldo restaurado. Tus datos ya están puestos.<br>' +
        '<b>Cierra y vuelve a abrir la app</b> para ver todo actualizado.');
      // Refresca los conteos de la cabecera (sin salir de la pantalla).
      pintarEstado();
      try { core.events.emit('respaldo.restaurado', {}); } catch (e) {}
    }).catch(function (err) {
      console.error('[mod_respaldo] restaurar:', err);
      mostrarError('Se cortó la restauración a la mitad. Vuelve a intentarlo con el mismo archivo.');
    });
  }

  /* ===================== avisos ===================== */

  function mostrarExito(html) {
    var a = document.getElementById('resp-aviso');
    if (a) a.innerHTML = '<div class="nota ok" style="margin-top:10px"><b>Listo</b>' + html + '</div>';
  }

  function mostrarError(html) {
    var a = document.getElementById('resp-aviso');
    if (a) a.innerHTML = '<div class="nota crit" style="margin-top:10px"><b>No se puede</b>' + html + '</div>';
  }

  /* ===================== registro ===================== */

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Respaldo',
    icono: 'respaldo',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: function () {}
  });

})(typeof window !== 'undefined' ? window : this);

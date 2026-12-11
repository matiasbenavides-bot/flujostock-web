/* ============================================================
 * MOD / mod_analisis.js — B4.3 · Pantalla: «¿Cuánto gané?»
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: MOSTRAR el informe financiero que calcula
 * `server/src/analisis.js`. No calcula nada: delega y traduce.
 *
 * ══════════════════════════════════════════════════════════════
 * LAS TRES REGLAS DE ESTA PANTALLA:
 *
 *  1. LO PRIMERO ES EL NÚMERO. El almacenero abre esto para ver UNA cosa:
 *     cuánto le quedó. Va grande arriba; el detalle abajo.
 *
 *  2. SI FALTA UN DATO, NO HAY NÚMERO. Nunca se muestra «$0» cuando en
 *     realidad es «no lo sé». Un número falso destruye la confianza justo
 *     cuando hay que ganarla: es el mes gratis.
 *
 *  3. LA CONFIANZA SE DECLARA. Si el informe está incompleto, se dice por qué
 *     y qué hacer. Decirlo AUMENTA la credibilidad; esconderlo la destruye.
 *
 * LENGUAJE (traducido para el almacenero, nunca jerga):
 *   «margen bruto»  → «Ganancia antes de gastos»
 *   «IVA neto»      → «IVA que pagarías al SII»
 *   «costo de merma»→ «Pérdidas por merma»
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_analisis';
  var core = null;
  var informe = null;
  var cargando = false;

  function entradas() { return []; }
  function salidas() { return []; }   // solo lee del servidor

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

  /** Formato de plata chilena: $1.250.000 */
  function clp(n) {
    var v = Number(n);
    if (!isFinite(v)) return '$0';
    var neg = v < 0;
    var s = Math.abs(Math.round(v)).toLocaleString('es-CL');
    return (neg ? '-$' : '$') + s;
  }

  /** Nombre del mes para el encabezado */
  function nombreMes(iso) {
    if (!iso) return '';
    var meses = ['enero','febrero','marzo','abril','mayo','junio',
                 'julio','agosto','septiembre','octubre','noviembre','diciembre'];
    var p = String(iso).split('-');
    var m = Number(p[1]);
    return (meses[m - 1] || '') + ' ' + (p[0] || '');
  }

  function api(ruta) {
    var t = core.transporte;
    if (!t || typeof t.getAutenticado !== 'function') {
      return Promise.reject(new Error('Sin conexión con el servidor'));
    }
    return t.getAutenticado(ruta);
  }

  function traducirError(err) {
    var m = (err && (err.error || err.message)) || '';
    if (!m) return 'No se pudo cargar el informe. Revisa la conexión.';
    if (m.indexOf('SIN_PERMISO') !== -1 || m.indexOf('Acceso denegado') !== -1) {
      return 'Tu cuenta no tiene permiso para ver las ganancias del negocio. Pídeselo al dueño.';
    }
    if (m.indexOf('HTTP 401') !== -1) return 'Tu sesión venció. Vuelve a entrar.';
    if (m.indexOf('HTTP 500') !== -1) return 'El servidor tuvo un problema. Intenta de nuevo en un rato.';
    if (m.indexOf('fetch') !== -1 || m.indexOf('conexión') !== -1) {
      return 'Sin conexión. Este informe necesita internet.';
    }
    return m;
  }

  /* ---------- vista ---------- */

  function activar() {
    var h = '';
    h += '<h2 class="sec">¿Cuánto gané?</h2>';
    // B5.3: el aviso de datos faltantes va ARRIBA del número: es lo que puede
    // arreglar hoy, antes de que cierre el mes.
    h += '<div id="ana-preparacion"></div>';
    h += '<div id="ana-cuerpo"><p style="font-size:13px;color:var(--ink-soft)">Cargando…</p></div>';
    return h;
  }

  function despuesMontar() {
    // Las dos consultas en paralelo: el aviso de datos y el informe.
    return Promise.all([cargarPreparacion(), cargar()]);
  }

  /**
   * B5.3: consulta si los datos alcanzan para que el informe sirva al cierre.
   * Se muestra ANTES del informe, porque es lo que el almacenero puede arreglar.
   */
  function cargarPreparacion() {
    var cont = document.getElementById('ana-preparacion');
    if (!cont) return Promise.resolve();
    return api('/api/preparacion')
      .then(function (r) {
        if (!r || r.suficiente) {
          cont.innerHTML = '';
          return;
        }
        var faltantes = r.faltantes || [];
        var h = '<div class="card pad" style="margin-bottom:12px;border-left:4px solid #b26a00">' +
                '<div style="font-weight:700;font-size:14px;margin-bottom:6px">' +
                  'Tu informe todavía no es confiable' +
                '</div>' +
                '<div style="font-size:13px;line-height:1.7;color:var(--ink-soft)">';
        faltantes.forEach(function (f) {
          h += '<b>' + esc(f.titulo) + '</b><br>' + esc(f.mensaje) + '<br><br>';
        });
        h += '</div></div>';
        cont.innerHTML = h;
      })
      .catch(function () {
        cont.innerHTML = '';   // si falla el medidor, no se molesta al usuario
      });
  }

  function cargar() {
    if (cargando) return Promise.resolve();
    cargando = true;
    return api('/api/analisis/actual')
      .then(function (r) {
        informe = r;
        pintar();
      })
      .catch(function (e) {
        var cont = document.getElementById('ana-cuerpo');
        if (cont) {
          cont.innerHTML = '<div class="card pad">' +
            '<p style="font-size:14px;color:var(--danger,#c00);margin:0">' +
            esc(traducirError(e)) + '</p></div>';
        }
      })
      .then(function () { cargando = false; });
  }

  /** Busca una sección por clave en el informe. */
  function sec(clave) {
    if (!informe || !informe.secciones) return null;
    for (var i = 0; i < informe.secciones.length; i++) {
      if (informe.secciones[i].clave === clave) return informe.secciones[i];
    }
    return null;
  }

  function pintar() {
    var cont = document.getElementById('ana-cuerpo');
    if (!cont || !informe) return;

    var mes = nombreMes(informe.periodo && informe.periodo.desde);
    var resultado = sec('resultado');
    var margen = sec('margen_bruto');
    var ventas = sec('ventas');
    var h = '';

    /* ---------- 1. EL NÚMERO GRANDE ---------- */
    var hayResultado = resultado && resultado.valor !== null;

    h += '<div class="card pad" style="margin-bottom:12px;text-align:center">';
    h += '<div style="font-size:13px;color:var(--ink-soft);margin-bottom:6px">' +
         esc(mes) + '</div>';

    if (hayResultado) {
      var valor = Number(resultado.valor);
      var color = valor >= 0 ? 'var(--brand-deep,#0a6b4e)' : 'var(--danger,#c00)';
      h += '<div style="font-size:13px;color:var(--ink-soft);margin-bottom:2px">' +
           (valor >= 0 ? 'Te quedó' : 'Perdiste') + '</div>' +
           '<div style="font-size:34px;font-weight:800;line-height:1.1;color:' + color + '">' +
             esc(clp(Math.abs(valor))) +
           '</div>';
      if (resultado.estado === 'parcial') {
        h += '<div style="font-size:12px;color:#b26a00;margin-top:6px">' +
             'Número aproximado: falta cargar algunos costos.</div>';
      }
    } else {
      // REGLA 2: no hay dato → NO se pone $0
      h += '<div style="font-size:20px;font-weight:700;color:var(--ink-soft);line-height:1.3">' +
             'Todavía no se puede calcular' +
           '</div>' +
           '<div style="font-size:13px;color:var(--ink-soft);margin-top:8px">' +
             esc((resultado && resultado.motivo) || 'Faltan datos del mes.') +
           '</div>';
    }
    h += '</div>';

    /* ---------- 2. QUÉ HACER SI FALTA ---------- */
    if (!hayResultado) {
      h += '<div class="card pad" style="margin-bottom:12px">' +
             '<div style="font-weight:700;font-size:14px;margin-bottom:8px">Para ver tu ganancia real necesitas:</div>' +
             '<div style="font-size:13.5px;line-height:1.9">' +
               '1. <b>Cargar el costo</b> de tus productos en Inventario.<br>' +
               '2. <b>Registrar tus ventas</b> todos los días.' +
             '</div></div>';
    }

    /* ---------- 3. EL DESGLOSE ---------- */
    if (ventas && ventas.valor !== null) {
      h += '<div style="font-weight:700;font-size:13px;margin:14px 0 8px;color:var(--ink-soft)">' +
           'CÓMO SE LLEGA A ESE NÚMERO</div>';

      h += '<div class="card pad" style="padding:0">';
      h += fila('Vendiste', ventas, false);
      if (margen) h += fila('Ganancia antes de gastos', margen, true);
      h += fila('Gastaste en despacho', sec('costo_despacho'), false, true);
      h += fila('Pérdidas por merma', sec('merma'), false, true);
      h += '</div>';
    }

    /* ---------- 4. OTROS DATOS DEL MES ---------- */
    var iva = sec('iva_neto');
    var fiado = sec('fiado_pendiente');
    var otros = [];
    if (iva && iva.valor !== null) otros.push(iva);
    if (fiado && fiado.valor !== null) otros.push(fiado);

    if (otros.length) {
      h += '<div style="font-weight:700;font-size:13px;margin:14px 0 8px;color:var(--ink-soft)">' +
           'ADEMÁS, ESTE MES</div><div class="card pad" style="padding:0">';
      otros.forEach(function (s) { h += fila(s.titulo, s, false); });
      h += '</div>';
    }

    /* ---------- 5. AVISOS (transparencia) ---------- */
    var avisos = (informe.avisos || []).slice();
    // Los motivos de secciones sin datos también son avisos útiles.
    (informe.secciones || []).forEach(function (s) {
      if (s.estado !== 'ok' && s.motivo && avisos.indexOf(s.motivo) === -1) {
        avisos.push(s.motivo);
      }
    });

    if (avisos.length) {
      h += '<div style="font-weight:700;font-size:13px;margin:14px 0 8px;color:var(--ink-soft)">' +
           'QUÉ FALTA PARA QUE ESTÉ COMPLETO</div>' +
           '<div class="card pad"><div style="font-size:13px;line-height:1.8;color:var(--ink-soft)">';
      avisos.slice(0, 5).forEach(function (a) { h += '• ' + esc(a) + '<br>'; });
      h += '</div></div>';
    }

    /* ---------- 6. EXPORTAR (B4.4) ---------- */
    if (ventas && ventas.valor !== null) {
      h += '<div style="font-weight:700;font-size:13px;margin:16px 0 8px;color:var(--ink-soft)">' +
           'LLÉVATE EL INFORME</div>' +
           '<div class="card pad">' +
             '<p style="font-size:13px;color:var(--ink-soft);margin:0 0 10px">' +
               'Guárdalo o múestraselo a quien quieras. Es tuyo.' +
             '</p>' +
             '<button class="btn" id="ana-pdf" style="width:100%;min-height:48px;font-size:16px">' +
               'Descargar en PDF' +
             '</button>' +
             '<button class="btn" id="ana-xls" style="width:100%;min-height:48px;font-size:16px;margin-top:8px">' +
               'Descargar en Excel (para tu contador)' +
             '</button>' +
           '</div>';
    }

    /* ---------- 7. CONFIANZA ---------- */
    if (informe.confianza) {
      var etiqueta = { alta: 'Datos completos', media: 'Datos parciales', baja: 'Faltan datos' };
      var clase = informe.confianza === 'alta' ? 'pill a' :
                  informe.confianza === 'baja' ? 'pill c' : 'pill b';
      h += '<div style="text-align:center;margin:16px 0 8px">' +
             '<span class="' + clase + '">' + esc(etiqueta[informe.confianza] || informe.confianza) + '</span>' +
           '</div>';
    }

    cont.innerHTML = h;

    // B4.4: botones de descarga. Se usa el endpoint con token, no un link
    // directo, porque el navegador no manda el header Authorization en un <a href>.
    var btnPdf = document.getElementById('ana-pdf');
    if (btnPdf) btnPdf.onclick = function () { descargar('pdf'); };

    var btnXls = document.getElementById('ana-xls');
    if (btnXls) btnXls.onclick = function () { descargar('excel'); };
  }

  /**
   * Descarga el informe. Pide el archivo con el token y lo guarda como blob.
   * @param {string} formato 'pdf' | 'excel'
   */
  function descargar(formato) {
    var t = core.transporte;
    var ses = (core.session && core.session.datos) ? core.session.datos() : {};
    if (!t || !ses.apiToken || !ses.apiBaseURL) {
      if (core.aviso) core.aviso('No hay conexión con el servidor.');
      return;
    }

    var mes = (informe && informe.periodo && informe.periodo.desde) || '';
    var url = ses.apiBaseURL.replace(/\/+$/, '') +
              '/api/analisis/' + formato +
              (mes ? ('?desde=' + encodeURIComponent(mes)) : '');

    if (core.aviso) core.aviso('Preparando el archivo…');

    fetch(url, { headers: { 'Authorization': 'Bearer ' + ses.apiToken } })
      .then(function (res) {
        if (!res.ok) {
          return res.json().catch(function () { return {}; })
            .then(function (j) {
              throw new Error(j.error || ('No se pudo generar el archivo (' + res.status + ')'));
            });
        }
        return res.blob();
      })
      .then(function (blob) {
        var ext = formato === 'excel' ? 'xlsx' : 'pdf';
        var nombre = 'flujostock-informe-' + (mes ? mes.slice(0, 7) : 'actual') + '.' + ext;
        var enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.download = nombre;
        document.body.appendChild(enlace);
        enlace.click();
        setTimeout(function () {
          URL.revokeObjectURL(enlace.href);
          if (enlace.parentNode) enlace.parentNode.removeChild(enlace);
        }, 1500);
        if (core.aviso) core.aviso('Listo: ' + nombre);
      })
      .catch(function (e) { if (core.aviso) core.aviso(traducirError(e)); });
  }

  /**
   * Una fila del desglose.
   * @param {string} etiqueta
   * @param {object|null} s sección del informe
   * @param {boolean} destacada
   * @param {boolean} resta  si es un gasto (se muestra con −)
   */
  function fila(etiqueta, s, destacada, resta) {
    if (!s) return '';

    var estilo = 'display:flex;justify-content:space-between;align-items:baseline;' +
                 'padding:11px 14px;border-bottom:1px solid rgba(0,0,0,.06);gap:10px';
    var peso = destacada ? '700' : '400';

    var valorHtml;
    if (s.valor === null) {
      // Sin dato: se dice, no se inventa.
      valorHtml = '<span style="font-size:12.5px;color:var(--ink-soft);text-align:right;' +
                  'max-width:52%">sin datos</span>';
    } else {
      var v = Number(s.valor);
      var signo = (resta && v > 0) ? '−' : '';
      var color = (resta && v > 0) ? 'var(--danger,#c00)' : 'inherit';
      valorHtml = '<span style="font-weight:' + peso + ';color:' + color + ';white-space:nowrap">' +
                  esc(signo + clp(v)) + '</span>';
    }

    var marca = '';
    if (s.estado === 'parcial') {
      marca = '<span style="font-size:11px;color:#b26a00;margin-left:4px">*</span>';
    }

    return '<div style="' + estilo + '">' +
             '<span style="font-size:13.5px;font-weight:' + peso + '">' +
               esc(etiqueta) + marca +
             '</span>' + valorHtml +
           '</div>';
  }

  function desactivar() {
    informe = null;
    cargando = false;
  }

  global.FlujoStock = global.FlujoStock || {};
  global.FlujoStock.modulos = global.FlujoStock.modulos || [];
  global.FlujoStock.modulos.push({
    id: idDelModulo,
    nombre: '¿Cuánto gané?',
    grupo: 'Dinero',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar
  });
})(window);

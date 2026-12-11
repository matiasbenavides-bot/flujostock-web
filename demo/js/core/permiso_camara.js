/* ============================================================
 * FlujoStock — js/core/permiso_camara.js
 * Botón VISIBLE para pedir el permiso de cámara (DEC-C7-01).
 *
 * POR QUÉ EXISTE
 *   En varios celulares (sobre todo Android) el aviso de permisos NO aparece
 *   nunca, y el usuario no tiene forma de saber que existe un botón. El panel
 *   de ayuda de DEC-C7-01 solo se mostraba DESPUÉS de que la cámara fallaba:
 *   si el permiso nunca se pidió, el flujo ni siquiera empezaba.
 *   Este módulo pone el control a la VISTA y muestra el ESTADO REAL.
 *
 * LÍMITE DE LA PLATAFORMA (prohibido prometer lo imposible)
 *   Una página web NO puede abrir los Ajustes del sistema ni la hoja de
 *   permisos del navegador. Cuando el permiso ya fue DENEGADO, el navegador
 *   no vuelve a preguntar: lo único que sirve es ir a Ajustes a mano.
 *   Por eso este módulo NUNCA dice «te lo arreglo»: dice lo que pasa y da
 *   los pasos exactos del navegador DETECTADO (reutiliza core.escaner).
 *
 * API pública (window.FlujoStock.core.permiso_camara):
 *   consultar()            → Promise<{estado, seguro, navegador}>
 *                            estado: 'granted' | 'denied' | 'prompt' | 'desconocido'
 *   boton(opc)             → HTMLElement  (botón listo para insertar)
 *   textoDelBoton(estado)  → string
 *   pedir()                → Promise<{ok, estado, motivo, ayuda}>  pide de verdad
 *   panelAyuda(estado)     → HTMLElement  (estado real + pasos del navegador)
 *
 * opc de boton():
 *   compacto  {bool}   versión chica (para barras)
 *   onCambio  {Function} recibe el estado cada vez que cambia
 * ============================================================ */
(function (global) {
  'use strict';

  function str(x) { return (x === null || x === undefined) ? '' : String(x); }

  function EN() {
    return (global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.escaner) || null;
  }

  /** Consulta el estado REAL del permiso. Nunca lanza. */
  function consultar() {
    var seguro = true;
    var E = EN();
    if (E && typeof E.esContextoSeguro === 'function') {
      try { seguro = !!E.esContextoSeguro(); } catch (e) { seguro = true; }
    }
    var nav = {};
    if (E && typeof E.detectarNavegador === 'function') {
      try { nav = E.detectarNavegador() || {}; } catch (e) { nav = {}; }
    }

    return new Promise(function (resolve) {
      var base = { seguro: seguro, navegador: nav };
      if (!seguro) {
        // Sin HTTPS la cámara no enciende: el estado del permiso es irrelevante.
        base.estado = 'inseguro';
        return resolve(base);
      }
      var perms = global.navigator && global.navigator.permissions;
      if (!perms || typeof perms.query !== 'function') {
        base.estado = 'desconocido';
        return resolve(base);
      }
      var p;
      try { p = perms.query({ name: 'camera' }); }
      catch (e) { base.estado = 'desconocido'; return resolve(base); }
      if (!p || typeof p.then !== 'function') {
        base.estado = 'desconocido';
        return resolve(base);
      }
      p.then(function (st) {
        base.estado = str(st && st.state) || 'desconocido';
        // El navegador avisa si el permiso cambia mientras la app está abierta
        // (p.ej. el usuario lo activa en Ajustes y vuelve): refrescamos solo.
        if (st && typeof st.addEventListener === 'function') {
          try {
            st.addEventListener('change', function () {
              base.estado = str(st.state) || 'desconocido';
              if (typeof base.onCambio === 'function') base.onCambio(base);
            });
          } catch (e) { /* opcional */ }
        }
        resolve(base);
      }, function () { base.estado = 'desconocido'; resolve(base); });
    });
  }

  /** Texto del botón según el estado real. */
  function textoDelBoton(estado) {
    if (estado === 'granted') return 'Cámara permitida';
    if (estado === 'denied') return 'Ver cómo permitir la cámara';
    if (estado === 'inseguro') return 'La cámara necesita https';
    return 'Permitir cámara';
  }

  /**
   * Pide el permiso DE VERDAD (llama a getUserMedia). No finge: si el usuario
   * ya denegó, el navegador NO vuelve a preguntar y devolvemos ese hecho.
   */
  function pedir() {
    return consultar().then(function (info) {
      if (info.estado === 'inseguro') {
        return { ok: false, estado: 'inseguro', motivo: 'inseguro', info: info };
      }
      var md = global.navigator && global.navigator.mediaDevices;
      if (!md || typeof md.getUserMedia !== 'function') {
        return { ok: false, estado: info.estado, motivo: 'sin_camara', info: info };
      }
      return md.getUserMedia({ video: true }).then(function (stream) {
        // Se apaga de inmediato: este permiso es solo el permiso, no la lectura
        // (la cámara se enciende de nuevo al escanear). Privacidad y batería.
        try {
          if (stream && stream.getTracks) {
            stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
          }
        } catch (e) {}
        return { ok: true, estado: 'granted', motivo: null, info: info };
      }, function (err) {
        var E = EN();
        var motivo = 'permiso';
        if (E && typeof E.motivoDeError === 'function') {
          try { motivo = E.motivoDeError(err); } catch (e) { motivo = 'permiso'; }
        }
        // Volvemos a consultar: el navegador ya sabe si quedó en 'denied'.
        return consultar().then(function (post) {
          return { ok: false, estado: post.estado, motivo: motivo, error: err, info: post };
        });
      });
    });
  }

  /** Ícono SVG (sin emojis, DEC-006). */
  function iconoCamara() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 7h3l2-2h8l2 2h3v12H3z"/><circle cx="12" cy="13" r="3.4"/></svg>';
  }

  /**
   * Botón listo para insertar. Al tocarlo:
   *  - 'prompt'/'desconocido'/'granted' → pide el permiso de verdad.
   *  - 'denied' → NO promete nada: muestra el panel con los pasos del navegador.
   *  - 'inseguro' → explica que hace falta https:// (reintentar sería inútil).
   */
  function boton(opc) {
    opc = opc || {};
    var b = global.document.createElement('button');
    b.type = 'button';
    b.className = 'btn-permiso-cam' + (opc.compacto ? ' compacto' : '');
    b.setAttribute('data-permiso-cam', '1');
    b.innerHTML = '<span class="bpc-ic">' + iconoCamara() + '</span>' +
      '<span class="bpc-tx">Permitir cámara</span>';

    var estadoActual = null;

    function pintar(info) {
      estadoActual = info.estado;
      var tx = b.querySelector('.bpc-tx');
      if (tx) tx.textContent = textoDelBoton(info.estado);
      b.setAttribute('data-estado', info.estado);
      if (info.estado === 'granted') b.classList.add('ok');
      else b.classList.remove('ok');
      if (typeof opc.onCambio === 'function') opc.onCambio(info);
    }

    function refrescar() { return consultar().then(pintar); }

    b.addEventListener('click', function () {
      if (estadoActual === 'denied' || estadoActual === 'inseguro') {
        mostrarPanel(estadoActual);
        return;
      }
      b.disabled = true;
      b.classList.add('cargando');
      pedir().then(function (r) {
        b.disabled = false;
        b.classList.remove('cargando');
        return refrescar().then(function () {
          if (r.ok) return;                      // quedó permitida: nada que explicar
          mostrarPanel(r.estado === 'inseguro' ? 'inseguro' : (r.estado || 'denied'));
        });
      });
    });

    /** Muestra el panel de ayuda REAL (pasos del navegador detectado). */
    function mostrarPanel(estado) {
      var panel = panelAyuda(estado);
      var previo = global.document.querySelector('[data-permiso-panel]');
      if (previo && previo.parentNode) previo.parentNode.removeChild(previo);
      b.parentNode.insertBefore(panel, b.nextSibling);
      // Si el usuario arregla el permiso en Ajustes y vuelve, el botón se
      // actualiza solo (visibilitychange) sin recargar la app.
      var alVolver = function () {
        if (global.document.visibilityState === 'visible') refrescar();
      };
      global.document.addEventListener('visibilitychange', alVolver);
      global.addEventListener('focus', alVolver, { once: true });
      panel.setAttribute('data-para', estado);
      return panel;
    }

    refrescar();
    b._refrescar = refrescar;
    return b;
  }

  /**
   * Panel con el ESTADO REAL y los pasos exactos del navegador detectado.
   * Reutiliza core.escaner.ayudaDePermiso: las instrucciones viven en UN solo
   * lugar para la app, el panel admin y este botón (DEC-007).
   */
  function panelAyuda(estado) {
    var d = global.document;
    var caja = d.createElement('div');
    caja.className = 'panel-permiso';
    caja.setAttribute('data-permiso-panel', '1');

    var E = EN();
    var info = (E && typeof E.detectarNavegador === 'function')
      ? (E.detectarNavegador() || {}) : {};
    var nav = info.nombre || 'tu navegador';
    var a = null;
    if (E && typeof E.ayudaDePermiso === 'function') {
      try { a = E.ayudaDePermiso(estado === 'inseguro' ? 'inseguro' : 'permiso'); } catch (e) { a = null; }
    }

    var titulo, detalle, pasos;
    if (estado === 'inseguro') {
      titulo = (a && a.titulo) || 'La cámara necesita una conexión segura';
      detalle = (a && a.detalle) ||
        'La cámara solo funciona en sitios con https:// o desde el acceso directo instalado. ' +
        'No es una falla de este teléfono.';
      pasos = (a && a.pasos) || [];
    } else if (estado === 'granted') {
      titulo = 'La cámara ya está permitida';
      detalle = 'Podés escanear códigos con ' + nav + '.';
      pasos = [];
    } else if (estado === 'denied') {
      titulo = 'El celular tiene la cámara BLOQUEADA para este sitio';
      detalle = 'Esto lo decidió el navegador (' + nav + '), no FlujoStock. El navegador ya no ' +
        'va a volver a preguntar solo: hay que habilitarlo a mano, una vez. Son 4 toques.';
      pasos = (a && a.pasos) || [];
    } else {
      titulo = 'La cámara todavía no está permitida';
      detalle = 'Tocá «Permitir cámara» y el celular te va a preguntar. Si no aparece el aviso, ' +
        'seguí estos pasos en ' + nav + '.';
      pasos = (a && a.pasos) || [];
    }

    var html = '<div class="pp-tit">' + esc(titulo) + '</div>' +
      '<div class="pp-det">' + esc(detalle) + '</div>';
    if (pasos.length) {
      html += '<ol class="pp-pasos">' + pasos.map(function (p) {
        return '<li>' + esc(p) + '</li>';
      }).join('') + '</ol>';
    }
    html += '<div class="pp-nota">Ninguna página web puede abrir los Ajustes del teléfono por ' +
      'ti: eso lo pide el sistema por seguridad. Mientras tanto podés escribir el código a mano.</div>';
    caja.innerHTML = html;

    var bCerrar = d.createElement('button');
    bCerrar.type = 'button';
    bCerrar.className = 'pp-cerrar';
    bCerrar.textContent = 'Entendido';
    bCerrar.addEventListener('click', function () {
      if (caja.parentNode) caja.parentNode.removeChild(caja);
    });
    caja.appendChild(bCerrar);

    return caja;
  }

  function esc(s) {
    return str(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.permiso_camara = {
    consultar: consultar,
    boton: boton,
    textoDelBoton: textoDelBoton,
    pedir: pedir,
    panelAyuda: panelAyuda
  };
})(typeof window !== 'undefined' ? window : this);

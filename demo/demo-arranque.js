/* ============================================================
 * demo-arranque.js — arranque automático de la DEMO interactiva
 * FlujoStock · copia de la landing (landing/demo/)
 *
 * Este archivo SOLO existe en la copia de la landing. NO va al repo de la app
 * ni al despliegue: la app real siempre exige login.
 *
 * POR QUÉ ESTE ORDEN:
 *   app.js se carga ANTES que este archivo (etiqueta <script> normal, sin
 *   defer), así que cuando llegamos aquí `FlujoStock` ya está completo pero
 *   `app.js` todavía NO ejecutó `iniciar()` — eso pasa en DOMContentLoaded.
 *
 *   Eso nos da la ventana exacta para escribir la sesión ANTES de que
 *   app.js haga `session.cargar()` y decida entre login y shell.
 *
 * HISTORIA (para no repetir el error):
 *   - Guardar la sesión en DOMContentLoaded  → carreras, a veces login.
 *   - Inyectar app.js dinámicamente          → si el evento ya pasó, `main`
 *                                               queda vacío y no arranca nada.
 *   - Sembrar antes de montar el shell       → 0 productos en pantalla.
 * ============================================================ */
(function () {
  'use strict';

  var SESION_DEMO = {
    id: 'sesion',              /* el store exige `id` en el objeto */
    rol: 'demo',
    empresaId: 'demo-local',
    localId: 'demo-local',
    email: 'demo@demo.cl',
    nombreEmpresa: 'Mi Almacén',
    nombreLocal: 'Mi Almacén',
    ruc: '',
    instalado: true,
    versionApp: '0.1.0',
    modoServidor: false,       /* demo 100% local: nunca marca el dispositivo */
    token: null,
    apiBaseURL: null
  };

  var FS = window.FlujoStock;
  if (!FS || !FS.core || !FS.core.store) {
    console.error('[demo] FlujoStock.core.store no está disponible');
    return;
  }

  /* 1) Escribir la sesión ANTES de DOMContentLoaded (antes de iniciar()). */
  FS.core.store.set('sesion', SESION_DEMO).then(function () {
    console.log('[demo] sesión lista');

    /* 2) Sembrar el catálogo cuando el shell ya esté montado. Se espera al
          evento login.ok que app.js emite... no: app.js no lo emite en el
          gate de arranque. Se espera a que exista el contenedor de la app. */
    var intentos = 0;
    (function esperarShell() {
      var main = document.querySelector('main');
      var hayTabs = document.querySelector('nav button');
      if (main && hayTabs) {
        sembrar();
        return;
      }
      if (intentos++ > 150) { console.error('[demo] el shell no montó'); return; }
      setTimeout(esperarShell, 80);
    })();
  }).catch(function (e) {
    console.error('[demo] no se pudo guardar la sesión:', e);
  });

  function sembrar() {
    if (!FS.core.seed) return setTimeout(sembrar, 150);
    FS.core.seed.aplicar().then(function () {
      /* Re-navegar fuerza el repintado con el catálogo ya en el store. */
      if (typeof FS._despuesLogin === 'function') {
        try { FS._despuesLogin(SESION_DEMO); } catch (e) { console.warn('[demo] repintado:', e); }
      }
      document.documentElement.setAttribute('data-demo-lista', '1');
      console.log('[demo] catálogo sembrado');
    }).catch(function (e) { console.error('[demo] seed:', e); });
  }
})();

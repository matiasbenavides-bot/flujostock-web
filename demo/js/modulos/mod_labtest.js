/* ============================================================
 * MÓDULO LABORATORIO (mod_labtest) — CENTRO DE TESTEO DEL DUEÑO (Pieza C)
 * Herramienta SOLO para el dueño en cuentas de demo (@demo.cl), OCULTA al
 * almacenero real (su cuenta no termina en @demo.cl → la pill no se muestra y
 * activar() no pinta el contenido).
 *
 * Propósito declarado por el dueño (docs/PROPUESTA-LAB-PRUEBAS-DUENO.md, d2026-09-06):
 * tener un MAPA VISUAL por función para probar cada módulo del ERP de forma
 * aislada (testeo manual guiado) y distinguir SIEMPRE tres desenlaces:
 *   - OK            (funcionó como esperaba)
 *   - FALLÓ la función  (bug real de lógica/negocio)
 *   - FALLÓ por red/server (problema de entorno, NO del módulo)
 * Es clave separar estas dos últimas: gran parte de los reportes previos del
 * dueño ("varias secciones no funcionan", "reposición nunca se arregla") eran en
 * realidad Mixed Content / caché (resueltos en Pieza A y B), no bugs de módulo.
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa el CORE y la
 * API de navegación pública global.FlujoStock.navegarModulo(secc, modulo) que ya
 * usa mod_carga.js (DEC-023) — NO inventa vías de salto. NO toca datos de negocio.
 * Resultados que registra el dueño viven en localStorage bajo 'fs.lab.*' (no en
 * el store real del almacén, para no contaminar catálogo/stock de la empresa).
 *
 * Entradas (lee): sesión (email) · estado de módulos registrados
 * Salidas (escribe): localStorage fs.lab.* (solo preferencias/registro del dueño)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_labtest';
  var core = null;

  /* Catálogo de funciones a probar (13 módulos reales de las 4 secciones, tomados
   * de app.js SECCIONES). Cada entrada: sección destino + id del módulo + qué
   * puerto cubre (qué prueba el `activar` de ese módulo que el dueño verifica).
   * La navegación salta a la SECCIÓN/módulo real con la API pública existente. */
  var CATALOGO = [
    // Vender
    { secc: 'secc-vender',    id: 'mod_ventas',      que: 'Registrar una venta y verla en ventas del día.' },
    // Inventario (REDISEÑO v1: antes secciones 'Productos' y 'Reposición',
    // que ahora viven juntas en 'Inventario')
    { secc: 'secc-inventario', id: 'mod_avisos',      que: 'Avisos de stock / pendientes de reposición.' },
    { secc: 'secc-inventario', id: 'mod_catalogo',    que: 'Ver el catálogo con sus productos y clasificación.' },
    { secc: 'secc-inventario', id: 'mod_carga',       que: 'Cargar un lote / confirmar llegada (encola sync).' },
    { secc: 'secc-inventario', id: 'mod_precios',     que: 'Revisar/cambiar precios de un producto.' },
    { secc: 'secc-inventario', id: 'mod_editar',      que: 'Editar datos (nombre/categoría) de un producto.' },
    { secc: 'secc-inventario', id: 'mod_categorias',  que: 'Administrar categorías de la estantería.' },
    { secc: 'secc-inventario', id: 'mod_solicitar',   que: 'Crear una solicitud de compra a proveedor.' },
    { secc: 'secc-inventario', id: 'mod_reposicion',  que: 'Confirmar reposición de un producto / lote.' },
    // Negocio (antes 'Control')
    { secc: 'secc-negocio',   id: 'mod_datos',      que: 'Resumen del negocio (productos, stock, ABC).' },
    { secc: 'secc-negocio',   id: 'mod_abc',        que: 'Rotación ABC: que queden A/B/C repartidos.' },
    { secc: 'secc-negocio',   id: 'mod_mermas',     que: 'Registrar una pérdida y que aparezca en el mes.' },
    { secc: 'secc-negocio',   id: 'mod_prediccion', que: 'Qué va a faltar: alertas/estimación de stock.' }
  ];

  function entradas() { return []; }
  function salidas() { return []; }

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  /* true si la sesión actual es una cuenta demo del dueño (@demo.cl) */
  function esDemoActiva() {
    var s = core && core.session && core.session.datos ? core.session.datos() : {};
    return core && core.esCuentaDemo && core.esCuentaDemo(s.email);
  }

  /* ---------- registro de resultado (localStorage 'fs.lab.*', aislado) ---------- */
  var LSK = 'fs.lab.';
  function leer(modId) {
    try { return JSON.parse(global.localStorage.getItem(LSK + modId) || 'null'); }
    catch (e) { return null; }
  }
  function guardar(modId, r) {
    try { global.localStorage.setItem(LSK + modId, JSON.stringify(r)); } catch (e) { /* no rompe */ }
  }

  function activar() {
    // Doble muro: aunque alguien abra la URL del módulo, sin cuenta demo no hay UI.
    if (!esDemoActiva()) {
      return '' +
        '<h2 class="sec">Laboratorio</h2>' +
        '<div class="card"><p class="vacio">Esta herramienta es solo para cuentas de demo ' +
        'del dueño (@demo.cl). Inicia sesión con una cuenta demo para usarla.</p></div>';
    }
    return '' +
      '<h2 class="sec">Laboratorio de pruebas</h2>' +
      '<p style="font-size:13px;color:var(--ink-soft);margin-bottom:10px">' +
      'Prueba cada función del ERP de una en una y marca el resultado. ' +
      'Se distingue SIEMPRE un atascamiento de red/servidor de un error real de la función.</p>' +

      '<div class="card"><b style="display:block;margin-bottom:6px">Cómo usar</b>' +
      '<span style="font-size:13px;color:var(--ink-soft)">' +
      '1) Toca «Abrir y probar». 2) Ejercita esa pantalla. 3) Vuelve y marca: OK, ' +
      'falló la función o falló por red. Tu registro queda guardado en este navegador (demo).</span></div>' +

      '<div id="lab-lista"></div>';
  }

  /* pinta el panel de un módulo con su estado y botones de acción */
  function pintar() {
    var cont = document.getElementById('lab-lista');
    if (!cont) return;
    var html = CATALOGO.map(function (it) {
      var r = leer(it.id);
      var badge = '';
      if (r) {
        var txt = (r.resultado === 'ok') ? 'verde ✓ OK' :
                  (r.resultado === 'func') ? 'rojo ✗ función' : 'ámbar ⚠ red/server';
        var nota = r.nota ? '<span style="color:var(--ink-soft);font-size:12px"> — ' + r.nota + '</span>' : '';
        badge = '<span class="pill" style="white-space:normal;max-width:100%;border-left:0">' +
          '<b style="display:block">Última: ' + txt + '</b>' + nota + '</span>';
      }
      return '<div class="row" style="align-items:flex-start">' +
        '<div style="flex:1;min-width:0">' +
          '<b>' + it.id.replace('mod_', '') + '</b>' +
          '<div style="font-size:12.5px;color:var(--ink-soft);line-height:1.35;margin:2px 0 4px">' +
            it.que + '</div>' + badge +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:4px;margin-left:8px">' +
          '<button class="btn go pul" data-abrir="' + it.id + '">Abrir y probar</button>' +
          '<button class="btn" data-marcar="' + it.id + '" data-res="ok">OK</button>' +
          '<button class="btn" data-marcar="' + it.id + '" data-res="func">Falló función</button>' +
          '<button class="btn" data-marcar="' + it.id + '" data-res="red">Falló por red/server</button>' +
        '</div>' +
      '</div>';
    }).join('');
    cont.innerHTML = html;
  }

  function despuesMontar() {
    pintar();
    var cont = document.getElementById('lab-lista');
    if (!cont) return;
    cont.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b || !b.dataset) return;
      if (b.dataset.abrir) {
        var mod = CATALOGO.filter(function (m) { return m.id === b.dataset.abrir; })[0];
        if (mod && typeof global.FlujoStock.navegarModulo === 'function') {
          global.FlujoStock.navegarModulo(mod.secc, mod.id);
        }
        return;
      }
      if (b.dataset.marcar) {
        // respaldo: resultado rápido; la nota opcional se puede ampliar más tarde
        guardar(b.dataset.marcar, { resultado: b.dataset.res });
        pintar();
      }
    });
  }

  function desactivar() { /* sin listeners globales que limpiar (usamos event delegation) */ }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Laboratorio',
    icono: 'bien',              // ✓  testeo/verificación del dueño (token existente)
    soloDemo: true,              // oculta la pill de navegación al almacenero real
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar
  });
})(window);

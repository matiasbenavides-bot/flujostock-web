/* ============================================================
 * app.js — Runner del shell FlujoStock
 *
 * NO es un módulo de negocio: es el conductor que:
 *  1) arranca el CORE (boot) con degradación elegante (DEC-007);
 *  2) construye los TABS a partir de SECCIONES (agrupación lógica
 *     de módulos — decisión del dueño 2026-08-31: "no gigantesca");
 *  3) navega entre secciones; dentro de una sección con varios
 *     módulos muestra un SELECTOR de sub-vistas (pills);
 *  4) inyecta en la topbar el nombre del local y los iconos SVG.
 *
 * SECCIONES (4 tabs, bar limpio en gama baja — DEC-002):
 *   Vender · Productos · Reposición · Control
 * Cada sección agrupa 1+ módulos. Un módulo SÓLO se monta cuando su
 * sección está activa y fue elegido en el selector.
 *
 * Patrón de montaje: activar() retorna HTML SÍNCRONO (la vista se
 * inyecta en #app). Los datos async se cargan DESPUÉS vía el hook
 * opcional 'despuesMontar()', evitando el bug de "getElementById
 * sobre HTML no montado".
 * ============================================================ */
(function (global) {
  'use strict';

  var app, tabs, topLbl, ajustes, logo;

  // La sección activa: { id, icono, indiceDelModuloActivo }
  var seccionActual = null;

  // Configuración de SECCIONES (agrupación lógica de módulos registrados).
  // 'moduloDefecto' indica cuál se muestra al entrar a la sección.
  //
  // REDISEÑO v1 (2026-12-04, aprobado por el Dueño tras prototipo):
  //   De 5 tabs a 3. El Dueño detectó que "Vender" y "Ventas" eran la MISMA
  //   cosa para un almacenero (uno cobra, el otro mira lo cobrado) y que
  //   "Control" mezclaba dinero, reportes y credenciales del servidor.
  //   La barra inferior medía 480px exactos con 5 tabs (sin holgura), así
  //   que quitar dos tabs además da aire: cada tab pasa a 160px.
  //
  //   VENDER     → cobrar (sin cambios)
  //   INVENTARIO → todo lo que toca mercadería, INCLUIDA la compra
  //   NEGOCIO    → dinero + reportes + configuración
  //
  //   IMPORTANTE: los ids de módulo NO cambiaron; solo cambia su sección
  //   contenedora. Los 3 módulos que navegaban a 'secc-reposicion'
  //   (avisos, carga, solicitar) fueron reapuntados a 'secc-inventario'.
  var SECCIONES = [
    { id: 'secc-vender',     titulo: 'Vender',     icono: 'tab_vender',
      modulos: ['mod_ventas'] },
    { id: 'secc-inventario', titulo: 'Inventario', icono: 'tab_inventario',
      modulos: ['mod_avisos', 'mod_catalogo', 'mod_carga', 'mod_precios',
                'mod_editar', 'mod_categorias', 'mod_mermas',
                'mod_solicitar', 'mod_reposicion', 'mod_logistica'] },
    { id: 'secc-negocio',    titulo: 'Negocio',    icono: 'tab_negocio',
      modulos: ['mod_contable', 'mod_ventas_hist',
                // DEC-FS-14/16 (2026-12-04): módulos 4 y 5. Van ACÁ y no en
                // Inventario porque son dinero: lo que te deben (fiados) y lo
                // que debes (facturas del proveedor). Un módulo que está en
                // SECCIONES pero no tiene módulo registrado se filtra solo en
                // `conjunto` (estado !== 'vivo'), así que declararlos antes de
                // escribir las pantallas NO deja botones muertos.
                'mod_fiados', 'mod_porpagar', 'mod_proveedores',
                // DEC-FS-19 (2026-12-04): el IVA del mes (F29). Módulo nuevo
                // que se filtra solo hasta que exista su pantalla.
                'mod_impuestos', 'mod_patrimonio',
                'mod_analisis',
                // DEC-FS-21 (2026-12-04, bloque D): los 4 estados financieros.
                // Es SOLO LECTURA: no escribe ninguna colección.
                'mod_estados',
                'mod_abc', 'mod_prediccion', 'mod_respaldo', 'mod_datos'] }
  ];

  /** inyecta un icono SVG del core en un contenedor */
  function pintarIcono(el2, nombre) {
    if (!el2 || !global.FlujoStock.core.icons[nombre]) return;
    el2.innerHTML = global.FlujoStock.core.icons[nombre];
  }

  /** devuelve el objeto módulo registrado por id (o null) */
  function moduloPorId(id) {
    return global.FlujoStock.modulos.find(function (m) { return m.id === id; }) || null;
  }

  /** construye los tabs inferiores a partir de las SECCIONES (1 botón por sección) */
  function construirTabs() {
    tabs.innerHTML = '';
    SECCIONES.forEach(function (secc) {
      var btn = document.createElement('button');
      btn.dataset.seccion = secc.id;
      var icono = (secc.icono && global.FlujoStock.core.icons[secc.icono])
        ? global.FlujoStock.core.icons[secc.icono]
        : global.FlujoStock.core.icons.tachado;
      var ic = document.createElement('span');
      ic.className = 'ic';
      ic.innerHTML = icono;
      var lbl = document.createTextNode(secc.titulo);
      btn.appendChild(ic);
      btn.appendChild(lbl);
      btn.addEventListener('click', function () { navegar(secc.id); });
      tabs.appendChild(btn);
    });
  }

  /** oculta/muestra la barra de navegación inferior (bloqueada hasta autenticar) */
  function ocultarTabs(oculto) {
    if (!tabs) return;
    tabs.style.display = oculto ? 'none' : '';
  }

  /**
   * Subtítulo y agrupación de cada módulo para las CARDS de navegación
   * (REDISEÑO v1, 2026-12-04). El módulo solo declara `titulo` e `icono`,
   * así que el texto de apoyo vive acá, en un solo lugar y a la vista.
   *
   * `sub`  = qué hace el módulo, en lenguaje de almacén (no técnico).
   * `grupo`= encabezado bajo el que se agrupa la card ('' = sin grupo).
   * `cls`  = variante visual ('dinero' | 'config' | 'nuevo' | '').
   *
   * Si un módulo no aparece acá, la card se pinta igual con su título y
   * sin subtítulo: nunca se rompe por un módulo nuevo.
   */
  var CARDS = {
    // ---- Inventario (ORDEN = orden en que se pintan las cards) ----
    // El orden del objeto ES el orden de la pantalla. Se agrupan por
    // encabezado; si un grupo aparece dos veces, la pantalla se ve mal.
    mod_avisos:     { sub: 'Qué se te va a acabar',                    grupo: 'Revisar',  icono: 'alerta' },
    mod_catalogo:   { sub: 'Todos tus productos y su estado',          grupo: 'Revisar',  icono: 'catalogo' },
    mod_mermas:     { sub: 'Roturas, vencidos y pérdidas',             grupo: 'Revisar',  icono: 'mermas' },
    mod_carga:      { sub: 'Agregar productos nuevos',                 grupo: 'Mercadería', icono: 'carga', cls: 'nuevo', badge: 'nuevo' },
    mod_precios:    { sub: 'Precio de venta y costo',                  grupo: 'Mercadería', icono: 'precios' },
    mod_editar:     { sub: 'Corregir nombre, unidad o categoría',      grupo: 'Mercadería', icono: 'editar' },
    mod_categorias: { sub: 'Panadería, bebidas, lácteos…',             grupo: 'Mercadería', icono: 'categorias' },
    mod_solicitar:  { sub: 'Armar el pedido al proveedor',             grupo: 'Compras',  icono: 'solicitar' },
    mod_reposicion: { sub: 'Llegó el camión · pones el costo',         grupo: 'Compras',  icono: 'reposicion', cls: 'nuevo', badge: 'nuevo' },

    // ---- Negocio ----
    mod_contable:    { sub: 'Cuánto ganaste de verdad',                grupo: 'Dinero',   icono: 'dinero', cls: 'dinero', badge: 'hoy' },
    mod_ventas_hist: { sub: 'Todo lo que vendiste',                    grupo: 'Dinero',   icono: 'reloj' },
    // DEC-FS-14 (2026-12-04): FIADOS. Va en Dinero, junto a Ganancia, porque
    // es plata: lo que te deben. El Dueño lo pidió como módulo propio y sin
    // card no habría forma de llegar a la pantalla (los módulos se navegan
    // SOLO por las cards de su sección).
    mod_fiados:      { sub: 'Quién te debe y cuánto',                  grupo: 'Dinero',   icono: 'lista', cls: 'nuevo', badge: 'nuevo' },
    // DEC-FS-16: PROVEEDORES QUE COBRAN. Va en Dinero (plata que SALE), no en
    // Compras: la compra ya vive en Inventario › Compras; acá se paga la
    // factura. Separar «pedir» de «pagar» es lo que pidió el Dueño.
    mod_porpagar:    { sub: 'Facturas del proveedor por pagar',        grupo: 'Dinero',   icono: 'caja', cls: 'nuevo', badge: 'nuevo' },
    // DEC-FS-19 (2026-12-04): el IVA del mes. Va en Dinero porque es plata
    // que se entera al SII. El Dueño es FORMAL: esto no es informativo.
    mod_impuestos:   { sub: 'IVA que cobraste menos el que pagaste',    grupo: 'Dinero',   icono: 'caja', cls: 'nuevo', badge: 'nuevo' },
    // DEC-FS-20 (2026-12-04): la plata del Dueño. Va en Dinero porque es la
    // pregunta que sigue a la ganancia: «¿y cuánto puedo sacar?».
    mod_patrimonio:  { sub: 'Cuánto puedes sacar y qué sacaste',       grupo: 'Dinero',   icono: 'dinero', cls: 'nuevo', badge: 'nuevo' },
    // DEC-FS-21 (2026-12-04, bloque D): los cuatro estados. Va en Dinero
    // porque es el resumen de todo: qué tienes, qué debes, de dónde salió
    // y qué pasó con lo tuyo. Es la pantalla que cierra el ciclo.
    mod_estados:     { sub: 'Qué tienes, qué debes y qué pasó con lo tuyo', grupo: 'Dinero', icono: 'dinero', cls: 'nuevo', badge: 'nuevo' },
    mod_proveedores: { sub: 'Día de camión y plazo de cada uno',       grupo: 'Dinero',   icono: 'reposicion' },
    mod_abc:         { sub: 'Qué productos te dan la plata',           grupo: 'Reportes', icono: 'rotacion' },
    mod_prediccion:  { sub: 'Lo que se va a agotar',                   grupo: 'Reportes', icono: 'prediccion' },
    mod_respaldo:    { sub: 'Guardar copia de tus datos',              grupo: 'Almacén',  icono: 'respaldo' },
    mod_datos:       { sub: 'Nombre, servidor y conexión',             grupo: 'Almacén',  icono: 'ajustes', cls: 'config' }
  };

  /**
   * Selector de SUB-VISTAS cuando una sección tiene varios módulos vivos.
   *
   * REDISEÑO v1 (2026-12-04): pinta CARDS con icono + título + subtítulo
   * + chevron, agrupadas por encabezado. Es la versión que el Dueño aprobó
   * en el prototipo. Las pills (.subtab) siguen existiendo en el CSS y se
   * usan como respaldo si la sección tiene 2 módulos o menos.
   *
   * @returns {Element|null} el contenedor del selector, o null si la sección
   *   tiene un solo módulo (no hace falta selector).
   */
  /**
   * B0.7 — ¿la sesión tiene permiso para ver este módulo?
   *
   * DECISIÓN DE DISEÑO (fail-open operativo / fail-closed sensible):
   *   - Sólo se restringen los módulos listados en RESTRICCIONES_MODULO.
   *   - Todo módulo no listado se muestra a cualquier rol de empresa.
   *
   * Por qué: en un almacén de barrio trabajan 1 a 3 personas que hacen de
   * todo. Ocultar de más le rompe el turno al trabajador. Se restringe
   * únicamente lo que maneja PLATA, RESULTADOS o ADMINISTRACIÓN.
   *
   * Si un módulo nuevo no está en la lista, se ve: es preferible que sobre
   * a que falte en plena venta.
   */
  var RESTRICCIONES_MODULO = {
    // Resultados y plata del negocio
    mod_contable: 'caja.ver_ganancias',
    mod_ventas_hist: 'caja.ver_ganancias',
    mod_abc: 'caja.ver_ganancias',
    mod_prediccion: 'caja.ver_ganancias',
    mod_estados: 'caja.ver_ganancias',
    mod_patrimonio: 'caja.ver_ganancias',
    mod_analisis: 'caja.ver_ganancias',
    // Tributario: sólo jerarquía (DEC-020)
    mod_impuestos: 'iva.ver',
    // Precios: sólo quien puede editarlos
    mod_precios: 'producto.editar',
    // Administración de la empresa
    mod_porpagar: 'empleado.gestionar',
    mod_proveedores: 'empleado.gestionar',
    mod_respaldo: 'empleado.gestionar'
  };

  /** permisos de la sesión actual, resueltos por el catálogo (B0.6) */
  function permisosDeSesion() {
    var core = global.FlujoStock && global.FlujoStock.core;
    var ses = (core && core.session && core.session.datos) ? core.session.datos() : {};
    var cat = core && core.permisos;
    if (!cat) return null;   // sin catálogo: no se restringe nada
    var roles = [];
    if (Array.isArray(ses.roles) && ses.roles.length) roles = ses.roles.slice();
    if (ses.rol) roles.push(ses.rol);
    if (!roles.length) return [];
    return cat.permisosDe(roles);
  }

  /**
   * ¿La sesión puede ver el módulo `id`?
   * @param {string} id  id del módulo (ej. 'mod_impuestos')
   * @returns {boolean}
   */
  function moduloPermitido(id) {
    var permiso = RESTRICCIONES_MODULO[id];
    if (!permiso) return true;              // fail-open: lo operativo se ve
    var permisos = permisosDeSesion();
    if (permisos === null) return true;     // sin catálogo: no se bloquea
    return permisos.indexOf(permiso) !== -1;
  }

  function pintarSelector(secc, moduloActivoId) {
    // Exclusiones por rol/sesión: módulos de laboratorio del dueño (soloDemo)
    // quedan fuera cuando la sesión NO es una cuenta demo (@demo.cl), para que el
    // almacenero real jamás vea la card "Laboratorio" (Pieza C / mod_labtest).
    function visibleParaSesion(mod) {
      if (!mod) return true;
      // B0.7: permiso del módulo (DEC-015). Va ANTES de las demás reglas
      // porque es la más fuerte: si no hay permiso, no se ve.
      if (!moduloPermitido(mod.id)) return false;
      if (!mod.soloDemo) return true;
      var ses = global.FlujoStock && global.FlujoStock.core &&
        global.FlujoStock.core.session && global.FlujoStock.core.session.datos
        ? global.FlujoStock.core.session.datos() : {};
      var esDemo = global.FlujoStock.core.esCuentaDemo(ses.email);
      return esDemo;
    }
    var conjunto = secc.modulos.filter(function (id) {
      return global.FlujoStock.estado(id) === 'vivo' &&
        visibleParaSesion(moduloPorId(id));
    });
    if (conjunto.length <= 1) return null;   // un solo módulo: sin selector

    var sel = document.createElement('div');
    sel.className = 'cardnav';

    // ORDEN DE GRUPOS: se declara explícitamente porque el orden de
    // `secc.modulos` NO coincide con el orden lógico de las cards (p.ej.
    // mod_mermas vive al final del array pero pertenece al grupo "Revisar",
    // que va primero). Sin esto, "Revisar" se abría, cerraba y volvía a
    // abrirse: dos cabeceras iguales en la misma pantalla.
    var ORDEN_GRUPOS = ['Revisar', 'Mercadería', 'Compras', 'Dinero', 'Reportes', 'Almacén', ''];

    // Agrupa los módulos vivos por su grupo declarado.
    var porGrupo = {};
    conjunto.forEach(function (id) {
      var cfg = CARDS[id] || {};
      var g = cfg.grupo || '';
      if (!porGrupo[g]) porGrupo[g] = [];
      porGrupo[g].push(id);
    });

    // Recorre los grupos en el orden declarado; al final, los que no figuren
    // en la lista (módulo nuevo sin configurar) para no perder ninguno.
    var grupos = ORDEN_GRUPOS.filter(function (g) {
      return porGrupo[g] && porGrupo[g].length;
    });
    Object.keys(porGrupo).forEach(function (g) {
      if (grupos.indexOf(g) === -1) grupos.push(g);
    });

    grupos.forEach(function (grupo) {
      if (grupo) {
        var h = document.createElement('h3');
        h.className = 'sec';
        h.textContent = grupo;
        sel.appendChild(h);
      }

      porGrupo[grupo].forEach(function (id) {
        var mod = moduloPorId(id);
        if (!mod) return;
        var cfg = CARDS[id] || {};

        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'cn' + (cfg.cls ? ' ' + cfg.cls : '') +
          (id === moduloActivoId ? ' on' : '');
        card.dataset.submodulo = id;

        // icono: el del mapa, o el del módulo, o un respaldo. Nunca vacío.
        var nombreIcono = cfg.icono || mod.icono || 'logo';
        var iconos = global.FlujoStock.core.icons;
        var svg = iconos[nombreIcono] || iconos.logo || iconos.tachado || '';

        var badge = cfg.badge
          ? '<span class="badge ' + cfg.badge + '">' +
              (cfg.badge === 'nuevo' ? 'nuevo' : cfg.badge === 'hoy' ? 'hoy' : 'pronto') +
            '</span>'
          : '';

        // El subtítulo va SIEMPRE aparte del título: antes el badge se comía
        // el lugar del subtítulo y la card quedaba sin explicar qué hace.
        card.innerHTML =
          '<span class="ic">' + svg + '</span>' +
          '<span class="tx"><b>' + mod.titulo + badge + '</b>' +
            (cfg.sub ? '<span>' + cfg.sub + '</span>' : '') +
          '</span>' +
          '<span class="go">' + (iconos.chev || '') + '</span>';

        card.addEventListener('click', function () { navegarModuloEnSeccion(secc, id); });
        sel.appendChild(card);
      });
    });
    return sel;
  }

  /**
   * Muestra SOLO la lista de módulos de la sección (menú).
   *
   * DEC-FS-24 (2026-12-04, decisión del Dueño — opción A): «al entrar a una
   * sección veo la LISTA de módulos; toco uno y se abre a pantalla completa».
   *
   * MEDIDO antes de decidir: la ventana útil son 477px. En Negocio las 11
   * cards solas ocupan 855px. Con la lista Y el contenido, 1417px: había que
   * bajar DOS pantallas para ver lo que se acababa de abrir. Por eso el Dueño
   * veía que «no pasaba nada» al tocar una card.
   *
   * Con la lista separada del contenido desaparece el problema de raíz: no
   * hay lista compitiendo por el alto, no hace falta scroll automático, y el
   * módulo arranca en el tope de la pantalla porque es lo único que hay.
   */
  function mostrarMenu(secc) {
    if (!app) return;
    // B0.7: además de 'vivo', el módulo debe estar PERMITIDO para la sesión.
    // Sin esto, un trabajador vería las cards de contabilidad e impuestos en
    // el menú aunque el selector ya las filtre.
    var vivo = secc.modulos.filter(function (id) {
      return global.FlujoStock.estado(id) === 'vivo' && moduloPermitido(id);
    });

    // Si la sección tiene UN solo módulo no es un menú: es la pantalla.
    // Mostrar una lista de un elemento es un toque de más sin elección real.
    if (vivo.length === 1) {
      var unico = moduloPorId(vivo[0]);
      if (unico) { seccionActual = { id: secc.id, moduloActivoId: unico.id }; montarModulo(unico, secc); return; }
    }

    app.innerHTML = '';
    var titulo = document.createElement('h2');
    titulo.className = 'sec';
    titulo.textContent = secc.titulo;
    app.appendChild(titulo);

    var sel = pintarSelector(secc, null);
    if (sel) app.appendChild(sel);

    seccionActual = { id: secc.id, moduloActivoId: null };   // sin módulo abierto
    app.scrollTop = 0;
  }

  /** monta un módulo a PANTALLA COMPLETA (sin la lista de cards encima) */
  function montarModulo(mod, secc) {
    var vivo = global.FlujoStock.estado(mod.id) === 'vivo';
    if (!vivo || typeof mod.activar !== 'function') {
      renderNoDisponible(mod.id);
      return;
    }
    var html, selector = pintarSelector(secc, mod.id);
    try {
      html = mod.activar();
    } catch (e) {
      console.error('[app] módulo "' + mod.id + '" falló al activar:', e);
      renderNoDisponible(mod.id);
      return;
    }

    /*
     * DEC-FS-24 (2026-12-04): el módulo ocupa la pantalla SOLO. La lista de
     * cards ya no se pinta encima — vive en `mostrarMenu()`, que es lo que
     * aparece al entrar a la sección.
     *
     * MEDIDO por qué era imprescindible: la ventana útil son 477px; las 11
     * cards de Negocio ocupan 855px solas. Con la lista Y el contenido
     * (1417px) había que bajar DOS pantallas para ver lo que se acababa de
     * abrir. Esto no se arregla scrolleando: se arregla separando las dos
     * pantallas. Por eso NO hay desplazamiento automático acá.
     */
    app.innerHTML = '';

    // barra de retorno: la única forma de volver al menú (sin ella, el
    // usuario queda encerrado en el módulo hasta tocar el tab de abajo).
    // `barraVolver` devuelve '' cuando la sección tiene un solo módulo: en ese
    // caso no hay menú, así que no se agrega ningún nodo.
    var volverHtml = barraVolver(secc.titulo);
    if (volverHtml) {
      var volver = document.createElement('div');
      volver.innerHTML = volverHtml;
      app.appendChild(volver.firstChild);
    }

    var caja = document.createElement('div');
    caja.innerHTML = html;
    app.appendChild(caja);

    enlazarVolver();

    setTimeout(function () {
      if (typeof mod.despuesMontar === 'function') {
        try { mod.despuesMontar(); } catch (e) { console.error('[app] despuesMontar "' + mod.id + '":', e); }
      }
      // El módulo es lo ÚNICO en #app (la lista quedó en el menú), así que la
      // vista ya está en su lugar: NO se hace ningún desplazamiento automático.
      // (2026-12-04, Dueño: «antes de apretar algo debería salir normal, sin
      // desplazamiento». El scroll automático era el parche de un problema de
      // layout que ahora está resuelto de raíz.)
      app.scrollTop = 0;
    }, 0);
  }

  /** navega a un módulo DENTRO de la sección actual (sub-vista) */
  function navegarModuloEnSeccion(secc, moduloId) {
    if (seccionActual && seccionActual.id === secc.id) {
      // desactivar el módulo saliente
      var ant = moduloPorId(seccionActual.moduloActivoId);
      if (ant && ant.desactivar) { try { ant.desactivar(); } catch (e) {} }
    }
    var mod = moduloPorId(moduloId);
    if (!mod) { renderNoDisponible(moduloId); return; }
    seccionActual = { id: secc.id, moduloActivoId: moduloId };
    montarModulo(mod, secc);
  }

  /**
   * Barra de retorno: aparece ARRIBA del contenido del módulo.
   *
   * POR QUÉ (2026-12-04): al abrir una card, la vista baja al contenido y la
   * lista de cards queda arriba, fuera de la vista. Sin esto, para cambiar de
   * módulo hay que scrollear hacia arriba a mano sin saber que ahí están —
   * el Dueño lo describió como «le falta» al flujo.
   *
   * Muestra de dónde vienes («Dinero») para que el botón signifique algo más
   * que una flecha suelta.
   */
  function barraVolver(nombreSeccion) {
    /*
     * DEC-FS-24: el botón solo tiene sentido si hay un MENÚ al que volver.
     *
     * En una sección con UN solo módulo (Vender) se entra directo y no existe
     * lista: mostrar «Volver a Vender» ahí sería un botón que no lleva a
     * ninguna parte. Se comprueba la sección real en vez de asumirlo.
     */
    var secc = seccionActual
      ? SECCIONES.find(function (s) { return s.id === seccionActual.id; })
      : null;
    var conMenu = false;
    if (secc) {
      var vivos = secc.modulos.filter(function (id) { return global.FlujoStock.estado(id) === 'vivo'; });
      conMenu = vivos.length > 1;   // con 1 solo módulo no hay menú
    }
    if (!conMenu) return '';

    return '<button class="volver-cards" id="volver-cards" type="button">' +
        '<span class="vc-ic">' + (global.FlujoStock.core.icons.volver || '') + '</span>' +
        '<span>Volver a ' + (nombreSeccion || 'la lista') + '</span>' +
      '</button>';
  }

  /**
   * Engancha el botón «Volver a la lista».
   *
   * QUÉ HACE EXACTAMENTE: desplaza la vista hacia ARRIBA hasta la lista de
   * cards, sin desmontar el módulo. NO navega a otra pantalla a propósito: si
   * saliera y volviera, el módulo se remontaría y se perdería lo que el Dueño
   * estaba mirando (un filtro, un período elegido).
   */
  function enlazarVolver() {
    var b = document.getElementById('volver-cards');
    if (!b) return;
    b.addEventListener('click', function () {
      /*
       * DEC-FS-24: «Volver» REABRE EL MENÚ, no solo desplaza la vista.
       *
       * Antes esto solo hacía scroll hacia arriba, porque la lista seguía
       * pintada en la misma página. Ahora el módulo ocupa la pantalla completa
       * y el menú es otra vista: volver significa MOSTRAR EL MENÚ otra vez.
       *
       * Se reconstruye desde `SECCIONES` (la fuente) y no desde el DOM a
       * propósito: si el módulo saliente dejó nodos o estilos, se descartan.
       */
      var secc = seccionActual
        ? SECCIONES.find(function (s) { return s.id === seccionActual.id; })
        : null;
      if (!secc) { app.scrollTop = 0; return; }

      // desactivar el módulo que se está cerrando, igual que al navegar
      var ant = moduloPorId(seccionActual.moduloActivoId);
      if (ant && ant.desactivar) { try { ant.desactivar(); } catch (e) {} }

      mostrarMenu(secc);
    });
  }

  /**
   * Navega a una sección por id.
   */
  function navegar(seccId) {
    var secc = SECCIONES.find(function (s) { return s.id === seccId; });
    if (!secc) return;

    // desactivar el módulo de la sección anterior (si estaba montado)
    if (seccionActual) {
      var ant = moduloPorId(seccionActual.moduloActivoId);
      if (ant && ant.desactivar) { try { ant.desactivar(); } catch (e) {} }
    }

    // marcar tab activo
    Array.prototype.forEach.call(tabs.children, function (btn) {
      btn.classList.toggle('on', btn.dataset.seccion === seccId);
    });

    /*
     * DEC-FS-24 (opción A del Dueño): al entrar a una sección se muestra la
     * LISTA de módulos, no un módulo elegido por la app. Antes se montaba el
     * primero de la lista (Ganancia en Negocio) y con 11 módulos eso obligaba
     * a un toque de más cada vez que el Dueño quería otra cosa.
     */
    mostrarMenu(secc);
  }

  /** vista de degradación elegante (R5) */
  function renderNoDisponible(id) {
    var mod = moduloPorId(id);
    app.innerHTML =
      '<div class="mod-no">' +
        '<span class="big">' + global.FlujoStock.core.icons.tachado + '</span>' +
        '<b>' + (mod ? mod.titulo : 'Módulo') + '</b>' +
        '<span>Este módulo no está disponible por un problema interno.<br>' +
        'El resto de la aplicación sigue funcionando normalmente.</span>' +
      '</div>';
  }

  /** arranque total */
  function iniciar() {
    app = document.getElementById('app');
    tabs = document.getElementById('tabs');
    topLbl = document.getElementById('top-lbl');
    ajustes = document.getElementById('btn-ajustes');
    logo = document.getElementById('logo');

    // iconos SVG en la topbar (sin emojis — DEC-006)
    pintarIcono(logo, 'logo');
    pintarIcono(ajustes, 'carga'); // ajustes pendientes de módulo; icono provisional

    global.FlujoStock.boot().then(function (resumen) {
      if (resumen.danados && resumen.danados.length) {
        console.warn('[app] módulos degradados:', resumen.danados.join(', '));
      }
      construirTabs();
      ocultarTabs(true);            // los tabs no operan hasta autenticar

      // ── GATE DE SESIÓN POR TENANT (DEC-032): login obligatorio ──
      // La app abre exige conectarse con una cuenta de empresa/cajero válida.
      // Tras autenticar una vez, la sesión queda guardada (offline-first se
      // mantiene: el almacenero opera local y la cola sincroniza al volver red).
      return global.FlujoStock.core.session.cargar().then(function (sesion) {
        var haySesionValida = global.FlujoStock.esSesionEmpresaValida(sesion);
        if (haySesionValida) {
          topLbl.textContent = sesion.nombreEmpresa || sesion.nombreLocal || 'Mi Almacén';
          ocultarTabs(false);
          if (SECCIONES.length) navegar(SECCIONES[0].id);
          // Descarga el catálogo del TENANT desde el servidor (fuente de verdad):
          // al entrar con empresa conectada, la app trae los productos reales del
          // backend y reemplaza lo local. Se dispara en paralelo (no bloquea la
          // navegación) y al terminar refresca la vista para mostrar lo bajado.
          bajarCatalogoYRefrescar();
          return;
        }
        // sin sesión válida → pantalla de login (no se navega)
        global.FlujoStock._despuesLogin = function (r) {
          topLbl.textContent = (r && r.nombreEmpresa) || sesion.nombreEmpresa || 'Mi Almacén';
          ocultarTabs(false);
          if (SECCIONES.length) navegar(SECCIONES[0].id);
          bajarCatalogoYRefrescar();
        };
        global.FlujoStock.menuLogin({});
      });
    }).catch(function (err) {
      console.error('[app] error de arranque:', err);
      app.innerHTML =
        '<div class="mod-no"><span class="big">' + global.FlujoStock.core.icons.tachado + '</span>' +
        '<b>No se pudo iniciar</b>' +
        '<span>Hubo un problema al iniciar la aplicación.</span></div>';
    });
  }

  /**
   * Baja el catálogo del TENANT desde el servidor y refresca la vista actual.
   * Se invoca al entrar con sesión de empresa operativa (gate) y tras un login
   * nuevo. Es tolerante: si la descarga no aplica (sin servidor / sin sesión /
   * error de red) no rompe el arranque — la app sigue con lo local.
   */
  function bajarCatalogoYRefrescar() {
    var ds = global.FlujoStock.core &&
      global.FlujoStock.core.descargarCatalogoServidor;
    if (typeof ds !== 'function') return;
    ds().then(function (res) {
      // si se bajaron productos reales, re-renderiza la sección que el usuario
      // está viendo para que se muestren (el módulo lee el store ya repoblado).
      if (res && res.descargados > 0 && seccionActual && seccionActual.id) {
        navegar(seccionActual.id);
      } else if (res && res.descargados > 0) {
        if (SECCIONES.length) navegar(SECCIONES[0].id);
      }
      console.log('[app] catálogo bajado:', res);
    }).catch(function (e) {
      console.warn('[app] no se pudo bajar el catálogo (no bloquea):', e);
    });
  }

  document.addEventListener('DOMContentLoaded', iniciar);

  // API pública de navegación (DEC-023): un módulo puede pedir ir a otra
  // sección (p.ej. mod_carga → Reposición tras confirmar el lote).
  // El closure navegar() vive aquí; lo exponemos por necesidad real.
  global.FlujoStock.navegar = navegar;

  // Navega a un MÓDULO específico dentro de su sección (DEC-023). El shell ya
  // tiene navegarModuloEnSeccion(secc, moduloId) interno; lo exponemos para que
  // Carga aterrice directo en la pantalla "Reposición" (confirmar llegada), no
  // en "Solicitar" que es la que abre por defecto en esa sección.
  global.FlujoStock.navegarModulo = function (seccId, moduloId) {
    var secc = SECCIONES.find(function (s) { return s.id === seccId; });
    if (!secc) return;
    // marca el tab de la sección como activo y mueve a ese submódulo
    if (tabs) {
      Array.prototype.forEach.call(tabs.children, function (btn) {
        btn.classList.toggle('on', btn.dataset.seccion === seccId);
      });
    }
    navegarModuloEnSeccion(secc, moduloId);
  };
})(window);

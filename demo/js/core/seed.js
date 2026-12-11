/* ============================================================
 * CORE / seed.js
 * Datos de la DEMO (no es infraestructura de negocio).
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: sembrar una DEMO REALISTA en la primera visita
 * para que el dueño vea Vender / Mis datos / Rotación (ABC)
 * funcionando sin fricción y con datos creíbles de un almacén
 * chileno de barrio.
 *
 * AMPLIACIÓN (DEC-028, 2026-09-03): hoy el catálogo de demo son 30
 * productos reales distribuidos en 8 categorías (abarrotes, lácteos,
 * bebidas, etc.) con proveedores reales y precios/costos/stock
 * verificables, MÁS un pequeño HISTÓRICO DE VENTAS (simulado) por
 * producto. Esto alimenta a `mod_abc` (que recalcula por Pareto sobre
 * las ventas) para que en Vender / Rotación se vea el ABC YA REPARTIDO
 * (varios "Alto", otros "Medio", la cola "Bajo") sin que el dueño
 * tenga que vender 60 veces a mano. Es una DEMO descartable.
 *
 * REGLAS (críticas para no corromper datos reales):
 *  - `aplicar()` es IDEMPOTENTE y NO destructivo: siembra SOLO si el
 *    catálogo (producto) está VACÍO. Si ya hay datos reales, no toca
 *    nada.
 *  - Las ventas simuladas NO se encolan en `op_pendiente` (nunca
 *    llegarán al PG real). Son movimiento LOCAL de demo, para que el
 *    ABC se pinte repartido; el botón "Descartar datos de demo"
 *    (Mis datos) los borra todos (limpiar()).
 *  - `limpiar()` descarta la demo: borra producto, stock, venta,
 *    merma, op_pendiente y pedido_sugerido (restaura seco).
 *
 * API pública (window.FlujoStock.core.seed):
 *   aplicar() → Promise<{sembrado: boolean, productos: number,
 *                         ventas: number}>
 *   limpiar() → Promise<{borrado: boolean}>
 *   activo()  → Promise<boolean>
 * ============================================================ */
(function (global) {
  'use strict';

  // Productos de la demo. Cada entrada:
  //   nombre, categoria, unidad, precio (CLP), costo (CLP), stock, proveedor,
  //   unidadesSemana: CUÁNTAS UNIDADES SE VENDEN POR SEMANA en el almacén demo.
  //
  // ⚠ [2026-10-08] EL DATASET SE REESCRIBIÓ CON VENTAS REALISTAS.
  // ANTES: cada producto traía `venta` (MONTO $ del período) y el histórico se
  // derivaba dividiéndolo en 1-3 operaciones. Consecuencia medida: el reparto
  // producía operaciones como **92 bebidas de una vez** o **285 panes en una
  // sola venta** — es decir un almacén vendiendo «460 bebidas en un día», que
  // NO EXISTE. Eso hacía que TODO pareciera de rotación alta/muy alta y volvía
  // inútil cualquier umbral: el dueño lo reportó mirando la pantalla («hasta en
  // bajo hay de rotación alta»).
  //
  // AHORA: el dato de entrada es **unidades vendidas por semana** —la unidad en
  // la que el propio dueño habla («¿cuánto vendés por semana?»)— y el sembrador
  // reparte esas unidades en operaciones de TAMAÑO DE MESÓN (1-6 unidades por
  // venta). La cifra por semana que se ve en pantalla sale de esas ventas, así
  // que **coincide con la declarada acá**: si dice 24/semana, la app calcula 24.
  //
  // El reparto está pensado para que se vean los CUATRO sectores y los tres ABC:
  //   - Pan Amasado  .... 24/sem  → rotación alta      (y ABC «Alto»: es el que más deja)
  //   - Bebida 1.5L  .... 14/sem  → rotación alta
  //   - Arroz 1kg .......  5/sem  → rotación corriente
  //   - Papel higiénico .  2/sem  → rotación baja
  //   - Vino reserva ....  0.5/sem→ rotación muy baja  (el que no conviene recomprar)
  //   - Queso mantecoso .  4 kg/sem → granel: corriente (unidad distinta, mismos tramos)
  // ⚠ Los valores son de la DEMO, no un dato de negocio: los definitivos los
  // aporta el Dueño y viven en los umbrales de `core/rotacion.js` (TRAMOS).
  // El stock de cada producto es COHERENTE con lo que vende (~2,5 semanas de
  // venta). ⚠ El dataset anterior tenía stock y venta desacoplados (120 panes
  // vendiendo 24/semana; 9 vinos vendiendo 0,5/semana = 18 semanas de stock),
  // y eso hacía que el semáforo de cobertura y la ficha mostraran cifras
  // absurdas. Un test (`seed-demo-realista`) exige esa coherencia.
  var PRODUCTOS = [
    { nombre: 'Pan Amasado',          categoria: 'Panadería',  unidad: 'unidad',    precio: 400,  costo: 210,  stock: 60, proveedor: 'Panadería La Esquina', unidadesSemana: 24 },
    { nombre: 'Bebida gaseosa 1.5L',  categoria: 'Bebidas',    unidad: 'unidad',    precio: 1490, costo: 1120, stock: 35, proveedor: 'CCU',                  unidadesSemana: 14 },
    { nombre: 'Arroz grado 2 (1kg)',  categoria: 'Abarrotes',  unidad: 'unidad',    precio: 1290, costo: 960,  stock: 13, proveedor: 'Tucapel',              unidadesSemana: 5  },
    { nombre: 'Papel higiénico (4 u)',categoria: 'Limpieza',   unidad: 'unidad',    precio: 1990, costo: 1580, stock: 5,  proveedor: 'Elite',                unidadesSemana: 2  },
    { nombre: 'Vino reserva 750cc',   categoria: 'Bebidas',    unidad: 'unidad',    precio: 4990, costo: 3600, stock: 2,  proveedor: 'CCU',                  unidadesSemana: 0.5 },
    { nombre: 'Queso mantecoso',      categoria: 'Lácteos',    unidad: 'granel_kg', precio: 7990, costo: 5900, stock: 10, proveedor: "Watt's",               unidadesSemana: 4  }
  ];

  /**
   * VERSIÓN DEL DATASET DE DEMO — [DEC-FS-DEMO-01, 2026-10-09].
   *
   * POR QUÉ EXISTE: el navegador del Dueño guarda la demo VIEJA (sembrada con un
   * dataset anterior). Como `aplicar()` solo sembraba con el catálogo VACÍO, al
   * actualizar el código seguía viendo la demo vieja hasta hacer a mano
   * «Mis datos → Descartar datos de demo». Con esta versión, si el dataset cambió,
   * la demo local se RE-SIEMBRA sola (solo en modo demo; jamás en un almacén real).
   *
   * ⚠ SUBIR ESTA VERSIÓN cada vez que cambie PRODUCTOS o el reparto de ventas,
   * para que la demo de los dispositivos ya sembrados se ponga al día.
   *  - v1: dataset inicial con `venta` en $ (obsoleto, ventas imposibles).
   *  - v2: (2026-10-08, DEC-ROT-18) dataset con `unidadesSemana` y ventas de mesón.
   */
  var DEMO_VERSION = 2;


  /** genera el id estable del producto a partir de su nombre (demo) */
  function idDemo(nombre) {
    return 'demo-' + nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  }

  /** categorías únicas del dataset demo (DEC-029: la lista maestra las siembra) */
  function nombresCategoriasDemo() {
    var set = {};
    PRODUCTOS.forEach(function (p) { if (p.categoria) set[p.categoria] = true; });
    return Object.keys(set);
  }

  /** siembra producto+stock por cada ítem del dataset, asignando categoria_id */
  function sembrarProductos(store) {
    var ns = (global.FlujoStock = global.FlujoStock || {});
    var cats = ns.core.categorias;
    // Asegura las categorías de la demo en cadena (no duplicar por nombre) y
    // construye el mapa nombre→id para referirlo en cada producto.
    return (cats ? Promise.all(nombresCategoriasDemo().map(function (n) {
      return cats.asegurar(n);
    })) : Promise.resolve([])).then(function (catsCreadas) {
      var mapa = {};
      (catsCreadas || []).forEach(function (c) { if (c && c.nombre) mapa[c.nombre] = c.id; });
      var promesas = [];
      PRODUCTOS.forEach(function (p) {
        var pid = idDemo(p.nombre);
        promesas.push(store.set('producto', {
          id: pid,
          nombre: p.nombre,
          categoria: p.categoria,          // texto denormalizado (fuente de agrupación)
          categoria_id: mapa[p.categoria], // referencia a la lista maestra (DEC-029)
          unidad: p.unidad,
          precio: p.precio,
          costo: p.costo,        // costo real (mermas/capital)
          abc: null,             // lo define mod_abc al recalcular (Pareto)
          proveedorId: p.proveedor,
          _semilla: true         // trazabilidad de la demo
        }));
        promesas.push(store.set('stock', { id: pid, productoId: pid, qty: p.stock }));
      });
      return Promise.all(promesas);
    });
  }

  /**
   * Siembra un HISTÓRICO DE VENTAS simulado a partir de `unidadesSemana` de
   * cada producto (cuántas unidades vende EL ALMACÉN en una semana).
   *
   * ⚠ [2026-10-08] SE REESCRIBIÓ: ANTES derivaba `venta` (un MONTO en $ del
   * período) y lo partía en 1-3 operaciones, lo que producía ventas como
   * «92 bebidas de una vez» o «285 panes en una sola venta» — un almacén
   * vendiendo 460 bebidas en un día, que no existe. Efecto medido: TODO salía
   * de rotación alta y cualquier umbral quedaba inútil (reporte del dueño:
   * «hasta en bajo hay de rotación alta»).
   *
   * AHORA:
   *  1. El objetivo son **unidades por semana** (ventana de 14 días → 2 semanas).
   *  2. Se reparten en operaciones de **tamaño de mesón**: 1 a 4 unidades por
   *     venta (para granel, el equivalente en kg de una venta de 1 a 2 kg).
   *     Se usan `MAX_POR_OPERACION` y, cuando el producto vende mucho, se
   *     aumentan las OPERACIONES (más clientes), no el tamaño de cada una.
   *  3. La unidad se guarda con la precisión real del negocio: granel en kg con
   *     **3 decimales** (igual que la venta de verdad, `mod_ventas`) y unidad
   *     entera. Un granel con decimales redondos (0,5 kg) NO es una venta real
   *     de balanza y deformaba cualquier promedio.
   *  4. El divisor de días se usa **14** (la ventana completa), como un local
   *     con historial: si se sembraran los 14 días con la misma densidad pero
   *     el motor dividiera por los días desde la primera venta, la cifra por
   *     semana del producto menos vendido saldría inflada (con 1 venta cada 5
   *     días el divisor caería a ~6). Con densidad uniforme en toda la ventana
   *     el cálculo coincide con lo declarado, y **lo declarado se ve en pantalla**.
   *
   * Así la cifra por semana que muestra la app **coincide** con el valor
   * declarado del dataset: si dice 24/semana, la pantalla debe decir 24.
   *
   * MOVIMIENTO LOCAL de demo: NO se encola en op_pendiente (nunca llega al PG
   * real). Determinista, sin azar (DEC-028).
   *
   * @returns {Promise<number>} cantidad de ventas sembradas.
   */
  function sembrarVentas(store, tokens) {
    var ventas = [];
    var tsBase = tokens.ahora();
    var DIA_SEG = 86400;
    // R1b (fix 2026-09-19): el histórico se reparte en DÍAS REALES, no en horas
    // del mismo día — si no, el motor que divide por días observados veía un
    // negocio de «0 días» y la velocidad de la demo salía ~14x menor; las
    // alertas de agotamiento NUNCA disparaban en la demo.
    var DIAS_DEMO = 14;               // ventana completa del motor de velocidad
    var MAX_POR_OPERACION = 4;        // tope de unidades en UNA venta de mesón
    var nSeq = 0;                     // contador global: ids únicos y deterministas
    var contadorDia = 0;              // reparte las operaciones entre los días

    PRODUCTOS.forEach(function (p) {
      var porSemana = Number(p.unidadesSemana) || 0;
      if (porSemana <= 0) return;
      var pid = idDemo(p.nombre);
      var esGranel = (p.unidad === 'granel_kg');

      // objetivo de unidades en la ventana (14 días ≈ 2 semanas)
      var objetivo = porSemana * (DIAS_DEMO / 7);
      if (esGranel) objetivo = Math.round(objetivo * 1000) / 1000;   // kg con 3 decimales

      // ---- construcción de las operaciones ----
      var operaciones = [];
      var restante = objetivo;
      while (restante > 0.0001) {
        // tamaño de la operación: 1..MAX_POR_OPERACION, variando de forma
        // determinista (sin azar) para no sembrar copias exactas.
        var tam = ((operaciones.length % MAX_POR_OPERACION) + 1);
        if (esGranel) tam = Math.round((tam * 0.4) * 1000) / 1000;     // 0,4..1,6 kg
        if (tam > restante) tam = restante;
        if (!esGranel) tam = Math.max(1, Math.round(tam));
        tam = esGranel ? (Math.round(tam * 1000) / 1000) : Math.round(tam);
        operaciones.push(tam);
        restante = Math.round((restante - tam) * 1000) / 1000;
        // guarda contra bucle infinito si el paso quedara en 0
        if (tam <= 0) break;
      }

      operaciones.forEach(function (qty, i) {
        var diaAtras = (contadorDia % DIAS_DEMO) + 1;      // 1..14 días atrás
        contadorDia++;
        // Hora del día: mesón de barrio (8:00 a 19:00), determinista.
        // ⚠ [2026-10-08] El desplazamiento se hace DENTRO del día y NUNCA hacia
        // atrás de la ventana: la primera versión calculaba
        // `tsBase - diaAtras*DIA - (24-hora)*3600` y con `diaAtras = 14` la venta
        // retrocedía 352 h desde un instante arbitrario del día → caía FUERA de
        // la ventana de 14 días del motor, que la DESCARTABA en silencio. Efecto
        // medido: la demo declaraba 14 unidades/semana y la pantalla calculaba
        // 12 — es decir, la demo mentía sobre sus propios datos y el umbral se
        // probaba contra una cifra que no era. Ahora se ubica el inicio del día
        // `diaAtras` y se le SUMA la hora (siempre hacia adelante), así toda
        // venta queda dentro de la ventana.
        var hora = 8 + ((i * 5) + (diaAtras % 7)) % 12;    // 8..19 h
        var inicioDelDia = tsBase - diaAtras * DIA_SEG;    // mismo reloj que tsBase
        var ts = inicioDelDia + hora * 3600;
        var monto = Math.round(qty * p.precio);
        ventas.push({
          id: 'demo-v-' + pid + '-' + (++nSeq) + '-' + (tsBase % 100000),
          productoId: pid,
          motivo: null,
          qty: qty,                 // ⚠ el campo REAL de cantidad es `qty`, no `cantidad`
          monto: monto,
          ts: ts
        });
      });
    });
    // guarda en cadena (el store acepta sets concurrentes de DISTINTOS ids)
    var all = ventas.map(function (v) { return store.set('venta', v); });
    return Promise.all(all).then(function () { return ventas.length; });
  }

  /** aplicar(): siembra productos + stock + ventas simuladas SOLO en catálogo vacío
   *  (o re-siembra si es DEMO y cambió de versión — DEC-FS-DEMO-01).
   *  NO siembra demo si hay una sesión de empresa/backend ya conectada (DEC-032):
   *  en el modelo multiempresa el catálogo lo carga el almacenero (Carga) y se
   *  sincroniza como 'producto'; la demo es solo para probar sin backend y, al
   *  sembrarse con un server conectado, sus productos 'demo-*' nunca se suben y
   *  cualquier reposición/venta de ellos daría FK falla en el PG (500).
   *  @param {object} [opciones] { forzar:boolean }
   *    forzar=true: re-siembra la demo aunque la versión coincida (lo usa el botón
   *    «Probar una demo» para dejar la demo limpia en cada clic). */
  function aplicar(opciones) {
    var forzar = !!(opciones && opciones.forzar);
    var store = global.FlujoStock.core.store;
    var tokens = global.FlujoStock.core.tokens;
    // Carga la sesión desde el store (con cargar(), no datos(): en boot la sesión
    // aún no se inicializó y datos() devolvería defaults sin el token guardado).
    // Si no hay módulo session cargado (p.ej. en tests de seed aislados), seguir
    // la conducta histórica (sembrar demo en catálogo vacío).
    var haySession = !!(global.FlujoStock && global.FlujoStock.core &&
      global.FlujoStock.core.session && typeof global.FlujoStock.core.session.cargar === 'function');
    var cargaSesion = haySession ? global.FlujoStock.core.session.cargar() : Promise.resolve(null);
    return cargaSesion.then(function (sesion) {
        // NO sembrar la demo si este dispositivo opera contra un backend real.
        // Dos señales (cualquiera basta):
        //  (a) hay una sesión de empresa ACTIVA (token+empresa), o
        //  (b) en algún momento se conectó a un backend (`modoServidor` persistente,
        //      que NO se borra en logout vía salirCuenta). En modo servidor el
        //      catálogo lo trae/sincroniza el almacenero real; sembrar demo deja
        //      productos 'demo-*' SOLO-locales que, al reposicionarlos/vencerlos,
        //      dan FK 500 en el PG porque el backend no los conoce (bug histórico
        //      del dueño). La demo queda disponible solo en arranque 100% local.
        // B0.6: usar el catálogo de roles (tolera alias y N roles) en vez de
        // comparar contra nombres fijos, que se rompían al renombrarlos.
        var esOperativa = !!(sesion && sesion.apiToken && sesion.empresaId &&
          sesion.rol && global.FlujoStock && global.FlujoStock.core &&
          typeof global.FlujoStock.core.esRolOperativo === 'function'
            ? global.FlujoStock.core.esRolOperativo(sesion)
            : (sesion && sesion.rol && sesion.rol !== 'demo' && sesion.rol !== 'superadmin'));
        var activo = esOperativa;
        var violaModo = sesion && sesion.modoServidor === true;
        // MODO DEMO LOCAL (DEC-FS-DEMO-01): rol='demo' + empresaId='demo-local'.
        var esDemo = !!(sesion && sesion.rol === 'demo' && sesion.empresaId === 'demo-local');
        if (activo || violaModo) {
          return { sembrado: false, motivo: activo ? 'tenant-conectado' : 'modo-servidor' };
        }
        return store.all('producto').then(function (existentes) {
          var versionGuardada = (sesion && sesion.demoVersion) || 0;

          // RE-SIEMBRA POR VERSIÓN (solo demo): si la demo local cambió de versión,
          // borrar y sembrar de nuevo, para que un dispositivo con demo vieja se
          // ponga al día sin «Descartar datos» a mano. Nunca aplica a un almacén real.
          if (esDemo && existentes.length > 0 && (forzar || versionGuardada !== DEMO_VERSION)) {
            return limpiar().then(function () {
              return sembrarProductos(store)
                .then(function () { return sembrarVentas(store, tokens); })
                .then(function (nVentas) {
                  return marcarVersion(sesion, DEMO_VERSION).then(function () {
                    return { sembrado: true, motivo: 'resembrado',
                             productos: PRODUCTOS.length, ventas: nVentas,
                             version: DEMO_VERSION };
                  });
                });
            });
          }

          // catálogo con datos y no aplica re-siembra: no tocar
          if (existentes.length > 0) {
            return { sembrado: false, productos: existentes.length };
          }

          // catálogo vacío: sembrar (y en modo demo, dejar la versión marcada)
          return sembrarProductos(store)
            .then(function () { return sembrarVentas(store, tokens); })
            .then(function (nVentas) {
              var fin = function () {
                return { sembrado: true, productos: PRODUCTOS.length, ventas: nVentas,
                         version: DEMO_VERSION };
              };
              return esDemo ? marcarVersion(sesion, DEMO_VERSION).then(fin) : fin();
            });
        });
      });
  }

  /** persiste la versión de demo sembrada en la sesión (solo tiene sentido en demo) */
  function marcarVersion(sesion, version) {
    var s = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.session;
    if (!s || typeof s.guardar !== 'function') return Promise.resolve();
    return s.guardar({ demoVersion: version }).catch(function () { /* no bloquea */ });
  }

  /** descarta la demo: borra producto, stock, venta, merma, cola sync, pedidos */
  function limpiar() {
    var store = global.FlujoStock.core.store;
    var colecciones = ['producto', 'stock', 'venta', 'merma', 'op_pendiente', 'pedido_sugerido', 'categoria'];
    var promesas = [];
    colecciones.forEach(function (c) {
      promesas.push(store.all(c).then(function (filas) {
        return Promise.all(filas.map(function (f) { return store.del(c, f.id); }));
      }));
    });
    return Promise.all(promesas).then(function () {
      return { borrado: true, colecciones: colecciones };
    });
  }

  function activo() {
    return global.FlujoStock.core.store.all('producto')
      .then(function (lista) { return lista.length > 0; });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.seed = {
    aplicar: aplicar,
    limpiar: limpiar,
    activo: activo,
    DEMO_VERSION: DEMO_VERSION,
    _productosDemo: PRODUCTOS
  };
})(window);

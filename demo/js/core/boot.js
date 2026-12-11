/* ============================================================
 * CORE / boot.js
 * Arranque de la app con DEGRADACIÓN ELEGANTE (DEC-007, R4/R5).
 *
 * FlujoStock — Arquitectura ULTRA MODULAR
 * Responsabilidad: inicializar el core y cargar los módulos de
 * forma AISLADA: cada módulo se registra y se ejecuta su init()
 * dentro de su propio try/catch. Si un módulo lanza al inicializar,
 * se marca como dañado y se AISLA (no rompe el arranque ni a los
 * demás); su tab muestra "Módulo no disponible" en lugar de
 * derribar la app.
 *
 * API pública (window.FlujoStock):
 *   .registrarModulo(modulo)   → usado por cada mod_*.js al cargarse
 *   .boot()                    → inicia core + módulos; Promise(resumen)
 *   .modulos                   → estado de los módulos (vivos/dañados)
 *   .core                      → { events, store, tokens, sync }
 * ============================================================ */
(function (global) {
  'use strict';

  var registrados = [];   // módulos registrados por los archivos mod_*.js
  var estados = {};       // id -> 'vivo' | 'danado'

  /**
   * Registra un módulo. NO ejecuta init() aquí: boot los arranca
   * todos de forma controlada y aislada.
   * @param {object} mod
   *   - id, titulo, icono (token), entradas[], salidas[]
   *   - init(core), activar() → html, desactivar(), onEvento(e)
   */
  function registrarModulo(mod) {
    if (!mod || !mod.id) {
      console.error('[boot] módulo sin id, ignorado.');
      return;
    }
    // valida contrato mínimo (R3): entradas/salidas deben existir como colecciones
    if (Array.isArray(mod.salidas)) {
      var store = global.FlujoStock.core.store;
      mod.salidas.forEach(function (ent) {
        if (store.colecciones.indexOf(ent) === -1) {
          console.warn('[boot] módulo "' + mod.id + '" declara salida desconocida "' +
            ent + '". Revisar contrato de datos.');
        }
      });
    }
    registrados.push(mod);
    estados[mod.id] = 'registrado';
  }

  /** inicializa el núcleo compartido en el orden correcto de dependencias */
  function initCore() {
    var core = global.FlujoStock.core;
    // 1. storage primero (los demás dependen de él salvo events/tokens)
    return core.store.init()
      .then(function (info) {
        // 2. seed de DEMO: siembra productos de ejemplo SOLO en catálogo vacío.
        //    Aislado en try/catch: un fallo del seed jamás rompe el arranque.
        if (typeof core.seed === 'function') core.seed(); // por si no cargó seed.js
        if (core.seed && typeof core.seed.aplicar === 'function') {
          return core.seed.aplicar().catch(function (e) {
            console.warn('[boot] seed de demo no aplicado (no bloquea):', e);
          });
        }
      })
      .then(function () {
        // 2b. MIGRACIÓN de categorías (DEC-029): los productos existentes que aún
        //     no tienen categoria_id (demo o altas previas) reciben uno por su texto,
        //     conservando el nombre denormalizado. Idempotente y NO bloqueante.
        var cats = core.categorias;
        if (cats && typeof cats.migrarTodos === 'function') {
          cats.migrarTodos().then(function (r) {
            if (r && r.migrados > 0) {
              console.log('[boot] categorías migradas: ' + r.migrados +
                ' producto(s), ' + r.categorias + ' categoría(s) creada(s).');
            }
          }).catch(function (e) {
            console.warn('[boot] migración de categorías no aplicada (no bloquea):', e);
          });
        }
      })
      .then(function () {
        // 3. transporte real + sync (DEC-001 exportar): si hay URL de API
        //    configurada en la sesión, inyectamos el exportar real.
        //    Sin URL, la cola sigue acumulando sin pérdida (como antes).
        var transporte = core.transporte;
        var sync = core.sync;
        if (transporte && sync && typeof sync.config === 'function') {
          var sesion = core.session.datos();
          if (sesion.apiBaseURL) {
            transporte.configurar({ baseURL: sesion.apiBaseURL });
          }
          // una sesión sin token aún puede acumular; el sync no envía hasta
          // que login() guarde el token (transporte._post omite el header)
          sync.config({ exportar: transporte.exportar });
        }
        // 4. sync (lista la cola, escucha conectividad)
        return sync.inicializar();
      })
      .then(function () {
        return { storage: global.FlujoStock.core.store.modoActual() };
      });
  }

  /**
   * REGISTRO DEL SERVICE WORKER (2026-09-30) — fix del defecto "no deja instalar".
   *
   * POR QUÉ EXISTE: `sw.js` se venía versionando desde v51 hasta v68 con TODO el
   * precacheo y el circuito offline (DEC-001, DEC-C7), pero **ningún archivo lo
   * registraba**. El navegador nunca lo descargaba ⇒ Chrome Android NO considera
   * la app instalable (exige un SW con handler `fetch`) ⇒ la opción «Instalar app»
   * NUNCA aparecía. Síntoma reportado por el dueño: «no deja instalar la app».
   *
   * REGLAS DURAS:
   *  - NO registra si el contexto es INSEGURO (`http://<IP-LAN>`): ahí el registro
   *    falla por diseño y ensuciaría la consola. Es la vía de prueba del dueño.
   *  - NO propaga errores: el registro es un MEJORADOR, no un requisito de arranque.
   *    Si falla, la app tiene que seguir funcionando igual.
   *  - `scope` explícito `./` para que el SW cubra la app y NO `admin/` ni rutas
   *    fuera del shell (el panel es otra superficie, con su propia autoridad).
   *
   * @returns {Promise<boolean>} true si quedó registrado/activo.
   */
  function registrarServiceWorker() {
    // El SW exige contexto seguro (HTTPS o localhost). En LAN por http NO aplica.
    if (!('serviceWorker' in navigator)) return Promise.resolve(false);
    if (global.isSecureContext === false) return Promise.resolve(false);

    return navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then(function (reg) {
        // [DEC-FS-10, 2026-10-02] FORZAR LA TOMA DE CONTROL — AHORA DE VERDAD.
        //
        // DEFECTO REAL QUE ESTO CORRIGE (reporte del dueño: «se registra en PC,
        // pero en cel Android app NO»): el código anterior miraba `reg.waiting`
        // UNA sola vez, justo cuando `register()` resuelve. En ese instante el SW
        // nuevo casi nunca está en `waiting` todavía (tarda un momento en
        // instalarse), así que `reg.waiting` era null, el `skipWaiting` NO se
        // enviaba nunca, y el SW nuevo quedaba esperando a que el viejo soltara
        // el control.
        //
        // En PC eso se resuelve solo: el usuario cierra la pestaña y el SW viejo
        // se libera. En la PWA INSTALADA de Android la app NUNCA se cierra del
        // todo, así que el SW viejo no suelta el control y el celular se quedaba
        // en la versión anterior PARA SIEMPRE — sin importar cuántas veces se
        // reabriera ni que se borraran los datos de Chrome (la app instalada
        // tiene su propio almacenamiento, separado del navegador).
        //
        // Se cubren AHORA los tres momentos en que puede hacer falta:
        //   1) ya hay uno esperando (caso viejo, se conserva)
        //   2) el registro está instalando uno nuevo (updatefound → statechange)
        //   3) el SW ya tomó control pero conviene recargar para servir el nuevo
        // Sea cual sea el camino, el objetivo es el mismo: el próximo arranque
        // de la app usa la versión nueva, sin pedirle al Dueño que «borre datos»
        // ni que cierre nada a mano.
        var forzarToma = function (sw) {
          if (sw && sw.state === 'installed' && navigator.serviceWorker.controller) {
            sw.postMessage({ tipo: 'skipWaiting' });
          }
        };

        // 1) uno ya esperando (el caso que existía)
        var pedirSkip = function (w) {
          if (w && typeof w.postMessage === 'function') w.postMessage({ tipo: 'skipWaiting' });
        };
        pedirSkip(reg.waiting);

        // 2) el nuevo SW se está instalando: hay que esperar a que llegue a
        //    'installed'. Este es el camino que FALTABA y el que desbloquea
        //    Android, donde nunca hay un `waiting` en el momento del register.
        if (reg.installing) {
          reg.installing.addEventListener('statechange', function () { forzarToma(this); });
        } else if (reg.waiting) {
          forzarToma(reg.waiting);
        }
        reg.addEventListener('updatefound', function () {
          if (reg.installing) {
            reg.installing.addEventListener('statechange', function () { forzarToma(this); });
          }
        });

        // 3) cuando el SW nuevo tome el control, recargar UNA vez para que la
        //    app quede sirviendo los archivos nuevos (si no, el shell viejo
        //    sigue en pantalla hasta el próximo arranque). El guard evita el
        //    bucle de recargas.
        if (!global.__fsRecargaPorSW) {
          global.__fsRecargaPorSW = false;
        }
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (global.__fsRecargaPorSW) return;
          global.__fsRecargaPorSW = true;
          try { global.location.reload(); } catch (e) {}
        });

        return true;
      })
      .catch(function (err) {
        // Silencioso a propósito: la app funciona sin SW (solo pierde offline).
        console.warn('[boot] Service Worker no registrado:', err && err.message);
        return false;
      });
  }

  /**
   * Arranca la app: core + módulos con aislamiento.
   * @returns {Promise<{modulos:Array, danados:Array, storage}>}
   */
  function boot() {
    var core = global.FlujoStock.core;
    var danados = [];   // ámbito de boot(): visible en init y en la suscripción
    // El SW se registra EN PARALELO y sin bloquear: si tarda o falla, el arranque
    // no se ve afectado (es un mejorador, no un requisito).
    registrarServiceWorker();
    return initCore()
      .then(function (resumenCore) {
        // REGISTRO -> INIT aislado (R4): cada módulo se inicializa en su
        // PROPIA promesa. init() puede ser síncrono o retornar una Promise.
        // Si lanza o rechaza, ese módulo se degrada y los demás siguen.
        var promesasInit = registrados.map(function (mod) {
          return Promise.resolve()
            .then(function () {
              if (typeof mod.init === 'function') return mod.init(core);
            })
            .then(function () {
              estados[mod.id] = 'vivo';
            })
            .catch(function (err) {
              estados[mod.id] = 'danado';
              if (danados.indexOf(mod.id) === -1) danados.push(mod.id);
              console.error('[boot] módulo "' + mod.id + '" falló al inicializar:',
                err, '(aislado, los demás siguen)');
            });
        });
        return Promise.all(promesasInit).then(function () {
          return resumenCore;
        });
      })
      .then(function (resumenCore) {
        // suscribe los módulos vivos al bus (R2) con aislamiento.
        // El módulo recibe un objeto {tema, datos} vía su onEvento(e).
        registrados.forEach(function (mod) {
          if (estados[mod.id] !== 'vivo' || typeof mod.onEvento !== 'function') return;
          try {
            core.events.on('*', function (datos, tema) {
              mod.onEvento({ tema: tema, datos: datos });
            });
          } catch (err) {
            console.error('[boot] no se pudo suscribir módulo "' + mod.id + '":', err);
          }
        });
        return {
          modulos: registrados.map(function (m) { return m.id; }),
          danados: danados,
          storage: resumenCore.storage
        };
      });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.registrarModulo = registrarModulo;
  ns.boot = boot;
  ns.modulos = registrados;
  // API de diagnóstico para la degradación elegante (R5):
  //   estado(id) → 'registrado'|'vivo'|'danado'
  ns.estado = function (id) { return estados[id]; };
  ns._estados = estados;
  // Expuesto para diagnóstico y tests: permite verificar que el registro del SW
  // ocurre (o que se salta en contexto inseguro) sin depender del navegador.
  ns.registrarServiceWorker = registrarServiceWorker;

  // Helper puro: ¿es una cuenta de DEMO/PRUEBA del dueño (@demo.cl)?
  // Sirve para confinar herramientas de laboratorio (Pieza C / Laboratorio) a las
  // cuentas que crea reset-claves-demo; el almacenero real (su cuenta @gmail/…)
  // jamás ve esas superficies. No es una decisión de seguridad (la demo es solo
  // catálogo), es de UX: ocultar al operador real lo que es del probador.
  function esCuentaDemo(email) {
    return typeof email === 'string' &&
      /^[^@]+@demo\.cl$/i.test(email.trim());
  }
  ns.core.esCuentaDemo = esCuentaDemo;
})(window);

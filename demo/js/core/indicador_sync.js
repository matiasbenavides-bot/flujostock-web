/* ============================================================
 * CORE / indicador_sync.js
 * Indicador GLOBAL de estado de sincronización en el shell.
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007) · DEC-001
 * Responsabilidad: hacer VISIBLE y AUTOMÁTICO el respaldo offline
 * que el cajero hoy no percibe mientras opera (el aviso estaba solo
 * dentro de "Mis datos"). Pieza nueva requerida por el dueño:
 *   - CHIP fijo en la barra superior: muestra un punto de color y,
 *     cuando hay operaciones sin subir, un CONTADOR.
 *   - TOAST transitorio: al registrar/encolar con red o pendientes,
 *     avisa "N operaciones por subir" y desaparece solo.
 *   - REFUERZO del auto-reintento: no depende solo del evento
 *     'online' del navegador (a veces no dispara). Reintenta sola
 *     al recuperar el foco, al volver la pestaña a visible y con un
 *     barrido periódico mientras haya pendientes y URL servidora.
 *
 * NO toca los módulos de negocio: se suscribe al bus de eventos y
 * a sync.transporte. Usa esSesionEmpresaValida para mostrar el chip
 * SOLO con sesión de empresa operativa (DEC-032), igual que el gate.
 *
 * API pública (window.FlujoStock.core.indicador):
 *   preparar()   → idempotente: inyecta chip en la topbar + listeners
 *   refrescar()  → re-lee pendientes y repinta el chip (sin toast)
 *   toast(msg, tipo) → muestra un toast transitorio (tipo: 'good'|'med')
 * ============================================================ */
(function (global) {
  'use strict';

  var CHIP_CLASS = 'sync-chip';
  var TOAST_CLASS = 'sync-toast';
  var SI_SESION = null; // null = aún no se evalúa sesión

  // espejo de la última decisión de pintado (sin depender del DOM) para poder
  // testear el estado del chip [HAPPY]/[EDGE] de forma determinista.
  var ultimo = { total: 0, online: true, pendientes: false, visible: false };

  function core() { return global.FlujoStock && global.FlujoStock.core; }
  function nlsx() {
    var c = core();
    return c && c.sync ? c.sync : null;
  }

  /** hay una sesión de empresa/control válida para operar (gate DEC-032) */
  function haySesionOperativa() {
    if (SI_SESION !== null) return SI_SESION;
    var login = global.FlujoStock;
    var c = core();
    if (!login || typeof login.esSesionEmpresaValida !== 'function') {
      SI_SESION = false; return false;
    }
    // se evalúa una vez y se re-valida a cada login (se invalida bajo demanda)
    var ses = (c && c.session) ? c.session.datos() : {};
    SI_SESION = login.esSesionEmpresaValida(ses);
    return SI_SESION;
  }

  /** devuelve (o crea) el elemento chip, anclado a la barra superior a la
   *  derecha (dentro del contenedor .top-rgt, junto al botón de ajustes) para
   *  no interferir con el layout space-between de brand|lbl|acciones. */
  function obtenerChip() {
    var ya = document.getElementById('sync-chip');
    if (ya) return ya;
    var cont = document.querySelector('.topbar .top-rgt');
    if (!cont) {
      // respaldo mín.: barra sin wrapper derecho (versión muy antigua del layout)
      cont = document.querySelector('.topbar');
      if (!cont) return null;
    }
    var chip = document.createElement('span');
    chip.id = 'sync-chip';
    chip.className = CHIP_CLASS;
    chip.setAttribute('role', 'status');
    chip.setAttribute('aria-live', 'polite');
    cont.appendChild(chip); // junto al botón ajustes, en el extremo derecho
    return chip;
  }

  /** pinta el chip según pendientes y conectividad */
  function pintarChip(total, online) {
    var chip = document.getElementById('sync-chip');
    // sin sesión operativa (pantalla de login o configuración): no estorbar
    if (!haySesionOperativa()) {
      ultimo.visible = false; ultimo.total = 0;
      if (chip) chip.style.display = 'none';
      return;
    }
    // espejo de estado SIEMPRE actualizado (independiente del DOM real: en
    // tests o headless el chip puede no existir, pero leerEstado ha de reflejar
    // la decisión). Por eso se setea ANTES del guard de `!chip`.
    var hayPendientes = total > 0;
    var esperandoRed = hayPendientes && !online;
    ultimo.visible = true;
    ultimo.online = online;
    ultimo.total = total;
    ultimo.pendientes = hayPendientes;

    if (!chip) return;
    chip.style.display = '';
    chip.textContent = '';
    chip.innerHTML = '';

    if (hayPendientes) {
      // ── PÍLDORA con contador (el estado que debe notarse) ──
      // esperandoRed → rojo; pendientes con red (sync en curso/falló) → ámbar
      var color = esperandoRed ? 'var(--danger)' : 'var(--warn)';
      chip.className = CHIP_CLASS + ' pend';
      chip.style.cssText = 'background:' + color;
      var num = document.createElement('span');
      num.className = 'sync-chip-n';
      num.textContent = String(total);
      chip.appendChild(num);
      chip.title = esperandoRed
        ? (total + ' operación(es) sin internet. Se subirán solas al reconectar.')
        : (total + ' operación(es) por enviar al servidor. Toca para sincronizar.');
    } else {
      // ── Punto de estado normal (verde claro = respaldo funcionando) ──
      // mínima intrusión: no píldora completa, solo el indicio de color.
      chip.className = CHIP_CLASS + ' ok' + (online ? '' : ' sn-red');
      chip.style.cssText = 'background:' + (online ? 'var(--brand-soft)' : 'var(--warn-soft)');
      var punto = document.createElement('span');
      punto.className = 'sync-chip-punto';
      punto.style.background = (online ? 'var(--brand)' : 'var(--warn)');
      chip.appendChild(punto);
      chip.title = online ? 'Respaldando con el servidor' : 'Sin conexión ahora (esperando red)';
    }
  }

  /** muestra (o refresca) un aviso transitorio sobre el contenido */
  function toast(msj, tipo) {
    var cont = document.getElementById('app');
    if (!cont) return;
    var el = cont.querySelector('.' + TOAST_CLASS);
    if (!el) {
      el = document.createElement('div');
      el.className = TOAST_CLASS + (tipo === 'good' ? ' good' : ' med');
      el.setAttribute('role', 'status');
      cont.appendChild(el);
    } else {
      el.className = TOAST_CLASS + (tipo === 'good' ? ' good' : ' med');
    }
    el.textContent = msj;
    // auto-desaparición (si ya había un timer previo, se reinicia)
    if (el._timer) clearTimeout(el._timer);
    el._timer = setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2600);
  }

  /** re-lee pendientes y conectividad; repinta chip. Si offline y pendientes,
   *  avisa (solo cuando el total es la última emisión reciente: ver enSync). */
  function refrescar(opts) {
    var sync = nlsx();
    if (!sync) return Promise.resolve();
    return sync.pendientes().then(function (ops) {
      var online = !!(global.navigator && global.navigator.onLine !== false);
      var total = ops.length;
      pintarChip(total, online);
      return { total: total, online: online };
    }).catch(function () { return { total: 0, online: true }; });
  }

  /** intenta vaciar la cola ahora (dispara sync real) y refresca el chip.
   *  Se usa al volver a estar online, al recuperar foco y por barrido.
   *  @returns {Promise<{total:number}>} total pendiente tras el intento. */
  function enviarAhora() {
    var sync = nlsx();
    if (!sync) return Promise.resolve({ total: 0 });
    // si el navegador dice offline, no insiste en red (ahorra batería):
    // el barrido/foco reintentará cuando onLine vuelva a true.
    if (global.navigator && global.navigator.onLine === false) {
      return refrescar().then(function () { return { total: ultimo.total }; });
    }
    return sync.pendientes().then(function (ops) {
      if (!ops.length) { pintarChip(0, true); return { total: 0 }; }
      // marca que el chip pend-verde corresponde a enviar (no solo sin red)
      return sync.sincronizar().then(function (res) {
        var restantes = (res && res.pendientes) || 0;
        pintarChip(restantes, global.navigator.onLine !== false);
        if (restantes > 0 && res && res.offline) {
          toast('Sin internet: ' + restantes + ' operación(es) pendiente(s) por subir', 'med');
        } else if (restantes === 0) {
          // se vació la cola recién (tras reconectar): confirmación breve
          var chip = document.getElementById('sync-chip');
          if (chip) toast('Sincronizado', 'good');
        }
        return { total: restantes };
      });
    });
  }

  /** barrido periódico suave de reintento, SOLO mientras haya pendientes reales
   *  (para no gastar batería en gama baja cuando todo está sincronizado —
   *  DEC-002). Arranca con pendientes (programarReintentoVisible) y se detiene
   *  solo en cuanto la cola se vacía. */
  var timer = null;
  function programarBarrido() {
    if (timer) return;
    timer = setInterval(function () {
      // solo reintenta si hay sesión operativa y posible cola
      if (!haySesionOperativa()) return;
      enviarAhora().then(function (r) {
        // si ya no quedan pendientes, detener el barrido (ahorro batería)
        if (r && !r.total) {
          clearInterval(timer); timer = null;
        }
      });
    }, 8000);
  }

  /** cuando quedó cola sin red (toast), garantiza el barrido de reintento
   *  (por si el evento 'online' del navegador no se disparó al reconectar). */
  function programarReintentoVisible() {
    programarBarrido();
    // barrera mínima: nada más aquí; enviarAhora() en el 'online'/focus ya aplica.
  }

  /** tras encolar (evento sync.pendiente): pinta el chip con la cola real y avisa
   *  si el dispositivo quedó SIN conexión (el hueco que cierra esta pieza). */
  function refrescarPorPendiente() {
    refrescar().then(function (r) {
      if (!r || r.total <= 0) return;             // ya se vació (subió) → no avisar
      // SIEMPRE que queden pendientes activamos el barrido de reintento:
      // cubre tanto el caso sin red (reconecta sola) como el de una cola que no
      // se vacía estando con red (sync que falla y queda pendiente) — el barrido
      // se detiene solo en cuanto la cola llega a cero (ahorra batería, DEC-002).
      programarReintentoVisible();
      var sinRed = !!(global.navigator && global.navigator.onLine === false);
      if (!sinRed) return;                         // con red enviar está intentando
      toast('Sin internet: ' + r.total + ' operación(es) por subir. Se subirán solas al reconectar.', 'med');
    });
  }

  /** autoarranque: inyecta el chip, suscribe eventos del bus y de red */
  function preparar() {
    try {
      global.document.addEventListener('DOMContentLoaded',
        function () {
          obtenerChip();
          // re-evalúa sesión en cada inicio (login nuevo invalida el cache)
          SI_SESION = null;
          refrescar();   // pinta estado inicial del chip
        });
    } catch (e) { /* headless: sin DOM real, no bloquea */ }
    refrescar();

    // suscribir a eventos de la capa de sincronización
    var ev = core() && core().events;
    if (ev) {
      ev.on('sync.pendiente', function () {
        // Al encolar una op, sync.js encadena su propia sincronización si cree
        // que hay red. Esperamos un breve tick para dejar que ese envío termine
        // y asentarse la cola, y recién ahí pintar: evita un "flash" de píldora
        // ámbar cuando la venta realmente ya subió en el mismo instante.
        setTimeout(function () {
          refrescarPorPendiente();
        }, 350);
      });
      // login nuevo (sin recarga): revalidar sesión y pintar el chip apenas el
      // cajero/dueño entra (login.ok lo emite app/login, ver login.js).
      ev.on('login.ok', function () {
        SI_SESION = null;
        refrescar();
      });
    }

    // Refuerzo de conectividad: ademas del evento 'online' nativo de sync.js,
    // reintenta al volver el foco/visibilidad (cubren navegadores que no
    // disparan 'online' en mobile/aperta). También limpiamos toast si queda.
    try {
      global.addEventListener('online', function () {
        pintarChip(0, true);
        enviarAhora();
      });
      global.addEventListener('focus', function () {
        SI_SESION = null; // re-evaluar (pudo cambiar sesión entre pestañas)
        enviarAhora();
      });
      global.addEventListener('visibilitychange', function () {
        if (global.document && !global.document.hidden) {
          SI_SESION = null;
          enviarAhora();
        }
      });
    } catch (e) { /* navegador sin eventos de página: no bloquea */ }
  }

  preparar();

  /** fuerza re-evaluar la validez de la sesión y repinta (equivale al reset que
   *  ocurre en login.ok / focus / visibilitychange). Útil también para pruebas. */
  function revalidarSesion() {
    SI_SESION = null;
    return refrescar();
  }

  // exponer en el namespace del proyecto
  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.indicador = {
    preparar: preparar,
    refrescar: refrescar,
    enviarAhora: enviarAhora,
    toast: toast,
    revalidarSesion: revalidarSesion,
    leerEstado: function () { return JSON.parse(JSON.stringify(ultimo)); }
  };
})(window);

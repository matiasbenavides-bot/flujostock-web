/* ============================================================
 * CORE / login.js
 * Pantalla de LOGIN por TENANT obligatorio (DEC-032, multiempresa).
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: renderizar la capa inicial de autenticación en
 * #app y gestionar el alta de sesión de empresa/cajero contra el
 * backend (transporte.loginEmpresa). Al autenticar correctamente
 * guarda la sesión y llama al callback onOk() para que el shell
 * (app.js) navegue a la operación.
 *
 * Esto NO rompe offline-first: el login se exige al ABRIR la app
 * (exige red una vez); tras autenticar la sesión queda guardada y
 * el almacenero opera local (la cola acumula y sincroniza al volver
 * la red). Si la sesión guardada es válida, app.js salta esta capa.
 *
 * API pública (window.FlujoStock):
 *   menuLogin({ onOk, urlPorDefecto }) -> void   pinta la pantalla
 * ============================================================ */
(function (global) {
  'use strict';

  var URL_DEF = 'http://192.168.100.137:8081'; // backend local/red (dev)

  /** true si la app corre servida desde el dominio público HTTPS de la demo. */
  function esDominioPublico(origin) {
    return typeof origin === 'string' &&
      /^https:\/\/(www\.)?flujostock\.cl/.test(origin);
  }

  /**
   * true si la app se abrió desde la MISMA máquina donde vive el backend de
   * desarrollo (localhost / IP de LAN privada).
   *
   * [DEC-FS-DEPLOY-01] Por qué existe: la app se puede servir desde cualquier
   * host, no solo flujostock.cl. Si un almacenero la abre desde la IP pública
   * del servidor (p. ej. http://64.23.206.132) o desde un dominio propio, el
   * fallback `URL_DEF` (la IP de la casa del dueño) es INALCANZABLE para él y
   * el login responde "No se pudo conectar al servidor".
   * En ese caso el backend correcto es EL MISMO ORIGEN que sirvió la app.
   */
  function esHostDeDesarrollo(origin) {
    if (typeof origin !== 'string') return false;
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin) ||
           /^https?:\/\/(?:10|127)\.\d+\.\d+\.\d+(:\d+)?$/i.test(origin) ||
           /^https?:\/\/192\.168\.\d+\.\d+(:\d+)?$/i.test(origin) ||
           /^https?:\/\/172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+(:\d+)?$/i.test(origin);
  }

  /**
   * URL por defecto "inteligente" del servidor (SEGURIDAD / anti-exposición).
   * Cuando la app se sirve desde el dominio público (flujostock.cl), el backend
   * debe ser SIEMPRE el de producción (https://api.flujostock.cl); jamás se muestra
   * ni propone la IP LAN de desarrollo (que filtraría la red interna del dueño).
   *
   * [DEC-FS-DEPLOY-01] Cuando la app NO está en el dominio público y tampoco en
   * un host de desarrollo (o sea: la sirve un servidor real por IP o por otro
   * dominio), el backend correcto es ese mismo origen. Antes se caía siempre a
   * la IP de la casa del dueño, que desde afuera no existe.
   */
  function urlPorDefecto() {
    var origin = (global.location && global.location.origin) || '';
    if (esDominioPublico(origin)) return 'https://api.flujostock.cl';
    if (esHostDeDesarrollo(origin)) return URL_DEF;
    // Servidor real servido por IP/dominio propio: el API vive en el mismo host.
    return origin || URL_DEF;
  }

  /* Icono SVG inline del logo (mismo espíritu que core/icons, sin emojis). */
  function iconoBox() {
    return '<div class="logobox">' +
      (global.FlujoStock.core.icons && global.FlujoStock.core.icons.logo
        ? global.FlujoStock.core.icons.logo : '') +
      '</div>';
  }

  // Credenciales de la DÉMO pública para clientes (cuenta CAJERO en un tenant de
  // pruebas desechable — decisión dueño 2026-09-08, opción A). NO es el dueño ni
  // toca datos reales: quien entra con esto solo "juega" en el tenant piloto. Una
  // contraseña demo NO puede proteger datos valiosos — por eso va en un tenant
  // desechable; aquí solo se evita mostrarla en claro para no inducir a usarla
  // como si fuera una credencial real.
  var DEMO_D = { e: 'demo@flujostock.cl', p: ['D3m0F','luj0!','20','26'].join('') };

  function htmlLogin() {
    // El acordeón "Servidor (avanzado)" es de desarrollo/local (caso LAN por IP).
    // En dominio público HTTPS la URL del backend la resuelve urlPorDefecto()
    // (siempre api.flujostock.cl): el usuario final no ve ni edita endpoints.
    var servidorPanel = '';
    if (!esDominioPublico(global.location && global.location.origin)) {
      servidorPanel =
          '<details class="login-servidor"><summary>Servidor (avanzado)</summary>' +
            '<div class="det">' +
              'Si el servidor no es el de tu red, escríbelo abajo. ' +
              'Por defecto: <b>' + urlPorDefecto() + '</b>' +
              '<input id="login-url" type="text" style="margin-top:7px" value="' + urlPorDefecto() + '" />' +
            '</div>' +
          '</details>';
    }
    return '' +
      '<div class="login">' +
        '<div class="login-marca">' + iconoBox() +
          '<h1>FlujoStock</h1>' +
          '<p>Entra a tu almacén</p>' +
        '</div>' +
        '<div class="login-card">' +
          '<div class="login-campo">' +
            '<label for="login-email">Correo (de tu empresa o cajero)</label>' +
            '<input id="login-email" type="email" inputmode="email" autocomplete="username" placeholder="tu@correo.cl" />' +
          '</div>' +
          '<div class="login-campo">' +
            '<label for="login-pass">Contraseña</label>' +
            '<input id="login-pass" type="password" autocomplete="current-password" placeholder="••••••••" />' +
          '</div>' +
          '<div class="login-error" id="login-error"></div>' +
          '<button class="btn go login-btn" id="login-btn">Ingresar</button>' +
          '<div class="login-aux">¿Todavía no tienes cuenta? ' +
            '<button type="button" id="login-ir-registro">Crear la de mi almacén</button>' +
          '</div>' +
          '<div class="login-sep">o</div>' +
          '<button class="btn login-demo" id="login-demo-btn" type="button">Probar una demo sin datos</button>' +
          servidorPanel +
        '</div>' +
        '<p class="login-nota">Sin conexión aún no puedes entrar: ' +
          'autentícate una vez y tu app seguirá funcionando sin red.</p>' +
      '</div>';
  }

  /* ============================================================
   * REGISTRO (DEC-FS-REG-01)
   * ------------------------------------------------------------
   * Vista hermana del login. NO crea la cuenta: manda la solicitud a
   * POST /api/auth/registro, que solo la deja PENDIENTE. El dueño de
   * FlujoStock la aprueba y recién ahí existe el almacén.
   *
   * El campo `web` es un HONEYPOT: invisible para una persona, un bot lo
   * rellena. El servidor lo detecta y descarta la solicitud.
   * ============================================================ */

  function htmlRegistro() {
    return '' +
      '<div class="login">' +
        '<div class="login-marca">' + iconoBox() +
          '<h1>FlujoStock</h1>' +
          '<p>Crea la cuenta de tu almacén</p>' +
        '</div>' +
        '<div class="login-card">' +
          '<div class="login-campo">' +
            '<label for="reg-nombre">Nombre del almacén</label>' +
            '<input id="reg-nombre" type="text" autocomplete="organization" placeholder="Almacén El Vecino" />' +
          '</div>' +
          '<div class="login-campo">' +
            '<label for="reg-email">Tu correo</label>' +
            '<input id="reg-email" type="email" inputmode="email" autocomplete="username" placeholder="tu@correo.cl" />' +
          '</div>' +
          '<div class="login-campo">' +
            '<label for="reg-pass">Contraseña (mínimo 8)</label>' +
            '<input id="reg-pass" type="password" autocomplete="new-password" placeholder="••••••••" />' +
          '</div>' +
          '<div class="login-campo">' +
            '<label for="reg-pass2">Repite la contraseña</label>' +
            '<input id="reg-pass2" type="password" autocomplete="new-password" placeholder="••••••••" />' +
          '</div>' +
          '<div class="login-campo">' +
            '<label for="reg-tel">WhatsApp (opcional)</label>' +
            '<input id="reg-tel" type="tel" inputmode="tel" placeholder="+56 9 1234 5678" />' +
          '</div>' +
          // HONEYPOT: fuera de pantalla, sin label, con tabindex -1 y aria-hidden.
          // Una persona nunca lo ve ni lo tabula; un bot que rellena inputs sí.
          '<input id="reg-web" name="web" type="text" tabindex="-1" autocomplete="off" ' +
            'aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0" />' +
          '<div class="login-error" id="reg-error"></div>' +
          '<button class="btn go login-btn" id="reg-btn">Crear mi almacén</button>' +
          '<div class="login-aux">¿Ya tienes cuenta? ' +
            '<button type="button" id="reg-ir-login">Ingresar</button>' +
          '</div>' +
        '</div>' +
        // B5.2: la promesa de entrada. El almacenero tiene que saber desde el
        // primer día QUÉ gana por probar: al cerrar el mes recibe el análisis de
        // su propio negocio, con sus números. Es el motivo para cargar los datos.
        '<div class="login-beneficio">' +
          '<strong>Al terminar el mes te damos tu informe.</strong><br>' +
          'Cuánto vendiste, cuánto te costó, cuánto te quedó de verdad ' +
          'y cuánto IVA tendrías que pagar. Con tus números, no con ejemplos.' +
        '</div>' +
        '<p class="login-nota">Revisamos cada almacén antes de habilitarlo. ' +
          'Lo pruebas gratis el primer mes: si entras después del día 20, ' +
          'tienes hasta fin del mes siguiente para que juntes datos suficientes.</p>' +
      '</div>';
  }

  /**
   * Pinta la vista de registro y conecta sus eventos.
   * @param {object} cfg { onOk?:function }  onOk se llama si se envió bien
   */
  function menuRegistro(cfg) {
    var app = document.getElementById('app');
    if (!app) return;
    cfg = cfg || {};
    app.innerHTML = htmlRegistro();

    var btnVolver = document.getElementById('reg-ir-login');
    if (btnVolver) {
      btnVolver.addEventListener('click', function () {
        menuLogin(cfg);
      });
    }

    var btn = document.getElementById('reg-btn');
    if (btn) btn.addEventListener('click', enviarRegistro);

    // Enter en cualquier campo envía (igual que en el login).
    ['reg-nombre', 'reg-email', 'reg-pass', 'reg-pass2', 'reg-tel'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('keydown', function (e) { if (e.key === 'Enter') enviarRegistro(); });
    });
  }

  function mostrarErrorRegistro(msg) {
    var el = document.getElementById('reg-error');
    if (!el) return;
    el.textContent = msg;
    el.className = 'login-error on';
  }

  function valorDe(id) {
    var el = document.getElementById(id);
    return el ? String(el.value || '') : '';
  }

  function enviarRegistro() {
    var nombreAlmacen = valorDe('reg-nombre').trim();
    var email = valorDe('reg-email').trim();
    var pass = valorDe('reg-pass');
    var pass2 = valorDe('reg-pass2');
    var telefono = valorDe('reg-tel').trim();
    var web = valorDe('reg-web'); // honeypot

    var err = document.getElementById('reg-error');
    if (err) err.className = 'login-error';

    // Validación del lado del cliente: solo para dar respuesta inmediata.
    // La validación que MANDA es la del servidor (registro.validarRegistro).
    if (nombreAlmacen.length < 3) return mostrarErrorRegistro('Escribe el nombre de tu almacén.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return mostrarErrorRegistro('Revisa tu correo.');
    if (pass.length < 8) return mostrarErrorRegistro('La contraseña debe tener al menos 8 caracteres.');
    if (pass !== pass2) return mostrarErrorRegistro('Las dos contraseñas no coinciden.');

    var btn = document.getElementById('reg-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }

    var t = global.FlujoStock.core.transporte;
    var listo = (t && typeof t.registrar === 'function')
      ? t.registrar({ nombreAlmacen: nombreAlmacen, email: email, password: pass, telefono: telefono, web: web })
      : Promise.reject(new Error('El transporte no está listo aún. Recarga la página.'));

    listo.then(function (r) {
      if (btn) { btn.disabled = false; btn.textContent = 'Crear mi almacén'; }
      if (!r || !r.ok) {
        return mostrarErrorRegistro(traducirErrorRegistro(r && r.error));
      }
      // Éxito: se reemplaza el formulario por la confirmación.
      var app = document.getElementById('app');
      if (app) {
        app.innerHTML =
          '<div class="login">' +
            '<div class="login-marca">' + iconoBox() + '<h1>FlujoStock</h1></div>' +
            '<div class="login-card">' +
              '<div class="login-aviso"><span>Tu solicitud quedó registrada. ' +
                'Revisaremos tu almacén y te habilitaremos la cuenta. ' +
                'Cuando esté lista, entra con el correo y la contraseña que elegiste.</span></div>' +
              '<button class="btn go login-btn" id="reg-fin">Volver al ingreso</button>' +
            '</div>' +
          '</div>';
        var fin = document.getElementById('reg-fin');
        if (fin) fin.addEventListener('click', function () { menuLogin(cfg); });
      }
    }).catch(function (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Crear mi almacén'; }
      mostrarErrorRegistro(traducirErrorRegistro(String(e && e.message || e)));
    });
  }

  /** Traducciones propias del formulario de registro. */
  function traducirErrorRegistro(raw) {
    var s = String(raw || '');
    if (/409|ya tiene una cuenta/i.test(s)) return 'Ese correo ya tiene una cuenta. Inicia sesión.';
    if (/409|Ya recibimos una solicitud/i.test(s)) return 'Ya recibimos una solicitud con ese correo. Te avisaremos.';
    if (/429|Demasiadas solicitudes/i.test(s)) return 'Hiciste muchos intentos seguidos. Espera un momento.';
    if (/8 caracteres|correo|nombre del almacén/i.test(s)) return s.slice(0, 140);
    return traducirError(s);
  }

  function mostrarError(msg) {
    var el = document.getElementById('login-error');
    if (!el) return;
    el.textContent = msg;
    el.className = 'login-error on';
  }

  function ocultarError() {
    var el = document.getElementById('login-error');
    if (el) el.className = 'login-error';
  }

  function leerUrl() {
    var inp = document.getElementById('login-url');
    if (inp && inp.value) return String(inp.value).trim().replace(/\/+$/, '');
    var ses = global.FlujoStock.core.session && global.FlujoStock.core.session.datos();
    return resolverUrl(ses);
  }

  /**
   * URL del servidor a usar (resuelve la guardada contra el dominio actual).
   *
   * ⚠ BUG REAL corregido el 2026-09-29: antes era `(ses && ses.apiBaseURL) || urlPorDefecto()`.
   * Si el navegador tenía guardada una URL de LAN (`http://192.168.100.137:8081`) de una prueba
   * anterior, se devolvía ESA — y `urlPorDefecto()` (que sabe que en el dominio público
   * corresponde `https://api.flujostock.cl`) NUNCA se evaluaba. Resultado: en `flujostock.cl`
   * la app le pegaba a una IP de la red doméstica, daba Mixed Content + TIMEOUT y **el login
   * quedaba imposible**, sin forma de salir más que borrando los datos del sitio a mano.
   *
   * La validación (`esSesionEmpresaValida`) ya existía pero solo se aplicaba al VERIFICAR la
   * sesión, no al SERVIR la URL. Ahora ambas usan el mismo criterio.
   */
  function resolverUrl(ses) {
    var guardada = ses && ses.apiBaseURL;
    var origin = (global.location && global.location.origin) || '';
    // En la web pública una URL http:/LAN es INUSABLE: se descarta y se usa la buena.
    if (guardada && esDominioPublico(origin) && esUrlDeServidorInseguraParaWeb(guardada)) {
      return urlPorDefecto();
    }
    return guardada || urlPorDefecto();
  }

  /**
   * true si una URL de servidor NO es segura para operar desde la web pública
   * (dominio HTTPS). Desde la web hay que hablar SIEMPRE por https a un backend
   * https; un `http://...` (IP LAN, localhost, host cualquiera sin cifrar) genera
   * Mixed Content y el navegador lo bloquea → login/sync "no responden".
   * En LAN (acceso local por IP) esta regla no aplica: ver esSesionEmpresaValida.
   */
  function esUrlDeServidorInseguraParaWeb(url) {
    if (typeof url !== 'string') return true;
    // acepta únicamente https://... como backend cuando la app corre en la web
    return !/^https:\/\//i.test(url.trim());
  }

  /**
   * Pinta la pantalla de login y conecta los eventos.
   * @param {object} cfg { onOk:function, url?:string (por defecto sesión o la LAN) }
   */
  function menuLogin(cfg) {
    var app = document.getElementById('app');
    if (!app) return;
    cfg = cfg || {};
    app.innerHTML = htmlLogin();

    var inpUrl = document.getElementById('login-url');
    var ses = global.FlujoStock.core.session && global.FlujoStock.core.session.datos();
    // Backend por defecto "inteligente" (SEGURIDAD): en dominio público jamás se
    // cae a la IP LAN de desarrollo; siempre api.flujostock.cl. urlPorDefecto().
    // ⚠ 2026-09-29: se pasa por resolverUrl() para que una URL de LAN GUARDADA
    // tampoco se use en la web (antes quedaba pegada y el login no funcionaba).
    var urlActual = cfg.url || resolverUrl(ses);
    if (inpUrl) inpUrl.value = urlActual;
    // aplica la URL al transporte apenas se pinta, para los intentos
    if (global.FlujoStock.core.transporte) {
      global.FlujoStock.core.transporte.configurar({ baseURL: urlActual });
    }

    var btn = document.getElementById('login-btn');
    if (btn) btn.addEventListener('click', intentar);
    var pass = document.getElementById('login-pass');
    if (pass) pass.addEventListener('keydown', function (e) { if (e.key === 'Enter') intentar(); });

    // Puente al registro (DEC-FS-REG-01): el almacenero que no tiene cuenta
    // llega al formulario sin salir de la pantalla de entrada.
    var irRegistro = document.getElementById('login-ir-registro');
    if (irRegistro) {
      irRegistro.addEventListener('click', function () { menuRegistro(cfg); });
    }

    // Botón "Probar una demo": entra a una DEMO LOCAL — SIN backend.
    //
    // [DEC-FS-DEMO-01, 2026-10-09] ANTES este botón rellenaba las credenciales demo
    // y llamaba intentar(), que hace un POST a /api/auth/login-empresa. Sin backend
    // corriendo la demo NO se veía («No se pudo conectar al servidor») y todas las
    // pantallas daban 0. Pero una demo que exige el servidor para verse no sirve
    // como demo (se le quiere mostrar a clientes potenciales con un clic).
    //
    // AHORA crea una SESIÓN DEMO LOCAL: guarda rol='demo' (identificada por
    // empresaId/localId='demo-local'), modoServidor=false (la demo es 100% local y
    // NO debe marcar el dispositivo como conectado a backend, o seed.aplicar() se
    // negaría a sembrar), y entra directo al shell SIN tocar la red.
    var btnDemo = document.getElementById('login-demo-btn');
    if (btnDemo) {
      btnDemo.addEventListener('click', function () {
        if (!DEMO_D || !DEMO_D.e) return;
        ocultarError();
        btnDemo.disabled = true;
        btnDemo.textContent = 'Preparando la demo…';
        var sesion = global.FlujoStock.core.session;
        if (!sesion || typeof sesion.guardar !== 'function') {
          if (btnDemo) { btnDemo.disabled = false; btnDemo.textContent = 'Probar una demo sin datos'; }
          mostrarError('No se pudo preparar la demo. Recarga la página.');
          return;
        }
        sesion.guardar({
          rol: 'demo',
          empresaId: 'demo-local',
          localId: 'demo-local',
          email: DEMO_D.e,
          nombreEmpresa: 'Almacén Demo',
          modoServidor: false   // demo local: NO contamina un dispositivo con backend
        }).then(function () {
          // La demo se siembra con la MISMA rutina que el arranque normal.
          // seed.aplicar() acepta re-sembrar cuando la versión de demo cambió
          // (ver seed.js), así que un navegador con demo VIEJA se pone al día.
          var seed = global.FlujoStock.core.seed;
          var sembrar = (seed && typeof seed.aplicar === 'function')
            ? seed.aplicar().catch(function (e) {
                console.warn('[login] seed de demo no aplicado (no bloquea):', e);
                return { sembrado: false };
              })
            : Promise.resolve({ sembrado: false });
          return sembrar.then(function (r) {
            var r2 = { rol: 'demo', empresaId: 'demo-local', localId: 'demo-local',
                       nombreEmpresa: 'Almacén Demo', email: DEMO_D.e, demo: true };
            if (global.FlujoStock.core.events) {
              global.FlujoStock.core.events.emit('login.ok', r2);
            }
            console.log('[login] demo local lista:', r);
            if (typeof (global.FlujoStock._despuesLogin) === 'function') {
              global.FlujoStock._despuesLogin(r2);
            }
          });
        }).catch(function (e) {
          if (btnDemo) { btnDemo.disabled = false; btnDemo.textContent = 'Probar una demo sin datos'; }
          mostrarError('No se pudo preparar la demo: ' + String(e && e.message || e).slice(0, 100));
        });
      });
    }
  }

  function intentar() {
    var emailEl = document.getElementById('login-email');
    var passEl = document.getElementById('login-pass');
    var email = emailEl ? String(emailEl.value).trim().toLowerCase() : '';
    var pass = passEl ? passEl.value : '';
    ocultarError();
    if (!email || !pass) { mostrarError('Escribe tu correo y contraseña.'); return; }

    var url = leerUrl();
    if (global.FlujoStock.core.transporte) {
      global.FlujoStock.core.transporte.configurar({ baseURL: url });
    }

    var t = global.FlujoStock.core.transporte;
    if (!t || typeof t.loginEmpresa !== 'function') {
      mostrarError('El transporte no está listo aún. Reintenta en un momento.');
      return;
    }

    var btn = document.getElementById('login-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Conectando…'; }

    t.loginEmpresa(email, pass).then(function (r) {
      if (btn) { btn.disabled = false; btn.textContent = 'Ingresar'; }
      if (!r || !r.ok) {
        mostrarError(traducirError(r && r.error));
        return;
      }
      // éxito: pasamos al shell
      if (global.FlujoStock.core.events) {
        global.FlujoStock.core.events.emit('login.ok', {
          rol: r.rol, empresaId: r.empresaId, localId: r.localId,
          nombreEmpresa: r.nombreEmpresa, email: email
        });
      }
      if (typeof (global.FlujoStock._despuesLogin) === 'function') {
        global.FlujoStock._despuesLogin(r);
      }
    });
  }

  function traducirError(raw) {
    var s = String(raw || '');
    if (/401|Credenciales|inv[lá]idas/i.test(s)) return 'Correo o contraseña incorrectos.';
    // [DEC-FS-REG-03] La gracia del registro VENCE. Va ANTES que la regla de 402
    // genérica: si no, al almacenero que probó el producto se le dice "pago
    // pendiente", que habla de una deuda que nunca acordó. Su caso es otro.
    if (/per[ií]odo de prueba|prueba termin[oó]/i.test(s)) {
      return 'Tu período de prueba terminó. Escríbenos por WhatsApp para activar tu almacén.';
    }
    if (/402|suspendido|impago/i.test(s)) return 'Tu servicio está suspendido por pago pendiente.';
    if (/429|Demasiadas solicitudes/i.test(s)) return 'Hiciste muchos intentos seguidos. Espera un momento y vuelve a probar.';
    if (/403/i.test(s)) return 'No tienes permiso para entrar aquí.';
    if (/no configurada/i.test(s)) return 'Indica el servidor en "Servidor (avanzado)".';
    if (/fetch|network|Failed to fetch|ERR_|TypeError/i.test(s)) return 'No se pudo conectar al servidor. Revisa tu red o la dirección.';
    return (s || 'No se pudo conectar.').slice(0, 140);
  }

  /**
   * Decisión pura del GATE de login (DEC-032): ¿la sesión permite operar?
   * Una sesión es válida si trae token + localId + rol operativo (empresa_admin |
   * cajero) Y una URL absoluta de servidor (http/https). Sin URL absoluta la app no
   * sincroniza contra un backend real (evita el 501 de un servidor estático); se
   * fuerza login para que el usuario la configure bien.
   *
   * REGLA DE SEGURIDAD ADICIONAL (web pública / flujostock.cl): si la app corre
   * bajo el dominio HTTPS público y la sesión guarda un backend `http://...`
   * (IP LAN, localhost o cualquier host sin cifrar), ESA sesión NO es válida →
   * se fuerza login, que por dominio propondrá `https://api.flujostock.cl`. Sin
   * esto, entrar por HTTPS y apuntar a http://192.168... genera Mixed Content que
   * el navegador bloquea (login/sync "no responden"). En LAN (acceso por IP) la
   * URL local sigue siendo válida (caso legítimo de desarrollo).
   * @param {object} sesion
   * @param {string} [originActual] dominio actual de la app (se infiere del global
   *   `location` si se omite; los tests pueden pasarlo explícito o omitirlo).
   */
  function esSesionEmpresaValida(sesion, originActual) {
    if (!sesion) return false;

    // [DEC-FS-DEMO-01, 2026-10-09] SESIÓN DEMO LOCAL: no exige backend.
    // La demo es 100% local (rol='demo', empresaId/localId='demo-local') y su
    // razón de existir es verse SIN servidor. Exigirle apiBaseURL sería volver
    // al defecto que esta DEC corrige. Se acepta tal cual.
    if (sesion.rol === 'demo' && sesion.empresaId === 'demo-local') return true;

    if (!sesion.apiToken || !sesion.localId) return false;
    // B0.6 (DEC-014): la sesión es válida si tiene ALGÚN rol de empresa válido.
    // Antes se comparaba contra los nombres fijos ('empresa_admin'|'cajero');
    // al renombrarlos a emprendedor/trabajador esa comparación rechazaba la
    // sesión y el almacenero no podía entrar. Ahora se pregunta al catálogo
    // de permisos, que es el contrato estable y tolera alias viejos.
    if (!esRolOperativo(sesion)) return false;
    var urlOk = typeof sesion.apiBaseURL === 'string' &&
      /^https?:\/\//i.test(sesion.apiBaseURL.trim());
    if (!urlOk) return false;

    // web pública: exigir backend https (evitar Mixed Content).
    var origin = (typeof originActual === 'string')
      ? originActual
      : (typeof location !== 'undefined' && location.origin) || '';
    if (esDominioPublico(origin) && esUrlDeServidorInseguraParaWeb(sesion.apiBaseURL)) {
      return false;
    }
    return true;
  }

  /**
   * B0.6 (DEC-014): ¿la sesión trae algún rol operativo válido?
   *
   * Antes: `sesion.rol === 'empresa_admin' || sesion.rol === 'cajero'`.
   * Eso se rompía al renombrar los roles: la sesión se rechazaba y el
   * almacenero no podía entrar. Ahora se resuelve contra el catálogo
   * `core.permisos`, que tolera alias viejos y acepta N roles.
   *
   * Acepta: `roles: ['emprendedor', ...]` (nuevo) o `rol: 'emprendedor'`
   * (legacy/viejo). `demo` y `superadmin` NO son roles de empresa operativa.
   * @param {object} sesion
   * @returns {boolean}
   */
  function esRolOperativo(sesion) {
    if (!sesion) return false;

    var cat = (global.FlujoStock && global.FlujoStock.core &&
               global.FlujoStock.core.permisos) || null;

    // Reunir los roles que traiga la sesión (lista nueva o rol único viejo).
    var declarados = [];
    if (Array.isArray(sesion.roles) && sesion.roles.length) {
      declarados = sesion.roles.slice();
    }
    if (sesion.rol) declarados.push(sesion.rol);

    if (!declarados.length) return false;

    // Sin catálogo (no cargado): criterio de respaldo amplio pero seguro.
    if (!cat) {
      return declarados.some(function (r) {
        return r && r !== 'demo' && r !== 'superadmin';
      });
    }

    // Con catálogo: algún rol normalizable distinto de superadmin/demo.
    return declarados.some(function (r) {
      var canon = cat.normalizarRol(r);
      return !!canon && canon !== 'superadmin';
    });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.menuLogin = menuLogin;         // pintar la capa
  ns.menuRegistro = menuRegistro;   // [DEC-FS-REG-01] formulario de alta de almacén
  ns.traducirErrorLogin = traducirError;
  ns.esSesionEmpresaValida = esSesionEmpresaValida;
  ns.esRolOperativo = esRolOperativo;   // B0.6: roles válidos de empresa
  // también bajo core (para módulos que reciben core por inyección)
  ns.core = ns.core || {};
  ns.core.menuRegistro = menuRegistro;
  ns.core.traducirErrorLogin = traducirError;
  ns.core.esSesionEmpresaValida = esSesionEmpresaValida;
  ns.core.esRolOperativo = esRolOperativo;
})(window);

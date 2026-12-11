/* ============================================================
 * CORE / escaner.js — PILAR C (DEC-C4-05)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: leer un código de barras con la CÁMARA NATIVA del teléfono
 * y traducirlo al producto del catálogo. Es el "hacerlo rápido" que pidió el
 * Dueño (2026-09-23), frente al "buscarlo manual como siempre" que sigue
 * disponible y NUNCA se quita.
 *
 * ── POR QUÉ SIN LIBRERÍAS EXTERNAS (decisión de arquitectura) ──────────────
 * Se usa `BarcodeDetector`, la API del PROPIO navegador. NO se agrega ninguna
 * librería (QuaggaJS, ZXing, html5-qrcode...). Motivos, en orden de peso:
 *   1. DEC-005 (JS vanilla, sin build step) y DEC-002 (Android gama baja,
 *      1-2 GB de RAM): este producto se vende a almacenes de barrio con
 *      teléfonos modestos. Una librería de escaneo pesa más que TODA la PWA
 *      actual y descarga un modelo/WASM que en un teléfono de gama baja tarda
 *      en arrancar justo cuando hay un cliente esperando en el mesón.
 *   2. `BarcodeDetector` ya está en Chrome/Android, que es el caso real: la
 *      app se usa desde el teléfono del almacén.
 *   3. Si no está (Firefox, navegadores viejos), se DEGRADA (DEC-007): el
 *      Dueño escribe el código a mano o busca por nombre. La app NO se rompe.
 *
 * ── DECISIONES QUE ESTE ARCHIVO HACE CUMPLIR ──────────────────────────────
 *   DEC-C4-05.1 — DEGRADACIÓN ELEGANTE: sin API, sin cámara o sin HTTPS, se
 *                 ofrece el modo MANUAL. Nunca un error de consola sin salida.
 *   DEC-C4-05.2 — MENSAJES EN ESPAÑOL Y ACCIONABLES: 'NotAllowedError' se
 *                 traduce a "no diste permiso / está bloqueada", no al nombre
 *                 técnico en inglés. El Dueño necesita saber QUÉ HACER.
 *   DEC-C4-05.3 — ANTI-REBOTE: el detector entrega el mismo código muchas veces
 *                 por segundo (varios frames). Sin filtro, escanear una Coca
 *                 agregaría 15 Cocas a la canasta. Se ignora el mismo código
 *                 dentro de una ventana corta; pasado ese tiempo SÍ cuenta
 *                 (el Dueño puede querer vender 2 del mismo producto).
 *   DEC-C4-05.4 — CÓDIGO DESCONOCIDO: se DICE que no está registrado y se
 *                 conserva el código leído, para poder asignarlo a un producto.
 *                 NO se inventa ni se adivina un producto "parecido".
 *
 * ── REGLA DE ORO DEL CICLO DE VIDA (privacidad y batería) ──────────────────
 * La cámara se APAGA SIEMPRE: al cerrar el escáner, después de leer, y ante
 * cualquier error. Una cámara encendida olvidada consume batería y sigue
 * mostrando lo que enfoque. Por eso `parar()` es idempotente y `iniciar()`
 * limpia cualquier stream previo.
 *
 * API pública (window.FlujoStock.core.escaner):
 *   soportado()          → bool   (¿este navegador puede escanear?)
 *   decidirModo(opc)     → 'camara'|'manual'|'inseguro'
 *   mensajeDeError(err)  → string (español, accionable)
 *   opcionesDetector()   → object (formatos aceptados)
 *   interpretar(opc)     → {estado, productoId, codigo, mensaje}
 *   textoTutorial(modo)  → string
 *   iniciar/parar        → control real de la cámara (usan navigator.mediaDevices)
 * ============================================================ */
(function (global) {
  'use strict';

  /* ---------- utilidades defensivas ---------- */

  function str(x) { return (x === null || x === undefined) ? '' : String(x); }

  /** Normaliza un código igual que core.identificacion (autonomía del módulo). */
  function normalizarCodigo(c) {
    var IDm = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.identificacion;
    if (IDm && typeof IDm.normalizarCodigo === 'function') return IDm.normalizarCodigo(c);
    return str(c).toLowerCase().replace(/[\s\-._]/g, '');
  }

  /** Ventana del anti-rebote, en milisegundos.
   *  600 ms: suficiente para saltear los frames repetidos de un mismo enfoque,
   *  y lo bastante corto para que escanear dos veces el mismo producto sea
   *  un gesto natural (separar, volver a apuntar) sin sentirse bloqueado. */
  var VENTANA_REBOTE_MS = 600;

  /* ---------- capacidad del navegador ---------- */

  /**
   * ¿Este navegador puede escanear con cámara?
   * Requiere: la API BarcodeDetector Y acceso a cámara (mediaDevices).
   * NUNCA lanza: si algo falta, devuelve false y la app ofrece el modo manual.
   */
  function soportado() {
    var tieneDetector = (typeof global.BarcodeDetector === 'function');
    var tieneCamara = !!(global.navigator && global.navigator.mediaDevices &&
      typeof global.navigator.mediaDevices.getUserMedia === 'function');
    return tieneDetector && tieneCamara;
  }

  /** ¿La página está en contexto seguro? La cámara NO funciona en http:// salvo
   *  localhost. En el celular real es HTTPS; en pruebas locales puede no serlo. */
  function esContextoSeguro() {
    try {
      if (global.isSecureContext !== undefined) return !!global.isSecureContext;
      var loc = global.location;
      if (!loc) return false;
      var proto = str(loc.protocol);
      var host = str(loc.hostname);
      if (proto === 'https:') return true;
      if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
      return false;
    } catch (e) { return false; }
  }

  /**
   * Decide qué ofrecer al Dueño. Devuelve el MODO, para que la UI sepa qué
   * pintar sin repetir la lógica de capacidades.
   *   'camara'   → todo disponible
   *   'inseguro' → hay API pero la página no es segura (http): se explica
   *   'manual'   → no hay API o no hay cámara: escribir el código a mano
   */
  function decidirModo(opc) {
    opc = opc || {};
    var tieneDetector = (opc.tieneDetector !== undefined) ? !!opc.tieneDetector
      : (typeof global.BarcodeDetector === 'function');
    var tieneCamara = (opc.tieneCamara !== undefined) ? !!opc.tieneCamara
      : !!(global.navigator && global.navigator.mediaDevices);
    var seguro = (opc.esSeguro !== undefined) ? !!opc.esSeguro : esContextoSeguro();

    if (!tieneDetector || !tieneCamara) return 'manual';
    if (!seguro) return 'inseguro';
    return 'camara';
  }

  /* ---------- errores: de inglés técnico a español accionable ---------- */

  /**
   * Traduce un error de getUserMedia a un mensaje que el Dueño pueda USAR.
   * Los `name` son los reales que devuelve el navegador (DOMException).
   * DEC-C4-05.2: nunca se muestra el nombre técnico; siempre qué hacer.
   * @returns {string}
   */
  function mensajeDeError(err) {
    var nombre = str(err && err.name);

    if (nombre === 'NotAllowedError' || nombre === 'PermissionDeniedError') {
      return 'No diste permiso para usar la cámara, o está bloqueada. ' +
        'Ábrela desde el candado de la barra de direcciones y permite la cámara. ' +
        'Mientras tanto, escribe el código a mano.';
    }
    if (nombre === 'NotFoundError' || nombre === 'DevicesNotFoundError') {
      return 'Este dispositivo no tiene cámara disponible. ' +
        'Escribe el código a mano o busca el producto por su nombre.';
    }
    if (nombre === 'NotReadableError' || nombre === 'TrackStartError') {
      return 'La cámara está siendo usada por otra aplicación. ' +
        'Ciérrala y vuelve a intentar, o escribe el código a mano.';
    }
    if (nombre === 'OverconstrainedError' || nombre === 'ConstraintNotSatisfiedError') {
      return 'La cámara de este teléfono no cumple lo que se le pidió. ' +
        'Prueba de nuevo o escribe el código a mano.';
    }
    if (nombre === 'SecurityError') {
      return 'El navegador no permite usar la cámara en esta página. ' +
        'Debe abrirse con https:// (o desde el acceso directo instalado).';
    }
    if (nombre === 'AbortError') {
      return 'Se interrumpió el encendido de la cámara. Vuelve a intentar.';
    }
    return 'No se pudo abrir la cámara. Escribe el código a mano o busca el ' +
      'producto por su nombre.';
  }

  /** Formatos que aceptamos. Incluye los del retail chileno, los internos de
   *  proveedor/balanza, y QR (DEC-C5-02, 2026-09-24: el Dueño pidió "barra Y QR").
   *  Declararlos acota el trabajo del detector (más rápido en gama baja). */
  function opcionesDetector() {
    return {
      formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf',
                'codabar', 'qr_code']
    };
  }

  /* ---------- [DEC-C7-01] RECUPERACIÓN DE PERMISOS (2026-09-28) ----------
   * EL PROBLEMA REAL QUE RESUELVE ESTE BLOQUE
   * El Dueño reportó: «no hay botón para los permisos, ya que en algunos
   * dispositivos hay que ir fuera de la web para aceptarlos o lo toma como
   * amenaza». Diagnóstico auditado: NO era un botón que faltaba de verdad, era
   * un CALLEJÓN SIN SALIDA. Cuando el permiso se deniega, la app solo imprimía
   * texto; el navegador ya no vuelve a preguntar, y el Dueño queda fuera sin
   * saber a dónde ir.
   *
   * LÍMITE TÉCNICO INNEGOCIABLE (por eso NO hay un botón que "arregle" el
   * permiso): ninguna página web puede abrir los Ajustes del sistema ni la hoja
   * de permisos del navegador. Solo el navegador puede. Prometer un botón así
   * sería una PROMESA FALSA, y en este proyecto lo que no se puede, no se
   * imprime. Lo que SÍ se puede —y es lo que se hace acá— es:
   *   1. REINTENTAR de verdad (volver a llamar getUserMedia cuando el permiso
   *      ya fue concedido fuera de la app).
   *   2. Decir los pasos EXACTOS del navegador que el Dueño tiene en la mano,
   *      no un «ve a los ajustes» genérico que no sirve en Android.
   * ---------------------------------------------------------- */

  /**
   * ¿Qué navegador está usando? Importa porque los pasos para permitir la
   * cámara son DISTINTOS en cada uno, y un dato equivocado manda al Dueño a
   * buscar un menú que no existe (frustración → abandona el escáner).
   *
   * El orden de las comprobaciones NO es arbitrario: se prueba primero lo
   * ESPECÍFICO (Edge, Samsung, Opera) y al final lo GENÉRICO (Chrome, Safari),
   * porque varios de estos navegadores mienten y dicen ser otros (Samsung
   * Internet se identifica como Chrome; Edge también incluye "Chrome").
   *
   * @param {object} [nav]  navigator (inyectable para testear sin navegador)
   * @returns {object} {clave, nombre, enApp, ayuda:{android, ios}}
   */
  function detectarNavegador(nav) {
    var n = nav || global.navigator || {};
    var ua = str(n.userAgent);

    // ¿Está como APP INSTALADA? Cambia POR COMPLETO dónde vive el permiso:
    // en Android, la PWA instalada vive en su propio WebAPK (Ajustes del
    // sistema), NO en el menú del navegador. Sin este dato, la instrucción
    // más probable es justo la que no funciona.
    var standalone = (n.standalone === true) ||
      (global.matchMedia && typeof global.matchMedia === 'function' &&
       global.matchMedia('(display-mode: standalone)').matches) ||
      /(?:^|\s)(?:wv|WebAPK)(?:\s|$|\.)/.test(ua) ||
      str(ua).indexOf('; wv)') !== -1;

    var clave = 'otro';
    if (ua.indexOf('SamsungBrowser') !== -1) clave = 'samsung';
    else if (ua.indexOf('Edg') !== -1 || ua.indexOf('EdgA') !== -1) clave = 'edge';
    else if (ua.indexOf('OPR') !== -1 || ua.indexOf('Opera') !== -1) clave = 'opera';
    else if (ua.indexOf('Firefox') !== -1 || ua.indexOf('FxiOS') !== -1) clave = 'firefox';
    else if (ua.indexOf('Chrome') !== -1 || ua.indexOf('CriOS') !== -1) clave = 'chrome';
    else if (ua.indexOf('Safari') !== -1) clave = 'safari';

    var esIOS = /iPad|iPhone|iPod/.test(ua) || (n.platform === 'MacIntel' && n.maxTouchPoints > 1);

    var nombres = {
      chrome: 'Chrome', samsung: 'Samsung Internet', edge: 'Edge', opera: 'Opera',
      firefox: 'Firefox', safari: 'Safari', otro: 'el navegador'
    };

    // Pasos en ANDROID (identificador de menú de cada navegador, no invención).
    var android = {
      chrome: 'Toca el menú ⋮ (arriba a la derecha) → Ajustes → Permisos del sitio → Cámara → busca este sitio y elige Permitir.',
      samsung: 'Toca el menú ☰ → Ajustes → Sitios y descargas → Permisos del sitio → Cámara → busca este sitio y elige Permitir.',
      edge: 'Toca el menú ⋯ → Ajustes → Privacidad y seguridad → Permisos del sitio → Cámara → busca este sitio y elige Permitir.',
      opera: 'Toca el menú ⋮ → Ajustes → Permisos del sitio → Cámara → busca este sitio y elige Permitir.',
      firefox: 'Toca el menú ⋮ → Ajustes → Permisos → Cámara (o Permisos del sitio) → busca este sitio y elige Permitir.',
      safari: 'No es Safari: en Android abre la app en Chrome o Samsung Internet para usar la cámara.',
      otro: 'Toca el menú del navegador → Ajustes → Permisos del sitio → Cámara → elige Permitir para este sitio.'
    };

    // Pasos en iPHONE / iPAD. Safari NO tiene permisos por sitio dentro del
    // navegador: se activa para TODOS los sitios en Ajustes del sistema.
    var ios = {
      safari: 'Ajustes del iPhone → Safari → Cámara → pregunta o Permitir.',
      chrome: 'Ajustes del iPhone → Chrome → Cámara → activar.',
      edge: 'Ajustes del iPhone → Edge → Cámara → activar.',
      firefox: 'Ajustes del iPhone → Firefox → Cámara → activar.',
      otro: 'Ajustes del iPhone → el navegador que usas → Cámara → activar.'
    };

    return {
      clave: clave,
      nombre: nombres[clave] || nombres.otro,
      enApp: !!standalone,
      esIOS: !!esIOS,
      ayuda: {
        android: standalone
          ? 'Va a ser más fácil así: abre FlujoStock desde el navegador (Chrome), permite la ' +
            'cámara ahí, y la app instalada ya tendrá el permiso.'
          : (android[clave] || android.otro),
        ios: standalone
          ? 'Ajustes del iPhone → baja hasta FlujoStock → activar la cámara.'
          : (esIOS ? (ios[clave] || ios.otro) : (android[clave] || android.otro))
      }
    };
  }

  /**
   * Texto de recuperación cuando la cámara NO se puede encender. Devuelve algo
   * accionable según el MOTIVO y el navegador real del Dueño.
   *
   * @param {string} motivo  'permiso' (denegado/bloqueado) | 'inseguro' (http) |
   *                         'ocupada' | 'sin_camara' | 'desconocido'
   * @param {object} [nav]   navigator inyectable (tests)
   * @returns {{titulo:string, detalle:string, pasos:string[], reintentar:boolean}}
   *   `reintentar` dice si tiene sentido ofrecer el botón «Reintentar cámara»:
   *   sin HTTPS reintentar NO puede funcionar (mentir ahí gasta su paciencia).
   */
  function ayudaDePermiso(motivo, nav) {
    var info = detectarNavegador(nav);
    var pasos = [];

    if (motivo === 'inseguro') {
      return {
        titulo: 'Falta la conexión segura',
        detalle: 'La cámara solo funciona en sitios con https:// o desde el acceso ' +
          'directo que instalaste. Así como está abierta ahora, el celular no la va a ' +
          'permitir: no es una falla de este teléfono.',
        pasos: [
          'Cierra esta pestaña y abre la app con https:// (o desde el acceso directo instalado).',
          'Mientras tanto puedes escribir el código a mano acá abajo: la venta se hace igual.'
        ],
        reintentar: false   // sin contexto seguro reintentar es inútil: no se promete
      };
    }

    if (motivo === 'sin_camara') {
      return {
        titulo: 'Este dispositivo no tiene cámara',
        detalle: 'No se encontró ninguna cámara para usar. Pero puedes vender igual: ' +
          'escribe el código acá abajo o busca el producto por su nombre.',
        pasos: ['Escribe el código a mano (viene debajo del código de barras del envase).'],
        reintentar: false
      };
    }

    if (motivo === 'ocupada') {
      return {
        titulo: 'La cámara está ocupada',
        detalle: 'Otra aplicación la está usando en este momento.',
        pasos: [
          'Cierra la otra app que usa la cámara (cámara, WhatsApp, videollamada).',
          'Vuelve acá y toca «Reintentar cámara».'
        ],
        reintentar: true
      };
    }

    if (motivo === 'permiso') {
      pasos.push(info.esIOS ? info.ayuda.ios : info.ayuda.android);
      if (!info.enApp) {
        pasos.push('Si no aparece el sitio en esa lista, es porque todavía no lo bloqueaste: ' +
          'entonces basta con reintentar y elegir Permitir.');
      }
      pasos.push('En el celular, el permiso se pide UNA vez. Si lo dejaste en «Denegar», ' +
        'el navegador ya no pregunta más solo: hay que habilitarlo a mano como arriba.');
      return {
        titulo: 'La cámara está bloqueada',
        detalle: 'Le dijiste a ' + info.nombre + ' que no, o quedó bloqueada. Se arregla una ' +
          'sola vez y no se vuelve a pedir.',
        pasos: pasos,
        reintentar: true
      };
    }

    return {
      titulo: 'No se pudo abrir la cámara',
      detalle: 'Toca «Reintentar cámara». Si sigue igual, revisa los permisos del navegador.',
      pasos: [info.esIOS ? info.ayuda.ios : info.ayuda.android],
      reintentar: true
    };
  }

  /**
   * Traduce un error de getUserMedia a un MOTIVO conocido. Se separa de
   * `mensajeDeError` para que la UI pueda pedir los pasos correctos
   * (DEC-C7-01) sin parsear texto en español.
   * @returns {'permiso'|'sin_camara'|'ocupada'|'restricciones'|'desconocido'}
   */
  function motivoDeError(err) {
    var nombre = str(err && err.name);
    if (nombre === 'NotAllowedError' || nombre === 'PermissionDeniedError' ||
        nombre === 'SecurityError') return 'permiso';
    if (nombre === 'NotFoundError' || nombre === 'DevicesNotFoundError') return 'sin_camara';
    if (nombre === 'NotReadableError' || nombre === 'TrackStartError') return 'ocupada';
    if (nombre === 'OverconstrainedError' || nombre === 'ConstraintNotSatisfiedError') {
      return 'restricciones';
    }
    return 'desconocido';
  }

  /** ¿Este formato de BarcodeDetector es un QR? */
  function esFormatoQR(formato) {
    return str(formato).toLowerCase() === 'qr_code';
  }

  /* ---------- [DEC-C5-02] NORMALIZACIÓN POR FORMATO ----------
   * Un código de BARRAS es numérico (o alfanumérico de proveedor): da igual
   * '780 1234 567890' que '780-1234-567890' → los separadores son RUIDO y se
   * quitan (si no, el escáner no encuentra un producto que sí existe).
   *
   * Un QR es TEXTO LIBRE: puede traer una URL (`https://miweb.cl/p/123`), un
   * lote con guiones, o un JSON. Ahí el punto y el guion son PARTE DEL DATO:
   * quitarlos rompería la coincidencia con lo guardado. Por eso el QR se
   * normaliza SOLO con trim + minúsculas, conservando su contenido.
   * ---------------------------------------------------------- */
  var LARGO_MAX_CODIGO = 256;

  /**
   * [DEC-FS-11, 2026-10-02] ¿El valor PARECE un QR aunque el detector no lo diga?
   *
   * DEFECTO REAL QUE ESTO CORRIGE (reporte del dueño: «se registra en PC, pero
   * en cel Android app NO»): `leerFrames()` usa `primero.format` que reporta el
   * BarcodeDetector. En Chrome de ESCRITORIO ese campo siempre viene
   * (`'qr_code'`), pero en el **WebAPK de Android** hay versiones que lo
   * entregan **vacío**. Con `formato = ''`, `normalizarSegunFormato()` NO entra
   * en la rama QR y aplica la regla de la BARRA: **le borra los puntos y
   * guiones** al QR.
   *
   * Consecuencia: el mismo QR se guardaba DISTINTO según el aparato (con puntos
   * en PC, sin puntos en el celular) y al releerlo en el mesón no coincidía →
   * «no está en tu catálogo». La asimetría PC/Android salía de acá.
   *
   * Se infiere por CONTENIDO cuando el formato no viene: si al limpiar los
   * separadores NO queda solo dígitos, es texto libre (QR) y sus separadores
   * son parte del dato. Es la MISMA regla que usa `idCodigo()` en mod_carga
   * (DEC-C6-01) para decidir cómo guardar — así el alta y la lectura vuelven a
   * coincidir por construcción, en cualquier aparato.
   */
  function pareceQR(crudo, formato) {
    if (esFormatoQR(formato)) return true;
    // El detector SÍ dijo que es una barra: se respeta su dato.
    var f = str(formato).toLowerCase();
    if (f && f !== 'qr_code') return false;
    // Sin formato: se decide por contenido. Una barra queda solo dígitos tras
    // quitar separadores; cualquier otra cosa es texto libre.
    var s = str(crudo).replace(/^\s+|\s+$/g, '');
    if (!s) return false;
    return !/^\d+$/.test(normalizarCodigo(s));
  }

  /**
   * Normaliza lo leído aplicando la regla que corresponde a su formato.
   * @param {string} crudo    valor tal cual lo entregó el lector
   * @param {string} formato  formato reportado ('qr_code', 'ean_13', ...)
   * @returns {string}
   */
  function normalizarSegunFormato(crudo, formato) {
    var s = str(crudo);
    var limpio = s.replace(/^\s+|\s+$/g, '');
    if (!limpio) return '';
    // Acota el largo: un QR puede traer un texto enorme y no tiene sentido
    // guardarlo ni usarlo como clave de búsqueda.
    if (limpio.length > LARGO_MAX_CODIGO) limpio = limpio.slice(0, LARGO_MAX_CODIGO);
    // [DEC-FS-11] `pareceQR` cubre el caso del detector que no reporta formato
    // (WebAPK de Android), que antes mandaba el QR por la rama de la barra.
    if (pareceQR(limpio, formato)) return limpio.toLowerCase();
    return normalizarCodigo(limpio);
  }

  /* ---------- interpretación de lo leído ---------- */

  /**
   * Traduce el código leído en una DECISIÓN para la UI.
   *
   * @param {object} opc
   *   codigo       {string}  lo que entregó el lector
   *   catalogo     {Array}   productos locales
   *   indice       {Object}  salida de core.identificacion.indicePorCodigo
   *   escaneando   {bool}    si la cámara sigue activa
   *   ultimoCodigo {string}  último código aceptado (anti-rebote)
   *   ultimoTs     {number}  ms del último aceptado
   *   ahoraMs      {number}  ms actuales (inyectable para testear)
   * @returns {{estado:string, productoId:?string, codigo:string, mensaje:string}}
   *   estado: 'encontrado' | 'desconocido' | 'repetido' | 'invalido'
   */
  function interpretar(opc) {
    opc = opc || {};
    // [DEC-C5-02] El código se normaliza SEGÚN SU FORMATO: una barra pierde los
    // separadores; un QR los conserva (son parte del dato). Si se usara siempre
    // la regla de la barra, un QR con URL se guardaría sin puntos y el Dueño
    // vería un código que no reconoce.
    var codigo = normalizarSegunFormato(opc.codigo, opc.formato);

    // [ERROR] sin código no hay nada que hacer (nunca crashea)
    if (!codigo) {
      return { estado: 'invalido', productoId: null, codigo: '',
               mensaje: 'No se leyó ningún código.' };
    }

    // [GUARD] sin catálogo no se puede resolver: se trata como desconocido,
    // que es honesto (no se inventa un producto).
    var indice = opc.indice;
    var catalogo = opc.catalogo;
    if (!indice || !Array.isArray(catalogo)) {
      return { estado: 'invalido', productoId: null, codigo: codigo,
               mensaje: 'El catálogo aún no está cargado.' };
    }

    // [DEC-C4-05.3] ANTI-REBOTE: el detector entrega el mismo código en varios
    // frames seguidos. Se ignora el repetido dentro de la ventana; pasado el
    // tiempo, el mismo código vuelve a contar (vender 2 iguales).
    var ahoraMs = (opc.ahoraMs !== undefined && opc.ahoraMs !== null)
      ? Number(opc.ahoraMs)
      : (global.Date && Date.now ? Date.now() : 0);
    var ultimo = normalizarCodigo(opc.ultimoCodigo);
    if (opc.escaneando && ultimo && ultimo === codigo) {
      var ultimoTs = Number(opc.ultimoTs);
      if (isFinite(ultimoTs) && (ahoraMs - ultimoTs) < VENTANA_REBOTE_MS) {
        return { estado: 'repetido', productoId: null, codigo: codigo,
                 mensaje: '' };   // silencio: es el mismo frame, no un error
      }
    }

    // Buscar el producto por código EXACTO (DEC-C4-03.4)
    var IDm = global.FlujoStock && global.FlujoStock.core && global.FlujoStock.core.identificacion;
    var pid = null;
    if (IDm && typeof IDm.buscarPorCodigo === 'function') {
      pid = IDm.buscarPorCodigo(indice, codigo);
    } else {
      pid = (indice[codigo] === undefined) ? null : indice[codigo];
    }

    if (pid) {
      return { estado: 'encontrado', productoId: pid, codigo: codigo, mensaje: '' };
    }

    // [DEC-C4-05.4] Desconocido: se DICE, y se conserva el código leído para
    // que el Dueño pueda asignarlo a un producto. No se adivina.
    var comoQR = esFormatoQR(opc.formato);
    return {
      estado: 'desconocido',
      productoId: null,
      codigo: codigo,
      mensaje: (comoQR ? 'El QR ' : 'El código ') + codigo + ' no está en tu catálogo. ' +
        'Puedes agregarlo a un producto para que la próxima vez lo encuentre al instante.'
    };
  }

  /* ---------- textos de la pantalla ---------- */

  /** Qué decirle al Dueño. 'camara' = primera vez; 'manual' = respaldo. */
  function textoTutorial(modo) {
    if (modo === 'manual') {
      return 'Escribe el código de barras con el teclado (está debajo del código ' +
        'en el envase) o busca el producto por su nombre.';
    }
    if (modo === 'inseguro') {
      return 'La cámara solo funciona abriendo la app con https:// o desde el ' +
        'acceso directo que instalaste. Escribe el código a mano mientras tanto.';
    }
    return 'Apunta la cámara al código de barras o al QR. Se agrega solo cuando lo lee.';
  }

  /* ---------- CONTROL REAL DE LA CÁMARA ---------- */

  /** Stream activo y detector. Fuera del closure de la UI para poder SIEMPRE
   *  liberarlos (regla de oro: la cámara no queda encendida). */
  var streamActivo = null;
  var detectorActivo = null;
  var bucleActivo = false;
  var ultimoCodigoVisto = '';
  var ultimoTsAceptado = 0;

  /**
   * Enciende la cámara y empieza a leer.
   *
   * @param {object} opc
   *   video     {HTMLVideoElement}  dónde se muestra el video
   *   onCodigo  {Function}          se llama SOLO cuando hay decisión que tomar
   *                                 (encontrado/desconocido); NO con repetidos
   *   onEstado  {Function}          opcional: mensajes de estado/error
   *   catalogo  {Array}             para resolver el producto
   * @returns {Promise<{ok:boolean, modo:string, mensaje?:string}>}
   *   NUNCA rechaza: devuelve ok:false con mensaje en español, para que la UI
   *   no tenga que manejar excepciones de cámara (degradación elegante).
   */
  function iniciar(opc) {
    opc = opc || {};
    var modo = decidirModo({});

    if (modo === 'manual') {
      return Promise.resolve({
        ok: false, modo: 'manual',
        mensaje: 'Este navegador no puede leer códigos con la cámara. ' + textoTutorial('manual')
      });
    }
    if (modo === 'inseguro') {
      return Promise.resolve({
        ok: false, modo: 'inseguro',
        mensaje: 'La cámara necesita una conexión segura (https://). ' + textoTutorial('inseguro')
      });
    }

    // Limpia cualquier intento previo: evita dejar streams huérfanos encendidos
    parar();

    var video = opc.video;
    if (!video) {
      return Promise.resolve({ ok: false, modo: 'manual',
        mensaje: 'Falta el espacio donde mostrar la cámara.' });
    }

    return global.navigator.mediaDevices.getUserMedia({
      video: {
        // 'environment' = cámara trasera, que es la que se apunta al envase.
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    }).then(function (stream) {
      streamActivo = stream;
      try { video.srcObject = stream; } catch (e) { video.srcObject = stream; }
      // play() puede no existir en un video de prueba: no es motivo de fallo
      if (typeof video.play === 'function') {
        var p = video.play();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      }

      // Crea el detector con los formatos aceptados. Si el navegador tiene la
      // API pero rechaza estos formatos, se cae a 'manual' (no se rompe).
      try {
        detectorActivo = new global.BarcodeDetector(opcionesDetector());
      } catch (e) {
        try { detectorActivo = new global.BarcodeDetector(); }
        catch (e2) {
          parar();
          return { ok: false, modo: 'manual',
                   mensaje: 'Este navegador no puede leer códigos de barras. ' + textoTutorial('manual') };
        }
      }

      bucleActivo = true;
      ultimoCodigoVisto = '';
      ultimoTsAceptado = 0;
      leerFrames(opc);
      return { ok: true, modo: 'camara' };
    }).catch(function (err) {
      parar();   // pase lo que pase, no queda cámara encendida
      var msg = mensajeDeError(err);
      // [DEC-C7-01] Se adjunta el MOTIVO para que la UI arme el panel de
      // recuperación correcto (pasos del navegador real) sin tener que
      // interpretar el texto en español.
      var motivo = motivoDeError(err);
      if (typeof opc.onEstado === 'function') { try { opc.onEstado(msg); } catch (e) {} }
      return { ok: false, modo: 'manual', mensaje: msg, motivo: motivo, error: err };
    });
  }

  /** Bucle de lectura: pide un frame y vuelve a pedir. Se detiene con parar(). */
  function leerFrames(opc) {
    if (!bucleActivo || !detectorActivo) return;
    var video = opc.video;
    if (!video || !video.videoWidth) {
      // La cámara aún no entrega imagen: reintenta sin bloquear
      programar(function () { leerFrames(opc); }, 120);
      return;
    }
    var detector = detectorActivo;
    var promesa;
    try { promesa = detector.detect(video); }
    catch (e) { promesa = null; }

    if (!promesa || typeof promesa.then !== 'function') {
      programar(function () { leerFrames(opc); }, 200);
      return;
    }

    promesa.then(function (codigos) {
      if (!bucleActivo) return;
      if (Array.isArray(codigos) && codigos.length) {
        // Se toma el primero: es el que está centrado en el encuadre.
        var primero = codigos[0] || {};
        var raw = (primero.rawValue === undefined || primero.rawValue === null)
          ? '' : primero.rawValue;
        // [DEC-C5-02] El formato lo reporta el detector. Es lo que decide si el
        // valor se trata como código de barras (se limpian separadores) o como
        // QR (es texto libre y se conserva).
        var formato = primero.format || '';
        var codigo = normalizarSegunFormato(raw, formato);
        if (codigo) {
          var ahoraMs = (global.Date && Date.now) ? Date.now() : 0;
          var r = interpretar({
            codigo: codigo,
            formatos: opcionesDetector().formats,
            formato: formato,
            catalogo: opc.catalogo || [],
            indice: (global.FlujoStock.core.identificacion || {}).indicePorCodigo
              ? global.FlujoStock.core.identificacion.indicePorCodigo(opc.catalogo || [])
              : {},
            escaneando: true,
            ultimoCodigo: ultimoCodigoVisto,
            ultimoTs: ultimoTsAceptado,
            ahoraMs: ahoraMs
          });
          r.formato = formato || '';
          r.esQR = esFormatoQR(formato);
          // SOLO se avisa cuando hay algo que decidir: los repetidos se ignoran
          // en silencio (si no, el teléfono vibraría/avisaría 15 veces/segundo).
          if (r.estado === 'encontrado' || r.estado === 'desconocido') {
            ultimoCodigoVisto = codigo;
            ultimoTsAceptado = ahoraMs;
            if (typeof opc.onCodigo === 'function') {
              try { opc.onCodigo(r); } catch (e) {}
            }
          }
        }
      }
      programar(function () { leerFrames(opc); }, 200);
    }).catch(function () {
      // Un frame que falla no detiene el escaneo (el video sigue vivo)
      programar(function () { leerFrames(opc); }, 300);
    });
  }

  /** setTimeout tolerante (en un entorno sin timers no crashea). */
  function programar(fn, ms) {
    if (typeof global.setTimeout === 'function') global.setTimeout(fn, ms);
  }

  /**
   * APAGA la cámara. Es la regla de oro: se llama al cerrar, al leer, y ante
   * cualquier error. Idempotente: llamarla 2 veces no falla, llamarla sin haber
   * iniciado tampoco (así la UI puede llamarla sin condiciones).
   */
  function parar() {
    bucleActivo = false;
    detectorActivo = null;
    ultimoCodigoVisto = '';
    ultimoTsAceptado = 0;
    if (streamActivo) {
      try {
        if (typeof streamActivo.getTracks === 'function') {
          streamActivo.getTracks().forEach(function (t) {
            try { t.stop(); } catch (e) {}
          });
        } else if (typeof streamActivo.stop === 'function') {
          streamActivo.stop();
        }
      } catch (e) {}
      streamActivo = null;
    }
  }

  /** ¿Hay cámara encendida ahora mismo? (para que la UI pueda avisar/limpiar) */
  function activo() { return !!streamActivo || bucleActivo; }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.escaner = {
    soportado: soportado,
    esContextoSeguro: esContextoSeguro,
    decidirModo: decidirModo,
    mensajeDeError: mensajeDeError,
    // [DEC-C7-01] recuperación de permisos: motivo + pasos del navegador real
    motivoDeError: motivoDeError,
    detectarNavegador: detectarNavegador,
    ayudaDePermiso: ayudaDePermiso,
    opcionesDetector: opcionesDetector,
    esFormatoQR: esFormatoQR,
    normalizarSegunFormato: normalizarSegunFormato,
    interpretar: interpretar,
    textoTutorial: textoTutorial,
    iniciar: iniciar,
    parar: parar,
    activo: activo,
    _VENTANA_REBOTE_MS: VENTANA_REBOTE_MS,
    _LARGO_MAX_CODIGO: LARGO_MAX_CODIGO
  };
})(typeof window !== 'undefined' ? window : this);

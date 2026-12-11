/* ============================================================
 * CORE / escaner_ui.js — Overlay REUTILIZABLE del escáner
 *                         (DEC-C6-01: circuito del código)
 *                         (DEC-C7-01/02/03: tanda + permisos, 2026-09-28)
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 *
 * ── POR QUÉ EXISTE ESTE ARCHIVO ───────────────────────────────────────────
 * El Dueño destapó un hueco real (2026-09-24): el escáner SABÍA leer códigos,
 * pero NO había forma de GUARDAR un código en un producto. Los formularios de
 * alta y edición tenían el campo, pero con el teclado a mano — y un QR trae
 * `https://miweb.cl/p/123` (34 caracteres con `://` y puntos): teclearlo en un
 * teléfono, con un cliente esperando en el mesón, es imposible.
 *
 * ── LA DECISIÓN DE DISEÑO: UN OVERLAY, DOS CONTEXTOS ─────────────────────
 * El overlay vivía DENTRO de `mod_ventas.js`. Copiarlo en los otros módulos
 * habría creado 3 copias de ~50 líneas: rompe DRY y viola DEC-007 (los módulos
 * usan el `core`, no se copian entre sí). Se centraliza acá, con el mismo
 * patrón que `core.cifra` (DEC-029). El CONTEXTO decide qué hacer al leer:
 *
 *   contexto 'vender' → devuelve el código al llamador para AGREGAR A LA
 *                       CANASTA. Encadena lectura tras lectura (DEC-C7-02).
 *   contexto 'campo'  → devuelve el código PARA PONERLO EN UN FORMULARIO.
 *                       NO agrega nada a ninguna canasta: rellenar un campo no
 *                       es vender. Este es el contexto que faltaba.
 *
 * El overlay NO decide qué hacer con el código: lo ENTREGA al llamador vía
 * `onCodigo`. Así el módulo sigue siendo el dueño de su flujo (DEC-007).
 *
 * ── DEC-C7-02: POR QUÉ LA CÁMARA YA NO SE APAGA AL LEER (2026-09-28) ──────
 * El Dueño reportó: «debería salir el producto y aceptar tanda, agregar más y
 * el vuelto a entregar». La auditoría encontró el defecto de fondo, y no era
 * que faltara una pantalla:
 *
 *   1. Al leer, el overlay se CERRABA y apagaba la cámara. Vender 5 productos
 *      por QR eran 5 ciclos completos de abrir → apuntar → leer → cerrar.
 *   2. En Chile, las barandas de bebidas, cervezas y cecinas casi nunca traen
 *      código de barras: traen QR. El caso real del mesón es escanear 10 o 15
 *      QRs SEGUIDOS. El cierre automático castigaba exactamente ese caso.
 *   3. Al escanear, la app abría el acordeón del producto en la lista, o sea
 *      que ESCANEAR Y TOCAR EL PRODUCTO HACÍAN LO MISMO: el escáner obligaba a
 *      apuntar y DESPUÉS igual había que ir a buscar el botón. No ahorraba
 *      ningún toque.
 *
 * La regla DEC-C6-01.1 («la cámara se apaga siempre») NO se rompe: se
 * INTERPRETA BIEN. La regla nunca fue «apagar en cada frame», era «no dejarla
 * encendida al terminar». Ahora sigue encendida mientras dura LA TANDA y se
 * apaga al cobrar, al cancelar, al cerrar y ante cualquier error.
 *
 * ── DEC-C7-03: CONTADOR DE TANDA SIN UN PASO EXTRA ───────────────────────
 * En contexto 'vender' el overlay acepta `leerTanda()` — una función que
 * devuelve el estado de la canasta. Con eso pinta «En la tanda: N ítems ·
 * $total» y un botón «Cobrar», de modo que el Dueño ve lo que lleva SIN salir
 * del escáner. El overlay NO guarda la canasta (eso es del módulo): solo la
 * muestra. Es información, no estado duplicado.
 *
 * ── REGLAS QUE ESTE ARCHIVO HACE CUMPLIR ─────────────────────────────────
 *   DEC-C6-01.1 — La cámara SIEMPRE termina apagada (al cerrar, al cobrar,
 *                 ante error). `cerrar()` es idempotente.
 *   DEC-C6-01.2 — DEGRADACIÓN ELEGANTE (DEC-C4-05.1 / DEC-007): sin API, sin
 *                 cámara o sin HTTPS → modo MANUAL, con el respaldo de escribir
 *                 el código. El overlay SIEMPRE ofrece esa salida.
 *   DEC-C6-01.3 — El respaldo manual escribe en el campo si el llamador lo pide
 *                 (`alEscribir`).
 *   DEC-C7-01   — PERMISOS: si la cámara no enciende se muestra un panel con
 *                 «Reintentar cámara» (que reintenta DE VERDAD) y los pasos
 *                 EXACTOS del navegador detectado. Nunca un botón que prometa
 *                 abrir los Ajustes del sistema: eso es imposible desde la web.
 *
 * API pública (window.FlujoStock.core.escaner_ui):
 *   abrir(opc) → {cerrar()}   Abre el overlay. NUNCA lanza.
 *
 * opc:
 *   titulo    {string}   Título de la pantalla (default 'Escanear código')
 *   contexto  {string}   'vender' | 'campo' | 'seleccionar'  (decide QUÉ se
 *                        pinta después de leer)
 *   pintarTanda {Function} [DEC-C9-01] SOLO contexto 'seleccionar': el llamador
 *                        pinta su propia tarjeta y pie. Firma:
 *                          (resultado, estado, pintarTarjeta, pintarPie, buscarProducto, decir)
 *                        Si está presente, el pintado de la VENTA no se usa.
 *                        Así los dos flujos no pueden contaminarse entre sí.
 *   catalogo  {Array}    Productos locales, para resolver el código leído
 *   onCodigo  {Function} recibe {estado, productoId, codigo, mensaje, esQR, formato}
 *   alEscribir{Function} opcional: se llama al confirmar el campo manual
 *   textoManual {string} etiqueta del campo manual (default 'O escribe el código')
 *   // --- solo contexto 'vender' (DEC-C7-02/03) ---
 *   alAgregar {Function} recibe (resultado, cantidad) → el llamador agrega a su
 *                        canasta y devuelve el estado de la tanda (lo que
 *                        devuelva se pinta en el pie). Se encadena: la cámara
 *                        sigue encendida para el siguiente producto.
 *   leerTanda {Function} → {items:number, total:number} estado de la canasta
 *   alCobrar  {Function} se llama al tocar «Cobrar»: el llamador cierra este
 *                        overlay y abre el cobro (DEC-C7-04)
 *   alAsignar {Function} opcional: se llama con el código cuando el Dueño toca
 *                        «Agregarlo al catálogo» (cierra el escáner y lleva al
 *                        formulario con el código ya puesto)
 * ============================================================ */
(function (global) {
  'use strict';

  function str(x) { return (x === null || x === undefined) ? '' : String(x); }

  /** Escapa texto para inyectarlo en HTML (los códigos son datos del Dueño). */
  function esc(s) {
    return str(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Formatea CLP. Usa el formateador del proyecto si está; si no, deja el
   *  número tal cual (el overlay no puede depender de que tokens ya cargó). */
  function clp(core, n) {
    var t = core && core.tokens;
    if (t && typeof t.fmtCLP === 'function') { try { return t.fmtCLP(n); } catch (e) {} }
    return '$' + str(Math.round(Number(n) || 0));
  }

  /** ¿Hay un overlay ya abierto? Evita dos cámaras encendidas a la vez
   *  (dos MediaStream simultáneos en un teléfono de gama baja es pedir problemas). */
  var abierto = false;

  /**
   * Abre el overlay del escáner.
   * NUNCA lanza: si algo falta, avisa por el DOM y ofrece el modo manual.
   * @returns {{cerrar: Function}}
   */
  function abrir(opc) {
    opc = opc || {};
    var core = (global.FlujoStock && global.FlujoStock.core) || {};
    var EN = core.escaner;

    // [GUARD] Sin el motor del escáner no hay nada que abrir. Se dice, no se rompe.
    if (!EN || typeof EN.decidirModo !== 'function') {
      if (typeof opc.onCodigo === 'function') {
        try { opc.onCodigo({ estado: 'invalido', codigo: '', productoId: null,
          mensaje: 'El lector de códigos no está disponible. Escribe el código a mano.' }); }
        catch (e) {}
      }
      return { cerrar: function () {} };
    }

    // Una sola cámara a la vez: si ya hay un overlay, no se abre otro encima.
    if (abierto) return { cerrar: function () {} };

    var contexto = str(opc.contexto) || 'campo';
    var esVenta = (contexto === 'vender');
    // [DEC-C9-01] Contexto 'seleccionar': el escáner sirve para ELEGIR productos
    // de una lista (armar un pedido), no para cobrar ni para rellenar un campo.
    // Es un flujo con su PROPIA semántica: no hay precio ni total, y lo que
    // acumula es un pedido a un proveedor, no una canasta de venta.
    //
    // POR QUÉ ES UN CONTEXTO APARTE Y NO SE REUSA 'vender':
    //   'vender'   → cobra (pie con $total y botón Cobrar)
    //   'campo'    → rellena UN formulario (se cierra al leer)
    //   'seleccionar' → acumula una TANDA de pedido (cámara viva, sin dinero)
    // El pintado de Vender queda EXACTAMENTE como estaba: el llamador de
    // 'seleccionar' trae su propio `pintarTanda`, así que los defectos de un
    // flujo no pueden propagarse al otro (la venta es la pantalla raíz).
    var esSeleccion = (contexto === 'seleccionar');
    // Encadenado (cámara viva): venta y selección lo usan, campo NO.
    var encadena = (esVenta || esSeleccion) && (typeof opc.alAgregar === 'function');
    var titulo = str(opc.titulo) || 'Escanear código';
    var textoManual = str(opc.textoManual) || 'O escribe el código';
    var catalogo = Array.isArray(opc.catalogo) ? opc.catalogo : [];

    // El modo se decide con el motor, que ya maneja HTTPS/capacidades.
    var modo = EN.decidirModo({});

    var overlay = global.document.createElement('div');
    overlay.className = 'merma-modal scan-modal';
    overlay.setAttribute('data-scan-contexto', contexto);
    overlay.innerHTML = armazon(titulo, textoManual, esVenta, esSeleccion, modo);

    var msgEl = overlay.querySelector('[data-scan-msg]');
    var cajaVideo = overlay.querySelector('[data-scan-caja]');
    var video = overlay.querySelector('[data-scan-video]');
    var tarjetaEl = overlay.querySelector('[data-scan-tarjeta]');
    var ayudaEl = overlay.querySelector('[data-scan-ayuda]');
    var cerrarHecho = false;

    function decir(txt) { if (msgEl) msgEl.textContent = txt || ''; }

    /** Cierra y SIEMPRE apaga la cámara (DEC-C6-01.1). Idempotente. */
    function cerrar() {
      if (cerrarHecho) return;
      cerrarHecho = true;
      abierto = false;
      try { EN.parar(); } catch (e) {}
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }

    /** Entrega el código al llamador. El overlay NO decide qué hacer con él. */
    function entregar(r) {
      // [DEC-FS-08, 2026-10-01] ENTREGA AL FORMULARIO SI EL LLAMADOR LA PIDIÓ.
      //
      // DEFECTO REAL QUE ESTO CORRIGE (reportado por el dueño: «no funciona el
      // escáner, detecta el producto pero dice que no es registrado» + «no se
      // guarda por alguna razón»):
      //
      // El botón «Escanear» del formulario de alta abre el overlay con
      // `contexto:'campo'` y `alEscribir`, pero SIN `onCodigo`. Y `alEscribir`
      // solo se invocaba desde el camino MANUAL (`usarManual`). Al leer con la
      // CÁMARA, el flujo terminaba acá, buscaba `opc.onCodigo` —que en este
      // contexto no existe— y el código leído se DESCARTABA EN SILENCIO.
      // El producto se guardaba SIN código y el escáner lo declaraba
      // «no registrado» para siempre.
      //
      // El código se entrega TAL CUAL (sin `normalizarCodigo`): en un QR el
      // punto y el guion son parte del dato y borrarlos rompería la
      // coincidencia al volver a leerlo (DEC-C5-02). La normalización correcta
      // la aplica el formulario al guardar (`idCodigo` en mod_carga, DEC-C6-01).
      if (typeof opc.onCodigo === 'function') {
        try { opc.onCodigo(r); } catch (e) {}
        return;
      }
      // Sin onCodigo pero con alEscribir (contexto 'campo'): el formulario
      // quiere el texto para ponerlo en el campo. Se entrega y no se pierde.
      if (typeof opc.alEscribir === 'function' && r && (r.codigo || r.estado === 'desconocido')) {
        try { opc.alEscribir(r.codigo || ''); } catch (e) {}
      }
    }

    // Un código leído: se entrega y se cierra (la cámara no queda encendida).
    function aceptarLectura(r) {
      if (!r) return;
      if (r.estado === 'encontrado' || r.estado === 'desconocido') {
        cerrar();
        entregar(r);
        return;
      }
      if (r.estado === 'invalido' && r.mensaje) decir(r.mensaje);
      // 'repetido' se ignora en silencio (es el mismo frame).
    }

    /* ================= [DEC-C7-02] CONTEXTO VENDER: TANDA ENCADENADA =========
     * Acá NO se cierra al leer. La cámara queda viva para el siguiente
     * producto, que es el gesto real del mesón. Lo que se pinta es una
     * CONFIRMACIÓN de lo que acaba de entrar a la canasta, con la salida
     * inmediata («Cobrar») y sin pantallas intermedias que aprender.
     * ====================================================================== */

    /** Estado de la tanda según el llamador (el overlay solo lo MUESTRA). */
    function estadoTanda() {
      if (typeof opc.leerTanda !== 'function') return null;
      var e;
      try { e = opc.leerTanda(); } catch (x) { return null; }
      if (!e || typeof e !== 'object') return null;
      return { items: Number(e.items) || 0, total: Number(e.total) || 0 };
    }

    /**
     * Pinta la tarjeta de confirmación + el pie de tanda.
     * @param {string} cod
     * @param {object|null} prod    producto resuelto (null = desconocido)
     * @param {number} cantidad     cuántos del MISMO producto van ya en la canasta
     */
    function pintarTarjeta(cod, prod, cantidad) {
      if (!tarjetaEl) return;
      var nombre = prod ? str(prod.nombre) : '';
      var precio = prod ? Number(prod.precio) || 0 : 0;

      var html =
        '<div class="scan-ok">' +
          '<div class="scan-ok-lb">Agregado a la tanda</div>' +
          (prod
            ? '<div class="scan-ok-nom">' + esc(nombre) + '</div>' +
              '<div class="scan-ok-meta">' +
                (cantidad > 1 ? '<b class="scan-ok-qty">&times;' + cantidad + '</b> ' : '') +
                '<span class="scan-ok-precio">' + clp(core, precio) + '</span>' +
                (cantidad > 1
                  ? '<span class="scan-ok-sub">(' + clp(core, precio * cantidad) + ' en total)</span>'
                  : '') +
              '</div>'
            : '<div class="scan-ok-nom">' + esc(cod) + '</div>' +
              '<div class="scan-ok-meta">Este código no está en tu catálogo.</div>' +
              (typeof opc.alAsignar === 'function'
                ? '<button class="scan-acc-inline" data-scan-asignar type="button">' +
                  'Agregarlo a un producto</button>'
                : '')) +
        '</div>';

      tarjetaEl.innerHTML = html;
      tarjetaEl.hidden = false;

      var bAsig = tarjetaEl.querySelector('[data-scan-asignar]');
      if (bAsig) {
        bAsig.addEventListener('click', function () {
          var cb = opc.alAsignar;
          cerrar();
          try { cb(cod); } catch (e) {}
        });
      }

      // Si el producto NO existe, no se ofrece cobrar: no hay tanda que cobrar.
      if (!prod) {
        var pieNo = tarjetaEl.querySelector('[data-scan-pie]');
        if (pieNo) pieNo.hidden = true;
      }
    }

    /** Pinta (o refresca) el pie con el contador de la tanda y «Cobrar». */
    function pintarPie() {
      var pie = overlay.querySelector('[data-scan-pie]');
      if (!pie || !esVenta) return;
      var e = estadoTanda();
      if (!e || e.items <= 0) { pie.hidden = true; pie.innerHTML = ''; return; }
      pie.hidden = false;
      pie.innerHTML =
        '<div class="scan-pie-tanda">' +
          '<span class="scan-pie-it">En la tanda: <b>' + e.items + '</b> ' +
            (e.items === 1 ? 'ítem' : 'ítems') + '</span>' +
          '<span class="scan-pie-tot">' + clp(core, e.total) + '</span>' +
        '</div>' +
        '<button class="cta scan-pie-cobrar" data-scan-cobrar type="button">' +
          'Cobrar ' + clp(core, e.total) + '</button>';
      var b = pie.querySelector('[data-scan-cobrar]');
      if (b) {
        b.addEventListener('click', function () {
          var cb = opc.alCobrar;
          if (typeof cb !== 'function') return;
          cerrar();                    // apaga la cámara ANTES de cobrar
          try { cb(); } catch (x) {}
        });
      }
    }

    /** Lectura en contexto 'vender': agrega, confirma y SIGUE escaneando. */
    function aceptarEnVenta(r) {
      if (!r) return;
      // [DEC-FS-12, 2026-10-02] TRAZA VISIBLE DE LA LECTURA.
      //
      // POR QUÉ: el Dueño reportó «no funciona en Android, incluso en otros
      // dispositivos» y no había forma de ver QUÉ estaba leyendo el detector en
      // ese aparato (formato, valor crudo, valor normalizado). Sin ese dato se
      // diagnostica a ciegas, que es lo que venía pasando.
      //
      // Esta traza muestra en pantalla —sin PC ni DevTools— exactamente lo que
      // el escáner recibió y cómo lo interpretó. Es la «terminal» del celular.
      // Solo se muestra si el llamador la pide (`opc.traza`), para no ensuciar
      // la venta normal del almacenero.
      if (opc.traza && (r.estado === 'desconocido' || r.estado === 'encontrado')) {
        decir('Leí: ' + str(r.codigo).slice(0, 28) +
          ' · formato: ' + (r.formato || '(vacío)') +
          ' · ' + (r.esQR ? 'QR' : 'barra') +
          ' · ' + r.estado);
      }

      if (r.estado === 'invalido') { if (r.mensaje) decir(r.mensaje); return; }
      if (r.estado !== 'encontrado' && r.estado !== 'desconocido') return;

      // El llamador resuelve el producto y AGREGA a su canasta. Devuelve el
      // estado de la tanda ya actualizado (o nada si no quiere encadenar).
      var estado = null;
      if (typeof opc.alAgregar === 'function') {
        try { estado = opc.alAgregar(r); } catch (e) {}
      }

      // [DEC-C9-01] Si el llamador trae su PROPIO pintado (contexto
      // 'seleccionar'), se le delega y esta función no pinta nada: así el
      // pintado de la venta (precio, $total, «Cobrar») no se mezcla nunca con
      // el de un pedido, que no tiene dinero. Vender conserva su camino exacto.
      if (typeof opc.pintarTanda === 'function') {
        try { opc.pintarTanda(r, estado, pintarTarjeta, pintarPie, buscarProducto, decir); } catch (e) {}
        return;
      }

      // Sin `alAgregar` este overlay se comporta como antes (entrega y cierra):
      // así el contexto 'vender' no queda atado a un solo llamador.
      if (typeof opc.alAgregar !== 'function') {
        cerrar();
        entregar(r);
        return;
      }

      // La cámara SIGUE encendida: el mensaje invita al siguiente producto.
      decir('Sigue con el próximo, o toca Cobrar cuando termines.');

      var prod = null;
      var cantidad = 0;
      if (r.estado === 'encontrado') {
        prod = buscarProducto(r.productoId);
        cantidad = Number(estado && estado.cantidad) || 0;
      }
      pintarTarjeta(r.codigo, prod, cantidad);
      pintarPie();
    }

    /** Busca el producto en el catálogo local por id (para mostrar su nombre). */
    function buscarProducto(pid) {
      for (var i = 0; i < catalogo.length; i++) {
        if (str(catalogo[i] && catalogo[i].id) === str(pid)) return catalogo[i];
      }
      return null;
    }

    overlay.querySelector('[data-scan-cerrar]').addEventListener('click', cerrar);
    var bSalir = overlay.querySelector('[data-scan-salir]');
    if (bSalir) bSalir.addEventListener('click', cerrar);

    // ---- encendido de cámara o modo manual ----
    if (modo === 'manual' || modo === 'inseguro') {
      if (cajaVideo) cajaVideo.style.display = 'none';
      var motivoInicial = (modo === 'inseguro') ? 'inseguro' : 'manual';
      if (modo === 'inseguro') {
        // [DEC-C7-01] Falta HTTPS: panel explicativo (reintentar NO sirve acá).
        pintarAyuda(motivoInicial);
      } else {
        decir(typeof EN.textoTutorial === 'function'
          ? EN.textoTutorial('manual')
          : 'Escribe el código a mano.');
      }
    } else {
      decir('Apunta al código de barras o al QR del producto.');
      arrancarCamara();
    }

    /**
     * Enciende la cámara. Se extrajo a función PROPIA porque «Reintentar
     * cámara» tiene que poder volver a llamarla (DEC-C7-01): es el único
     * camino real de recuperación que existe desde una página web.
     */
    function arrancarCamara() {
      var inicio = EN.iniciar({
        video: video,
        catalogo: catalogo,
        onEstado: function (m) { decir(m); },
        onCodigo: function (r) {
          if (encadena) aceptarEnVenta(r);
          else aceptarLectura(r);
        }
      });

      inicio.then(function (res) {
        if (res && res.ok) {
          // Cámara viva: si había un panel de ayuda viejo, se retira.
          if (ayudaEl) { ayudaEl.hidden = true; ayudaEl.innerHTML = ''; }
          if (cajaVideo) cajaVideo.style.display = '';
          return;
        }
        if (cajaVideo) cajaVideo.style.display = 'none';
        pintarAyuda((res && res.motivo) || 'desconocido');
      }).catch(function () {
        if (cajaVideo) cajaVideo.style.display = 'none';
        pintarAyuda('desconocido');
      });
    }

    /**
     * [DEC-C7-01] Panel de recuperación de cámara.
     * NUNCA promete lo que la web no puede (abrir los Ajustes del sistema).
     * Ofrece lo que SÍ puede: reintentar de verdad + los pasos exactos.
     */
    function pintarAyuda(motivo) {
      if (!ayudaEl) return;
      var usarMotor = (typeof EN.ayudaDePermiso === 'function');
      var a = usarMotor ? EN.ayudaDePermiso(motivo) : null;
      var tituloA = a ? a.titulo : 'No se pudo abrir la cámara';
      var detalle = a ? a.detalle : (typeof EN.mensajeDeError === 'function'
        ? EN.mensajeDeError(null) : 'Escribe el código a mano.');
      var pasos = (a && Array.isArray(a.pasos)) ? a.pasos : [];
      var reintentar = a ? !!a.reintentar : false;

      ayudaEl.hidden = false;
      ayudaEl.innerHTML =
        '<div class="scan-ayuda-tit">' + esc(tituloA) + '</div>' +
        '<div class="scan-ayuda-det">' + esc(detalle) + '</div>' +
        (pasos.length
          ? '<ol class="scan-ayuda-pasos">' + pasos.map(function (p) {
              return '<li>' + esc(p) + '</li>';
            }).join('') + '</ol>'
          : '') +
        (reintentar
          ? '<button class="form-acc scan-ayuda-re" data-scan-reintentar type="button">' +
            (contexto === 'vender' ? 'Ya lo permití, reintentar cámara' : 'Reintentar cámara') +
            '</button>'
          : '');

      var bR = ayudaEl.querySelector('[data-scan-reintentar]');
      if (bR) {
        bR.addEventListener('click', function () {
          decir('Encendiendo la cámara…');
          ayudaEl.hidden = true;
          ayudaEl.innerHTML = '';
          if (cajaVideo) cajaVideo.style.display = '';
          arrancarCamara();
        });
      }
    }

    global.document.body.appendChild(overlay);
    abierto = true;

    // ---- campo manual ----
    var inpManual = overlay.querySelector('[data-scan-manual]');
    var usarManual = function () {
      var cod = str(inpManual && inpManual.value).replace(/^\s+|\s+$/g, '');
      if (!cod) { decir('Escribe el código del producto.'); return; }

      // Si el llamador quiere el texto tal cual (formulario), se le entrega
      // ANTES de intentar resolverlo: para rellenar un campo no hace falta que
      // el código exista en el catálogo (puede ser un producto nuevo).
      if (typeof opc.alEscribir === 'function') {
        try { opc.alEscribir(cod); } catch (e) {}
        cerrar();
        return;
      }

      // Sin los módulos de identificación no hay interpretación posible.
      // Se avisa con salida clara en vez de reventar (el botón se enlaza SIEMPRE).
      if (!core.identificacion || typeof core.identificacion.indicePorCodigo !== 'function') {
        decir('Escribe el código en el buscador de la pantalla de venta.');
        return;
      }
      var idx = core.identificacion.indicePorCodigo(catalogo);
      var r = EN.interpretar({ codigo: cod, catalogo: catalogo, indice: idx });

      // En venta o selección, el tecleo encadena igual que la cámara: no hay
      // razón para que un código escrito a mano se comporte distinto de uno leído.
      if (encadena) {
        if (r.estado === 'encontrado' || r.estado === 'desconocido') {
          aceptarEnVenta(r);
          if (inpManual) inpManual.value = '';
          return;
        }
        decir(r.mensaje || 'No se pudo interpretar el código.');
        return;
      }

      if (r.estado === 'encontrado' || r.estado === 'desconocido') { aceptarLectura(r); return; }
      decir(r.mensaje || 'No se pudo interpretar el código.');
    };
    var bBuscar = overlay.querySelector('[data-scan-buscar]');
    if (bBuscar) bBuscar.addEventListener('click', usarManual);
    if (inpManual) {
      inpManual.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); usarManual(); }
      });
      // Foco SOLO en modo manual: en modo cámara el Dueño apunta, no teclea,
      // y abrir el teclado taparía el video.
      if (modo === 'manual' || modo === 'inseguro') {
        try { inpManual.focus(); } catch (e) {}
      }
    }

    // El pie de tanda se pinta al abrir si ya venía algo en la canasta.
    // [DEC-C9-01] En 'seleccionar' el pie lo pinta el llamador con su
    // `pintarTanda` (sin datos al abrir): no se invoca `pintarPie` de venta.
    if (esVenta) pintarPie();
    else if (esSeleccion && typeof opc.pintarTanda === 'function') {
      try { opc.pintarTanda(null, null, pintarTarjeta, pintarPie, buscarProducto, decir); } catch (e) {}
    }

    return { cerrar: cerrar };
  }

  /**
   * Estructura HTML del overlay. Se separa de `abrir()` para que el flujo de
   * venta (con pie de tanda y tarjeta) y el de campo (solo el campo) queden
   * legibles y no se mezcle una condición más en medio de la lógica.
   */
  function armazon(titulo, textoManual, esVenta, esSeleccion, modo) {
    // [DEC-C9-01] Venta y selección comparten la ESTRUCTURA (tarjeta + pie):
    // las dos acumulan una tanda y las dos necesitan mostrar qué entró. Lo que
    // cambia es el CONTENIDO, y eso lo pinta el llamador con `pintarTanda`.
    var conTanda = (esVenta || esSeleccion);
    return '<div class="scan-pant' + (esVenta ? ' scan-pant-venta' : '') + '">' +
        '<div class="form-hd"><b>' + esc(titulo) + '</b>' +
          '<button class="merma-modal-cer" data-scan-cerrar aria-label="Cerrar">×</button></div>' +
        // [DEC-C7-02] Confirmación de lo que entró a la tanda. VA ANTES del video
        // a propósito: cuando ya se leyó algo, la confirmación es lo primero que
        // el Dueño mira (¿quedó bien?) y el video pasa a miniatura de esquina
        // (la clase de la caja la marca `marcarMiniatura`).
        (conTanda ? '<div class="scan-tarjeta" data-scan-tarjeta hidden></div>' : '') +
        '<div class="scan-video-caja" data-scan-caja>' +
          '<video data-scan-video playsinline muted></video>' +
          '<div class="scan-guia" aria-hidden="true"><span></span></div>' +
        '</div>' +
        // [DEC-C7-01] Panel de recuperación de permisos (oculto hasta que falle).
        '<div class="scan-ayuda" data-scan-ayuda hidden></div>' +
        '<div class="scan-msg" data-scan-msg></div>' +
        // Respaldo MANUAL: SIEMPRE presente, en cualquier modo (DEC-C6-01.2).
        '<label class="campo-form">' +
          '<span class="lb">' + esc(textoManual) + '</span>' +
          '<input class="campo-input" data-scan-manual type="text" ' +
            'placeholder="Ej: 7801234567890" autocomplete="off" spellcheck="false">' +
        '</label>' +
        '<button class="form-acc" data-scan-buscar style="margin-top:8px">Usar ese código</button>' +
        // Pie de tanda (venta y selección): contador + acción. En venta lo pinta
        // `pintarPie` (con $total y «Cobrar»); en selección lo pinta el llamador.
        (conTanda ? '<div class="scan-pie" data-scan-pie hidden></div>' : '') +
        '<button class="form-acc sec" data-scan-salir>' +
          (conTanda && modo !== 'manual' && modo !== 'inseguro'
            ? 'Terminar de escanear' : 'Cancelar') +
        '</button>' +
      '</div>';
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.escaner_ui = { abrir: abrir, _armazon: armazon };
})(typeof window !== 'undefined' ? window : this);

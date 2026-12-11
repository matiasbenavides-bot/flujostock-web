/* ============================================================
 * MÓDULO 7 — mod_datos.js (MIS DATOS)
 * Panel-resumen del negocio en el móvil.
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. NO importa otros módulos. Es SOLO LECTURA (reporte),
 * igual que mod_mermas: no escribe ninguna colección, sólo lee el
 * store y expone el estado del negocio.
 *
 * RESPONSABILIDAD (pendiente #2 de ESTADO-AVANCE, 2026-08-31):
 * Mostrar al almacenero, de una mirada, el estado de su negocio:
 *   1. Nombre del local (sesión).
 *   2. Total de productos en catálogo.
 *   3. Stock actual en tabla (por producto, con clasificación ABC).
 *   4. Ventas del mes (monto $ + ítems vendidos).
 *   5. Mermas del mes (monto $ + pérdidas contabilizadas).
 *   6. Solicitudes de compra (HONESTAS: sin colección aún, se
 *      habilita con la UI de solicitud de compra — pendiente #3).
 *   7. Estado de sincronización (pendientes en la cola offline).
 *
 * Entradas (lee): producto[], stock[], venta[], merma[], op_pendiente
 * Salidas (escribe): — (reporte de solo lectura)
 *
 * Convensión: usa sólo clases CSS existentes (.card, .prod, .pill,
 * .alert, .vacio) y tokens del core. NO define estilos nuevos ni
 * inline (canon de diseño único en css/main.css).
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_datos';
  var core = null;

  var ABC_ETQ = { A: 'Alto', B: 'Medio', C: 'Bajo' };
  var ABC_CLS = { A: 'pill a', B: 'pill b', C: 'pill c' };

  /**
   * B0.6 — ¿la sesión tiene el permiso? Consulta el catálogo `core.permisos`
   * (tolera roles viejos por alias y acepta N roles por empleado).
   * Nunca compara nombres de rol a mano: eso se rompe al renombrarlos.
   * @param {object} sesion
   * @param {string} permiso
   * @returns {boolean}
   */
  function tienePermiso(sesion, permiso) {
    if (!sesion) return false;
    var cat = (core && core.permisos) || null;
    var roles = [];
    if (Array.isArray(sesion.roles) && sesion.roles.length) roles = sesion.roles.slice();
    if (sesion.rol) roles.push(sesion.rol);
    if (!roles.length) return false;
    if (!cat) return false;
    return cat.tienePermiso(roles, permiso);
  }

  function entradas() { return ['producto', 'stock', 'venta', 'merma', 'op_pendiente', 'solicitud']; }
  function salidas() { return []; }   // solo lectura (reporte)

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  // P2#2 (DEC-039): aviso propio de la app (core.aviso) en vez del nativo alert.
  // Si no está (test sin confirm.js) degrada al alert nativo sin romper el flujo.
  function avisar(mensaje, detalle) {
    if (core && typeof core.aviso === 'function') {
      core.aviso({ titulo: 'Aviso', mensaje: mensaje, detalle: detalle || undefined });
      return;
    }
    if (typeof alert === 'function') alert(mensaje);
  }

  /* ---------- evento: refresco en tiempo real ---------- */
  // Escucha los cambios de stock/actividad del negocio para que los totales,
  // el stock por producto y la actividad del mes estén al día estando la vista
  // montada, sin re-montar (coherente con R2: comunicación por eventos; mismo
  // patrón que mod_mermas.onEvento, que llama a su pintado y éste se autoprotege
  // con getElementById cuando la vista no está en el DOM).
  function onEvento(ev) {
    if (!core) return;
    if (ev.tema === 'sync.pendiente') {
      // refresca sólo el bloque de sync; mantiene el resto de la vista
      refrescarSync();
    }
    if (ev.tema === 'solicitud.registrada') {
      // re-lee la colección de solicitudes y repinta el bloque
      core.store.all('solicitud').then(function (ss) { pintarSolicitudes(ss); });
    }
    // cambios que afectan totales / stock por producto / actividad del mes:
    // venta, merma, reposición (entrada de mercadería) y alta de productos.
    if (ev.tema === 'venta.registrada' || ev.tema === 'merma.registrada' ||
        ev.tema === 'reposicion.registrada' || ev.tema === 'carga.completada') {
      // repinta el resumen completo (lee del store; pintarTodos ya retorna si
      // la vista no está montada). Ítem P2 #4 (refresco en vivo R2).
      pintarTodos();
    }
  }

  /** lee la cola y pinta el estado de sync actual */
  function refrescarSync() {
    core.sync.pendientes().then(function (ops) {
      // solo si la vista está montada
      if (!document.getElementById('datos-sync')) return;
      pintarSync(ops.length);
    });
  }

  /** ts (segundos) del día 1 del mes en curso */
  function inicioMesTs() {
    var d = new Date();
    return Math.floor(new Date(d.getFullYear(), d.getMonth(), 1).getTime() / 1000);
  }

  /* ---------- vista: panel resumen ---------- */
  function activar() {
    return '' +
      '<h2 class="sec">Mis datos</h2>' +
      '<div class="card pad" style="margin-bottom:0">' +
        '<p style="font-size:13px;font-weight:700" id="datos-local">Cargando…</p>' +
      '</div>' +

      '<h2 class="sec">Productos</h2>' +
      '<div class="grid-2" style="margin-bottom:10px">' +
        '<div class="card pad" style="text-align:center"><div style="font-size:26px;font-weight:800;color:var(--brand-deep)" id="datos-total-prod">—</div>' +
          '<div style="font-size:11px;color:var(--ink-soft)">en catálogo</div></div>' +
        '<div class="card pad" style="text-align:center"><div style="font-size:26px;font-weight:800;color:var(--brand-deep)" id="datos-total-stock">—</div>' +
          '<div style="font-size:11px;color:var(--ink-soft)">unidades en stock</div></div>' +
      '</div>' +

      '<h2 class="sec">Stock por producto</h2>' +
      '<div id="datos-stock"><p class="vacio">Cargando…</p></div>' +

      '<h2 class="sec">Actividad del mes</h2>' +
      '<div class="card pad" id="datos-actividad" style="margin-bottom:10px">' +
        '<p class="vacio" style="padding:8px 0">Cargando…</p>' +
      '</div>' +

      '<h2 class="sec">Solicitudes de compra</h2>' +
      '<div id="datos-solicitudes"><p class="vacio">Cargando…</p></div>' +

      '<h2 class="sec">Sincronización</h2>' +
      '<div id="datos-sync" class="alert">' +
        '<span class="ic"></span><div><b>Consultando…</b><span>—</span></div>' +
      '</div>' +

      '<h2 class="sec">Conexión al servidor</h2>' +
      '<div class="card pad" id="datos-cuenta" style="margin-bottom:10px">Cargando…</div>' +

      '<h2 class="sec">Datos de demo</h2>' +
      '<div class="card pad" style="margin-bottom:10px">' +
        '<p style="font-size:12.5px;color:var(--ink-soft);margin-bottom:10px">' +
        'Estás viendo productos de ejemplo (demo). Puedes descartarlos y ' +
        'empezar con tu catálogo real cuando quieras.</p>' +
        '<button class="btn danger" id="btn-reset-demo">Descartar datos de demo</button>' +
      '</div>';
  }

  function despuesMontar() {
    pintarTodos();
    // ----------------------- cuenta / conexión -----------------------
    pintarCuenta();
    // modo dueño: si es empresa_admin conectado, carga cuenta + cajeros
    cargarModoDueno();
    var btnGuardarUrl = document.getElementById('btn-guardar-url');
    if (btnGuardarUrl) btnGuardarUrl.addEventListener('click', guardarUrl);
    var btnLogin = document.getElementById('btn-login');
    if (btnLogin) btnLogin.addEventListener('click', hacerLogin);
    var btnSalir = document.getElementById('btn-salir-cuenta');
    if (btnSalir) btnSalir.addEventListener('click', salirCuenta);
    var btnDesconectar = document.getElementById('btn-desconectar');
    if (btnDesconectar) btnDesconectar.addEventListener('click', salirCuenta);
    // botón de reset de la demo (seed.limpiar)
    var btn = document.getElementById('btn-reset-demo');
    if (btn && core.seed && typeof core.seed.limpiar === 'function') {
      btn.addEventListener('click', function () {
        core.seed.limpiar().then(function () {
          core.events.emit('datos.limpios', {});
          pintarTodos();   // repinta el resumen (ahora vacío)
        });
      });
    }
  }

  /* ---------- CUENTA / CONEXIÓN AL SERVIDOR (Bloque C) ----------
   * Configura el destino del sync (URL del backend) y el login.
   * Estados: (1) sin URL → pedir URL; (2) URL sin token → pedir email+pass;
   *          (3) URL + token → conectado, botón desconectar. */
  function pintarCuenta() {
    var cont = document.getElementById('datos-cuenta');
    if (!cont) return;
    var sesion = core.session.datos();
    var url = sesion.apiBaseURL || '';
    var token = sesion.apiToken || null;

    if (!url) {
      cont.innerHTML =
        '<p style="font-size:12.5px;color:var(--ink-soft);margin-bottom:8px">' +
          'Configura el servidor al que se enviarán las ventas y el stock. ' +
          'En desarrollo local: <b>http://localhost:8081</b> (o la IP de tu PC ' +
          'para probar desde el celular). Cuando tengas el VPS desplegado, pega ' +
          'su URL (ej. https://flujostock.cl).</p>' +
        '<input id="cuenta-url" type="text" placeholder="https://api.flujostock.cl" ' +
          'style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line);' +
          'border-radius:10px;font-size:14px;margin-bottom:8px" />' +
        '<button class="btn go" id="btn-guardar-url" style="width:100%">Guardar servidor</button>';
      return;
    }
    // tiene URL
    if (!token) {
      cont.innerHTML =
        '<p style="font-size:12.5px;color:var(--ink-soft);margin-bottom:8px">' +
          'Servidor: <b>' + url + '</b>. Conéctate para sincronizar.</p>' +
        '<input id="cuenta-email" type="email" placeholder="email" ' +
          'style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line);' +
          'border-radius:10px;font-size:14px;margin-bottom:8px" />' +
        '<input id="cuenta-pass" type="password" placeholder="contraseña" ' +
          'style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line);' +
          'border-radius:10px;font-size:14px;margin-bottom:8px" />' +
        '<button class="btn go" id="btn-login" style="width:100%">Conectar</button>' +
        '<button class="btn" id="btn-desconectar" style="width:100%;margin-top:6px">Cambiar servidor</button>';
      return;
    }
    // conectado
    cont.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">' +
        '<div><b style="color:var(--brand-deep)">Conectado</b>' +
          '<div style="font-size:12px;color:var(--ink-soft)">' + url + '</div></div>' +
        '<span class="pill a">' + (tienePermiso(sesion, 'empleado.gestionar') ? 'dueño' : 'en línea') + '</span></div>' +
      '<button class="btn" id="btn-salir-cuenta" style="width:100%">Desconectar cuenta</button>';

    // MODO DUEÑO (B5 · DEC-032): si el conectado puede gestionar empleados
    // (hoy: emprendedor), ofrece ver SU cuenta/plan y sus empleados.
    // B0.6: la condición es el PERMISO, no el nombre del rol — así no se
    // rompe cuando un rol se renombra o cuando alguien tiene varios roles.
    if (tienePermiso(sesion, 'empleado.gestionar') && sesion.apiToken) {
      cont.innerHTML +=
        '<h2 class="sec" style="margin-top:18px">Tu negocio (modo dueño)</h2>' +
        '<div id="datos-dueno" class="card pad" style="margin-bottom:10px">' +
          '<p style="font-size:12.5px;color:var(--ink-soft)">Cargando…</p></div>';
    }
  }

  /* ---------- MODO DUEÑO: carga cuenta + cajeros de SU empresa ----------
   * Cuando el usuario conectado es empresa_admin, consume los endpoints del
   * backend /api/empresa/cuenta y /api/empresa/cajeros (ya implementados) para
   * mostrar un panel-resumen de su plan/pagos y un listado de sus cajeros.
   * Es SOLO LECTURA (transparencia); la gestión (alta/baja/editar) vendrá en un
   * bloque posterior. Cualquier error degrada con mensaje (no rompe el resto). */
  function cargarModoDueno() {
    if (!core || !core.transporte || typeof core.transporte.getAutenticado !== 'function') return;
    var sesion = core.session.datos();
    if (!(tienePermiso(sesion, 'empleado.gestionar') && sesion.apiToken)) return;
    var cont = document.getElementById('datos-dueno');
    if (!cont) return;

    cont.innerHTML = '<p style="font-size:12.5px;color:var(--ink-soft)">Consultando tu cuenta…</p>';

    function errHtml(err) {
      return '<p style="font-size:13px;color:var(--danger);margin:0">No se pudo cargar: ' +
        String((err && err.message) || err) + '</p>';
    }

    // cuenta (plan, estado, próximo vencimiento)
    var cuentaP = core.transporte.getAutenticado('/api/empresa/cuenta')
      .catch(function (e) { return { _err: e }; });
    // cajeros de la empresa
    var cajerosP = core.transporte.getAutenticado('/api/empresa/cajeros')
      .catch(function (e) { return { _err: e }; });

    Promise.all([cuentaP, cajerosP]).then(function (res) {
      var cuenta = res[0], cajeros = res[1];
      var html = '';

      if (cuenta && cuenta._err) {
        html += '<p style="font-size:13px;color:var(--danger);margin:0 0 8px">' +
          'Cuenta: no se pudo cargar (' + String(cuenta._err.message) + ').</p>';
      } else if (cuenta && cuenta.empresa) {
        var estado = cuenta.empresa.estado === 'suspendida'
          ? '<span class="pill c">suspendida</span>'
          : (cuenta.empresa.estado === 'gracia'
            ? '<span class="pill b">en gracia</span>'
            : '<span class="pill a">al día</span>');
        var planNombre = (cuenta.plan && cuenta.plan.nombre) || '—';
        var precio = core.tokens ? core.tokens.fmtCLP(cuenta.plan && cuenta.plan.precio_clp) : ('$' + (cuenta.plan && cuenta.plan.precio_clp));
        var prox = '—';
        if (cuenta.proxima_vencimiento) {
          try {
            prox = new Date(cuenta.proxima_vencimiento).toLocaleDateString('es-CL');
          } catch (e) { prox = ''; }
        }
        html +=
          '<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px dashed var(--line)">' +
            '<span style="font-size:12.5px;color:var(--ink-soft)">Plan</span>' +
            '<b>' + planNombre + ' · ' + (precio || '—') + '</b></div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px dashed var(--line)">' +
            '<span style="font-size:12.5px;color:var(--ink-soft)">Estado de pago</span>' +
            estado + '</div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0">' +
            '<span style="font-size:12.5px;color:var(--ink-soft)">Próximo vencimiento</span>' +
            '<b>' + prox + '</b></div>';
      } else {
        html += '<p style="font-size:12.5px;color:var(--ink-soft);margin:0 0 6px">Sin información de cuenta.</p>';
      }

      // cajeros
      html += '<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line)">' +
        '<div style="font-weight:700;font-size:12.5px;margin-bottom:6px">Tus cajeros</div>';
      if (cajeros && cajeros._err) {
        html += '<p style="font-size:12px;color:var(--danger);margin:0">No se pudieron cargar.</p>';
      } else if (!cajeros || !cajeros.length) {
        html += '<p style="font-size:12px;color:var(--ink-soft);margin:0">Aún no tienes cajeros. La gestión para agregarlos llegará en pantalla aparte.</p>';
      } else {
        cajeros.forEach(function (c) {
          var on = c.activo !== false;
          html += '<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px dashed var(--line)">' +
            '<div style="min-width:0"><div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
              (c.nombre || 'Cajero') + '</div>' +
              '<div style="font-size:11px;color:var(--ink-soft);overflow:hidden;text-overflow:ellipsis">' + (c.email || '') + '</div></div>' +
            '<span class="' + (on ? 'pill a' : 'pill c') + '" style="flex:none">' + (on ? 'activo' : 'inactivo') + '</span></div>';
        });
      }
      html += '</div>';

      // ---- B6: PAGO DEL MES (DEC-039) ----
      // El dueño paga su suscripción desde acá. Se inserta ANTES de cerrar el
      // contenedor para que quede dentro de "Tu negocio".
      html += bloquePago(cuenta);

      cont.innerHTML = html || '<p class="vacio">Sin datos.</p>';

      // Enganchar el botón de pago (existe recién después del innerHTML).
      var btnPagar = document.getElementById('btn-pagar-mes');
      if (btnPagar) btnPagar.addEventListener('click', iniciarPago);
      var btnComprobante = document.getElementById('btn-enviar-comprobante');
      if (btnComprobante) btnComprobante.addEventListener('click', enviarComprobante);
    }).catch(function (err) {
      cont.innerHTML = errHtml(err);
    });
  }

  /* ============================================================
   * B6 — PAGO DEL MES DESDE LA APP (DEC-039)
   *
   * Lo que el almacenero ve según su situación:
   *   - pago en revisión  → «tu pago está en revisión», sin botón
   *   - al día            → puede pagar el próximo mes igual
   *   - vencida/gracia    → botón destacado + aviso
   *   - suspendida        → aviso de que la cuenta está bloqueada
   *
   * REGLA: la app NUNCA dice «pago confirmado». Sólo el dueño de la
   * plataforma lo confirma al ver la plata. Acá se dice «en revisión».
   * ============================================================ */
  function bloquePago(cuenta) {
    if (!cuenta || cuenta._err) return '';

    var precio = cuenta.precio_clp || (cuenta.plan && cuenta.plan.precio_clp) || 0;
    var fmt = (core.tokens && core.tokens.fmtCLP)
      ? core.tokens.fmtCLP(precio) : ('$' + precio);

    var situacion = cuenta.situacion || '';
    var enRevision = cuenta.pago_en_revision;
    var canales = cuenta.canales || {};

    var h = '<div style="margin-top:14px;padding-top:12px;border-top:2px solid var(--line)">' +
            '<div style="font-weight:700;font-size:13.5px;margin-bottom:8px">Pagar mi mes</div>';

    // --- pago esperando confirmación ---
    if (enRevision) {
      var fechaRev = '';
      try { fechaRev = new Date(enRevision.fecha).toLocaleDateString('es-CL'); } catch (e) {}
      h += '<div class="card pad" style="background:#fff8e6;border:1px solid #ffe0a3">' +
             '<div style="font-weight:700;font-size:13px;color:#8a6a1f;margin-bottom:4px">' +
               'Tu pago está en revisión' +
             '</div>' +
             '<div style="font-size:12.5px;color:var(--ink-soft);line-height:1.6">' +
               'Enviamos tu comprobante el ' + fechaRev + '. En cuanto se confirme, ' +
               'tu cuenta se renueva sola.' +
             '</div></div>' +
           '</div>';
      return h;
    }

    // --- aviso según situación ---
    if (situacion === 'suspendida') {
      h += '<p style="font-size:12.5px;color:var(--danger);margin:0 0 8px;line-height:1.6">' +
           'Tu cuenta está suspendida por pago pendiente. Puedes ver tus datos, ' +
           'pero no registrar ventas hasta regularizar.</p>';
    } else if (situacion === 'vencida' || situacion === 'en_gracia') {
      h += '<p style="font-size:12.5px;color:#8a6a1f;margin:0 0 8px;line-height:1.6">' +
           'Tu mes está por vencer o vencido. Paga para seguir operando sin cortes.</p>';
    } else if (situacion === 'sin_pago') {
      h += '<p style="font-size:12.5px;color:var(--ink-soft);margin:0 0 8px;line-height:1.6">' +
           'Todavía no registramos un pago tuyo.</p>';
    }

    // --- monto ---
    h += '<div style="display:flex;justify-content:space-between;align-items:baseline;' +
         'padding:8px 0;border-bottom:1px dashed var(--line)">' +
           '<span style="font-size:12.5px;color:var(--ink-soft)">Monto del mes</span>' +
           '<b style="font-size:17px">' + fmt + '</b></div>';

    // --- botón ---
    if (canales.khipu || canales.transferencia) {
      h += '<button class="btn" id="btn-pagar-mes" ' +
           'style="width:100%;min-height:48px;font-size:16px;margin-top:12px">' +
             'Pagar ' + fmt + '</button>';
    } else {
      h += '<p style="font-size:12.5px;color:var(--ink-soft);margin:10px 0 0;line-height:1.6">' +
           'El pago en línea todavía no está habilitado. Escribe al administrador ' +
           'para coordinar.</p>';
    }

    h += '</div>';
    return h;
  }

  /** Pide al backend que abra el cobro y decide qué pantalla mostrar. */
  function iniciarPago() {
    if (!core.transporte || typeof core.transporte.postAutenticado !== 'function') {
      if (core.aviso) core.aviso('Esta versión de la app no puede pagar. Actualízala.');
      return;
    }
    var btn = document.getElementById('btn-pagar-mes');
    if (btn) { btn.disabled = true; btn.textContent = 'Abriendo…'; }

    core.transporte.postAutenticado('/api/pago/iniciar', {})
      .then(function (r) {
        if (!r) throw new Error('Sin respuesta del servidor');

        // Khipu: se abre la pasarela.
        if (r.canal === 'khipu' && r.url_pago) {
          window.location.href = r.url_pago;
          return;
        }

        // Transferencia: se muestran los datos y el campo de comprobante.
        if (r.canal === 'transferencia' && r.datos) {
          pintarDatosTransferencia(r);
          return;
        }

        throw new Error('No se pudo iniciar el pago');
      })
      .catch(function (e) {
        if (btn) { btn.disabled = false; btn.textContent = 'Reintentar'; }
        if (core.aviso) core.aviso(traducirErrorPago(e));
      });
  }

  /** Muestra banco/datos y pide el comprobante. */
  function pintarDatosTransferencia(r) {
    var cont = document.getElementById('datos-dueno');
    if (!cont) return;
    var d = r.datos || {};
    var fmt = (core.tokens && core.tokens.fmtCLP)
      ? core.tokens.fmtCLP(r.monto) : ('$' + r.monto);

    var h = '<div style="margin-top:14px;padding-top:12px;border-top:2px solid var(--line)">' +
            '<div style="font-weight:700;font-size:13.5px;margin-bottom:8px">Transferir ' + fmt + '</div>' +
            '<div class="card pad" style="background:var(--brand-soft,#eef6e4);margin-bottom:10px">';

    if (d.banco) h += linea('Banco', d.banco);
    if (d.tipo) h += linea('Tipo de cuenta', d.tipo);
    if (d.numero) h += linea('Número', d.numero);
    if (d.rut) h += linea('RUT', d.rut);
    if (d.titular) h += linea('Titular', d.titular);
    if (d.email) h += linea('Correo', d.email);

    h += '</div>' +
      '<label style="display:block;font-size:13px;margin:12px 0 5px">' +
        'Pega aquí el número o link del comprobante</label>' +
      '<input type="text" id="pago-comprobante" placeholder="Ej: operación 8827" ' +
        'style="width:100%;min-height:48px;font-size:16px;padding:10px 12px;' +
        'border:1px solid var(--line);border-radius:10px">' +
      '<button class="btn" id="btn-enviar-comprobante" ' +
        'style="width:100%;min-height:48px;font-size:16px;margin-top:12px">' +
        'Ya transferí, enviar comprobante</button>' +
      '<p style="font-size:11.5px;color:var(--ink-soft);margin:10px 0 0;line-height:1.6">' +
        'Tu cuenta se activa cuando se confirme la transferencia. ' +
        'Este comprobante no reemplaza una boleta.</p>' +
      '</div>';

    cont.innerHTML = h;
    var btn = document.getElementById('btn-enviar-comprobante');
    if (btn) btn.addEventListener('click', enviarComprobante);
  }

  function linea(etq, val) {
    return '<div style="display:flex;justify-content:space-between;gap:10px;padding:5px 0;' +
           'border-bottom:1px dashed rgba(0,0,0,.08)">' +
             '<span style="font-size:12.5px;color:var(--ink-soft)">' + etq + '</span>' +
             '<b style="font-size:13px;text-align:right;word-break:break-all">' + val + '</b>' +
           '</div>';
  }

  function enviarComprobante() {
    var inp = document.getElementById('pago-comprobante');
    var btn = document.getElementById('btn-enviar-comprobante');
    var val = inp ? String(inp.value || '').trim() : '';
    if (!val) {
      if (core.aviso) core.aviso('Escribe el número o link del comprobante.');
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }

    core.transporte.postAutenticado('/api/pago/comprobante', { comprobante: val })
      .then(function (r) {
        if (core.aviso) {
          core.aviso((r && r.mensaje) || 'Comprobante recibido.');
        }
        cargarModoDueno();   // refresca: ahora muestra «en revisión»
      })
      .catch(function (e) {
        if (btn) { btn.disabled = false; btn.textContent = 'Reintentar'; }
        if (core.aviso) core.aviso(traducirErrorPago(e));
      });
  }

  /** Traduce errores de pago a lenguaje accionable. */
  function traducirErrorPago(err) {
    var m = String((err && (err.error || err.message)) || '');
    if (!m) return 'No se pudo completar el pago. Revisa tu conexión.';
    if (m.indexOf('Ya hay un pago') !== -1) return 'Ya enviaste un pago. Espera la confirmación.';
    if (m.indexOf('no está configurado') !== -1) return 'El pago en línea no está habilitado todavía. Escribe al administrador.';
    if (m.indexOf('Solo el dueño') !== -1) return 'Solo el dueño del almacén puede pagar.';
    if (m.indexOf('401') !== -1) return 'Tu sesión venció. Vuelve a entrar.';
    if (m.indexOf('fetch') !== -1 || m.indexOf('conexión') !== -1) return 'Sin conexión. Intenta cuando vuelva la señal.';
    return m;
  }

  function guardarUrl() {
    var inp = document.getElementById('cuenta-url');
    var url = (inp && inp.value || '').trim().replace(/\/+$/, '');
    if (!url) { avisar('Escribe la URL del servidor.'); return; }
    core.session.guardar({ apiBaseURL: url }).then(function () {
      if (core.transporte) core.transporte.configurar({ baseURL: url });
      pintarCuenta();
    });
  }

  function hacerLogin() {
    var email = document.getElementById('cuenta-email');
    var pass = document.getElementById('cuenta-pass');
    if (!email || !email.value) { avisar('Escribe tu email.'); return; }
    if (!pass || !pass.value) { avisar('Escribe tu contraseña.'); return; }
    var btn = document.getElementById('btn-login');
    if (btn) btn.textContent = 'Conectando…';
    core.transporte.loginEmpresa(email.value.trim(), pass.value)
      .then(function (r) {
        if (!r.ok) {
          avisar('No se pudo conectar: ' + (core.traducirErrorLogin ? core.traducirErrorLogin(r.error) : (r.error || 'error')));
          if (btn) btn.textContent = 'Conectar';
          return;
        }
        pintarCuenta();
        // intenta vaciar la cola pendiente con la sesión ya autenticada
        core.sync.sincronizar();
      });
  }

  function salirCuenta() {
    // Cierra la sesión por tenant: limpia identidad y vuelve a la pantalla de
    // login (recarga). La URL del servidor se conserva para re-conectar rápido.
    core.session.guardar({
      apiToken: null, localId: null, rol: null,
      empresaId: null, nombreEmpresa: null, empresaEstado: null
    }).then(function () {
      location.reload();
    });
  }

  /* ---------- datos agregados ---------- */
  function pintarTodos() {
    var store = core.store;
    var tokens = core.tokens;
    var inicio = inicioMesTs();
    var s = new Date();
    s.setHours(0, 0, 0, 0); // no usado; solo asegura determinismo

    var localEl      = document.getElementById('datos-local');
    var totalProdEl  = document.getElementById('datos-total-prod');
    var totalStockEl = document.getElementById('datos-total-stock');
    var stockEl      = document.getElementById('datos-stock');
    var activEl      = document.getElementById('datos-actividad');

    Promise.all([
      core.session.cargar(),
      store.all('producto'),
      store.all('stock'),
      store.all('venta'),
      store.all('merma'),
      store.all('solicitud'),
      core.sync.pendientes()
    ]).then(function (r) {
      var sesion = r[0], productos = r[1], stocks = r[2], ventas = r[3], mermas = r[4], solicitudes = r[5], pend = r[6];

      // nombre del local
      if (localEl) localEl.textContent = sesion.nombreLocal || 'Mi Almacén';

      // totales
      var totalStock = stocks.reduce(function (a, s) { return a + (Number(s.qty) || 0); }, 0);
      if (totalProdEl) totalProdEl.textContent = productos.length;
      if (totalStockEl) totalStockEl.textContent = Math.round(totalStock);

      // stock por producto (tabla resumen ordenada por stock desc)
      if (stockEl) {
        if (!productos.length) {
          stockEl.innerHTML = '<p class="vacio">Sin productos en catálogo. Carga tus productos en "Carga".</p>';
        } else {
          var stockPorId = {};
          stocks.forEach(function (s) { stockPorId[s.productoId] = Number(s.qty) || 0; });
          var filas = productos
            .map(function (p) {
              return {
                id: p.id, nombre: p.nombre, qty: stockPorId[p.id] || 0,
                abc: p.abc || 'C', granel: p.unidad === 'granel_kg'
              };
            })
            .sort(function (a, b) { return b.qty - a.qty; })
            .slice(0, 50)   // máx 50 en gama baja (no abrumar el render)
            .map(function (f) {
              var cls = ABC_CLS[f.abc] || 'pill c';
              var etq = ABC_ETQ[f.abc] || 'Bajo';
              var suf = f.granel ? ' kg' : ' un';
              return '<div class="prod" style="margin-bottom:5px">' +
                '<div class="nm"><b>' + f.nombre + '</b>' +
                '<span>stock ' + f.qty + suf + ' · <span class="' + cls + '">' + etq + '</span></span></div>' +
                '<div class="pr"><b>' + (f.granel ? f.qty + ' kg' : f.qty + ' un') + '</b></div>' +
              '</div>';
            }).join('');
          stockEl.innerHTML = filas || '<p class="vacio">Sin stock registrado.</p>';
        }
      }

      // actividad del mes: ventas y mermas
      if (activEl) {
        var ventasMes = ventas.filter(function (v) { return v.ts >= inicio; });
        var mermasMes = mermas.filter(function (m) { return m.ts >= inicio; });
        var totalVentas = ventasMes.reduce(function (a, v) { return a + (Number(v.monto) || 0); }, 0);
        var totalMermas = mermasMes.reduce(function (a, m) { return a + (Number(m.monto) || 0); }, 0);
        var ítemesVendidos = ventasMes.reduce(function (a, v) { return a + (Number(v.qty) || 0); }, 0);

        activEl.innerHTML =
          '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px dashed var(--line)">' +
            '<span style="font-size:12.5px">Ventas registradas</span>' +
            '<b style="color:var(--brand-deep)">' + tokens.fmtCLP(totalVentas) + '</b></div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px dashed var(--line)">' +
            '<span style="font-size:12.5px">Unidades vendidas</span>' +
            '<b>' + ítemesVendidos + '</b></div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px dashed var(--line)">' +
            '<span style="font-size:12.5px">Mermas del mes</span>' +
            '<b style="color:var(--danger)">-' + tokens.fmtCLP(totalMermas) + '</b></div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0">' +
            '<span style="font-size:12.5px">Pérdidas</span>' +
            '<b>' + mermasMes.length + ' registro(s)</b></div>';
      }

      // estado de sync
      pintarSync(pend.length);
      // solicitudes de compra (colección real, pendiente #3 resuelto)
      pintarSolicitudes(solicitudes);
    }).catch(function (err) {
      console.error('[mod_datos] error al pintar resumen:', err);
      if (activEl) activEl.innerHTML = '<p class="vacio">No se pudo cargar el resumen.</p>';
    });
  }

  /** pinta el estado de la cola de sync (pendientes offline) */
  function pintarSync(totalPendientes) {
    var cont = document.getElementById('datos-sync');
    if (!cont) return;
    var online = global.navigator && global.navigator.onLine !== false;
    var ic = core.icons.bien;
    var estado = 'Sincronizado';
    var detalle = 'Todo enviado.';
    var cls = 'good';
    if (totalPendientes > 0) {
      var envio = online ? 'se enviará al conectarse al servidor' : 'esperando conexión';
      ic = core.icons.alerta;
      estado = totalPendientes + ' operación(es) pendiente(s)';
      detalle = envio;
      cls = 'med';
    }
    cont.className = 'alert ' + cls;
    cont.innerHTML =
      '<span class="ic" style="background:var(--brand-soft);color:var(--brand-deep)">' + ic + '</span>' +
      '<div><b>' + estado + '</b><span>' + detalle + '</span></div>';
  }

  function desactivar() {
    // nada que limpiar: módulo de solo lectura.
  }

  /** pinta el bloque de solicitudes de compra (colección real, pendiente #3) */
  function pintarSolicitudes(ss) {
    var cont = document.getElementById('datos-solicitudes');
    if (!cont) return;
    var lista = ss || [];
    var pendientes = lista.filter(function (s) { return s.estado === 'pendiente'; }).length;
    var total = lista.length;

    if (!total) {
      cont.innerHTML = '<div class="alert med" style="margin-bottom:10px">' +
        '<span class="ic" style="background:var(--brand-soft);color:var(--brand-deep)">' +
          core.icons.reloj + '</span>' +
        '<div><b>Sin solicitudes registradas</b>' +
        '<span>Pide mercadería en "Reposición → Solicitar".</span></div>' +
      '</div>';
      return;
    }
    cont.innerHTML =
      '<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px dashed var(--line)">' +
        '<span style="font-size:12.5px">Total solicitado</span>' +
        '<b style="color:var(--brand-deep)">' + total + '</b></div>' +
      '<div style="display:flex;justify-content:space-between;padding:4px 0">' +
        '<span style="font-size:12.5px">Pendientes</span>' +
        '<b>' + pendientes + '</b></div>' +
      '<p style="font-size:11.5px;color:var(--ink-soft);margin-top:6px;padding:6px 8px;background:var(--surface-soft);border-radius:8px">' +
        'Gestiona cada solicitud en "Reposición → Solicitar".</p>';
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Mis datos',
    icono: 'logo',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    // Expuesto para las pruebas del bloque de pago (B6): permite verificar
    // la pantalla sin montar todo el módulo (que requiere el DOM completo).
    _cargarModoDueno: cargarModoDueno,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

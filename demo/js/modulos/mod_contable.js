/* ============================================================
 * MÓDULO — mod_contable.js (CAJA Fase 3: CONTABLE "¿cuánto gané?")
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa el CORE.
 * NO importa otros módulos.
 *
 * RESPONSABILIDAD (DEC-C3-01, DEC-047, DEC-050):
 *   Mostrar el RESULTADO del período: ingresos − costo = margen,
 *   menos las PÉRDIDAS por merma = resultado.
 *   - LEE DEL STORE LOCAL (offline-first, DEC-001): funciona sin señal.
 *   - Si hay red, CONCILIA con `GET /api/caja/tandas` (histórico largo).
 *
 * REGLA P0 (DEC-047): las ventas SIN costo histórico (`costoUnitario` null,
 *   anteriores a CAJA-3) NO se cuentan como costo $0 — se EXCLUYEN del margen
 *   y se informa cuántas quedan fuera, con su porcentaje de cobertura.
 *   Un margen "limpio" que oculte el hueco sería una mentira.
 *
 * Toda la lógica vive en core/contable.js (PURO, testeado).
 * Este módulo SOLO pinta y maneja eventos de UI.
 *
 * Entradas (lee): venta[], merma[]
 * Salidas (escribe): — (solo lectura)
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_contable';
  var core = null;

  var cache = { ventas: [], mermas: [], productos: [], fiados: [], cobranzas: [] };
  var periodo = 'mes';        // hoy | semana | mes | mesAnterior

  function entradas() { return ['venta', 'merma', 'fiado', 'cobranza']; }
  function salidas() { return []; }   // solo lectura

  function init(_core) {
    core = _core;
    return Promise.resolve();
  }

  /* ===================== carga local (offline-first) ===================== */

  /**
   * Carga los datos LOCALES del período.
   *
   * DEC-FS-14 (2026-12-04): se agregan `fiado` y `cobranza` SOLO para pintar
   * la cuenta aparte. NO entran a `resumenPeriodo` ni al margen: la regla del
   * Dueño es que la plata del fiado entra cuando se COBRA, y eso se muestra
   * aparte para que la ganancia no cambie de sentido.
   */
  function cargarLocal() {
    var store = core.store;
    return Promise.all([
      store.all('venta'),
      store.all('merma'),
      store.all('producto'),    // 2026-12-04: para detectar los que NO tienen costo
      store.all('fiado'),       // DEC-FS-14: deuda viva (cuenta aparte)
      store.all('cobranza'),    // DEC-FS-14: plata que SÍ entró por cobros
      store.all('factura_proveedor'),  // DEC-FS-18: el pasivo
      store.all('proveedor')    // DEC-FS-18: solo para poner el nombre
    ]).then(function (r) {
      cache.ventas = r[0] || [];
      cache.mermas = r[1] || [];
      cache.productos = r[2] || [];
      cache.fiados = r[3] || [];
      cache.cobranzas = r[4] || [];
      cache.facturas = r[5] || [];
      cache.proveedores = r[6] || [];
      return cache;
    });
  }

  /**
   * Productos SIN costo conocido (`costo` null/ausente).
   *
   * POR QUÉ (2026-12-04): la venta de un producto sin costo NO cuenta para
   * la ganancia — `core.contable` la excluye a propósito (DEC-047), porque
   * inventarle costo $0 haría mentir el margen. El resultado es que el
   * almacenero ve "Ganancia calculada sobre 3 de 12 ventas" y no sabe POR
   * QUÉ. Este listado responde esa pregunta y permite arreglarla en el acto.
   *
   * Solo se cuentan los `null` (sin dato). Un `0` NO se toca: puede ser un
   * costo real (producto regalado) y afirmar lo contrario sería cambiarle
   * el sentido al dato del dueño.
   */
  function productosSinCosto() {
    return (cache.productos || []).filter(function (p) {
      return p && (p.costo === null || p.costo === undefined || p.costo === '');
    });
  }

  /* ===================== vista ===================== */

  /**
   * Bloque «lo que debes» dentro de la pantalla de Ganancia (DEC-FS-18).
   *
   * POR QUÉ VIVE ACÁ Y NO SOLO EN SU PANTALLA: el almacenero abre «¿Cuánto
   * gané?» y la primera duda es siempre la misma — *«¿pero a esto ya le
   * restaste lo que debo al proveedor?»*. La respuesta tiene que estar al
   * lado de la cifra, no en otro módulo.
   *
   * Lo que NO hace: restar nada del margen. El margen de arriba queda igual.
   * Si no hay facturas anotadas devuelve '' para no llenar la pantalla de
   * ceros que no significan nada.
   */
  function bloqueDeuda() {
    var P = core.pasivo;
    if (!P || typeof P.calcular !== 'function') return '';

    // `tokens` es local a `pintar()`: acá hay que pedirlo de nuevo.
    // (Defecto medido en pantalla: sin esta línea la función lanzaba
    // ReferenceError y la pantalla entera caía en «No se pudo leer los datos».)
    var tokens = core.tokens;

    var r = P.calcular({
      facturas: cache.facturas,
      fiados: cache.fiados,
      ventas: cache.ventas,
      mermas: cache.mermas
    });

    if (r.facturas === 0) return '';

    var desglose = P.porProveedor(cache.facturas, cache.proveedores)
      .slice(0, 4)
      .map(function (g) {
        return '<div class="cont-linea"><span>' + g.nombre +
          (g.vencidas ? ' <b class="neg">vencida</b>' : '') +
          '</span><b>' + tokens.fmtCLP(g.saldo) + '</b></div>';
      }).join('');

    return '<h2 class="sec">Lo que debes</h2>' +
      '<div class="card pad">' +
        '<div class="cont-res"><b>Deuda con proveedores</b>' +
          '<span class="val' + (r.facturasVencidas ? ' neg' : '') + '" id="cont-pasivo">' +
          tokens.fmtCLP(r.pasivo) + '</span></div>' +
        desglose +
        '<div class="nota" id="cont-pasivo-nota" style="margin-top:10px">' +
          '<b>Esta deuda ya está descontada.</b> ' +
          'El costo de la mercadería se cuenta cuando vendes, no cuando pagas. ' +
          'Pagar la factura baja la deuda y NO baja tu ganancia: es la misma plata, ' +
          'solo que sale del bolsillo.' +
        '</div>' +
      '</div>';
  }

  function activar() {
    return '' +
      '<h2 class="sec">¿Cuánto gané?</h2>' +
      '<div class="subtab" id="cont-periodos">' +
        '<button class="subtab-btn" data-per="hoy">Hoy</button>' +
        '<button class="subtab-btn" data-per="semana">7 días</button>' +
        '<button class="subtab-btn on" data-per="mes">Este mes</button>' +
        '<button class="subtab-btn" data-per="mesAnterior">Mes pasado</button>' +
      '</div>' +
      '<div id="cont-cuerpo"><p class="vacio">Cargando…</p></div>';
  }

  function despuesMontar() {
    var sel = document.getElementById('cont-periodos');
    if (sel) {
      sel.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('[data-per]') : null;
        if (!btn) return;
        Array.prototype.forEach.call(sel.children, function (b) { b.classList.remove('on'); });
        btn.classList.add('on');
        periodo = btn.dataset.per;
        pintar();
      });
    }
    cargarLocal().then(pintar).catch(function (err) {
      console.error('[mod_contable] error al cargar:', err);
      var el = document.getElementById('cont-cuerpo');
      if (el) el.innerHTML = '<p class="vacio">No se pudo leer los datos.</p>';
    });
  }

  /* ===================== pintado ===================== */

  function pintar() {
    var el = document.getElementById('cont-cuerpo');
    if (!el) return;   // vista no montada (refresco por evento)

    var C = core.contable;
    var tokens = core.tokens;
    var rango = C.rangoDe(periodo, tokens.ahora());
    var r = C.resumenPeriodo(cache.ventas, cache.mermas, rango);

    // ---------- aviso de productos SIN COSTO (2026-12-04) ----------
    // Va PRIMERO, antes de cualquier número: si hay productos sin costo, la
    // ganancia que se muestra abajo está calculada sobre una parte de las
    // ventas y el dueño tiene que saberlo antes de leer la cifra.
    var faltanCosto = productosSinCosto();
    var bloqueFalta = faltanCosto.length
      ? '<div class="nota warn" id="cont-falta-costo">' +
          '<b>' + faltanCosto.length + ' producto(s) sin costo</b>' +
          'Su venta NO cuenta para la ganancia, porque no se sabe cuánto te costaron. ' +
          'Mientras no pongas el costo, la cifra de abajo queda incompleta.' +
          '<button class="btn sec" id="cont-ir-costos" style="margin-top:9px">Completar costos</button>' +
        '</div>'
      : '';

    // ---------- sin datos ----------
    if (!r.ventas && !r.mermas) {
      el.innerHTML = bloqueFalta + '<p class="vacio">Sin ventas en este período.</p>';
      enlazarCostos();
      return;
    }

    // ---------- sin costo histórico (cobertura 0) ----------
    var bloqueMargen;
    if (r.margen === null) {
      // NUNCA se muestra $0: no se puede afirmar el margen
      bloqueMargen =
        '<div class="card pad" style="text-align:center;margin-bottom:12px">' +
          '<p style="font-size:13px;color:var(--ink-soft);margin:0">' +
          'Todavía no se puede calcular la ganancia: las ventas de este período no tienen ' +
          'el costo registrado (se empezó a guardar desde CAJA-3).' +
          '</p></div>';
    } else {
      bloqueMargen =
        '<div class="cont-res"><b>Ganancia</b><span class="val ' + (r.margen < 0 ? 'neg' : '') + '" id="cont-margen">' +
          tokens.fmtCLP(r.margen) + '</span></div>' +
        '<div class="cont-linea"><span>Vendido</span><b>' + tokens.fmtCLP(r.ingresos) + '</b></div>' +
        '<div class="cont-linea"><span>− Costo de lo vendido</span><b>' + tokens.fmtCLP(r.costo) + '</b></div>' +
        (r.perdidas
          ? '<div class="cont-linea"><span>− Pérdidas por merma (' + r.mermas + ')</span><b class="neg">' +
             tokens.fmtCLP(r.perdidas) + '</b></div>'
          : '') +
        (r.perdidas
          ? '<div class="cont-linea total"><span>Resultado</span><b>' + tokens.fmtCLP(r.resultado) + '</b></div>'
          : '') +
        '<div class="cont-linea"><span>IVA débito (informativo)</span><b>' + tokens.fmtCLP(r.iva) + '</b></div>';
    }

    // ---------- aviso de cobertura (P0: NUNCA ocultar el hueco) ----------
    var aviso = '';
    if (r.sinCosto > 0 && r.ventas > 0) {
      var pct = Math.round(r.cobertura * 100);
      aviso =
        '<div class="cont-aviso">' +
          '<b>Ganancia calculada sobre ' + r.conCosto + ' de ' + r.ventas + ' ventas (' + pct + '%)</b>' +
          '<span>' + r.sinCosto + ' venta(s) quedan fuera porque son anteriores a la ' +
          'incorporación del costo. Nunca se cuentan como costo $0.</span>' +
        '</div>';
    }

    // ---------- bloque PASIVO (DEC-FS-18, 2026-12-04) ----------
    // Va pegado al margen porque es la duda que el almacenero siempre tiene:
    // «¿lo que debo al proveedor ya está descontado de mi ganancia?».
    // La respuesta es SÍ, y está escrita para que no vuelva a preguntarla:
    // el costo se contó al VENDER, el pago solo mueve la deuda.
    var bloquePasivo = bloqueDeuda(rango);
    var grupos = C.agruparPorPeriodo(cache.ventas, 'mes').slice(0, 6);

    el.innerHTML =
      bloqueFalta + bloqueMargen + aviso + bloqueFiados(rango) + bloquePasivo +
      '<h2 class="sec">Resumen del período</h2>' +
      '<div class="card pad">' +
        '<div class="cont-linea"><span>Ventas registradas</span><b>' + r.ventas + '</b></div>' +
        '<div class="cont-linea"><span>Con costo conocido</span><b>' + r.conCosto + '</b></div>' +
        (r.perdidas ? '<div class="cont-linea"><span>Pérdidas (mermas)</span><b>' + r.mermas + '</b></div>' : '') +
      '</div>' +
      '<h2 class="sec">Por mes</h2>' +
      (grupos.length
        ? grupos.map(filaPeriodo).join('')
        : '<p class="vacio">Sin meses con ventas.</p>');

    // El aviso trae botón: se engancha DESPUÉS de escribir el HTML.
    enlazarCostos();
  }

  /* ===================== cuenta aparte de FIADOS (DEC-FS-14) ===================== */

  /**
   * Números de la cuenta de fiados del período. PURO y testable sin DOM.
   *
   * POR QUÉ VA APARTE Y NO DENTRO DEL MARGEN (decisión del Dueño, 2026-12-04):
   *   «la plata no debería de entrar a no ser que paguen mitad o parcial»
   *
   * Un fiado NO es ingreso cuando se vende: es una deuda. Entra a la caja
   * cuando el cliente paga, y solo por lo que paga. Si se sumara al vendido,
   * la ganancia mostraría plata que el almacenero NO tiene en el bolsillo —
   * que es exactamente el defecto del margen inventado que ya se corrigió una
   * vez con el costo null.
   *
   * DEUDA VIVA vs COBRADO: son dos cosas distintas y NUNCA se restan entre sí.
   *   - `deuda`    = lo que le deben HOY (aún no es plata)
   *   - `cobrado`  = lo que SÍ entró en este período (esto sí es plata)
   *
   * @param {Array} fiados      colección `fiado`
   * @param {Array} cobranzas   colección `cobranza`
   * @param {{desde:number,hasta:number}} rango  ts en SEGUNDOS
   * @returns {{deuda, cobrado, cobros, pendientes, clientes, hayDatos}}
   */
  function cuentaFiados(fiados, cobranzas, rango) {
    // DEGRADACIÓN ELEGANTE (DEC-007): si `core.fiados` no cargó (script caído,
    // caché viejo del service worker), esta función NO debe tumbar la pantalla
    // de ganancia — que es la que importa. Devuelve ceros y `hayDatos:false`,
    // así el bloque simplemente no se pinta.
    var F = core && core.fiados;
    if (!F) {
      return { deuda: 0, cobrado: 0, cobros: 0, pendientes: 0, clientes: 0, hayDatos: false };
    }

    var lista = Array.isArray(fiados) ? fiados : [];
    var cobs = Array.isArray(cobranzas) ? cobranzas : [];

    var r = F.resumen(lista);
    var caja = F.cajaDelDia(cobs, rango || {});

    return {
      deuda: r.deuda,                 // lo que le deben (NO es plata todavía)
      cobrado: caja.entro,            // lo que entró en el período (ES plata)
      cobros: caja.cobros,
      pendientes: r.pendientes,
      clientes: r.clientes,
      hayDatos: lista.length > 0 || cobs.length > 0
    };
  }

  /**
   * Pinta la cuenta aparte de fiados.
   *
   * TEXTOS CLAVE (no cosmética): el Dueño tiene que entender en 3 segundos por
   * qué la ganancia de arriba NO incluye lo fiado. Si esta pantalla dijera solo
   * «te deben $50.000», parecería plata disponible. Se dice explícitamente que
   * NO está cobrado y que cuenta cuando pagan.
   */
  function bloqueFiados(rango) {
    if (!core.fiados) return '';    // degradación elegante (DEC-007)

    var n = cuentaFiados(cache.fiados, cache.cobranzas, rango);
    if (!n.hayDatos) return '';     // sin fiados, la pantalla no cambia

    var tokens = core.tokens;
    var lineas =
      '<div class="cont-linea"><span>Te deben (sin cobrar)</span><b id="cont-fiado-deuda">' +
        tokens.fmtCLP(n.deuda) + '</b></div>' +
      '<div class="cont-linea"><span>Te pagaron este período</span><b class="pos" id="cont-fiado-cobrado">' +
        tokens.fmtCLP(n.cobrado) + '</b></div>';

    if (n.cobros > 0) {
      lineas += '<div class="cont-linea"><span>Cobros recibidos</span><b>' + n.cobros + '</b></div>';
    }

    return '<h2 class="sec">Fiados (cuenta aparte)</h2>' +
      '<div class="card pad" id="cont-fiados">' +
        lineas +
        '<div class="cont-aviso">' +
          '<b>Lo fiado NO está incluido en la ganancia de arriba</b>' +
          '<span>La mercadería salió, pero la plata todavía no entró. Cuenta ' +
          'como ingreso recién cuando el cliente paga, y solo por lo que paga.</span>' +
        '</div>' +
      '</div>';
  }

  /* ===================== completar costos (2026-12-04) ===================== */

  /** Engancha el botón "Completar costos" del aviso. Idempotente. */
  function enlazarCostos() {
    var b = document.getElementById('cont-ir-costos');
    if (!b || b._v) return;
    b._v = true;
    b.addEventListener('click', abrirCostos);
  }

  /**
   * Pantalla de completado: lista los productos sin costo con un botón por
   * producto que abre el teclado numérico. Se guarda al instante y se
   * recalcula el margen al volver, así el dueño VE el efecto de ponerlo.
   *
   * Aviso explícito sobre inventar costos: un costo puesto "para que calce"
   * hace que la ganancia mienta otra vez, ahora con apariencia de dato bueno.
   */
  function abrirCostos() {
    var lista = productosSinCosto();
    var el = document.getElementById('cont-cuerpo');
    if (!el) return;

    if (!lista.length) {
      el.innerHTML = '<p class="vacio">Todos tus productos tienen costo. Nada que completar.</p>';
      pintar();
      return;
    }

    var filas = lista.map(function (p) {
      return '<div class="prod">' +
        '<span class="u">' + (p.unidad === 'granel_kg' ? 'KG' : 'UN') + '</span>' +
        '<span class="nm"><b>' + esc(p.nombre) + '</b>' +
          '<span>' + (core.tokens.fmtCLP(Number(p.precio) || 0)) + ' venta · sin costo</span></span>' +
        '<button class="repo-costo-val vacio" data-costo-prod="' + esc(p.id) + '">escribir</button>' +
      '</div>';
    }).join('');

    el.innerHTML =
      '<div class="nota warn">' +
        '<b>Pon el costo real</b>' +
        'Si lo inventas solo para que la pantalla calce, la ganancia vuelve a mentir. ' +
        'Si no lo sabes, déjalo vacío: es más honesto y la app te lo va a recordar.' +
      '</div>' +
      '<h2 class="sec">Sin costo · ' + lista.length + '</h2>' +
      '<div class="card">' + filas + '</div>' +
      '<button class="btn sec" id="cont-volver">Volver a la ganancia</button>';

    Array.prototype.forEach.call(el.querySelectorAll('[data-costo-prod]'), function (b) {
      b.addEventListener('click', function () { pedirCosto(b.dataset.costoProd, b); });
    });

    var volver = document.getElementById('cont-volver');
    if (volver) volver.addEventListener('click', function () {
      // recargar para que el margen refleje los costos recién puestos
      cargarLocal().then(pintar);
    });
  }

  /** Pide el costo de UN producto y lo guarda (con el teclado de la app). */
  function pedirCosto(prodId, boton) {
    var p = (cache.productos || []).find(function (x) { return x.id === prodId; });
    if (!p) return;
    core.cifra.abrir({
      titulo: 'Costo de ' + p.nombre,
      valorInicial: 0,
      moneda: true,
      unidad: p.unidad === 'granel_kg' ? 'por kg' : 'por unidad',
      decimales: false
    }).then(function (n) {
      if (n === null) return;                 // canceló: no se toca
      var nuevo = Number(n);
      if (!isFinite(nuevo)) return;
      core.store.set('producto', Object.assign({}, p, { costo: nuevo }))
        .then(function () {
          if (boton) {
            boton.textContent = core.tokens.fmtCLP(nuevo);
            boton.classList.remove('vacio');
            boton.disabled = true;
          }
          // Que el cambio llegue al servidor como cualquier edición de producto.
          try {
            core.sync.registrar({
              tipo: 'producto', entidad: 'producto',
              datos: {
                id: p.id, nombre: p.nombre, categoria: p.categoria || '',
                unidad: p.unidad || 'unidad',
                precioVenta: Number(p.precio) || 0,
                costo: nuevo,
                proveedor: p.proveedor || p.proveedorId || ''
              }
            });
          } catch (e) {}
        })
        .catch(function (err) {
          console.error('[mod_contable] guardar costo:', err);
        });
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x];
    });
  }

  /** fila de un período (mes) en el histórico */  function filaPeriodo(g) {
    var tokens = core.tokens;
    var margen = (g.margen === null)
      ? '<span style="font-size:11.5px;color:var(--ink-soft)">sin costo</span>'
      : '<span class="' + (g.margen < 0 ? 'neg' : '') + '">' + tokens.fmtCLP(g.margen) + '</span>';
    var cobertura = (g.cobertura < 1)
      ? ' <span class="pill c" title="ventas con costo del total">' + Math.round(g.cobertura * 100) + '%</span>'
      : '';

    return '<div class="merma">' +
      '<span class="em">' + (core.icons.reloj || '·') + '</span>' +
      '<div class="nm"><b>' + esc(g.etiqueta) + cobertura + '</b>' +
        '<span>' + g.ventas + ' venta(s) · vendido ' + tokens.fmtCLP(g.ingresos) + '</span></div>' +
      '<div class="amt">' + margen + '</div>' +
    '</div>';
  }

  /* ===================== conciliación con el servidor (opcional) ===================== */

  /**
   * Pide el histórico largo al servidor. NO bloquea la vista: si no hay red,
   * el contable sigue mostrando lo local (DEC-001 / DEC-C3-01).
   */
  function conciliar() {
    if (!core.sync || typeof core.sync.pedir !== 'function') return Promise.resolve(null);
    // Hoy la app no expone un GET arbitrario en core.sync; cuando exista, se
    // conecta aquí. Se deja explícito para no inventar una API que no está.
    return Promise.resolve(null);
  }

  /* ===================== helpers ===================== */

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ===================== eventos ===================== */

  function onEvento(ev) {
    if (!core) return;
    if (ev.tema === 'venta.registrada' || ev.tema === 'merma.registrada' || ev.tema === 'datos.limpios') {
      setTimeout(function () {
        if (!document.getElementById('cont-cuerpo')) return;   // vista no montada
        cargarLocal().then(pintar).catch(function (e) {
          console.error('[mod_contable] refresco por evento:', e);
        });
      }, 60);
    }
  }

  function desactivar() {
    cache = { ventas: [], mermas: [] };
    // BUG FIX (2026-09-14): `periodo` sobrevivía al desmontaje → al re-montar,
    // activar() marcaba "Este mes" como activo pero el módulo seguía calculando
    // con el período anterior (UI y estado en contradicción). Se resetea al
    // valor por defecto, que es el que activar() pinta como activo.
    periodo = 'mes';
  }

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Ganancia',
    icono: 'prediccion',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento,
    // Expuesto para test sin DOM (mismo criterio que mod_carga.guardarAlta).
    // Verifica la REGLA, no el HTML: la deuda NO se mezcla con la ganancia.
    cuentaFiados: cuentaFiados
  });
})(window);

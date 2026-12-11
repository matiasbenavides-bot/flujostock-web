/* ============================================================
 * MÓDULO 6 — mod_prediccion.js
 * Motor de Predicción ("Premonición")
 *
 * Arquitectura ULTRA MODULAR (DEC-007): módulo aislado; solo usa
 * el CORE. NO importa otros módulos.
 *
 * Responsabilidad:
 *  - Calcular la VELOCIDAD DE VENTA DIARIA de cada producto a
 *    partir del histórico (instalación asistida + ventas en vivo).
 *  - Emitir ALERTAS PREVENTIVAS de agotamiento:
 *      "El viernes a las 18:00 te quedas sin pan" (días de cobertura).
 *  - Generar SUGERIDO DE COMPRA automático en cantidad exacta,
 *    AGRUPADO POR PROVEEDOR (Documento Maestro, Módulo 6).
 *  - Persistir pedido_sugerido[] para que mod_reposicion lo consuma
 *    vía el STORE (canal compartido — R2).
 *
 * ALGORITMO (determinista, sin aleatoriedad):
 *   velocidadDiaria(prod) = (último N días de unidades vendidas) / N
 *     - con N = 14 días o el histórico disponible si es menor.
 *   diasCobertura(prod)   = stock / velocidadDiaria  (0 si vel <= 0)
 *   alerta: si diasCobertura <= 2 días → "se agota este fin de semana"
 *   sugerido(prod) = max(0, (diasDestino - diasCobertura) * velocidad)
 *     - diasDestino por defecto = 5 (cobertura objetivo semanal)
 *
 * Entradas (lee): venta[], stock[], producto[]
 * Salidas (escribe): pedido_sugerido[]
 * ============================================================ */
(function (global) {
  'use strict';

  var idDelModulo = 'mod_prediccion';
  var core = null;

  // ⚠ DIAS_HISTORIAL y el cálculo de DÍAS OBSERVADOS ya NO viven acá.
  // [DEC-ROT-09, 2026-10-08] Este módulo tenía su PROPIA copia del cálculo de
  // velocidad (primeraTs por reduce + min/max/ceil), y core/aviso_stock.js
  // tenía otra distinta (primeraTs=Infinity + isFinite). El mismo concepto,
  // dos implementaciones, sin que nada obligara a mantenerlas iguales.
  // Ya costó una vez (DEC-FS-05): la corrección de "días reales observados"
  // se aplicó acá (R1a) y NO a aviso_stock, así que durante días el semáforo
  // de AVISOS siguió inflando la cobertura ~4,7x en locales nuevos mientras
  // Premonición ya calculaba bien. Ahora hay UN motor
  // (`core.avisoStock.velocidad`) y este módulo lo consume.
  // La ventana (14 días) también se lee del core: un solo lugar.
  // [DEC-FS-01/06, 2026-10-01] Los umbrales del semáforo viven en core.avisoStock
  // (7 días rojo / 15 días ámbar). Premonición tenía LOS SUYOS (≤2 días) y Avisos
  // otros distintos (≤1/≤2): el mismo producto mostraba alarmas diferentes según
  // la pantalla. Se leen del core para que no puedan volver a divergir.
  var DIAS_ROJO = 7;         // respaldo si core.avisoStock no está cargado
  var DIAS_AMBAR = 15;
  var DIAS_HISTORIAL = 14;   // respaldo si core.avisoStock no está cargado
  var DIAS_DESTINO = 5;      // cobertura objetivo para el sugerido

  function entradas() { return ['venta', 'stock', 'producto']; }
  function salidas() { return ['pedido_sugerido']; }

  function init(_core) {
    core = _core;
    return Promise.resolve().then(calcularPrediccion);
  }

  /* ---------- CÁLCULO ---------- */
  /**
   * Calcula velocidad diaria + cobertura + pedido sugerido por producto,
   * y persiste el pedido_sugerido agrupado por proveedor.
   * @returns {Promise<object>} {coberturaPorId, sugeridos}
   */
  function calcularPrediccion() {
    if (!core) return Promise.resolve({});
    var store = core.store;
    var tokens = core.tokens;

    return Promise.all([
      store.all('producto'),
      store.all('venta'),
      store.all('stock')
    ]).then(function (r) {
      var productos = r[0], ventas = r[1], stocks = r[2];
      var resultado = { coberturaPorId: {}, sugPorProveedor: {} };

      // stock actual por producto
      var stockPorId = {};
      stocks.forEach(function (s) { stockPorId[s.productoId] = s.qty || 0; });

      // ---- VELOCIDAD: UNA SOLA FUENTE [DEC-ROT-09, 2026-10-08] -----------
      // El cálculo (ventana, unidades por producto, días observados) vive en
      // `core.avisoStock.velocidad()`. Acá había una COPIA con otra
      // implementación interna; se elimina para que una corrección no pueda
      // volver a aplicarse a una sola mitad (defecto DEC-FS-05).
      // `DIAS_HISTORIAL` de respaldo solo se usa si el core no está cargado:
      // sin core no hay motor, y preferimos fallar ruidoso a inventar un número.
      if (!core.avisoStock || typeof core.avisoStock.velocidad !== 'function') {
        throw new Error('mod_prediccion requiere core.avisoStock.velocidad() (DEC-ROT-09)');
      }
      var ahoraTs = tokens.ahora();
      var mv = core.avisoStock.velocidad({
        ventas: ventas, ahora: ahoraTs, diasHistorial: DIAS_HISTORIAL
      });
      var unidPorId = mv.unidadesPorId;
      var diasDisponibles = mv.diasObservados;

      // velocidad diaria y cobertura
      var velPorId = {};
      productos.forEach(function (p) {
        var stock = stockPorId[p.id] || 0;
        var unid = unidPorId[p.id] || 0;
        var vel = unid / diasDisponibles;         // unidades por día
        velPorId[p.id] = vel;
        resultado.coberturaPorId[p.id] = (vel > 0) ? (stock / vel) : 0;
      });

      // incluir el stock por id en el resultado (para el diagnóstico)
      resultado.stockPorId = stockPorId;
      resultado.velPorId = velPorId;

      // ---- SECTOR DE ROTACIÓN [T5, DEC-ROT-19, 2026-10-09] ----------------
      // Premonición mostraba «días de cobertura» con su propio lenguaje («esta
      // semana», «quincena») y Avisos/Vender ya hablaban de SECTORES («Rotación
      // alta · 14 por semana. Se vende mucho...»). El dueño final es el MISMO
      // dato visto de dos formas ⇒ dos diagnósticos distintos del mismo hecho.
      // Ahora el sector se pide al MISMO motor y se traduce con `core.rotacion`,
      // igual que hacen Vender y Avisos (T3): este módulo NO posee textos de
      // rotación propios ni recalcula velocidad.
      resultado.sectorPorId = {};
      if (core.rotacion && typeof core.rotacion.sector === 'function') {
        productos.forEach(function (p) {
          resultado.sectorPorId[p.id] = core.rotacion.sector({
            velDia: velPorId[p.id] || 0,
            stock: stockPorId[p.id] || 0,
            ahoraTs: ahoraTs,
            ultimaVentaTs: (mv.ultimaVentaPorId && mv.ultimaVentaPorId[p.id] != null)
              ? mv.ultimaVentaPorId[p.id] : null,
            velDiaAntesSilencio: mv.velAntesPorId && mv.velAntesPorId[p.id]
          });
        });
      }

      // sugerido por proveedor (agrupación)
      //
      // ⚠ F1 (2026-12-04): ANTES se agrupaba por TEXTO (`p.proveedorId ||
      // 'Sin proveedor'`). Como el proveedor se escribe a mano al cargar el
      // producto, «CCU» y «ccu» eran dos proveedores distintos y el pedido
      // salía partido en dos camiones. Ahora pasa por el PUENTE
      // (`core.proveedores.agruparPor`, DEC-FS-10), que normaliza la
      // escritura. Solo agrupa lo que el almacenero ESCRIBIÓ: no fusiona
      // «CCU» con «Coca-Cola» (eso sería inventarle una equivalencia).
      var agrupado;
      var prov = core.proveedores;
      if (prov && typeof prov.agruparPor === 'function') {
        agrupado = prov.agruparPor(productos, function (p) {
          return p.proveedorId || p.proveedor || '';
        });
      }

      var porProveedor = {};
      productos.forEach(function (p) {
        var vel = velPorId[p.id] || 0;
        if (vel <= 0) return; // sin ventas o sin datos: no se sugiere aún
        var stock = stockPorId[p.id] || 0;
        var cobertura = resultado.coberturaPorId[p.id];
        // cantidad a pedir para llegar a DIAS_DESTINO de cobertura
        var faltante = Math.ceil((DIAS_DESTINO - cobertura) * vel);
        if (faltante <= 0) return; // ya está bien cubierto

        // La llave es el proveedorId si existe; si no, el texto del almacenero.
        // El puente normaliza ANTES de agrupar, así que dos escrituras del
        // mismo nombre caen en la misma clave. Se usa el nombre ORIGINAL (no
        // la clave normalizada) como id, porque `pedido_sugerido` se lee por
        // `store.get(id)` y el id es lo que el dueño ve en Reposición.
        var texto = String(p.proveedorId || p.proveedor || '').trim();
        var proveedor = texto || 'Sin proveedor';

        if (!porProveedor[proveedor]) porProveedor[proveedor] = [];
        porProveedor[proveedor].push({ productoId: p.id, nombre: p.nombre, qty: faltante, unidad: p.unidad });
      });
      resultado.sugPorProveedor = porProveedor;
      // los que no tienen proveedor se informan aparte (el puente los saca
      // del agrupamiento para que no inventen una llave fantasma)
      resultado.sinProveedor = agrupado ? agrupado.sinProveedor.length : 0;

      // persiste pedido_sugerido por proveedor (para mod_reposicion)
      return persistirSugeridos(porProveedor).then(function () {
        return resultado;
      });
    });
  }

  function persistirSugeridos(porProveedor) {
    var store = core.store;
    // reconstruye la colección pedido_sugerido: un documento por proveedor,
    // con id = proveedorId (SIN prefijo). Es LA clave canónica que consumen
    // mod_reposicion (store.get/del por proveedorId) y mod_solicitar
    // (materializar lee por proveedorId). Fix P0 auditoría 2026-09-06: antes
    // se grababa con prefijo 'ped-', que rep posición no encontraba al confirmar
    // la llegada → el "camión" sugerido nunca se borraba y podía doblar stock.
    var promesas = Object.keys(porProveedor).map(function (provId) {
      var items = porProveedor[provId].map(function (it) {
        return { productoId: it.productoId, qty: it.qty };
      });
      return store.set('pedido_sugerido', {
        id: provId,
        proveedorId: provId,
        items: items,
        fecha: core.tokens.ahora()
      });
    });
    return Promise.all(promesas);
  }

  /* ---------- evento: reacciona a ventas para recalcular ---------- */
  function onEvento(ev) {
    if (!core) return;
    if (ev.tema === 'venta.registrada' || ev.tema === 'merma.registrada') {
      // recalcular con pequeño retardo para no bloquear el toque
      setTimeout(calcularPrediccion, 0);
    }
  }

  /* ---------- vista: separador ABC + alertas + sugerido ---------- */
  var grupoAbc = 'todo';   // filtro ABC en Predicción (sección 5.1)

  function activar() {
    return '' +
      '<h2 class="sec">Premonición</h2>' +
      // separador ABC (DEC-006 color puro) — ver qué comprar por grupo
      '<div class="abc" id="pred-abc">' +
        '<div class="card blk" data-f="A" style="border-left:4px solid var(--danger)"><span class="sw" style="background:var(--danger)"></span>Alto<br>·</div>' +
        '<div class="card blk" data-f="B" style="border-left:4px solid var(--warn)"><span class="sw" style="background:var(--warn)"></span>Medio<br>·</div>' +
        '<div class="card blk" data-f="C" style="border-left:4px solid var(--brand-deep)"><span class="sw" style="background:var(--brand-deep)"></span>Bajo<br>·</div>' +
        '<div class="card blk" data-f="todo" style="border-left:4px solid var(--line)"><span class="sw" style="background:var(--line)"></span>Todo<br>·</div>' +
      '</div>' +
      '<div id="pred-alertas"><p class="vacio">Calculando…</p></div>' +
      '<h2 class="sec">Qué comprar por grupo (días estimados)</h2>' +
      '<div id="pred-diagnostico"></div>' +
      '<h2 class="sec">Pedido sugerido por proveedor</h2>' +
      '<div id="pred-sugerido"></div>' +
      '<button class="cta" id="btn-enviar-pedido" style="margin-top:6px;display:none">Enviar pedido sugerido</button>';
  }

  function despuesMontar() {
    var abcnav = document.getElementById('pred-abc');
    if (abcnav) {
      Array.prototype.forEach.call(abcnav.children, function (blk) {
        blk.addEventListener('click', function () {
          grupoAbc = blk.dataset.f;
          pintarDiagnostico();
        });
      });
    }
    pintarPrediccion();
    var btn = document.getElementById('btn-enviar-pedido');
    if (btn) btn.addEventListener('click', function () {
      btn.textContent = 'Pedido listo para cuando llegue el proveedor';
      btn.disabled = true;
    });
  }

  /* ---- Separador ABC en Predicción (sección 5.1) ----
   * Conteo de productos por grupo + lista con velocidad y días
   * aprox. hasta agotarse, para "ver qué comprar" por el humano
   * sin depender solo de la máquina (DEC D). */

  function pintarConteoAbc(coberturaPorId) {
    var cont = document.getElementById('pred-abc');
    if (!cont) return;
    core.store.all('producto').then(function (productos) {
      var conteo = { A: 0, B: 0, C: 0 };
      productos.forEach(function (p) { conteo[p.abc] = (conteo[p.abc] || 0) + 1; });
      [
        { f: 'A', c: conteo.A, col: 'var(--danger)', lbl: 'Alto' },
        { f: 'B', c: conteo.B, col: 'var(--warn)', lbl: 'Medio' },
        { f: 'C', c: conteo.C, col: 'var(--brand-deep)', lbl: 'Bajo' },
        { f: 'todo', c: productos.length, col: 'var(--line)', lbl: 'Todo' }
      ].forEach(function (d) {
        var blk = cont.querySelector('[data-f="' + d.f + '"]');
        if (blk) blk.innerHTML =
          '<span class="sw" style="background:' + d.col + '"></span>' + d.lbl + '<br>' + d.c;
      });
    });
  }

  /** lista de productos del grupo elegido con velocidad, stock y días estimados.
   *  Si recibe el resultado de calcularPrediccion (r), lo usa; si no, lo calcula. */
  function pintarDiagnostico(r) {
    var cont = document.getElementById('pred-diagnostico');
    if (!cont) return;
    var coberturaPorId = r ? (r.coberturaPorId || {}) : null;
    var stockPorId = r ? (r.stockPorId || {}) : null;
    var velPorId = r ? (r.velPorId || {}) : null;
    var sectorPorId = r ? (r.sectorPorId || {}) : null;

    var promesa = r ? Promise.resolve(null) : calcularPrediccion().then(function (rr) {
      coberturaPorId = rr.coberturaPorId;
      stockPorId = rr.stockPorId;
      velPorId = rr.velPorId;
      sectorPorId = rr.sectorPorId || {};
    });

    promesa.then(function () {
      return core.store.all('producto');
    }).then(function (productos) {
      var lista = productos
        .map(function (p) {
          var cov = coberturaPorId[p.id] || 0;
          return { p: p, cov: cov, dias: Math.ceil(cov) };
        })
        .filter(function (x) { return grupoAbc === 'todo' || x.p.abc === grupoAbc; });

      if (!lista.length) {
        cont.innerHTML = '<p class="vacio">Sin productos en este grupo.</p>';
        return;
      }
      lista.sort(function (a, b) { return a.dias - b.dias; });

      cont.innerHTML = lista.map(function (x) {
        var pill = x.p.abc === 'A' ? 'a' : (x.p.abc === 'B' ? 'b' : 'c');
        var stock = stockPorId[x.p.id] || 0;
        var vel = velPorId[x.p.id] || 0;
        // Estado según la realidad: si no tiene ritmo de venta es "sin ventas"
        // (sea que no vendió o que dio de alta sin historial). Si se agotó pero
        // vendía, es "agotado" (urgente). Recién si está cubierto hablamos de días.
        var estado;
        if (vel <= 0) {
          estado = 'sin ventas';
        } else if (stock <= 0) {
          estado = 'agotado';
        } else if (x.cov <= DIAS_ROJO) {
          // [DEC-FS-01] ≤7 días → rojo («en la semana»). El texto dice lo mismo
          // que Avisos para que el dueño no lea dos diagnósticos del mismo dato.
          estado = 'esta semana';
        } else if (x.cov <= DIAS_AMBAR) {
          estado = 'quincena';
        } else {
          estado = x.dias + ' días';
        }
        // [T5, DEC-ROT-19] Línea de sector, en el MISMO lenguaje que Vender/
        // Avisos/Rotación. Se omite si el producto no tiene sector (`sin_dato`):
        // sin datos no se inventa tramo. La frase la produce `core.lista`.
        var lineaSector = '';
        var rs = sectorPorId && sectorPorId[x.p.id];
        if (rs && rs.sector !== 'sin_dato' && core.lista &&
            typeof core.lista.sectorLinea === 'function') {
          lineaSector = '<span class="sector-lin rot-' + rs.sector + '">' +
            '<i class="bar" aria-hidden="true"></i>' +
            core.lista.sectorLinea(rs) + '</span>';
        }
        return '<div class="prod" style="cursor:default">' +
          '<span class="em" style="background:var(--surface-soft)">' + (x.p.abc || 'C') + '</span>' +
          '<div class="nm"><b>' + x.p.nombre + '</b>' +
          '<span>stock ' + stock + ' · velocidad ~' + vel.toFixed(1) + ' ' + (x.p.unidad === 'granel_kg' ? 'kg/día' : 'un/día') + '</span>' +
          lineaSector + '</div>' +
          '<div class="pr"><span class="pill ' + pill + '">' + estado + '</span></div>' +
        '</div>';
      }).join('');
    }).catch(function (err) {
      console.error('[prediccion] error pintarDiagnostico:', err);
      cont.innerHTML = '<p class="vacio">Error al cargar diagnóstico.</p>';
    });
  }

  function pintarPrediccion() {
    var app = document.getElementById('app');
    var alertasCont = document.getElementById('pred-alertas');
    var sugCont = document.getElementById('pred-sugerido');
    if (!alertasCont || !sugCont) return;

    calcularPrediccion().then(function (r) {
      var coberturaPorId = r.coberturaPorId;
      var byProv = r.sugPorProveedor;

      // 0) banner ABC con conteo por grupo
      pintarConteoAbc(coberturaPorId);
      // 0b) diagnóstico por grupo (lista con días hasta agotarse)
      pintarDiagnostico(r);
      // 1) alertas: productos con cobertura en zona roja o ámbar
      // [DEC-FS-06] Se usa el MISMO semáforo que Avisos (core.avisoStock) si está
      // cargado; así las dos pantallas no pueden decir cosas distintas. Si no está
      // (test aislado), se cae a los umbrales locales — nunca se deja sin pintar.
      return core.store.all('producto').then(function (productos) {
        var AS = core.avisoStock;
        var conAlerta;
        if (AS && typeof AS.analizar === 'function') {
          var an = AS.analizar({ productos: productos, ahora: core.tokens.ahora() });
          var porId = {};
          an.porProducto.forEach(function (x) { porId[x.id] = x; });
          conAlerta = productos.map(function (p) {
            var x = porId[p.id];
            return { p: p, cov: coberturaPorId[p.id] || 0, sem: x ? x.semaforo : null };
          }).filter(function (y) {
            return y.sem === 'rojo' || y.sem === 'ambar' || y.sem === 'sin_stock';
          });
        } else {
          conAlerta = productos.map(function (p) {
            var cov = coberturaPorId[p.id] || 0;
            return { p: p, cov: cov, sem: null };
          }).filter(function (x) { return x.cov > 0 && x.cov <= DIAS_AMBAR; });
        }

        if (!conAlerta.length) {
          alertasCont.innerHTML = '<div class="alert good">' +
            '<span class="ic">' + core.icons.bien + '</span>' +
            '<div><b>Todo en orden</b><span>Ningún producto se acaba dentro de la semana según tu ritmo de venta.</span></div></div>';
        } else {
          alertasCont.innerHTML = conAlerta.map(function (x) {
            var dias = Math.ceil(x.cov);
            // [DEC-FS-01] Rojo = se acaba esta semana (≤7 días); ámbar = quincena.
            var esRojo = (x.sem ? (x.sem === 'rojo' || x.sem === 'sin_stock') : dias <= DIAS_ROJO);
            var cuando = (dias <= 1) ? 'hoy o mañana' : ('en ~' + dias + ' días');
            // [T5, DEC-ROT-19] El aviso de agotamiento habla el MISMO lenguaje que
            // Vender/Avisos/Rotación: agrega la línea de sector (etiqueta + cifra
            // por semana + significado) bajo el dato de cobertura, para que el
            // dueño no lea dos diagnósticos distintos del mismo producto. La
            // frase la produce `core.lista.sectorLinea` (fuente única) y se omite
            // si el producto aún no tiene sector (`sin_dato`): sin datos no se
            // inventa un tramo (DEC-ROT-02).
            var lineaSector = '';
            var rs = r.sectorPorId && r.sectorPorId[x.p.id];
            if (rs && rs.sector !== 'sin_dato' && core.lista &&
                typeof core.lista.sectorLinea === 'function') {
              lineaSector = '<span class="sector-lin rot-' + rs.sector + '">' +
                '<i class="bar" aria-hidden="true"></i>' +
                core.lista.sectorLinea(rs) + '</span>';
            }
            return '<div class="alert ' + (esRojo ? 'crit' : 'med') + '">' +
              '<span class="ic">' + core.icons.reloj + '</span>' +
              '<div><b>Se agota ' + x.p.nombre + '</b>' +
              '<span>Te quedan ≈ ' + dias + ' días de stock (' + cuando + ') según tu ritmo de venta.</span>' +
              lineaSector + '</div></div>';
          }).join('');
        }

        // 2) sugerido por proveedor
        var claves = Object.keys(byProv);
        if (!claves.length) {
          sugCont.innerHTML = '<p class="vacio">Sin sugerencia por ahora. ' +
            'Los pedidos aparecen cuando hay historial de ventas.</p>';
          var btn = document.getElementById('btn-enviar-pedido');
          if (btn) btn.style.display = 'none';
          return;
        }
        sugCont.innerHTML = claves.map(function (provId) {
          var items = byProv[provId];
          return '<div class="suggest">' +
            '<div class="hd"><b>' + provId + '</b><span>' + items.length + ' ítems</span></div>' +
            items.map(function (it) {
              return '<div class="row"><span>' + it.nombre + '</span>' +
                '<span class="q">+' + it.qty + (it.unidad === 'granel_kg' ? ' kg' : ' un') + '</span></div>';
            }).join('') +
          '</div>';
        }).join('');
        var btnEnviar = document.getElementById('btn-enviar-pedido');
        if (btnEnviar) btnEnviar.style.display = '';
      });
    }).catch(function (err) {
      console.error('[mod_prediccion] error al pintar:', err);
      alertasCont.innerHTML = '<p class="vacio">No se pudo calcular la premonición.</p>';
    });
  }

  function desactivar() {}

  global.FlujoStock.registrarModulo({
    id: idDelModulo,
    titulo: 'Qué va a faltar',
    icono: 'prediccion',
    entradas: entradas,
    salidas: salidas,
    init: init,
    activar: activar,
    despuesMontar: despuesMontar,
    desactivar: desactivar,
    onEvento: onEvento
  });
})(window);

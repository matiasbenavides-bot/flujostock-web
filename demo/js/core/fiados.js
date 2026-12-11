/* ============================================================
 * CORE / fiados.js — MÓDULO 5 · Pilar 1: LA DEUDA
 *
 * FlujoStock — Arquitectura ULTRA MODULAR (DEC-007)
 * Responsabilidad: cálculo PURO de la deuda de fiados y de la plata que
 * entra al cobrar.
 *   - SIN DOM · SIN storage · SIN red · SIN azar (determinista).
 *
 * ══════════════════════════════════════════════════════════════
 * LA REGLA DEL DUEÑO (2026-12-04) — esto manda sobre todo lo demás:
 *
 *   «LA PLATA NO DEBERÍA ENTRAR A NO SER QUE PAGUEN MITAD O PARCIAL»
 *   «INGRESOS SIGUE SIENDO INGRESOS SI TE LLEGA LA MITAD»
 *
 * Traducido a código:
 *   - Un fiado NO es ingreso al venderlo. Es una DEUDA.
 *   - Cada abono SÍ es ingreso, por el monto abonado.
 *   - `core/contable` NO se toca: los fiados viven en cuenta APARTE
 *     (DEC-FS-14). Al cobrar, la plata pasa a ingresos.
 *
 * ══════════════════════════════════════════════════════════════
 * SIN TOPE (DEC-FS-12): la app INFORMA la deuda, nunca la bloquea.
 *   No existe `puedeFiarse`. El Dueño decide a quién le fía; un tope
 *   automático sería inventarle una regla de negocio.
 *
 * CONTRATO:
 *   cliente = { id, nombre, telefono, nota, ts }
 *   fiado   = {
 *     id, clienteId, tandaId,
 *     monto,                  // lo que se llevó fiado (deuda original)
 *     pagado,                 // suma de abonos (NUNCA > monto)
 *     estado,                 // 'pendiente' | 'pagado'
 *     abonos,                 // [{id, monto, medio, ts}]
 *     ts
 *   }
 *   cobranza = { id, fiadoId, clienteId, monto, medio, ts }   ← viaja a ingresos
 *
 * POR QUÉ `cobranza` ES UNA COLECCIÓN APARTE Y NO SOLO `fiado.pagado`:
 * si el abono solo moviera un número dentro del fiado, se sabría cuánto se
 * debe pero NO CUÁNDO entró cada peso. La caja del día y el "cuánto entró
 * esta semana" quedarían imposibles de reconstruir. Cada abono deja su fila.
 *
 * DEUDA vs PAGADO — el defecto que este módulo impide:
 *   `deuda = monto - pagado`. Nunca negativo. Si el cliente paga de más, el
 *   excedente se INFORMA y NO se guarda: guardarlo inventaría un saldo a
 *   favor que nadie acordó.
 *
 * API pública (window.FlujoStock.core.fiados):
 *   deuda(fiado)                        → number (>= 0)
 *   saldado(fiado)                      → boolean
 *   abonar(fiado, monto, opt)           → {fiado, cobranza, excedente, cerrado}
 *   totalPorCobrar(fiados)              → number
 *   porCliente(fiados)                  → [{clienteId, deuda, fiados, masViejo}]
 *   vencidos(fiados, hoyTs, plazoDias)  → [fiado]  (solo si hay plazo)
 *   diasDeDeuda(fiado, hoyTs)           → number | null
 *   cajaDelDia(cobranzas, rango)        → {entro, cobros, efectivo, fiadoNuevo}
 *   resumen(fiados)                     → {pendientes, pagados, deuda, cobrado, clientes}
 * ============================================================ */
(function (global) {
  'use strict';

  function arr(x) { return Array.isArray(x) ? x : []; }

  /** Número finito o null (null = "no hay dato"; nunca se confunde con 0). */
  function numONull(x) {
    if (x === null || x === undefined || x === '') return null;
    var n = Number(x);
    return isFinite(n) ? n : null;
  }

  function num0(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  function ahoraSeg() { return Math.floor(Date.now() / 1000); }

  var _contador = 0;
  function idNuevo(prefijo) {
    _contador += 1;
    return prefijo + '-' + Date.now().toString(36) + '-' + _contador.toString(36);
  }

  /* ==================== LA DEUDA ==================== */

  /**
   * Lo que el cliente debe HOY.
   *
   * Reglas:
   *  - nunca negativo (pagar de más no crea saldo a favor)
   *  - `monto` inválido → 0 deuda (no se inventa una deuda)
   *  - `pagado` inválido → se trata como 0 (no se perdona deuda por un dato roto)
   *
   * @returns {number}
   */
  function deuda(fiado) {
    if (!fiado || typeof fiado !== 'object') return 0;
    var monto = numONull(fiado.monto);
    if (monto === null || monto < 0) return 0;
    var pagado = num0(fiado.pagado);
    if (pagado < 0) pagado = 0;
    return Math.max(0, Math.round(monto - pagado));
  }

  /** ¿Está pagado del todo? (deuda 0 y el monto era conocido) */
  function saldado(fiado) {
    if (!fiado || typeof fiado !== 'object') return false;
    if (numONull(fiado.monto) === null) return false;   // sin monto no se afirma
    return deuda(fiado) === 0;
  }

  /* ==================== ABONAR ==================== */

  /**
   * Registra un pago (parcial o total) sobre un fiado.
   *
   * NO persiste: devuelve los objetos para que el módulo de pantalla los
   * escriba con el store (DEC-007).
   *
   * @param {object} fiado
   * @param {number} monto   lo que el cliente entrega AHORA
   * @param {{medio?:string, ts?:number, id?:string, cobranzaId?:string}} opt
   * @returns {{
   *   ok:boolean, motivo:string,
   *   fiado:object, cobranza:object|null,
   *   excedente:number, cerrado:boolean, deudaAntes:number, deudaDespues:number
   * }}
   *
   * EXCEDENTE: si entrega MÁS de lo que debe, el abono se registra POR LA
   * DEUDA (no por lo que trajo) y el excedente se informa. Guardarlo como
   * saldo a favor inventaría una obligación que nadie acordó; descontarlo en
   * silencio le escondería al Dueño que le pagaron de más (y el vuelto que
   * tiene que devolver).
   */
  function abonar(fiado, monto, opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};
    var res = {
      ok: false, motivo: '',
      fiado: fiado, cobranza: null,
      excedente: 0, cerrado: false,
      deudaAntes: 0, deudaDespues: 0
    };

    if (!fiado || typeof fiado !== 'object' || typeof fiado.id !== 'string') {
      res.motivo = 'fiado inválido';
      return res;
    }

    var antes = deuda(fiado);
    res.deudaAntes = antes;

    if (antes === 0) {
      res.motivo = 'este fiado ya está pagado';
      res.deudaDespues = 0;
      return res;
    }

    var m = numONull(monto);
    if (m === null || m <= 0) {
      res.motivo = 'el monto del abono debe ser mayor que cero';
      res.deudaDespues = antes;
      return res;
    }
    m = Math.round(m);

    // lo que realmente se aplica a la deuda (no lo que trajo en la mano)
    var aplica = Math.min(m, antes);
    res.excedente = Math.max(0, m - antes);

    var ts = numONull(opt.ts);
    if (ts === null) ts = ahoraSeg();

    var abono = {
      id: opt.id || idNuevo('ab'),
      monto: aplica,
      medio: opt.medio || 'efectivo',
      ts: ts
    };

    var pagadoNuevo = num0(fiado.pagado) + aplica;
    var abonosPrevios = arr(fiado.abonos);

    var actualizado = {
      id: fiado.id,
      clienteId: fiado.clienteId,
      tandaId: fiado.tandaId,
      monto: num0(fiado.monto),
      pagado: pagadoNuevo,
      estado: (num0(fiado.monto) - pagadoNuevo) <= 0 ? 'pagado' : 'pendiente',
      abonos: abonosPrevios.concat([abono]),
      ts: fiado.ts
    };

    res.ok = true;
    res.fiado = actualizado;
    res.cerrado = actualizado.estado === 'pagado';
    res.deudaDespues = deuda(actualizado);
    res.cobranza = {
      id: opt.cobranzaId || idNuevo('cob'),
      fiadoId: fiado.id,
      clienteId: fiado.clienteId,
      monto: aplica,
      medio: abono.medio,
      ts: ts
    };
    return res;
  }

  /* ==================== AGREGADOS ==================== */

  /** Suma de todas las deudas vivas. */
  function totalPorCobrar(fiados) {
    return arr(fiados).reduce(function (a, f) { return a + deuda(f); }, 0);
  }

  /**
   * Deuda agrupada por cliente, mayor primero.
   * Es lo que el Dueño mira: «a quién le fío y cuánto me debe».
   */
  function porCliente(fiados) {
    var mapa = Object.create(null);

    arr(fiados).forEach(function (f) {
      if (!f || typeof f !== 'object') return;
      var cid = (f.clienteId === null || f.clienteId === undefined) ? '' : String(f.clienteId);
      if (!cid) return;                            // sin cliente no se puede reclamar
      var d = deuda(f);
      if (!mapa[cid]) mapa[cid] = { clienteId: cid, deuda: 0, fiados: 0, masViejo: null };
      mapa[cid].deuda += d;
      mapa[cid].fiados += 1;
      var ts = numONull(f.ts);
      if (ts !== null && d > 0) {
        if (mapa[cid].masViejo === null || ts < mapa[cid].masViejo) mapa[cid].masViejo = ts;
      }
    });

    return Object.keys(mapa)
      .map(function (k) { return mapa[k]; })
      .sort(function (a, b) { return b.deuda - a.deuda; });
  }

  /**
   * Días que lleva la deuda (desde su `ts` hasta `hoyTs`).
   * NO juzga ni marca vencido: solo cuenta. El plazo lo pone el Dueño.
   * @returns {number|null} null si no hay fecha utilizable
   */
  function diasDeDeuda(fiado, hoyTs) {
    if (!fiado || typeof fiado !== 'object') return null;
    var ts = numONull(fiado.ts);
    if (ts === null || ts <= 0) return null;
    var hoy = numONull(hoyTs);
    if (hoy === null) hoy = ahoraSeg();
    var dif = hoy - ts;
    if (dif < 0) return 0;                          // fecha futura → 0, no negativo
    return Math.floor(dif / 86400);
  }

  /**
   * Fiados vencidos según un plazo en días.
   *
   * DECISIÓN: si `plazoDias` es null/undefined NO se marca nada como vencido.
   * Inventar 30 días sería afirmar una condición que el Dueño nunca puso.
   *
   * @param {Array} fiados
   * @param {number} hoyTs
   * @param {number|null} plazoDias
   */
  function vencidos(fiados, hoyTs, plazoDias) {
    var plazo = numONull(plazoDias);
    if (plazo === null || plazo < 0) return [];     // sin plazo, nadie está vencido
    return arr(fiados).filter(function (f) {
      if (deuda(f) <= 0) return false;
      var dias = diasDeDeuda(f, hoyTs);
      return dias !== null && dias > plazo;
    });
  }

  /* ==================== LA CAJA ==================== */

  /**
   * Lo que REALMENTE entró por cobros de fiado en un rango.
   *
   * Esta es la función que responde la regla del Dueño: un fiado NO entra a
   * la caja al venderlo; entra ACÁ, cuando se cobra.
   *
   * @param {Array} cobranzas  filas de la colección `cobranza`
   * @param {{desde?:number, hasta?:number}} rango  ts en SEGUNDOS
   * @returns {{entro:number, cobros:number, efectivo:number, porMedio:Object}}
   */
  function cajaDelDia(cobranzas, rango) {
    rango = (rango && typeof rango === 'object') ? rango : {};
    var desde = numONull(rango.desde);
    var hasta = numONull(rango.hasta);

    var entro = 0, cobros = 0, efectivo = 0;
    var porMedio = Object.create(null);

    arr(cobranzas).forEach(function (c) {
      if (!c || typeof c !== 'object') return;
      var ts = numONull(c.ts);
      if (ts === null) return;                      // sin fecha no entra a un día
      if (desde !== null && ts < desde) return;
      if (hasta !== null && ts > hasta) return;

      var m = numONull(c.monto);
      if (m === null || m <= 0) return;             // un cobro de 0 no movió plata

      entro += m;
      cobros += 1;
      var medio = c.medio || 'efectivo';
      porMedio[medio] = num0(porMedio[medio]) + m;
      if (medio === 'efectivo') efectivo += m;
    });

    return {
      entro: Math.round(entro),
      cobros: cobros,
      efectivo: Math.round(efectivo),
      porMedio: porMedio
    };
  }

  /* ==================== RESUMEN ==================== */

  /** Números de la pantalla de fiados, en lenguaje de almacén. */
  function resumen(fiados) {
    var lista = arr(fiados).filter(function (f) { return f && typeof f === 'object'; });
    var pendientes = 0, pagados = 0, deber = 0, cobrado = 0;
    var clientes = Object.create(null);

    lista.forEach(function (f) {
      var d = deuda(f);
      if (d > 0) pendientes += 1; else pagados += 1;
      deber += d;
      cobrado += num0(f.pagado);
      if (f.clienteId !== null && f.clienteId !== undefined && String(f.clienteId)) {
        clientes[String(f.clienteId)] = true;
      }
    });

    return {
      total: lista.length,
      pendientes: pendientes,
      pagados: pagados,
      deuda: Math.round(deber),
      cobrado: Math.round(cobrado),
      clientes: Object.keys(clientes).length
    };
  }

  /* ==================== PERSISTENCIA (el único punto que toca store) ==================== */

  /**
   * Registra un fiado NUEVO nacido de una boleta.
   *
   * Es la única función del core que escribe en el store, y lo hace porque la
   * creación del fiado involucra DOS colecciones (`cliente` y `fiado`) y
   * repartir eso entre los módulos duplicaría el criterio (patrón que produjo
   * los P0 del 2026-09-29).
   *
   * REUTILIZA EL CLIENTE: si ya existe uno con el mismo nombre normalizado,
   * se usa ese. Sin esto, "Juan", "juan" y "JUAN" serían tres clientes con la
   * deuda repartida y el Dueño no podría reclamar el total a ninguno.
   *
   * @param {{store:object, tandaId:string, monto:number, clienteNombre:string, ts?:number}} opt
   * @returns {Promise<object|null>} el fiado creado (o null si faltan datos)
   */
  function registrar(opt) {
    opt = (opt && typeof opt === 'object') ? opt : {};
    var store = opt.store;
    if (!store || typeof store.set !== 'function') {
      return Promise.reject(new Error('fiados.registrar: falta store'));
    }

    var monto = numONull(opt.monto);
    if (monto === null || monto <= 0) {
      return Promise.resolve(null);   // no hay deuda que registrar
    }

    var nombre = (opt.clienteNombre === null || opt.clienteNombre === undefined)
      ? '' : String(opt.clienteNombre).trim();
    if (!nombre) {
      return Promise.reject(new Error('fiados.registrar: falta el nombre del cliente'));
    }

    var ts = numONull(opt.ts);
    if (ts === null) ts = ahoraSeg();

    // 1) ¿Ya existe el cliente? Se busca por nombre normalizado.
    return store.all('cliente').then(function (clientes) {
      var clave = normalizarNombre(nombre);
      var ya = arr(clientes).filter(function (c) {
        return c && normalizarNombre(c.nombre) === clave;
      })[0];

      if (ya) return ya;

      var nuevo = {
        id: idNuevo('cli'),
        nombre: nombre,
        telefono: '',
        nota: '',
        ts: ts
      };
      return store.set('cliente', nuevo).then(function () { return nuevo; });
    }).then(function (cliente) {
      // 2) El fiado, ligado a la boleta y al cliente.
      var fiado = {
        id: idNuevo('fia'),
        clienteId: cliente.id,
        tandaId: opt.tandaId || null,
        monto: Math.round(monto),
        pagado: 0,
        estado: 'pendiente',
        abonos: [],
        ts: ts
      };
      return store.set('fiado', fiado).then(function () { return fiado; });
    });
  }

  /**
   * Nombre normalizado para reconocer al MISMO cliente escrito distinto.
   * Mismo criterio que `core.proveedores.normalizar` (minúsculas, sin tildes).
   * NO fusiona nombres distintos ("Juan Pérez" y "Juanito" son dos personas):
   * adivinar identidades inventaría deudas a nombre de quien no corresponde.
   */
  function normalizarNombre(texto) {
    if (texto === null || texto === undefined) return '';
    return String(texto)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  var ns = global.FlujoStock = global.FlujoStock || {};
  ns.core = ns.core || {};
  ns.core.fiados = {
    deuda: deuda,
    saldado: saldado,
    abonar: abonar,
    registrar: registrar,
    normalizarNombre: normalizarNombre,
    totalPorCobrar: totalPorCobrar,
    porCliente: porCliente,
    vencidos: vencidos,
    diasDeDeuda: diasDeDeuda,
    cajaDelDia: cajaDelDia,
    resumen: resumen
  };
})(typeof window !== 'undefined' ? window : this);

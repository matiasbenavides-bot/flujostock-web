/* ============================================================
 * core / permisos.js
 * FlujoStock · Catálogo de permisos y mapa de roles
 *
 * Responsabilidad ÚNICA: declarar qué permisos existen y qué
 * permisos tiene cada rol. No consulta la base, no autoriza
 * requests, no sabe de HTTP. Es la FUENTE ÚNICA de verdad
 * que consumen el middleware del backend y la PWA.
 *
 * Fundamento de diseño (docs/PLAN-5-EJES-2026-12-09.md §1.3):
 *   Los roles NO se programan como `if (rol === 'x')`. Se programan
 *   como permisos (`if (tienePermiso(token, 'iva.ver'))`). Agregar un
 *   rol mañana no toca código: sólo se le asigna un subconjunto de
 *   permisos que ya existen.
 *
 * DEC-014: un empleado puede tener N roles simultáneos.
 * DEC-015: modelo permisos atómicos -> roles -> asignación.
 * DEC-017: emprendedor y socio difieren en gestión, precios y facturación.
 * DEC-020: IVA visible para emprendedor y socio; NO depende de 'despacho'.
 * DEC-024: el régimen tributario es un campo del cliente, no un rol.
 *
 * Uso backend:
 *   const { PERMISOS, ROLES, permisosDe, tienePermiso } = require('./permisos');
 *   tienePermiso(['trabajador'], 'venta.crear')  // -> true
 *
 * Uso PWA (navegador, se carga como script global):
 *   FlujoStock.core.permisos.tienePermiso(['socio'], 'iva.ver')
 * ============================================================ */
(function (root, factory) {
  'use strict';

  var api = factory();

  // CommonJS (backend Node y smoke tests)
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
    return;
  }

  // Navegador (PWA): cuelga el módulo del namespace existente,
  // igual que el resto de core/*.js. No pisa nada si ya existe.
  root.FlujoStock = root.FlujoStock || {};
  root.FlujoStock.core = root.FlujoStock.core || {};
  root.FlujoStock.core.permisos = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ------------------------------------------------------------
   * 1. CATÁLOGO DE PERMISOS
   * Cada permiso = una capacidad concreta y verificable.
   * Nombre: '<recurso>.<accion>'. Nunca se renombra un permiso
   * publicado: se agrega uno nuevo.
   * ---------------------------------------------------------- */
  var PERMISOS = {
    'venta.crear':             'Registrar una venta en caja',
    'caja.ver_ganancias':      'Ver caja, ganancias y resultados del negocio',
    'fiado.anotar_pago':       'Anotar el pago de un fiado (mueve plata)',
    'producto.editar':         'Crear y editar productos y precios',
    'empleado.gestionar':      'Dar de alta/baja empleados y asignarles roles',
    'facturacion.ver':         'Ver la cuenta y facturación de FlujoStock',
    'iva.ver':                 'Ver IVA crédito, débito y resultado del período',
    'stock.reponer':           'Reponer estantería y marcar faltantes',
    'despacho.recibir':        'Recibir mercadería (flujo despacho/envío/recibo)',
    'despacho.registrar_gasto': 'Registrar el gasto real de un despacho'
  };

  /* ------------------------------------------------------------
   * 2. ROLES
   * Matriz tomada de docs/PLAN-5-EJES-2026-12-09.md §1.3.
   * El orden de la lista es el orden de jerarquía real del negocio.
   * ---------------------------------------------------------- */
  var ROLES = {
    // Dueño de la plataforma FlujoStock. Vive en plat_admin, no en logins.
    // No tiene permisos operativos: no vende ni opera un almacén.
    superadmin: [],

    // Dueño/a de la empresa cliente. Todo lo operativo + administración.
    emprendedor: [
      'venta.crear',
      'caja.ver_ganancias',
      'fiado.anotar_pago',
      'producto.editar',
      'empleado.gestionar',
      'facturacion.ver',
      'iva.ver',
      'stock.reponer',
      'despacho.recibir',
      'despacho.registrar_gasto'
    ],

    // Dueño parcial: opera y ve la plata, pero NO administra la empresa.
    // Diferencia con emprendedor (DEC-017): sin gestión de empleados,
    // sin edición de precios/productos, sin ver facturación.
    socio: [
      'venta.crear',
      'caja.ver_ganancias',
      'fiado.anotar_pago',
      'iva.ver'
    ],

    // Empleado de mostrador (antes 'cajero'). Vende y anota pagos de fiado.
    // NO ve ganancias ni IVA (DEC-017).
    trabajador: [
      'venta.crear',
      'fiado.anotar_pago',
      'stock.reponer'
    ],

    // Persona dedicada a estantería. No toca caja ni plata.
    reposicion: [
      'stock.reponer'
    ],

    // Quien maneja bodega. Recibe mercadería y registra su gasto real.
    // NO ve IVA: el IVA depende de la jerarquía, no de este rol (DEC-020).
    despacho: [
      'despacho.recibir',
      'despacho.registrar_gasto'
    ]
  };

  // Alias histórico: el código viejo dice 'cajero'. Se resuelve al rol nuevo
  // para que la migración (B0.6) sea gradual y no rompa sesiones activas.
  var ALIAS = {
    cajero: 'trabajador',
    empresa_admin: 'emprendedor'
  };

  /* ------------------------------------------------------------
   * 3. API
   * ---------------------------------------------------------- */

  /**
   * Normaliza un nombre de rol: aplica alias y valida que exista.
   * @param {string} rol
   * @returns {string|null} nombre canónico, o null si no existe
   */
  function normalizarRol(rol) {
    if (!rol || typeof rol !== 'string') return null;
    var r = rol.trim().toLowerCase();
    r = ALIAS[r] || r;
    return Object.prototype.hasOwnProperty.call(ROLES, r) ? r : null;
  }

  /**
   * Devuelve el conjunto de permisos de una LISTA de roles (DEC-014).
   * Los permisos se acumulan: si un empleado es [trabajador, despacho],
   * tiene la unión de ambos.
   * Roles desconocidos se ignoran (no rompen la sesión).
   * @param {string[]|string} roles
   * @returns {string[]} permisos sin duplicados
   */
  function permisosDe(roles) {
    var lista = Array.isArray(roles) ? roles : [roles];
    var vistos = {};
    var salida = [];

    for (var i = 0; i < lista.length; i++) {
      var canonico = normalizarRol(lista[i]);
      if (!canonico) continue;
      var permisos = ROLES[canonico];
      for (var j = 0; j < permisos.length; j++) {
        if (!vistos[permisos[j]]) {
          vistos[permisos[j]] = true;
          salida.push(permisos[j]);
        }
      }
    }
    return salida;
  }

  /**
   * ¿Alguno de estos roles tiene el permiso?
   * @param {string[]|string} roles
   * @param {string} permiso
   * @returns {boolean}
   */
  function tienePermiso(roles, permiso) {
    if (!permiso) return false;
    return permisosDe(roles).indexOf(permiso) !== -1;
  }

  /**
   * ¿El nombre de rol existe? (tolera alias)
   * @param {string} rol
   * @returns {boolean}
   */
  function esRolValido(rol) {
    return normalizarRol(rol) !== null;
  }

  /** Lista de roles canónicos, para el panel de gestión de empleados. */
  function rolesDisponibles() {
    return Object.keys(ROLES);
  }

  return {
    PERMISOS: PERMISOS,
    ROLES: ROLES,
    ALIAS: ALIAS,
    normalizarRol: normalizarRol,
    permisosDe: permisosDe,
    tienePermiso: tienePermiso,
    esRolValido: esRolValido,
    rolesDisponibles: rolesDisponibles
  };
}));

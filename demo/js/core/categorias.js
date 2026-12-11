/* ============================================================
 * CORE / categorias.js
 * LISTA MAESTRA DE CATEGORÍAS (DEC-029, 2026-09-03)
 *
 * Responsabilidad: gestionar la entidad `categoria` del almacén
 * (colección local new en store) y la relación de los productos con
 * ella. Tras DEC-029 la categoría deja de ser SOLO un texto libre:
 * existe una lista maestra { id:'cat-<ts>', nombre } sincronizable a
 * futuro, y cada producto la referencia por `categoria_id` A LA VEZ
 * que conserva su NOMBRE denormalizado en `producto.categoria`
 * (decisión del dueño — la estantería y todos los lectores actuales
 * siguen agrupando por texto).
 *
 * IMPORTANTE (arquitectura ultra-modular, DEC-007): este core es PURO
 * de datos sobre la colección `categoria` y el campo `producto`.
 * NO sabe de sync (no encola). Los MÓDULOS que mutan categorías o
 * propagan cambios de producto son quienes encolan su sync de
 * `tipo:'producto'` (el texto del producto es la fuente que el
 * contrato backend ya acepta; la semántica de nombres viaja por el
 * producto, la lista maestra es organizativa de la vista).
 *
 * API (window.FlujoStock.core.categorias):
 *   listar()                       → Promise<categoria[]> (ordenadas x nombre)
 *   porId(id)                      → Promise<categoria|undefined>
 *   asegurar(nombre)               → Promise<categoria> (crea si falta; id cat-<ts36>)
 *   crear(nombre)                  → Promise<categoria> (idem, exige nombre no vacío)
 *   renombrar(idCat, nuevo)        → Promise<{categoria, productos:[{id,nombre}]}>
 *                                    (renombra la entidad Y propaga el texto nuevo a
 *                                     producto.categoria de los que comparten idCat;
 *                                     NO encola sync — el módulo lo hace)
 *   eliminar(idCat)                → Promise<{ok, causa?}> (solo sin productos: evita
 *                                    categoria_id huérfano; decisión reversible)
 *   migrarTodos()                  → Promise<{migrados:Number}> (idempotente: crea itens
 *                                    para los textos presentes que aún no tengan categoria_id)
 * ============================================================ */
(function (global) {
  'use strict';

  function _store() { return global.FlujoStock.core.store; }

  function idNueva() { return 'cat-' + Date.now().toString(36); }

  /** nombre normalizado para buscar por igual aunque cambie tildes */
  function llaveNombre(nombre) {
    return String(nombre || '').trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /** todas las categorías ordenadas por nombre */
  function listar() {
    return _store().all('categoria').then(function (cats) {
      return cats.slice().sort(function (a, b) {
        return (a.nombre || '').localeCompare(b.nombre || '');
      });
    });
  }

  function porId(id) { return _store().get('categoria', id); }

  /** busca por nombre exacto (insensible a tilde/mayúscula) */
  function buscarPorNombre(nombre) {
    var ll = llaveNombre(nombre);
    return _store().all('categoria').then(function (cats) {
      return cats.find(function (c) { return llaveNombre(c.nombre) === ll; });
    });
  }

  /**
   * Asegura que exista una categoría con `nombre` (crea con id estable si
   * no hay ninguna con ese nombre normalizado). Reutilizable en altas.
   * @returns {Promise<categoria>}
   */
  function asegurar(nombre) {
    var n = String(nombre || '').trim();
    if (!n) return Promise.reject(new Error('categorias.asegurar: nombre vacío'));
    return buscarPorNombre(n).then(function (cat) {
      if (cat) return cat;
      var nueva = { id: idNueva(), nombre: n };
      return _store().set('categoria', nueva).then(function () { return nueva; });
    });
  }

  /** crea una categoría (falla si ya existe el nombre normalizado) */
  function crear(nombre) {
    var n = String(nombre || '').trim();
    if (!n) return Promise.reject(new Error('categorias.crear: nombre vacío'));
    return buscarPorNombre(n).then(function (cat) {
      if (cat) return cat; // idempotente: si ya existe, devuelve la existente
      var nueva = { id: idNueva(), nombre: n };
      return _store().set('categoria', nueva).then(function () { return nueva; });
    });
  }

  /**
   * Renombra una categoría y PROPAGA el texto nuevo a `producto.categoria`
   * de todos los productos con ese `categoria_id` (decisión DEC-029:
   * cambiar en un punto, no en N). PERSISTE cada producto marcado.
   * NO encola sync (el módulo de Categorías/Edición encola los productos
   * en cadena serial con contrato vigente).
   * @returns {Promise<{categoria, productos:[categoria:{id},nombre}]>}
   */
  function renombrar(idCat, nuevoNombre) {
    var store = _store();
    var n = String(nuevoNombre || '').trim();
    return store.get('categoria', idCat).then(function (cat) {
      if (!cat) return Promise.reject(new Error('categorias.renombrar: categoría no existe'));
      if (!n) return Promise.reject(new Error('categorias.renombrar: nombre vacío'));
      // evita duplicar nombre con otra categoría distinta
      return buscarPorNombre(n).then(function (otra) {
        if (otra && otra.id !== idCat) {
          return Promise.reject(new Error('Ya existe la categoría «' + n + '»'));
        }
        return store.set('categoria', { id: cat.id, nombre: n }).then(function () {
          // propaga a productos con ese categoria_id
          return store.all('producto').then(function (prods) {
            var marcados = prods.filter(function (p) { return p.categoria_id === idCat; });
            var promesas = marcados.map(function (p) {
              if (p.categoria === n) return null; // ya con el nombre (sin cambio)
              p.categoria = n;
              return store.set('producto', p);
            });
            return Promise.all(promesas).then(function () {
              return {
                categoria: { id: cat.id, nombre: n },
                productos: marcados.map(function (p) { return { id: p.id, nombre: p.nombre }; })
              };
            });
          });
        });
      });
    });
  }

  /**
   * Elimina una categoría SOLO si no queda ningún producto refiriéndola
   * (evita `categoria_id` huérfano). Regla MAS CONSERVADORA y reversible,
   * pendiente de confirmación del dueño (documentada en DEC-029).
   * @returns {Promise<{ok:boolean, causa?:string}>}
   */
  function eliminar(idCat) {
    var store = _store();
    return store.get('categoria', idCat).then(function (cat) {
      if (!cat) return { ok: false, causa: 'La categoría no existe' };
      return store.all('producto').then(function (prods) {
        var usados = prods.filter(function (p) { return p.categoria_id === idCat; });
        if (usados.length) {
          return { ok: false, causa: 'Tiene ' + usados.length + ' producto(s); reasígnelos o elimínelos antes.' };
        }
        return store.del('categoria', idCat).then(function () { return { ok: true }; });
      });
    });
  }

  /** cuántos productos usan una categoría (para mostrarlo en la lista) */
  function conteo(idCat) {
    return _store().all('producto').then(function (prods) {
      return prods.filter(function (p) { return p.categoria_id === idCat; }).length;
    });
  }

  /**
   * MIGRACIÓN idempotente de catálogo ya existente: productos que aún no
   * tienen `categoria_id` (ej. demo o alta hecha antes de DEC-029) reciben
   * un id de categoría por cada TEXTO `categoria` distinto presente, y se
   * asignan. Conserva el texto. Al final repite sin hijos.
   * Se invoca desde boot (una vez) sin romper el arranque.
   * @returns {Promise<{migrados:number, categorias:number}>}
   */
  function migrarTodos() {
    var store = _store();
    return store.all('producto').then(function (prods) {
      var pendientes = prods.filter(function (p) {
        return !p.categoria_id && p.categoria && String(p.categoria).trim();
      });
      if (!pendientes.length) return { migrados: 0, categorias: 0 };
      // Asigna cadena serial para evitar crear 2 categorías con mismo nombre si
      // hay productos concurrentes (la búsqueda+creación es lectura-escritura).
      return pendientes.reduce(function (cadena, p) {
        return cadena.then(function (acc) {
          return asegurar(p.categoria).then(function (cat) {
            p.categoria_id = cat.id;
            return store.set('producto', p).then(function () {
              acc.migrados += 1;
              if (acc.catsNombres.indexOf(cat.nombre) === -1) {
                acc.catsNombres.push(cat.nombre);
                acc.categorias += 1;
              }
              return acc;
            });
          });
        });
      }, Promise.resolve({ migrados: 0, categorias: 0, catsNombres: [] }))
        .then(function (acc) { return { migrados: acc.migrados, categorias: acc.categorias }; });
    });
  }

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.categorias = {
    listar: listar,
    porId: porId,
    asegurar: asegurar,
    crear: crear,
    renombrar: renombrar,
    eliminar: eliminar,
    conteo: conteo,
    migrarTodos: migrarTodos,
    _buscarPorNombre: buscarPorNombre
  };
})(window);

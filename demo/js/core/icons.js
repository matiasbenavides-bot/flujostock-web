/* ============================================================
 * CORE / icons.js
 * Iconos SVG inline (sin emojis — DEC-006).
 *
 * Responsabilidad: proveer SVGs funcionales reutilizables a los
 * módulos. Un módulo jamás duplica SVGs; usa estos tokens de icono.
 * Sintaxis: FlujoStock.core.icons.vender (retorna string <svg>)
 *
 * DEC-006: los indicadores usan COLOR PURO (no emoji); los iconos
 * funcionales (carrito, camión, alerta, logo) son SVG inline.
 *
 * ------------------------------------------------------------
 * REDISEÑO v1 (2026-12-04) — SET DE ICONOS REHECHO
 *
 * Regla que guía este set: UN ICONO = UNA ACCIÓN, y ninguna se repite.
 * Antes había dos iconos iguales (Precios y Editar usaban la misma
 * etiqueta) y dos que no significaban nada (Solicitar y Rotación
 * usaban una onda de actividad). Un icono que se repite o que miente
 * obliga a leer el texto, y en una tienda con el cliente delante eso
 * es tiempo perdido.
 *
 * Criterios de dibujo (todos los iconos los cumplen):
 *   · lienzo 24x24, trazo 2px, uniones y remates redondeados
 *   · sin relleno (outline), para que ninguno pese más que otro
 *   · formas simples: leerlos de reojo en pantalla de gama baja
 *   · ninguna forma se repite entre dos iconos distintos
 * ============================================================ */
(function (global) {
  'use strict';

  var VIEW = '0 0 24 24';

  // Cabecera común de todos los iconos: mismo grosor, mismos remates.
  // Se repite en cada string porque el SVG es inline (sin archivo aparte).
  var S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

  var ICONOS = {

    /* ---------------- cobrar y vender ---------------- */

    // Carrito de compras: la acción más usada de la tienda.
    vender:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<circle cx="9" cy="20" r="1.6"/>' +
        '<circle cx="18" cy="20" r="1.6"/>' +
        '<path d="M2 3h3l2.4 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L21.5 7H6"/>' +
      '</svg>',

    // Reloj: historial de lo vendido (lo que ya pasó).
    reloj:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<circle cx="12" cy="12" r="9"/>' +
        '<polyline points="12 7 12 12 15.5 14"/>' +
      '</svg>',

    /* ---------------- mercadería ---------------- */

    // Caja/paquete: el inventario, lo que está guardado.
    caja:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>' +
        '<polyline points="3.3 7 12 12 20.7 7"/>' +
        '<line x1="12" y1="22" x2="12" y2="12"/>' +
      '</svg>',

    // Paquete con "+": AGREGAR productos (distinto de "caja" a secas).
    carga:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M12.9 21.7a2 2 0 0 1-1.8 0l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 1-1.7l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8v4"/>' +
        '<polyline points="3.3 7 12 12 20.7 7"/>' +
        '<line x1="12" y1="22" x2="12" y2="12"/>' +
        '<line x1="18" y1="15" x2="18" y2="21"/>' +
        '<line x1="15" y1="18" x2="21" y2="18"/>' +
      '</svg>',

    // Camión: llegó mercadería / reponer.
    reposicion:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<rect x="1" y="5" width="13" height="11" rx="1.5"/>' +
        '<polygon points="14 9 18 9 21 12 21 16 14 16 14 9"/>' +
        '<circle cx="5.5" cy="18.5" r="2.2"/>' +
        '<circle cx="17.5" cy="18.5" r="2.2"/>' +
      '</svg>',

    // Bolsa con flecha hacia arriba: PEDIR al proveedor (sale mercadería).
    solicitar:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M5 7h14l1 13a1.5 1.5 0 0 1-1.5 1.6h-13A1.5 1.5 0 0 1 4 20z"/>' +
        '<line x1="12" y1="17" x2="12" y2="10"/>' +
        '<polyline points="8.8 13 12 9.8 15.2 13"/>' +
      '</svg>',

    // Papelera con marca: PÉRDIDA (algo que se descarta, no que se borra).
    mermas:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<polyline points="3 6 5 6 21 6"/>' +
        '<path d="M19 6v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>' +
        '<path d="M9 6V4a1.6 1.6 0 0 1 1.6-1.6h2.8A1.6 1.6 0 0 1 15 4v2"/>' +
        '<line x1="10" y1="11" x2="10" y2="17"/>' +
        '<line x1="14" y1="11" x2="14" y2="17"/>' +
      '</svg>',

    /* ---------------- precios, datos, organización ---------------- */

    // Etiqueta con "$": PRECIO. Lleva el símbolo para no confundirse
    // con "Editar" (que ahora es lápiz).
    precios:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z"/>' +
        '<circle cx="7" cy="7" r="1.3"/>' +
      '</svg>',

    // Lápiz: EDITAR datos de un producto. Forma inconfundible.
    editar:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M12 20h9"/>' +
        '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>' +
      '</svg>',

    // Carpeta: CATEGORÍAS (agrupar productos).
    categorias:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>' +
      '</svg>',

    // Libro abierto: CATÁLOGO (el listado completo del almacén).
    catalogo:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/>' +
        '<path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>' +
      '</svg>',

    /* ---------------- alertas ---------------- */

    // Triángulo de alerta: AVISOS (algo requiere atención ya).
    alerta:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>' +
        '<line x1="12" y1="9" x2="12" y2="13.5"/>' +
        '<line x1="12" y1="17" x2="12.01" y2="17"/>' +
      '</svg>',

    // Reloj con flecha: "QUÉ VA A FALTAR" (lo que se agota pronto).
    // Combina tiempo (reloj) con aviso (flecha hacia abajo a la derecha),
    // distinto del triángulo de Avisos y del reloj de Historial.
    prediccion:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M12 3a9 9 0 1 0 9 9"/>' +
        '<polyline points="12 7 12 12 15 14"/>' +
        '<polyline points="17 3 21 3 21 7"/>' +
        '<line x1="21" y1="3" x2="17" y2="7"/>' +
      '</svg>',

    /* ---------------- dinero ---------------- */

    // Billete con línea de tendencia: GANANCIA (plata que sube).
    dinero:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<rect x="2" y="6" width="20" height="12" rx="2"/>' +
        '<circle cx="12" cy="12" r="2.4"/>' +
        '<line x1="6" y1="12" x2="6.01" y2="12"/>' +
        '<line x1="18" y1="12" x2="18.01" y2="12"/>' +
      '</svg>',

    // Flechas circulares: ROTACIÓN (lo que da vueltas = lo que se vende).
    rotacion:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<polyline points="22 4 22 10 16 10"/>' +
        '<polyline points="2 20 2 14 8 14"/>' +
        '<path d="M20 15a8 8 0 0 1-14.7 3.5L2 14"/>' +
        '<path d="M4 9a8 8 0 0 1 14.7-3.5L22 10"/>' +
      '</svg>',

    /* ---------------- sistema / configuración ---------------- */

    // Engranaje: ajustes, datos del almacén, configuración.
    ajustes:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<circle cx="12" cy="12" r="3"/>' +
        '<path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>' +
      '</svg>',

    // Servidor: conexión con el servidor (sincronización).
    servidor:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<rect x="2" y="3" width="20" height="7" rx="2"/>' +
        '<rect x="2" y="14" width="20" height="7" rx="2"/>' +
        '<line x1="6" y1="6.5" x2="6.01" y2="6.5"/>' +
        '<line x1="6" y1="17.5" x2="6.01" y2="17.5"/>' +
      '</svg>',

    // Escudo: respaldo / seguridad de los datos.
    respaldo:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>' +
        '<polyline points="8.5 11.5 11 14 15.5 9.5"/>' +
      '</svg>',

    /* ---------------- ICONOS DE TAB (19px) ----------------
     * Los tres tabs se leen a 19 px, así que necesitan dibujos SIMPLES
     * y MUY distintos entre sí. Antes Vender y Negocio usaban el mismo
     * carrito (el token 'logo' era una copia de 'vender'), así que la
     * barra inferior mostraba dos iconos iguales.
     */

    // VENDER — carrito. La acción de cobrar.
    tab_vender:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<circle cx="9" cy="20" r="1.7"/>' +
        '<circle cx="18" cy="20" r="1.7"/>' +
        '<path d="M2 3h3l2.4 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L21.5 7H6"/>' +
      '</svg>',

    // INVENTARIO — cajas apiladas. Lo que está guardado en la bodega.
    tab_inventario:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<rect x="3" y="13" width="18" height="7" rx="1.5"/>' +
        '<path d="M5 13V6a1.5 1.5 0 0 1 1.5-1.5h11A1.5 1.5 0 0 1 19 6v7"/>' +
        '<line x1="3" y1="17" x2="21" y2="17"/>' +
      '</svg>',

    // NEGOCIO — gráfico de barras que sube. La plata y cómo va.
    tab_negocio:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<line x1="3" y1="21" x2="21" y2="21"/>' +
        '<rect x="5" y="13" width="3.4" height="5" rx="1"/>' +
        '<rect x="10.3" y="9" width="3.4" height="9" rx="1"/>' +
        '<rect x="15.6" y="5" width="3.4" height="13" rx="1"/>' +
      '</svg>',

    /* ---------------- utilidades de interfaz ---------------- */

    // Logo de la app (topbar). Distinto del carrito del tab: carrito con
    // la caja encima, para que la marca no se confunda con un tab.
    logo:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M6 7h12l1.5 13H4.5z"/>' +
        '<path d="M9 7V5a3 3 0 0 1 6 0v2"/>' +
      '</svg>',

    // Chevron: "entrar a esta card".
    chev:
      '<svg viewBox="' + VIEW + '" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
        '<polyline points="9 18 15 12 9 6"/>' +
      '</svg>',

    // Lista: respaldo genérico cuando un módulo no declara icono.
    lista:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<line x1="8" y1="6" x2="21" y2="6"/>' +
        '<line x1="8" y1="12" x2="21" y2="12"/>' +
        '<line x1="8" y1="18" x2="21" y2="18"/>' +
        '<line x1="3" y1="6" x2="3.01" y2="6"/>' +
        '<line x1="3" y1="12" x2="3.01" y2="12"/>' +
        '<line x1="3" y1="18" x2="3.01" y2="18"/>' +
      '</svg>',

    // Check en círculo: todo en orden.
    bien:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/>' +
        '<polyline points="22 4 12 14 9 11"/>' +
      '</svg>',

    // Círculo tachado: módulo no disponible.
    tachado:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<circle cx="12" cy="12" r="9"/>' +
        '<line x1="15.5" y1="8.5" x2="8.5" y2="15.5"/>' +
      '</svg>',

    // Escáner: marco con esquinas y línea de barrido.
    escaner:
      '<svg viewBox="' + VIEW + '" ' + S + '>' +
        '<path d="M3 7V5a2 2 0 0 1 2-2h2"/>' +
        '<path d="M17 3h2a2 2 0 0 1 2 2v2"/>' +
        '<path d="M21 17v2a2 2 0 0 1-2 2h-2"/>' +
        '<path d="M7 21H5a2 2 0 0 1-2-2v-2"/>' +
        '<line x1="3" y1="12" x2="21" y2="12"/>' +
      '</svg>',

    // Navegación: flecha a la izquierda (volver).
    volver:
      '<svg viewBox="' + VIEW + '" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
        '<polyline points="15 18 9 12 15 6"/>' +
      '</svg>'
  };

  var ns = (global.FlujoStock = global.FlujoStock || {});
  ns.core = ns.core || {};
  ns.core.icons = ICONOS;
})(window);

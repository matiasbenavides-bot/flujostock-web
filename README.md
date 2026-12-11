# FlujoStock — Sitio público

Landing comercial de **FlujoStock**, la app del almacén de barrio chileno.

Este repositorio contiene **solo el sitio público**. No incluye el backend,
la base de datos, la documentación interna ni los tests de la aplicación.

## Qué hay acá

| Ruta | Qué es |
|---|---|
| `index.html` | Landing: problema, cómo funciona, demo interactiva, precio, FAQ |
| `privacidad.html` | Política de privacidad (Ley 19.628 y 21.719) |
| `demo/` | Copia aislada de la app que corre **sin login** para la demo |
| `vercel.json` | Configuración de despliegue |

## La demo interactiva

El visitante puede usar la app de verdad desde la landing, sin registrarse.

- El iframe **no carga al abrir la página**: los 1,4 MB de la app solo se
  descargan si se pulsa el botón.
- La demo arranca con un catálogo de ejemplo y `rol: 'demo'` marcado como
  sesión local. No habla con ningún backend.
- `demo/demo-arranque.js` inyecta la sesión **antes** de que `app.js` evalúe
  su gate de arranque. Ese orden es obligatorio: si se invierte, la app
  muestra el login en vez del catálogo.

## Desarrollo local

No necesita build ni dependencias. Basta con servir la carpeta:

```bash
python3 -m http.server 8097
# abrir http://localhost:8097
```

## Despliegue

Pensado para Vercel (sitio estático, sin build):

1. Importar este repositorio en Vercel.
2. Framework Preset: **Other**.
3. Build Command y Output Directory: **vacíos**.
4. Deploy.

`vercel.json` ya define `cleanUrls` y las cabeceras de seguridad.

## Notas

- Los montos y productos de la demo son ilustrativos.
- La app **no emite boletas del SII**: entrega un comprobante interno con
  folio propio.
- FlujoStock, hecho en Chile para almacenes de barrio.

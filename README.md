# Scraper Challenge — Repositorio Digital OEFA / PJ Jurisprudencia

Scraper en TypeScript, desde cero, sin automatización de navegador (sin Puppeteer/Playwright/Selenium). Usa `axios` para las requests HTTP y `cheerio` para parsear HTML.

## Sobre el sitio objetivo

El desafío pedía apuntar a `jurisprudencia.pj.gob.pe`, que requiere VPN a Perú. Ese acceso no estaba disponible en el entorno donde desarrollé esto, así que construí y probé el scraper contra el sitio alternativo que también ofrece el desafío: **`publico.oefa.gob.pe`** (Repositorio Digital de OEFA), que corre sobre la misma tecnología — **JSF (JavaServer Faces) + PrimeFaces**, implementación Mojarra — con exactamente los mismos mecanismos: sesión con `javax.faces.ViewState`, búsqueda/paginación por AJAX parcial, y descarga de archivos vía `mojarra.jsfcljs()`.

El motor de scraping (`src/lib/*`, `src/scraper.ts`) es genérico para este stack JSF/PrimeFaces. Para apuntarlo al sitio real de jurisprudencia, hay que repetir el mismo proceso de reconocimiento que hice acá (ver sección "Cómo se investigó el sitio" más abajo) y actualizar `src/config.ts` con los nombres de campo reales de ese formulario — la lógica de sesión, paginación, reintentos y descarga no cambia.

## Instalación

```bash
npm install
```

## Ejecución

```bash
# Scrapear todo (todas las páginas, todos los sectores, con descarga de PDFs)
npm start

# Probar rápido con una sola página (10 registros) antes de correr todo
npx ts-node src/index.ts --max-pages=1

# Filtrar por sector (ver valores en src/config.ts -> SECTORS)
npx ts-node src/index.ts --sector=1        # 1 = Minería

# Extraer solo los datos estructurados, sin descargar PDFs
npx ts-node src/index.ts --skip-pdfs
```

### Salida

- `output/data/documents.json` — todos los documentos extraídos (número de expediente, administrado, unidad fiscalizable, sector, resolución de apelación, y si tiene o no PDF descargable).
- `output/data/download-results.json` — manifest completo por documento: `downloaded` / `skipped_no_pdf` / `failed`.
- `output/data/failed-downloads.json` — solo se genera si hubo fallos, para poder reintentarlos puntualmente.
- `output/pdfs/*.pdf` — los PDFs descargados, nombrados por número de expediente.

No hace falta dejarlo corriendo hasta el final para la entrega — con `--max-pages=N` se puede demostrar que funciona sobre un subconjunto. El motor de paginación no tiene límite propio: si se lo deja correr sin `--max-pages`, sigue hasta la última página que reporte el paginador.

## Arquitectura

```
src/
  config.ts            - configuración del sitio (URLs, nombres de campos del form)
  types.ts              - tipos TypeScript
  lib/
    cookieJar.ts         - manejo manual de cookies (solo necesitamos JSESSIONID)
    httpClient.ts         - wrapper de axios: cookies + retry con backoff exponencial en 429/5xx
    jsfPartialResponse.ts - parsea el XML <partial-response> de JSF/PrimeFaces
    resultParser.ts        - parsea filas de la tabla de resultados con cheerio
  scraper.ts             - orquesta la sesión: initialize() / search() / nextPage() / downloadPdf()
  index.ts               - CLI: extrae todo, guarda JSON, descarga PDFs, loguea fallos
```

## Cómo se investigó el sitio (y por qué esto no es un scraper "normal")

Las URLs del sitio terminan en `.xhtml` con `/faces/` o similar en la ruta — eso es JSF. A diferencia de un sitio con HTML plano, acá **no alcanza con hacer un GET a una URL con query params**: el formulario mantiene estado de sesión server-side vía un token `javax.faces.ViewState` que **cambia en cada respuesta** y hay que reenviar actualizado en la siguiente request, o el servidor rechaza el pedido.

Pasos de investigación (documentados para poder repetirlos contra el sitio de jurisprudencia cuando haya VPN disponible):

1. **GET inicial** a la página de búsqueda → capturar la cookie `JSESSIONID` y el primer `javax.faces.ViewState` del HTML.
2. **Inspeccionar el botón "Buscar"**: su `onclick` llama a `PrimeFaces.ab({s:"...", u:"..."})`, que dispara un **POST AJAX parcial** (`javax.faces.partial.ajax=true`) con todos los campos del form + el ViewState. La respuesta es XML con bloques `<update id="..."><![CDATA[...html...]]></update>`, uno de los cuales trae el **nuevo** ViewState a usar en el siguiente request.
3. **Paginación**: no usa un link con querystring — el widget `DataTable` de PrimeFaces dispara otro POST AJAX parcial, con parámetros `<tabla>_first` (offset de fila) y `<tabla>_rows` (tamaño de página), pero con `javax.faces.behavior.event=page` (no `partial.event` — ese fue el primer intento fallido: con el nombre de parámetro equivocado, el servidor simplemente re-devolvía la página 1 sin error visible).
4. **Descarga de PDF**: el ícono de cada fila llama a `mojarra.jsfcljs(...)`, que arma un **submit de formulario normal** (sin headers de AJAX) agregando dos campos ocultos: el id del link clickeado (ej. `listarDetalleInfraccionRAAForm:dt:3:j_idt63`) y un `param_uuid` único por documento. El response body es directamente el binario del PDF.
5. Algunas filas muestran **"Información confidencial"** en la columna de archivo en vez de un link — el scraper detecta esto (`pdf: null`) y las salta sin error, en vez de asumir que todas las filas tienen PDF.

Todo esto se verificó primero con `curl` a mano antes de escribir el código TypeScript, para no adivinar el formato exacto de los requests.

## Manejo de errores 429

`src/lib/httpClient.ts` envuelve cada request HTTP con retry automático:

- Si la respuesta es **429** (o 5xx, que suele ser transitorio), espera con **backoff exponencial** (`baseDelay * 2^intento`, más jitter aleatorio para no generar ráfagas sincronizadas) y reintenta.
- Después de `RUNTIME.maxRetries` (5 por defecto, configurable en `config.ts`) intentos fallidos, el error se propaga.
- En `index.ts`, si la descarga de un PDF puntual falla después de todos los reintentos, **no corta el proceso**: se registra en `failedDownloads` y el scraper sigue con el siguiente documento. Al final, los fallos quedan en `output/data/failed-downloads.json` para poder reintentarlos de forma puntual.
- Además de los reintentos reactivos, cada request espera `RUNTIME.requestDelayMs` (800ms) antes de salir, como medida preventiva para no generar la ráfaga que dispara el 429 en primer lugar.

## Limitaciones conocidas / próximos pasos

- No se implementó el filtro por sitio de jurisprudencia real (VPN Perú no disponible en el entorno de desarrollo) — la config está preparada para adaptarse siguiendo el mismo proceso de reconocimiento.
- El sitio también expone un botón "Exportar a Excel" que devuelve todos los resultados de la búsqueda actual en un solo archivo — no se implementó como camino alternativo porque el desafío pide explícitamente navegar la paginación y extraer los datos, pero es una optimización real que vale la pena mencionar si el volumen de datos fuera el problema principal en producción.

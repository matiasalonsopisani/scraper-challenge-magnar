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
npm run smoke-test

# Filtrar por sector (ver valores en src/config.ts -> SECTORS)
npx ts-node src/index.ts --sector=1        # 1 = Minería

# Extraer solo los datos estructurados, sin descargar PDFs
npx ts-node src/index.ts --skip-pdfs
```

Los argumentos inválidos (`--max-pages=abc`, `--sector=99`, etc.) fallan rápido con un mensaje explícito en vez de correr en silencio con resultados vacíos o incompletos.

### Salida y resiliencia ante cortes

- `output/data/documents.json` — todos los documentos extraídos (número de expediente, administrado, unidad fiscalizable, sector, resolución de apelación, y si tiene o no PDF descargable). Se reescribe **después de cada página**, no solo al final.
- `output/data/download-results.json` — manifest completo por documento: `downloaded` / `skipped_no_pdf` / `failed`. También se persiste incrementalmente.
- `output/data/failed-downloads.json` — solo se genera si hubo fallos, para poder reintentarlos puntualmente. Se persiste **después de cada página**, no solo al final, para no perder el registro si el proceso muere en una página tardía.
- `output/pdfs/*.pdf` — los PDFs descargados, nombrados por número de expediente (con sufijo `_2`, `_3`... si dos documentos distintos generan el mismo nombre de archivo).

La descarga de PDFs de cada página ocurre **inmediatamente después de parsear esa página**, no en una segunda pasada al final sobre las 840 filas juntas — esto evita depender de que los identificadores de descarga de una fila (`param_uuid`) sigan siendo válidos decenas de páginas/requests después de haberlos leído, y de paso deja progreso real en disco a medida que avanza.

Si el proceso se corta a mitad de camino, **volver a correrlo es seguro y barato**: antes de descargar un PDF, el scraper chequea si el archivo ya existe en `output/pdfs/` *y* si sus primeros bytes son un PDF válido (`%PDF-`) — si ambas cosas se cumplen lo saltea, si no lo re-descarga. Esto cubre el caso de un corte justo a mitad de un `fs.writeFileSync` (Ctrl-C, corte de luz), que dejaría un archivo truncado que de otro modo se daría por bueno para siempre. Solo se piden de nuevo los que falten, hayan fallado, o estén corruptos. No hace falta re-scrapear desde cero.

No hace falta dejarlo corriendo hasta el final para la entrega — con `--max-pages=N` se puede demostrar que funciona sobre un subconjunto. El motor de paginación no tiene límite propio: si se lo deja correr sin `--max-pages`, sigue hasta la última página que reporte el paginador.

## Tests

```bash
npm test
```

Son tests unitarios (Node's built-in `node:test`, sin agregar un framework nuevo) contra los dos parsers puros del proyecto (`resultParser.ts`, `jsfPartialResponse.ts`), usando **fixtures capturados del sitio real** (no HTML inventado a mano) en `tests/fixtures/`. Cubren, entre otros casos, la fila con "Información confidencial" (sin PDF), la extracción de `linkFieldName`/`param_uuid` de una fila con PDF real, y un test de regresión explícito para el bug de paginación descrito abajo.

## Arquitectura

```
src/
  config.ts               - configuración del sitio (URLs, nombres de campos del form)
  types.ts                 - tipos TypeScript
  lib/
    cookieJar.ts            - manejo manual de cookies (solo necesitamos JSESSIONID)
    httpClient.ts            - wrapper de axios: cookies + timeout + retry con backoff exponencial
    jsfPartialResponse.ts     - parsea el XML <partial-response> de JSF/PrimeFaces
    resultParser.ts            - parsea filas de la tabla de resultados con cheerio
    fileNaming.ts               - sanitiza numeroExpediente a un nombre de archivo válido, resuelve colisiones
    pdfValidation.ts             - valida los magic bytes %PDF- (buffer nuevo o archivo ya en disco)
  scraper.ts                 - orquesta la sesión: initialize() / search() / nextPage() / downloadPdf()
  index.ts                   - CLI: extrae todo, descarga PDFs por página, loguea fallos
tests/
  fixtures/                  - respuestas XML reales capturadas del sitio (búsqueda y paginación)
  resultParser.test.ts        - tests del parser de filas/paginación
  jsfPartialResponse.test.ts   - tests del parser del XML de JSF
  fileNaming.test.ts            - tests de sanitización de nombres de archivo (incluye el bug real del \n)
```

## Cómo se investigó el sitio (y por qué esto no es un scraper "normal")

Las URLs del sitio terminan en `.xhtml` con `/faces/` en la ruta — eso es JSF. A diferencia de un sitio con HTML plano, acá **no alcanza con hacer un GET a una URL con query params**: el formulario mantiene estado de sesión server-side vía un token `javax.faces.ViewState` que **cambia en cada respuesta** y hay que reenviar actualizado en la siguiente request, o el servidor rechaza el pedido.

Pasos de investigación (documentados para poder repetirlos contra el sitio de jurisprudencia cuando haya VPN disponible):

1. **GET inicial** a la página de búsqueda con `curl` (no con una herramienta de fetch que resuma/interprete el HTML — necesitaba los nombres de campo exactos, y un resumen los pierde) → capturar la cookie `JSESSIONID` y el primer `javax.faces.ViewState`.
2. **Inspeccionar el botón "Buscar"**: su `onclick` llama a `PrimeFaces.ab({s:"...", u:"..."})`, que dispara un **POST AJAX parcial** (`javax.faces.partial.ajax=true`) con todos los campos del form + el ViewState. La respuesta es XML con bloques `<update id="..."><![CDATA[...html...]]></update>`, uno de los cuales trae el **nuevo** ViewState a usar en el siguiente request.
3. **Paginación**: no usa un link con querystring — el widget `DataTable` de PrimeFaces dispara otro POST AJAX parcial, con parámetros `<tabla>_first` (offset de fila) y `<tabla>_rows` (tamaño de página), pero con `javax.faces.behavior.event=page` (no `partial.event` — ese fue el primer intento fallido con `curl`: con el nombre de parámetro equivocado, el servidor simplemente re-devolvía la página 1 sin error visible).
4. **Descarga de PDF**: el ícono de cada fila llama a `mojarra.jsfcljs(...)`, que arma un **submit de formulario normal** (sin headers de AJAX) agregando dos campos ocultos: el id del link clickeado (ej. `listarDetalleInfraccionRAAForm:dt:3:j_idt63`) y un `param_uuid` único por documento. El response body es directamente el binario del PDF.
5. Algunas filas muestran **"Información confidencial"** en la columna de archivo en vez de un link — el scraper detecta esto (`pdf: null`) y las salta sin error, en vez de asumir que todas las filas tienen PDF.

Todo esto se verificó primero con `curl` a mano antes de escribir el código TypeScript, para no adivinar el formato exacto de los requests.

### El bug que solo aparece al scrapear de verdad (no en una prueba de 1 página)

La reconstrucción manual con `curl` funcionaba, y el código TypeScript compilaba y pasaba una prueba rápida de 1 página — pero **la paginación real, corriendo el código, devolvía 0 documentos nuevos en la página 2 en adelante**, sin ningún error. Investigando con un script de diagnóstico que capturaba la respuesta XML real, encontré la causa: el fragmento HTML que PrimeFaces devuelve para una página *nueva* es una secuencia de `<tr>` sueltos, **sin** el `<table><tbody>` que los envuelve (a diferencia de la respuesta de la búsqueda inicial, que sí viene con esa estructura completa). Cheerio (como cualquier parser HTML5) descarta silenciosamente filas `<tr>` que aparecen fuera de un contexto de tabla válido — así que `$("tr[data-ri]")` encontraba 10 filas en la página 1 y 0 en cualquier página siguiente.

La corrección (`resultParser.ts`) envuelve el fragmento en `<table><tbody>...</tbody></table>` antes de pasarlo a cheerio. Hay un test de regresión explícito para esto en `tests/resultParser.test.ts` usando la respuesta real de paginación como fixture, precisamente porque es el tipo de bug que una prueba de una sola página nunca hubiera detectado.

## Manejo de errores 429 (y otros fallos transitorios)

`src/lib/httpClient.ts` envuelve cada request HTTP con retry automático:

- Si la respuesta es **429**, o **5xx** (server error, suele ser transitorio), o un **error de red sin respuesta HTTP** (timeout, conexión reseteada — fácil de olvidar porque axios los reporta distinto a un status code), espera con **backoff exponencial** (`baseDelay * 2^intento`, más jitter aleatorio) y reintenta.
- Cada request tiene un **timeout** configurado (`RUNTIME.requestTimeoutMs`), para que una conexión colgada falle y entre al flujo de retry en vez de bloquear el proceso indefinidamente.
- Después de `RUNTIME.maxRetries` (5 por defecto, configurable en `config.ts`) intentos fallidos, el error se propaga.
- En `index.ts`, si la descarga de un PDF puntual falla después de todos los reintentos, **no corta el proceso**: se registra en `failedDownloads` y el scraper sigue con el siguiente documento.
- Si el servidor invalida la sesión a mitad de una corrida (`ViewExpiredException` u otro error de JSF), la respuesta trae `<error>` en vez de `<changes>` — esto se detecta explícitamente (`JsfSessionError`) y **corta el proceso con un mensaje claro**, en vez de seguir "funcionando" en silencio con páginas vacías que inflarían falsamente el conteo de "extracción completa".
- Si el servidor devuelve una página de error (HTML) donde se esperaba un PDF — por ejemplo por la misma expiración de sesión — el scraper valida los primeros bytes de la respuesta (`%PDF-`) antes de darla por buena; si no matchea, se trata como descarga fallida (reintentable), no como éxito.
- Además de los reintentos reactivos, cada request espera `RUNTIME.requestDelayMs` (800ms) antes de salir, como medida preventiva para no generar la ráfaga que dispara el 429 en primer lugar.

## Por qué no hay concurrencia/paralelismo

Es una decisión, no una omisión. Dos razones concretas:

1. **La paginación es inherentemente secuencial**: cada request de página depende del `ViewState` devuelto por la respuesta anterior. Paralelizarla implicaría sesiones HTTP independientes por worker, multiplicando la complejidad para un beneficio dudoso.
2. **El sitio ya demostró ser sensible a rate limiting** (429). El delay fijo + backoff exponencial no es la opción perezosa, es una respuesta calibrada a un comportamiento observado del servidor — paralelizar las descargas de PDF muy probablemente generaría más 429 y más tiempo total en la práctica, no menos.

## Limitaciones conocidas / próximos pasos

- No se corrió contra el sitio de jurisprudencia real (VPN Perú no disponible en el entorno de desarrollo) — la config está preparada para adaptarse siguiendo el mismo proceso de reconocimiento documentado arriba.
- El sitio también expone un botón "Exportar a Excel" que devuelve todos los resultados de la búsqueda actual en un solo archivo. Evalué usarlo como atajo, pero decidí no hacerlo: el desafío pide explícitamente navegar la paginación y extraer los datos, y usar el export sería evitar esa parte en vez de resolverla.

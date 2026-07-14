/**
 * Site-specific configuration.
 *
 * The target site (jurisprudencia.pj.gob.pe) requires a Peru-based VPN, which
 * wasn't available in the dev environment this scraper was built in. Development
 * and testing were done against the alternative site OEFA offered in the
 * challenge instructions, which runs on the same technology (JSF + PrimeFaces,
 * Mojarra reference implementation) and exposes the exact same mechanics:
 * a stateful javax.faces.ViewState token, AJAX partial search/pagination, and
 * mojarra.jsfcljs()-driven file downloads.
 *
 * To point this scraper at the real PJ site, repeat the same reconnaissance
 * done here (view page source, find the <form>, its field names, the sector/
 * filter <select> options, and the datatable id) and update SITE below.
 * The scraping engine (src/lib/*) is generic JSF/PrimeFaces logic and doesn't
 * need to change.
 */
export const SITE = {
  baseUrl: "https://publico.oefa.gob.pe",
  searchPagePath: "/repdig/consulta/consultaTfa.xhtml",

  formId: "listarDetalleInfraccionRAAForm",
  fields: {
    numeroExpediente: "listarDetalleInfraccionRAAForm:txtNroexp",
    administrado: "listarDetalleInfraccionRAAForm:j_idt21",
    unidadFiscalizable: "listarDetalleInfraccionRAAForm:j_idt25",
    sector: "listarDetalleInfraccionRAAForm:idsector",
    nroResolucionApelacion: "listarDetalleInfraccionRAAForm:j_idt34",
  },
  searchButton: "listarDetalleInfraccionRAAForm:btnBuscar",
  searchButtonRenderTargets:
    "listarDetalleInfraccionRAAForm:pgLista listarDetalleInfraccionRAAForm:txtNroexp",

  dataTableId: "listarDetalleInfraccionRAAForm:dt",
  rowsPerPage: 10,
} as const;

/** Sector dropdown options as found on the live page (value -> label). */
export const SECTORS: Record<string, string> = {
  "": "--Todos--",
  "2": "ELECTRICIDAD",
  "3": "HIDROCARBUROS",
  "9": "INDUSTRIA",
  "1": "MINERIA",
  "8": "PESQUERIA",
};

export const RUNTIME = {
  /** Base delay (ms) between requests, to avoid hammering the server. */
  requestDelayMs: 800,
  /** Retry policy for HTTP 429 / 5xx / network-level failures. */
  maxRetries: 5,
  retryBaseDelayMs: 1000,
  /** Without this, a hung server connection blocks the whole scrape indefinitely instead of failing into a retry. */
  requestTimeoutMs: 20_000,
  /** Where output goes. */
  outputDir: "./output/data",
  pdfDir: "./output/pdfs",
  failedLogPath: "./output/data/failed-downloads.json",
};

import * as cheerio from "cheerio";
import type { Element } from "domhandler";
import { RepdigDocument, PdfLinkInfo } from "../types";

/**
 * Parses the datatable rows out of the HTML fragment returned for either the
 * "pgLista" update (initial search) or the "dt" update (pagination).
 * Each <tr data-ri="N"> has 7 <td> cells; the 7th ("Archivo") either contains
 * a mojarra.jsfcljs(...) download link, or the literal text "Información
 * confidencial" when there's nothing to download.
 */
export function parseDocumentRows(html: string): RepdigDocument[] {
  // The fragment PrimeFaces sends back is a bare sequence of <tr> elements
  // with no surrounding <table>/<tbody> - it's meant to be spliced directly
  // into an existing DOM tbody by the client-side widget, not parsed as a
  // standalone document. Real browsers (and cheerio's HTML5 tree builder)
  // silently drop <tr> elements that appear outside of a table context, so
  // without this wrapper `$("tr[data-ri]")` finds zero rows on every
  // *pagination* response (search responses happen to already come wrapped
  // in a full <table>, which is why this only shows up once you page past
  // page 1 - caught by actually running a multi-page scrape, not just the
  // single-page smoke test).
  const $ = cheerio.load(`<table><tbody>${html}</tbody></table>`);
  const documents: RepdigDocument[] = [];

  $("tr[data-ri]").each((_, row) => {
    const cells = $(row).find("td");
    if (cells.length < 7) return; // defensive: skip malformed rows

    const nroText = $(cells[0]).text().trim();
    const numeroExpediente = $(cells[1]).text().trim();
    const administrado = $(cells[2]).text().trim();
    const unidadFiscalizable = $(cells[3]).text().trim();
    const sector = $(cells[4]).text().trim();
    const nroResolucionApelacion = $(cells[5]).text().trim();

    const archivoCell = $(cells[6]);
    const pdf = extractPdfLinkInfo($, archivoCell);

    documents.push({
      nro: Number.parseInt(nroText, 10) || 0,
      numeroExpediente,
      administrado,
      unidadFiscalizable,
      sector,
      nroResolucionApelacion,
      pdf,
    });
  });

  return documents;
}

function extractPdfLinkInfo(
  $: cheerio.CheerioAPI,
  archivoCell: cheerio.Cheerio<Element>
): PdfLinkInfo | null {
  const link = archivoCell.find("a[onclick*='mojarra.jsfcljs']");
  if (link.length === 0) return null; // e.g. "Información confidencial", or empty cell

  const onclick = link.attr("onclick") ?? "";
  // onclick looks like:
  //   mojarra.jsfcljs(document.getElementById('...'),
  //     {'listarDetalleInfraccionRAAForm:dt:3:j_idt63':'listarDetalleInfraccionRAAForm:dt:3:j_idt63',
  //      'param_uuid':'55eae4bf-...'}, '');return false
  const linkFieldMatch = onclick.match(/\{'([^']+?)':'\1'/);
  const uuidMatch = onclick.match(/'param_uuid':'([^']+)'/);

  if (!linkFieldMatch || !uuidMatch) return null;

  return {
    linkFieldName: linkFieldMatch[1],
    paramUuid: uuidMatch[1],
  };
}

/** Parses "Página 3 de 84 (840 registros)" out of the paginator's current-page label. */
export function parsePaginationInfo(html: string): {
  currentPage: number;
  totalPages: number;
  totalRecords: number;
} {
  const match = html.match(/P[aá]gina\s+(\d+)\s+de\s+(\d+)\s*\((\d+)\s*registros?\)/i);
  if (!match) {
    return { currentPage: 1, totalPages: 1, totalRecords: 0 };
  }
  return {
    currentPage: Number.parseInt(match[1], 10),
    totalPages: Number.parseInt(match[2], 10),
    totalRecords: Number.parseInt(match[3], 10),
  };
}

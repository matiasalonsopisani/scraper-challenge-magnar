import { HttpClient } from "./lib/httpClient";
import { parsePartialResponse, extractViewStateFromHtml } from "./lib/jsfPartialResponse";
import { parseDocumentRows, parsePaginationInfo } from "./lib/resultParser";
import { SITE } from "./config";
import { PageResult, RepdigDocument, SearchFilters } from "./types";

/**
 * Drives one scraping session against the JSF/PrimeFaces "repdig" search form.
 *
 * Session lifecycle:
 *   1. initialize()      - GET the page, capture JSESSIONID (via HttpClient's
 *                           cookie jar) and the first javax.faces.ViewState.
 *   2. search(filters)   - POST the AJAX "Buscar" request, capture page 1.
 *   3. nextPage()         - repeat, using the DataTable's own AJAX pagination
 *                           event, until totalPages is reached.
 *   4. downloadPdf(doc)   - for rows that have one, POST the plain (non-AJAX)
 *                           mojarra.jsfcljs "click", save the binary response.
 *
 * The ViewState is stateful and MUST be the one returned by the most recent
 * response, or the server rejects the next request - this class always keeps
 * the latest value in `this.viewState` and threads it through every call.
 */
export class RepdigScraper {
  private http = new HttpClient();
  private viewState: string | null = null;
  private lastFilters: SearchFilters = {};

  private get searchUrl(): string {
    return `${SITE.baseUrl}${SITE.searchPagePath}`;
  }

  async initialize(): Promise<void> {
    const html = await this.http.getText(this.searchUrl);
    this.viewState = extractViewStateFromHtml(html);
    if (!this.viewState) {
      throw new Error(
        "Could not find javax.faces.ViewState on initial page load - has the site's markup changed?"
      );
    }
  }

  async search(filters: SearchFilters = {}): Promise<PageResult> {
    this.lastFilters = filters;
    const params = {
      ...this.baseFormParams(filters),
      "javax.faces.source": SITE.searchButton,
      "javax.faces.partial.event": "click",
      "javax.faces.partial.execute": "@all",
      "javax.faces.partial.render": SITE.searchButtonRenderTargets,
      [SITE.searchButton]: SITE.searchButton,
      "javax.faces.partial.ajax": "true",
    };
    const xml = await this.http.postForm(this.searchUrl, params, true);
    return this.consumePartialResponse(xml, SITE.searchButtonRenderTargets.split(" ")[0]);
  }

  async nextPage(targetPageIndex: number): Promise<PageResult> {
    const first = targetPageIndex * SITE.rowsPerPage;
    const params = {
      ...this.baseFormParams(this.lastFilters),
      [`${SITE.dataTableId}_first`]: String(first),
      [`${SITE.dataTableId}_rows`]: String(SITE.rowsPerPage),
      [`${SITE.dataTableId}_encodeFeature`]: "true",
      [`${SITE.dataTableId}_pagination`]: "true",
      "javax.faces.source": SITE.dataTableId,
      "javax.faces.behavior.event": "page",
      "javax.faces.partial.execute": SITE.dataTableId,
      "javax.faces.partial.render": SITE.dataTableId,
      "javax.faces.partial.ajax": "true",
    };
    const xml = await this.http.postForm(this.searchUrl, params, true);
    return this.consumePartialResponse(xml, SITE.dataTableId);
  }

  /**
   * Downloads a document's PDF by replaying the same "click" mojarra.jsfcljs()
   * would have performed in a real browser: a plain form POST (no AJAX
   * headers) with the row's link field + param_uuid added, expecting a binary
   * response body.
   */
  async downloadPdf(doc: RepdigDocument): Promise<Buffer> {
    if (!doc.pdf) {
      throw new Error(`Document ${doc.numeroExpediente} has no downloadable PDF`);
    }
    const params = {
      ...this.baseFormParams(this.lastFilters),
      [doc.pdf.linkFieldName]: doc.pdf.linkFieldName,
      param_uuid: doc.pdf.paramUuid,
    };
    return this.http.postFormBinary(this.searchUrl, params);
  }

  private baseFormParams(filters: SearchFilters): Record<string, string> {
    if (!this.viewState) {
      throw new Error("Session not initialized - call initialize() first");
    }
    return {
      [SITE.formId]: SITE.formId,
      [SITE.fields.numeroExpediente]: filters.numeroExpediente ?? "",
      [SITE.fields.administrado]: filters.administrado ?? "",
      [SITE.fields.unidadFiscalizable]: filters.unidadFiscalizable ?? "",
      [SITE.fields.sector]: filters.sectorId ?? "",
      [SITE.fields.nroResolucionApelacion]: filters.nroResolucionApelacion ?? "",
      "javax.faces.ViewState": this.viewState,
    };
  }

  private consumePartialResponse(xml: string, primaryUpdateId: string): PageResult {
    const { viewState, updates } = parsePartialResponse(xml);
    if (viewState) {
      this.viewState = viewState; // always advance to the freshest token
    }

    const html = updates.get(primaryUpdateId) ?? "";
    const documents = parseDocumentRows(html);
    const pagination = parsePaginationInfo(html);

    return { documents, ...pagination };
  }
}

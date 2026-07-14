/** A single row extracted from the results table. */
export interface RepdigDocument {
  nro: number;
  numeroExpediente: string;
  administrado: string;
  unidadFiscalizable: string;
  sector: string;
  nroResolucionApelacion: string;
  /** Present only when the row has a downloadable PDF (some rows are marked "Información confidencial"). */
  pdf: PdfLinkInfo | null;
}

/** The two hidden-form parameters needed to trigger this row's PDF download via mojarra.jsfcljs(). */
export interface PdfLinkInfo {
  /** e.g. "listarDetalleInfraccionRAAForm:dt:3:j_idt63" - identifies which row link was "clicked". */
  linkFieldName: string;
  /** Unique id the server uses to resolve which file to stream back. */
  paramUuid: string;
}

/** Search filters accepted by the form (all optional/blank = match everything). */
export interface SearchFilters {
  numeroExpediente?: string;
  administrado?: string;
  unidadFiscalizable?: string;
  /** Sector select value, e.g. "1" = Minería. Empty string = "--Todos--". */
  sectorId?: string;
  nroResolucionApelacion?: string;
}

export interface PageResult {
  documents: RepdigDocument[];
  currentPage: number;
  totalPages: number;
  totalRecords: number;
}

export interface DownloadResult {
  numeroExpediente: string;
  status: "downloaded" | "skipped_no_pdf" | "failed";
  filePath?: string;
  error?: string;
}

import * as fs from "fs";
import * as path from "path";
import { RepdigScraper } from "./scraper";
import { RUNTIME, SECTORS } from "./config";
import { DownloadResult, RepdigDocument } from "./types";

interface CliArgs {
  maxPages: number | null; // null = no limit, scrape everything
  skipPdfs: boolean;
  sectorId: string; // "" = --Todos--
}

/** Bad CLI input, as opposed to a runtime/scraping failure - printed without a stack trace. */
class CliUsageError extends Error {}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { maxPages: null, skipPdfs: false, sectorId: "" };
  for (const arg of argv) {
    if (arg.startsWith("--max-pages=")) {
      const raw = arg.split("=")[1];
      const parsed = Number.parseInt(raw, 10);
      if (Number.isNaN(parsed) || parsed < 1) {
        throw new CliUsageError(`Invalid --max-pages value "${raw}" - expected a positive integer.`);
      }
      args.maxPages = parsed;
    } else if (arg === "--skip-pdfs") {
      args.skipPdfs = true;
    } else if (arg.startsWith("--sector=")) {
      const raw = arg.split("=")[1];
      if (!(raw in SECTORS)) {
        const valid = Object.keys(SECTORS)
          .map((k) => `"${k}"${SECTORS[k] ? ` (${SECTORS[k]})` : ""}`)
          .join(", ");
        throw new CliUsageError(`Invalid --sector value "${raw}" - valid values are: ${valid}.`);
      }
      args.sectorId = raw;
    } else {
      throw new CliUsageError(`Unrecognized argument "${arg}".`);
    }
  }
  return args;
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

/** Turns "3211-2018-OEFA/DFAI/PAS" into a filesystem-safe filename. */
function safeFileName(numeroExpediente: string): string {
  return numeroExpediente.replace(/[\\/:*?"<>|]/g, "_") + ".pdf";
}

/**
 * Resolves a collision-free file path for a document's PDF. Two different
 * documents could plausibly sanitize down to the same numeroExpediente-based
 * name (or, if a pagination bug ever reintroduced a duplicate row, the exact
 * same one) - without this, the second one would silently overwrite the
 * first via fs.writeFileSync.
 */
function resolveFileName(numeroExpediente: string, usedNames: Set<string>): string {
  const base = safeFileName(numeroExpediente);
  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }
  let suffix = 2;
  let candidate = base.replace(/\.pdf$/, `_${suffix}.pdf`);
  while (usedNames.has(candidate)) {
    suffix++;
    candidate = base.replace(/\.pdf$/, `_${suffix}.pdf`);
  }
  usedNames.add(candidate);
  console.warn(`  [warn] filename collision for "${numeroExpediente}" -> disambiguated to ${candidate}`);
  return candidate;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  ensureDir(RUNTIME.outputDir);
  ensureDir(RUNTIME.pdfDir);

  console.log("Initializing session...");
  const scraper = new RepdigScraper();
  await scraper.initialize();
  console.log("Session ready. Starting search...");

  const allDocuments: RepdigDocument[] = [];
  const downloadResults: DownloadResult[] = [];
  const failedDownloads: { numeroExpediente: string; error: string }[] = [];
  const usedFileNames = new Set<string>();

  const dataPath = path.join(RUNTIME.outputDir, "documents.json");
  const resultsPath = path.join(RUNTIME.outputDir, "download-results.json");

  /**
   * Downloads PDFs for one page's worth of documents immediately after
   * that page is parsed (rather than collecting all 84 pages first and
   * downloading in a second pass at the end). Two reasons:
   *   1. Each row's linkFieldName/param_uuid pair is used against the
   *      session's *current* ViewState - downloading right away avoids
   *      relying on those tokens still being valid dozens of pages later.
   *   2. It gives real incremental progress on disk: a crash on page 60
   *      leaves pages 1-59 (data *and* PDFs) already saved, instead of
   *      losing everything because nothing was persisted until the end.
   */
  async function downloadPdfsForPage(documents: RepdigDocument[]): Promise<void> {
    if (args.skipPdfs) return;

    for (const doc of documents) {
      if (!doc.pdf) {
        downloadResults.push({ numeroExpediente: doc.numeroExpediente, status: "skipped_no_pdf" });
        continue;
      }

      const fileName = resolveFileName(doc.numeroExpediente, usedFileNames);
      const filePath = path.join(RUNTIME.pdfDir, fileName);

      if (fs.existsSync(filePath)) {
        downloadResults.push({ numeroExpediente: doc.numeroExpediente, status: "downloaded", filePath });
        console.log(`  [skip] ${doc.numeroExpediente} already on disk -> ${fileName}`);
        continue;
      }

      try {
        const pdfBuffer = await scraper.downloadPdf(doc);
        fs.writeFileSync(filePath, pdfBuffer);
        downloadResults.push({ numeroExpediente: doc.numeroExpediente, status: "downloaded", filePath });
        console.log(`  [ok] ${doc.numeroExpediente} -> ${fileName}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failedDownloads.push({ numeroExpediente: doc.numeroExpediente, error: message });
        downloadResults.push({ numeroExpediente: doc.numeroExpediente, status: "failed", error: message });
        console.error(`  [FAILED] ${doc.numeroExpediente}: ${message}`);
      }
    }
  }

  function persistProgress(): void {
    fs.writeFileSync(dataPath, JSON.stringify(allDocuments, null, 2), "utf-8");
    fs.writeFileSync(resultsPath, JSON.stringify(downloadResults, null, 2), "utf-8");
  }

  const firstPage = await scraper.search({ sectorId: args.sectorId });
  allDocuments.push(...firstPage.documents);
  console.log(
    `  page 1/${firstPage.totalPages} - ${allDocuments.length}/${firstPage.totalRecords} records so far`
  );
  await downloadPdfsForPage(firstPage.documents);
  persistProgress();

  const pagesToFetch =
    args.maxPages !== null ? Math.min(args.maxPages, firstPage.totalPages) : firstPage.totalPages;

  for (let page = 1; page < pagesToFetch; page++) {
    const result = await scraper.nextPage(page);
    allDocuments.push(...result.documents);
    console.log(
      `  page ${page + 1}/${firstPage.totalPages} - ${allDocuments.length}/${firstPage.totalRecords} records so far`
    );
    await downloadPdfsForPage(result.documents);
    persistProgress();
  }

  if (args.maxPages !== null && args.maxPages < firstPage.totalPages) {
    console.log(`Reached --max-pages=${args.maxPages}, stopping extraction early.`);
  }

  console.log(`\nExtraction complete: ${allDocuments.length} documents found.`);
  console.log(`Structured data saved to ${dataPath}`);

  if (args.skipPdfs) {
    console.log("Skipped PDF downloads (--skip-pdfs).");
    return;
  }

  const downloaded = downloadResults.filter((r) => r.status === "downloaded").length;
  const skippedConfidential = downloadResults.filter((r) => r.status === "skipped_no_pdf").length;
  console.log(
    `Downloaded ${downloaded} PDFs, ${skippedConfidential} skipped (no PDF available), ` +
      `${failedDownloads.length} failed.`
  );
  console.log(`Full download manifest saved to ${resultsPath}`);

  if (failedDownloads.length > 0) {
    fs.writeFileSync(RUNTIME.failedLogPath, JSON.stringify(failedDownloads, null, 2), "utf-8");
    console.log(
      `Failed downloads logged to ${RUNTIME.failedLogPath}. Re-running the scraper is safe and cheap: ` +
        `already-downloaded PDFs are detected on disk and skipped, so only the failed ones will be retried.`
    );
  }
}

main().catch((err) => {
  if (err instanceof CliUsageError) {
    console.error(`Usage error: ${err.message}`);
  } else {
    console.error("Fatal error:", err);
  }
  process.exit(1);
});

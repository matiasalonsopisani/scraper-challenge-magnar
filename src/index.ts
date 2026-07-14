import * as fs from "fs";
import * as path from "path";
import { RepdigScraper } from "./scraper";
import { RUNTIME } from "./config";
import { DownloadResult, RepdigDocument } from "./types";

interface CliArgs {
  maxPages: number | null; // null = no limit, scrape everything
  skipPdfs: boolean;
  sectorId: string; // "" = --Todos--
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { maxPages: null, skipPdfs: false, sectorId: "" };
  for (const arg of argv) {
    if (arg.startsWith("--max-pages=")) {
      args.maxPages = Number.parseInt(arg.split("=")[1], 10);
    } else if (arg === "--skip-pdfs") {
      args.skipPdfs = true;
    } else if (arg.startsWith("--sector=")) {
      args.sectorId = arg.split("=")[1];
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

  const firstPage = await scraper.search({ sectorId: args.sectorId });
  allDocuments.push(...firstPage.documents);
  console.log(
    `  page 1/${firstPage.totalPages} - ${allDocuments.length}/${firstPage.totalRecords} records so far`
  );

  const pagesToFetch =
    args.maxPages !== null ? Math.min(args.maxPages, firstPage.totalPages) : firstPage.totalPages;

  for (let page = 1; page < pagesToFetch; page++) {
    const result = await scraper.nextPage(page);
    allDocuments.push(...result.documents);
    console.log(
      `  page ${page + 1}/${firstPage.totalPages} - ${allDocuments.length}/${firstPage.totalRecords} records so far`
    );
  }

  if (args.maxPages !== null && args.maxPages < firstPage.totalPages) {
    console.log(`Reached --max-pages=${args.maxPages}, stopping extraction early.`);
  }

  console.log(`\nExtraction complete: ${allDocuments.length} documents found.`);

  const dataPath = path.join(RUNTIME.outputDir, "documents.json");
  fs.writeFileSync(dataPath, JSON.stringify(allDocuments, null, 2), "utf-8");
  console.log(`Structured data saved to ${dataPath}`);

  if (args.skipPdfs) {
    console.log("Skipping PDF downloads (--skip-pdfs).");
    return;
  }

  console.log("\nDownloading PDFs...");
  let downloaded = 0;
  let skippedConfidential = 0;

  for (const doc of allDocuments) {
    if (!doc.pdf) {
      skippedConfidential++;
      downloadResults.push({ numeroExpediente: doc.numeroExpediente, status: "skipped_no_pdf" });
      continue;
    }

    const fileName = safeFileName(doc.numeroExpediente);
    const filePath = path.join(RUNTIME.pdfDir, fileName);

    try {
      const pdfBuffer = await scraper.downloadPdf(doc);
      fs.writeFileSync(filePath, pdfBuffer);
      downloaded++;
      downloadResults.push({ numeroExpediente: doc.numeroExpediente, status: "downloaded", filePath });
      console.log(`  [ok] ${doc.numeroExpediente} -> ${fileName}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failedDownloads.push({ numeroExpediente: doc.numeroExpediente, error: message });
      downloadResults.push({ numeroExpediente: doc.numeroExpediente, status: "failed", error: message });
      console.error(`  [FAILED] ${doc.numeroExpediente}: ${message}`);
    }
  }

  console.log(
    `\nDone. Downloaded ${downloaded} PDFs, ${skippedConfidential} skipped (no PDF available), ` +
      `${failedDownloads.length} failed.`
  );

  const resultsPath = path.join(RUNTIME.outputDir, "download-results.json");
  fs.writeFileSync(resultsPath, JSON.stringify(downloadResults, null, 2), "utf-8");
  console.log(`Full download manifest saved to ${resultsPath}`);

  if (failedDownloads.length > 0) {
    fs.writeFileSync(RUNTIME.failedLogPath, JSON.stringify(failedDownloads, null, 2), "utf-8");
    console.log(
      `Failed downloads logged to ${RUNTIME.failedLogPath} - re-run against just those ` +
        `numeroExpediente values to retry them.`
    );
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});

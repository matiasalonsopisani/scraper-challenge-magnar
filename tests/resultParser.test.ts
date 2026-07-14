import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import { parsePartialResponse } from "../src/lib/jsfPartialResponse";
import { parseDocumentRows, parsePaginationInfo } from "../src/lib/resultParser";

/**
 * These fixtures are real captured responses from the live OEFA site
 * (see debug/capture_fixtures.ts), not hand-written mocks - so they
 * exercise the parser against the actual markup quirks of the site
 * (bare <tr> fragments with no <table> wrapper on pagination responses,
 * "Información confidencial" rows with no PDF link, etc.).
 */
function loadFixture(name: string): string {
  return fs.readFileSync(path.join(__dirname, "fixtures", name), "utf-8");
}

test("parseDocumentRows: extracts all rows from a search response (page 1)", () => {
  const xml = loadFixture("search-response.xml");
  const { updates } = parsePartialResponse(xml);
  const html = updates.get("listarDetalleInfraccionRAAForm:pgLista") ?? "";
  const docs = parseDocumentRows(html);

  assert.equal(docs.length, 10, "page 1 should have exactly 10 rows");
});

test("parseDocumentRows: a row with 'Información confidencial' has pdf: null", () => {
  const xml = loadFixture("search-response.xml");
  const { updates } = parsePartialResponse(xml);
  const html = updates.get("listarDetalleInfraccionRAAForm:pgLista") ?? "";
  const docs = parseDocumentRows(html);

  const confidentialRow = docs.find((d) => d.nroResolucionApelacion === "Información confidencial");
  assert.ok(confidentialRow, "expected to find the known confidential row in the fixture");
  assert.equal(confidentialRow!.pdf, null);
});

test("parseDocumentRows: a row with a real PDF link extracts linkFieldName and paramUuid", () => {
  const xml = loadFixture("search-response.xml");
  const { updates } = parsePartialResponse(xml);
  const html = updates.get("listarDetalleInfraccionRAAForm:pgLista") ?? "";
  const docs = parseDocumentRows(html);

  const withPdf = docs.find((d) => d.pdf !== null);
  assert.ok(withPdf, "expected at least one row with a downloadable PDF");
  assert.match(withPdf!.pdf!.linkFieldName, /^listarDetalleInfraccionRAAForm:dt:\d+:j_idt\d+$/);
  assert.match(withPdf!.pdf!.paramUuid, /^[0-9a-f-]{36}$/);
});

test("parseDocumentRows: CRITICAL - bare <tr> pagination fragments (no <table> wrapper) still parse", () => {
  // This is the exact bug found while verifying pagination end-to-end: the
  // partial-response for a *page change* returns raw <tr> elements with no
  // surrounding <table>/<tbody>, which cheerio's HTML5 tree builder drops
  // silently unless we wrap it ourselves before loading it. Regressing this
  // would make nextPage() silently return zero documents on every page
  // after the first, without throwing - see resultParser.ts for the fix.
  const xml = loadFixture("pagination-response.xml");
  const { updates } = parsePartialResponse(xml);
  const html = updates.get("listarDetalleInfraccionRAAForm:dt") ?? "";

  assert.ok(!html.trim().startsWith("<table"), "fixture should indeed be a bare <tr> fragment");
  const docs = parseDocumentRows(html);
  assert.equal(docs.length, 10, "page 2 should have exactly 10 rows despite the missing wrapper");
  assert.equal(docs[0].nro, 11, "first row of page 2 should be record #11 (rows are 0-indexed pages of 10)");
});

test("parseDocumentRows: rows with fewer than 7 cells are skipped defensively, not thrown", () => {
  const malformedHtml = `<tr data-ri="0"><td>1</td><td>only two cells</td></tr>`;
  const docs = parseDocumentRows(malformedHtml);
  assert.equal(docs.length, 0);
});

test("parseDocumentRows: empty input returns an empty array, not an error", () => {
  assert.deepEqual(parseDocumentRows(""), []);
});

test("parsePaginationInfo: reads current/total pages and total records", () => {
  const xml = loadFixture("search-response.xml");
  const { updates } = parsePartialResponse(xml);
  const html = updates.get("listarDetalleInfraccionRAAForm:pgLista") ?? "";
  const pagination = parsePaginationInfo(html);

  assert.equal(pagination.currentPage, 1);
  assert.equal(pagination.totalPages, 84);
  assert.equal(pagination.totalRecords, 840);
});

test("parsePaginationInfo: falls back to a safe default when the label is missing", () => {
  const pagination = parsePaginationInfo("<div>no paginator here</div>");
  assert.deepEqual(pagination, { currentPage: 1, totalPages: 1, totalRecords: 0 });
});

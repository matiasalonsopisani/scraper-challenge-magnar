import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import { parsePartialResponse, extractViewStateFromHtml } from "../src/lib/jsfPartialResponse";

function loadFixture(name: string): string {
  return fs.readFileSync(path.join(__dirname, "fixtures", name), "utf-8");
}

test("parsePartialResponse: extracts every <update> block by id", () => {
  const xml = loadFixture("search-response.xml");
  const { updates } = parsePartialResponse(xml);

  assert.ok(updates.has("listarDetalleInfraccionRAAForm:pgLista"));
  assert.ok(updates.has("listarDetalleInfraccionRAAForm:txtNroexp"));
});

test("parsePartialResponse: extracts a fresh ViewState token", () => {
  const xml = loadFixture("search-response.xml");
  const { viewState } = parsePartialResponse(xml);

  assert.ok(viewState);
  assert.ok(viewState!.length > 100, "ViewState should be a long opaque token, not a placeholder");
});

test("parsePartialResponse: ViewState changes between two different responses", () => {
  const search = parsePartialResponse(loadFixture("search-response.xml"));
  const pagination = parsePartialResponse(loadFixture("pagination-response.xml"));

  assert.notEqual(
    search.viewState,
    pagination.viewState,
    "each JSF response should carry a fresh ViewState - reusing a stale one is what breaks a real multi-page run"
  );
});

test("parsePartialResponse: response with no updates and no ViewState doesn't throw", () => {
  const { updates, viewState } = parsePartialResponse("<partial-response></partial-response>");
  assert.equal(updates.size, 0);
  assert.equal(viewState, null);
});

test("extractViewStateFromHtml: reads the ViewState hidden input from a full page load", () => {
  // Minimal excerpt of what the initial (non-AJAX) GET returns.
  const html = `<input type="hidden" name="javax.faces.ViewState" id="j_id1:javax.faces.ViewState:0" value="abc123==" />`;
  assert.equal(extractViewStateFromHtml(html), "abc123==");
});

test("extractViewStateFromHtml: returns null when the field is absent", () => {
  assert.equal(extractViewStateFromHtml("<html><body>no form here</body></html>"), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { safeFileName, resolveFileName } from "../src/lib/fileNaming";

test("safeFileName: replaces standard path-illegal characters", () => {
  assert.equal(safeFileName("3211-2018-OEFA/DFAI/PAS"), "3211-2018-OEFA_DFAI_PAS.pdf");
});

test("safeFileName: REGRESSION - a cell with an embedded newline doesn't produce an invalid path", () => {
  // Found by actually running the scraper against the unfiltered "--Todos--"
  // sector: some rows pack two expediente numbers into one cell separated by
  // a literal newline, which crashed fs.writeFileSync with ENOENT because
  // Windows paths can't contain \n. Every character in the output must be
  // safe for a filesystem path - no raw whitespace of any kind survives.
  const messy = "6740-07-PRODUCE/DIGSECOVI-Dsvs \n103-2009-PRODUCE/CAS";
  const result = safeFileName(messy);

  assert.doesNotMatch(result, /[\r\n\t]/, "no raw newline/tab should reach the filename");
  assert.doesNotMatch(result, /[\\/:*?"<>|]/, "no illegal path characters should survive");
  assert.equal(result, "6740-07-PRODUCE_DIGSECOVI-Dsvs_103-2009-PRODUCE_CAS.pdf");
});

test("safeFileName: collapses arbitrary internal whitespace runs to a single underscore", () => {
  assert.equal(safeFileName("123   456\t\t789"), "123_456_789.pdf");
});

test("resolveFileName: two different documents that sanitize to the same name get disambiguated", () => {
  const used = new Set<string>();
  const first = resolveFileName("123/456", used);
  const second = resolveFileName("123\\456", used); // different real name, same sanitized output: both "/" and "\" -> "_"

  assert.equal(first, "123_456.pdf");
  assert.equal(second, "123_456_2.pdf");
  assert.notEqual(first, second);
});

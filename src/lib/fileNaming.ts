/**
 * Turns "3211-2018-OEFA/DFAI/PAS" into a filesystem-safe filename.
 *
 * Some rows in the real data pack more than one expediente number into a
 * single cell separated by an embedded newline (e.g. a merged/grouped row -
 * "6740-07-PRODUCE/DIGSECOVI-Dsvs \n103-2009-PRODUCE/CAS", found by actually
 * running the scraper against the unfiltered "--Todos--" sector). A literal
 * \n in a Windows path isn't just "ugly", it makes fs.writeFileSync throw
 * ENOENT, so whitespace (not just the usual \/:*?"<>| set) has to be
 * normalized away too, not only the "obviously illegal" path characters.
 */
export function safeFileName(numeroExpediente: string): string {
  return (
    numeroExpediente
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, "_") + ".pdf"
  );
}

/**
 * Resolves a collision-free file path for a document's PDF. Two different
 * documents could plausibly sanitize down to the same numeroExpediente-based
 * name (or, if a pagination bug ever reintroduced a duplicate row, the exact
 * same one) - without this, the second one would silently overwrite the
 * first via fs.writeFileSync.
 */
export function resolveFileName(numeroExpediente: string, usedNames: Set<string>): string {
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

import * as fs from "fs";

export const PDF_MAGIC_BYTES = "%PDF-";

export function isValidPdfBuffer(buffer: Buffer): boolean {
  return buffer.subarray(0, PDF_MAGIC_BYTES.length).toString("latin1") === PDF_MAGIC_BYTES;
}

/**
 * Re-checks a PDF already on disk before trusting it as a completed download.
 * A prior run killed mid-write (Ctrl-C, OOM, power loss) between
 * fs.writeFileSync starting and the process exiting cleanly can leave a
 * truncated or empty file behind; without this, a resumed run would treat
 * that file as permanently done and never retry it.
 */
export function isExistingPdfValid(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const header = Buffer.alloc(PDF_MAGIC_BYTES.length);
      const bytesRead = fs.readSync(fd, header, 0, header.length, 0);
      return bytesRead === header.length && isValidPdfBuffer(header);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

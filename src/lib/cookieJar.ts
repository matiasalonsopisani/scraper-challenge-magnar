/**
 * Minimal manual cookie jar. This site only ever sets a single JSESSIONID
 * cookie, so a full cookie-jar library would be overkill - we just track
 * name=value pairs from Set-Cookie headers and replay them on every request.
 */
export class CookieJar {
  private cookies = new Map<string, string>();

  /** Parses one or more Set-Cookie header values and stores them. */
  storeFromResponse(setCookieHeaders: string[] | string | undefined): void {
    if (!setCookieHeaders) return;
    const headers = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
    for (const header of headers) {
      const [pair] = header.split(";"); // drop Path=, Secure, HttpOnly, etc.
      const eqIndex = pair.indexOf("=");
      if (eqIndex === -1) continue;
      const name = pair.slice(0, eqIndex).trim();
      const value = pair.slice(eqIndex + 1).trim();
      this.cookies.set(name, value);
    }
  }

  /** Builds the Cookie header value to send on the next request. */
  toHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  isEmpty(): boolean {
    return this.cookies.size === 0;
  }
}

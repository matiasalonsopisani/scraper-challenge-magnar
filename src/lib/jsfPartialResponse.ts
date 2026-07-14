/**
 * Parses a JSF "partial-response" payload (the XML that PrimeFaces AJAX calls
 * return). We don't need a real XML parser here: the payload is a flat list
 * of <update id="..."><![CDATA[ ...html... ]]></update> blocks, so regex over
 * the raw text is simpler and more robust than fighting CDATA in an XML DOM
 * parser (CDATA can itself contain "]]>"-unsafe-looking markup that trips up
 * naive XML libs).
 */
export interface ParsedPartialResponse {
  /** Fresh javax.faces.ViewState value to use on the *next* request, if present. */
  viewState: string | null;
  /** Map of update-target id -> raw HTML content. */
  updates: Map<string, string>;
  /** Populated when JSF sent <error> instead of <changes> - see JsfSessionError below. */
  error: JsfPartialError | null;
}

export interface JsfPartialError {
  name: string;
  message: string;
}

/**
 * Thrown when a partial-response comes back as <error> instead of the
 * expected <changes>/<update> blocks - the most common cause on a long
 * unattended run is the server-side ViewState expiring mid-scrape
 * (javax.faces.application.ViewExpiredException). Without this check, the
 * caller would silently see an empty updates map and no ViewState, and
 * every subsequent page would parse to zero documents with no indication
 * anything went wrong (see resultParser.ts's empty-input fallback).
 */
export class JsfSessionError extends Error {
  constructor(public readonly jsfError: JsfPartialError) {
    super(`JSF returned an <error> partial-response (likely an expired session): ${jsfError.name} - ${jsfError.message}`);
    this.name = "JsfSessionError";
  }
}

export function parsePartialResponse(xml: string): ParsedPartialResponse {
  const updates = new Map<string, string>();

  const updateRegex = /<update id="([^"]+)"><!\[CDATA\[([\s\S]*?)\]\]><\/update>/g;
  let match: RegExpExecArray | null;
  while ((match = updateRegex.exec(xml)) !== null) {
    const [, id, html] = match;
    updates.set(id, html);
  }

  let viewState: string | null = null;
  const viewStateMatch = xml.match(
    /javax\.faces\.ViewState[^>]*><!\[CDATA\[([\s\S]*?)\]\]>/
  );
  if (viewStateMatch) {
    viewState = viewStateMatch[1];
  }

  let error: JsfPartialError | null = null;
  const errorMatch = xml.match(
    /<error-name>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/error-name>[\s\S]*?<error-message>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/error-message>/
  );
  if (errorMatch) {
    error = { name: errorMatch[1], message: errorMatch[2] };
  }

  return { viewState, updates, error };
}

/** Extracts the ViewState from a full (non-AJAX) HTML page, e.g. the initial GET. */
export function extractViewStateFromHtml(html: string): string | null {
  const m = html.match(
    /name="javax\.faces\.ViewState"[^>]*value="([^"]*)"/
  );
  return m ? m[1] : null;
}

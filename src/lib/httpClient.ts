import axios, { AxiosResponse } from "axios";
import { CookieJar } from "./cookieJar";
import { RUNTIME } from "../config";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

export interface RequestLogEntry {
  url: string;
  status: number;
  attempt: number;
}

/**
 * Thin wrapper around axios that:
 *  - carries a session cookie across requests (see CookieJar)
 *  - retries HTTP 429 (Too Many Requests) with exponential backoff
 *  - sleeps a small fixed delay between successful requests, to be a decent
 *    citizen and reduce the chance of getting rate-limited in the first place
 */
export class HttpClient {
  private jar = new CookieJar();
  public log: RequestLogEntry[] = [];

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private baseHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      ...extra,
    };
    if (!this.jar.isEmpty()) {
      headers["Cookie"] = this.jar.toHeader();
    }
    return headers;
  }

  /**
   * Executes an HTTP request with automatic retry-with-backoff on 429.
   * Retries also (more conservatively) on 5xx, since those are often transient.
   */
  private async withRetry<T>(
    doRequest: () => Promise<AxiosResponse<T>>,
    urlForLog: string
  ): Promise<AxiosResponse<T>> {
    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      attempt++;
      try {
        const response = await doRequest();
        this.jar.storeFromResponse(response.headers["set-cookie"]);
        this.log.push({ url: urlForLog, status: response.status, attempt });
        return response;
      } catch (err) {
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        this.log.push({ url: urlForLog, status: status ?? -1, attempt });

        const isRateLimited = status === 429;
        const isTransientServerError = status !== undefined && status >= 500;
        const canRetry = attempt <= RUNTIME.maxRetries && (isRateLimited || isTransientServerError);

        if (!canRetry) throw err;

        // Exponential backoff: baseDelay * 2^(attempt-1), plus jitter to avoid
        // thundering-herd-style retries if this were run concurrently.
        const backoff = RUNTIME.retryBaseDelayMs * 2 ** (attempt - 1);
        const jitter = Math.floor(Math.random() * 300);
        const delay = backoff + jitter;

        console.warn(
          `[retry] ${urlForLog} -> HTTP ${status} (attempt ${attempt}/${RUNTIME.maxRetries}). ` +
            `Waiting ${delay}ms before retrying...`
        );
        await this.sleep(delay);
      }
    }
  }

  async getText(url: string): Promise<string> {
    await this.sleep(RUNTIME.requestDelayMs);
    const response = await this.withRetry<string>(
      () =>
        axios.get<string>(url, {
          headers: this.baseHeaders(),
          responseType: "text",
          transformResponse: (data) => data, // keep raw string, don't let axios JSON-parse it
        }),
      url
    );
    return response.data;
  }

  /** POSTs a URL-encoded form body (used for both AJAX-partial and plain JSF submits). */
  async postForm(url: string, params: Record<string, string>, ajax: boolean): Promise<string> {
    await this.sleep(RUNTIME.requestDelayMs);
    const body = new URLSearchParams(params).toString();
    const headers = this.baseHeaders({
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: ajax ? "application/xml, text/xml, */*; q=0.01" : "text/html,application/xhtml+xml",
    });
    if (ajax) {
      headers["Faces-Request"] = "partial/ajax";
      headers["X-Requested-With"] = "XMLHttpRequest";
    }
    const response = await this.withRetry<string>(
      () =>
        axios.post<string>(url, body, {
          headers,
          responseType: "text",
          transformResponse: (data) => data,
        }),
      url
    );
    return response.data;
  }

  /** POSTs a form and expects a binary response (PDF download). */
  async postFormBinary(url: string, params: Record<string, string>): Promise<Buffer> {
    await this.sleep(RUNTIME.requestDelayMs);
    const body = new URLSearchParams(params).toString();
    const response = await this.withRetry<ArrayBuffer>(
      () =>
        axios.post<ArrayBuffer>(url, body, {
          headers: this.baseHeaders({
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          }),
          responseType: "arraybuffer",
        }),
      url
    );
    return Buffer.from(response.data);
  }
}

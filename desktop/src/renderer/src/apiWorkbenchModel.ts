import type { KeyValueRow, SavedApiRequest, WorkbenchDraft } from "../../shared/apiWorkbenchTypes";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

export { HTTP_METHODS };

const SKIP_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "proxy-connection",
]);

/** WebSocket 握手头：导入工作台时不应作为 HTTP Send 头发送 */
const WS_HANDSHAKE_HEADERS = new Set([
  "upgrade",
  "connection",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-accept",
]);

export function captureTxIsWebSocket(tx: unknown): boolean {
  const t = tx as {
    websocket?: unknown;
    request?: { url?: string; headers?: Record<string, string> };
    tags?: string[];
  };
  if (t.websocket) return true;
  if (t.tags?.some((tag) => String(tag).toLowerCase().includes("websocket"))) return true;
  const u = (t.request?.url ?? "").toLowerCase();
  if (/\/wsurl\//i.test(u)) return true;
  for (const [k, v] of Object.entries(t.request?.headers ?? {})) {
    if (k.toLowerCase() === "upgrade" && String(v).toLowerCase().includes("websocket")) return true;
  }
  return false;
}

function httpsToWssUrl(base: string): string {
  const t = base.trim();
  if (/^wss?:\/\//i.test(t)) return t;
  return t.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://");
}

export function emptyRow(): KeyValueRow {
  return { key: "", value: "", enabled: true };
}

/** Editor UI: content rows plus a single trailing blank row. */
export function normalizeEditorKvRows(rows: KeyValueRow[]): KeyValueRow[] {
  const filled = rows.filter((r) => r.key.trim() || r.value.trim());
  return [...filled, emptyRow()];
}

export function defaultDraft(): WorkbenchDraft {
  return {
    method: "GET",
    url: "",
    headers: [emptyRow()],
    query: [emptyRow()],
    bodyMode: "none",
    body: "",
    bodyContentType: "application/json",
  };
}

export function splitUrlAndQuery(rawUrl: string): { baseUrl: string; query: KeyValueRow[] } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { baseUrl: "", query: [emptyRow()] };
  try {
    const u = new URL(trimmed);
    const query: KeyValueRow[] = [];
    u.searchParams.forEach((value, key) => {
      query.push({ key, value, enabled: true });
    });
    u.search = "";
    return { baseUrl: u.toString(), query: query.length ? query : [emptyRow()] };
  } catch {
    return { baseUrl: trimmed, query: [emptyRow()] };
  }
}

export function buildUrl(baseUrl: string, query: KeyValueRow[]): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    u.search = "";
    for (const row of query) {
      if (!row.enabled || !row.key.trim()) continue;
      u.searchParams.append(row.key.trim(), row.value);
    }
    return u.toString();
  } catch {
    return trimmed;
  }
}

export function headersToRows(headers: Record<string, string> | undefined): KeyValueRow[] {
  const rows: KeyValueRow[] = [];
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (SKIP_HEADERS.has(k.toLowerCase())) continue;
    rows.push({ key: k, value: String(v), enabled: true });
  }
  return rows.length ? rows : [emptyRow()];
}

export function rowsToRecord(rows: KeyValueRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (!row.enabled || !row.key.trim()) continue;
    out[row.key.trim()] = row.value;
  }
  return out;
}

export function contentTypeFromHeaders(
  headers: Record<string, string> | undefined,
): string | undefined {
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() === "content-type") return v.split(";")[0].trim();
  }
  return undefined;
}

export function contentTypeFromRows(rows: KeyValueRow[]): string | undefined {
  for (const row of rows) {
    if (!row.enabled) continue;
    if (row.key.trim().toLowerCase() === "content-type") {
      return row.value.split(";")[0].trim();
    }
  }
  return undefined;
}

export function headersWithoutContentType(rows: KeyValueRow[]): KeyValueRow[] {
  const filtered = rows.filter((r) => r.key.trim().toLowerCase() !== "content-type");
  return filtered.length ? filtered : [emptyRow()];
}

export function inferBodyContentType(headers: Record<string, string> | undefined, body: string): string {
  const fromHeader = contentTypeFromHeaders(headers);
  if (fromHeader) return fromHeader;
  const trimmed = body.trim();
  if (!trimmed) return "application/json";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "application/json";
  if (/^[^=&]+=[^=&]*(&[^=&]+=[^=&]*)*$/.test(trimmed)) {
    return "application/x-www-form-urlencoded";
  }
  return "text/plain";
}

/** 集合里误存为 JSON、但正文是 loginCode=…&password=… 等形式时纠正 */
export function reconcileBodyContentType(
  stored: string | undefined,
  headers: KeyValueRow[],
  body: string,
): string | undefined {
  const headerCt = contentTypeFromRows(headers);
  if (headerCt) return headerCt;
  const inferred = inferBodyContentType(undefined, body);
  if (!stored) return inferred;
  if (/json/i.test(stored) && inferred === "application/x-www-form-urlencoded") {
    return inferred;
  }
  return stored;
}

/** raw Body 时 Content-Type 仅由 Body 页签控制，不从 Headers 重复发送 */
export function normalizeRawBodyDraft(draft: WorkbenchDraft): WorkbenchDraft {
  if (draft.bodyMode !== "raw") return draft;
  const fromRows = contentTypeFromRows(draft.headers);
  const bodyContentType =
    reconcileBodyContentType(draft.bodyContentType, draft.headers, draft.body) ??
    fromRows ??
    inferBodyContentType(undefined, draft.body);
  return {
    ...draft,
    bodyContentType,
    headers: headersWithoutContentType(draft.headers),
  };
}

const QUERY_AUTH_KEYS = new Set(["token", "access_token", "accesstoken", "access-token", "authorization"]);
const QUERY_KEEP_IN_URL = new Set(["_t", "t", "timestamp", "nonce", "sign", "callback", "rnd"]);

function hasAuthHeaderRow(headers: KeyValueRow[]): boolean {
  return headers.some(
    (r) => r.enabled && /^(authorization|token|access-token|x-access-token)$/i.test(r.key.trim()),
  );
}

/** 鉴权类 Query 参数放入 Headers（_t 等缓存参数仍留在 Params） */
export function promoteQueryAuthToHeaders(
  headers: KeyValueRow[],
  query: KeyValueRow[],
): { headers: KeyValueRow[]; query: KeyValueRow[] } {
  const outHeaders = headers.filter((r) => r.key.trim() || r.value);
  let hasAuth = hasAuthHeaderRow(outHeaders);
  const outQuery: KeyValueRow[] = [];

  for (const row of query) {
    if (!row.key.trim() && !row.value) continue;
    if (!row.enabled) {
      outQuery.push(row);
      continue;
    }
    const key = row.key.trim();
    const kl = key.toLowerCase();
    if (QUERY_KEEP_IN_URL.has(kl)) {
      outQuery.push(row);
      continue;
    }
    if (QUERY_AUTH_KEYS.has(kl)) {
      if (hasAuth) continue;
      const v = row.value;
      if (kl === "token") {
        outHeaders.push({ key: "token", value: v, enabled: true });
      } else {
        const bearer = v.startsWith("Bearer ") ? v : `Bearer ${v}`;
        outHeaders.push({ key: "Authorization", value: bearer, enabled: true });
      }
      hasAuth = true;
      continue;
    }
    outQuery.push(row);
  }

  return {
    headers: outHeaders.length ? outHeaders : [emptyRow()],
    query: outQuery.length ? outQuery : [emptyRow()],
  };
}

export function headersForSend(draft: WorkbenchDraft): Record<string, string> {
  const headers = rowsToRecord(draft.headers);
  const hasBody =
    draft.bodyMode === "raw" &&
    draft.body !== "" &&
    draft.method !== "GET" &&
    draft.method !== "HEAD";
  if (hasBody && draft.bodyContentType) {
    headers["Content-Type"] = draft.bodyContentType;
  }
  return headers;
}

export function captureTxToDraft(tx: unknown): WorkbenchDraft {
  const t = tx as {
    request?: {
      method?: string;
      url?: string;
      headers?: Record<string, string>;
      body?: unknown;
    };
    websocket?: { body?: string };
  };
  const wsCapture = captureTxIsWebSocket(tx);
  const method = wsCapture ? "GET" : (t.request?.method ?? "GET").toUpperCase();
  const url = t.request?.url ?? "";
  const { baseUrl, query } = splitUrlAndQuery(url);
  const rawHeaders = t.request?.headers;
  let body = "";
  let bodyMode: "none" | "raw" = "none";
  const wsMsg = t.websocket?.body?.trim();
  if (wsMsg) {
    bodyMode = "raw";
    body = wsMsg;
  } else {
    const rawBody = t.request?.body;
    if (rawBody != null && rawBody !== "" && method !== "GET" && method !== "HEAD") {
      bodyMode = "raw";
      body = typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody, null, 2);
    }
  }
  let headerRows = headersToRows(rawHeaders).filter(
    (r) => !WS_HANDSHAKE_HEADERS.has(r.key.trim().toLowerCase()),
  );
  let name: string | undefined;
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    name = parts[parts.length - 1] || u.hostname;
  } catch {
    name = "抓包导入";
  }
  const resolvedBase = wsCapture ? httpsToWssUrl(baseUrl) : baseUrl;
  const promoted = wsCapture
    ? { headers: headerRows, query }
    : promoteQueryAuthToHeaders(headerRows, query);
  const draft: WorkbenchDraft = {
    name,
    folder: (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return undefined;
      }
    })(),
    method,
    url: resolvedBase,
    headers: normalizeEditorKvRows(promoted.headers),
    query: normalizeEditorKvRows(promoted.query),
    bodyMode,
    body,
    bodyContentType: wsCapture ? "application/json" : inferBodyContentType(rawHeaders, body),
  };
  return wsCapture ? draft : normalizeRawBodyDraft(draft);
}

export function savedRequestToDraft(req: SavedApiRequest): WorkbenchDraft {
  const { baseUrl, query } = splitUrlAndQuery(req.url);
  const headers = req.headers.length ? req.headers : [emptyRow()];
  const mergedQuery = query.some((q) => q.key.trim()) ? query : req.query?.length ? req.query : [emptyRow()];
  const promoted = promoteQueryAuthToHeaders(headers, mergedQuery);
  const draft: WorkbenchDraft = {
    name: req.name,
    folder: req.folder,
    method: req.method,
    url: baseUrl,
    headers: promoted.headers,
    query: promoted.query,
    bodyMode: req.bodyMode,
    body: req.body,
    bodyContentType:
      reconcileBodyContentType(req.bodyContentType, headers, req.body) ??
      inferBodyContentType(undefined, req.body),
    preRequestScript: req.preRequestScript ?? "",
    testScript: req.testScript ?? "",
  };
  return normalizeRawBodyDraft(draft);
}

export function draftToSavedRequest(id: string, draft: WorkbenchDraft): SavedApiRequest {
  return {
    id,
    name: draft.name?.trim() || "未命名请求",
    folder: draft.folder?.trim() || undefined,
    method: draft.method,
    url: buildUrl(draft.url, draft.query),
    headers: draft.headers.filter((r) => r.key.trim() || r.value),
    query: draft.query.filter((r) => r.key.trim() || r.value),
    bodyMode: draft.bodyMode,
    body: draft.body,
    bodyContentType: draft.bodyContentType,
    preRequestScript: draft.preRequestScript?.trim() || undefined,
    testScript: draft.testScript?.trim() || undefined,
  };
}

/** 与校验、格式化共用：去掉首尾空白与 UTF-8 BOM，避免「显示有效却格式化失败」。 */
export function jsonTextForParse(text: string): string {
  return text.trim().replace(/^\uFEFF/, "");
}

export function formatJsonBody(text: string): string {
  const input = jsonTextForParse(text);
  if (!input) return text;
  try {
    return JSON.stringify(JSON.parse(input), null, 2);
  } catch {
    return text;
  }
}

export function minifyJsonBody(text: string): string {
  const input = jsonTextForParse(text);
  if (!input) return text;
  try {
    return JSON.stringify(JSON.parse(input));
  } catch {
    return text;
  }
}

export function tryParseJsonBody(text: string): unknown | undefined {
  const input = jsonTextForParse(text);
  if (!input) return undefined;
  try {
    return JSON.parse(input);
  } catch {
    return undefined;
  }
}

/** 工作台状态条颜色：304 等为缓存/重定向，不应标红 */
export function httpStatusTone(status: number, ok: boolean): "ok" | "warn" | "err" {
  if (ok) return "ok";
  if (status === 304 || status === 204) return "warn";
  if (status >= 400) return "err";
  if (status >= 300) return "warn";
  return "err";
}

export function httpEmptyBodyHint(status: number, bodySize: number): string | null {
  if (status === 304) {
    return (
      "304 Not Modified：服务器认为资源未变化，不返回正文（协议规定 0 字节）。\n\n" +
      "常见原因：Headers 里带有 If-None-Match、If-Modified-Since 等「条件请求」头（多来自抓包导入）。\n" +
      "需要完整 HTML/JSON 时：在 Headers 中取消勾选或删除上述请求头后重新 Send。"
    );
  }
  if (status === 204 && bodySize === 0) {
    return "204 No Content：成功且无响应体。";
  }
  return null;
}
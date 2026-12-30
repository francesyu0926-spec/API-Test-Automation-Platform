export type JsonPreviewParse = {
  value: unknown | null;
  /** 文本被截断或非完整 JSON，仅用于可视化/格式化 */
  partial: boolean;
};

function closeOpenJsonBrackets(slice: string): string {
  const stack: Array<"{" | "["> = [];
  let inString = false;
  let escape = false;
  for (const ch of slice) {
    if (escape) {
      escape = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") stack.push("{");
    else if (ch === "[") stack.push("[");
    else if (ch === "}" && stack[stack.length - 1] === "{") stack.pop();
    else if (ch === "]" && stack[stack.length - 1] === "[") stack.pop();
  }
  let out = slice.replace(/,\s*$/, "");
  while (stack.length) {
    const open = stack.pop();
    out += open === "{" ? "}" : "]";
  }
  return out;
}

/** 从可能被截断的预览文本中尽量解析出完整 JSON 子树（如 4KB body_preview） */
export function parseJsonPreview(bodyText: string): JsonPreviewParse {
  const text = bodyText?.trim() ?? "";
  if (!text) return { value: null, partial: false };

  try {
    return { value: JSON.parse(text), partial: false };
  } catch {
    // fall through
  }

  if (!text.startsWith("{") && !text.startsWith("[")) {
    return { value: null, partial: false };
  }

  const cuts: number[] = [];
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "}" || ch === "]") cuts.push(i);
  }

  for (let ci = cuts.length - 1; ci >= 0; ci--) {
    const end = cuts[ci]!;
    const slice = closeOpenJsonBrackets(text.slice(0, end + 1).trimEnd());
    try {
      return { value: JSON.parse(slice), partial: true };
    } catch {
      continue;
    }
  }

  return { value: null, partial: false };
}

/** 尝试将响应体解析为 JSON（含 content-type 缺失时的启发式与截断修复） */
export function parseResponseJson(bodyText: string, contentType?: string): unknown | null {
  const text = bodyText?.trim();
  if (!text) return null;
  const looksJson = text.startsWith("{") || text.startsWith("[");
  const ctJson = contentType ? /json/i.test(contentType) : false;
  if (!looksJson && !ctJson) return null;

  return parseJsonPreview(text).value;
}

/** 南财等业务层 HTTP 200 但 JSON code=401「未登录」 */
export function businessLoginHintFromBody(
  bodyText: string,
  opts?: { authHeadersSent?: boolean },
): string | null {
  const parsed = parseResponseJson(bodyText);
  if (!parsed || typeof parsed !== "object" || parsed === null) return null;
  const code = (parsed as { code?: unknown }).code;
  const msg = String((parsed as { msg?: unknown }).msg ?? "");
  if (code !== 401 && code !== "401") return null;
  if (!msg.includes("未登录") && !msg.toLowerCase().includes("login")) return null;
  if (opts?.authHeadersSent === false) {
    return `业务未登录（JSON code=401）：请求未携带 token/secret。请从抓包选中有登录态的请求点「在工作台打开」，或点「配置变量」填写 token、secret、terminalenv。`;
  }
  if (opts?.authHeadersSent === true) {
    return `业务未登录（JSON code=401）：鉴权头已发送但服务端仍拒绝。请从抓包重新「在工作台打开」同步最新 Header，或检查 secret/terminalenv 是否与浏览器一致。`;
  }
  return `业务未登录（JSON code=401）：请从抓包「在工作台打开」同步鉴权，或在「配置变量」中更新 token/secret。`;
}

export function workbenchAuthWasSent(headers: Record<string, string>): boolean {
  for (const key of ["token", "secret", "authorization"] as const) {
    const val =
      headers[key] ??
      headers[key.toUpperCase()] ??
      Object.entries(headers).find(([k]) => k.toLowerCase() === key)?.[1];
    const t = val?.trim() ?? "";
    if (t && !/\{\{\w+\}\}/.test(t)) return true;
  }
  return false;
}
import type { WorkbenchDraft } from "../../shared/apiWorkbenchTypes";
import { jsonTextForParse, normalizeRawBodyDraft } from "./apiWorkbenchModel";

export const WORKBENCH_BODY_KIND_OPTIONS = [
  { value: "none", label: "none" },
  { value: "raw:application/json", label: "raw (JSON)" },
  { value: "raw:application/x-www-form-urlencoded", label: "raw (Form)" },
  { value: "raw:application/xml", label: "raw (XML)" },
  { value: "raw:text/plain", label: "raw (Text)" },
  { value: "raw:text/html", label: "raw (HTML)" },
] as const;

export type WorkbenchBodyKind = (typeof WORKBENCH_BODY_KIND_OPTIONS)[number]["value"];

export function bodyKindFromDraft(draft: Pick<WorkbenchDraft, "bodyMode" | "bodyContentType">): WorkbenchBodyKind {
  if (draft.bodyMode === "none") return "none";
  const ct = draft.bodyContentType ?? "application/json";
  const hit = WORKBENCH_BODY_KIND_OPTIONS.find((o) => o.value === `raw:${ct}`);
  return hit?.value ?? "raw:application/json";
}

export function draftFromBodyKind(draft: WorkbenchDraft, kind: string): WorkbenchDraft {
  if (kind === "none") {
    return { ...draft, bodyMode: "none" };
  }
  const contentType = kind.startsWith("raw:") ? kind.slice(4) : "application/json";
  return normalizeRawBodyDraft({
    ...draft,
    bodyMode: "raw",
    bodyContentType: contentType,
  });
}

export function isJsonContentType(contentType: string | undefined): boolean {
  return /json/i.test(contentType ?? "");
}

export function jsonBodyStatus(
  text: string,
  contentType: string | undefined,
): { valid: boolean; hint: string } {
  if (!isJsonContentType(contentType)) {
    return { valid: true, hint: "" };
  }
  const t = jsonTextForParse(text);
  if (!t) return { valid: true, hint: "空" };
  try {
    JSON.parse(t);
    return { valid: true, hint: "JSON 有效" };
  } catch (e) {
    const msg = e instanceof SyntaxError ? e.message : String(e);
    const lineMatch = msg.match(/line (\d+)/i);
    const posMatch = msg.match(/position (\d+)/i);
    if (lineMatch) {
      return { valid: false, hint: `JSON 错误 · 第 ${lineMatch[1]} 行` };
    }
    if (posMatch) {
      const pos = Number(posMatch[1]);
      const line = text.slice(0, pos).split("\n").length;
      return { valid: false, hint: `JSON 错误 · 约第 ${line} 行` };
    }
    return { valid: false, hint: "JSON 无效" };
  }
}
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { WorkbenchDraft } from "../../shared/apiWorkbenchTypes";
import { formatJsonBody, jsonTextForParse, tryParseJsonBody } from "./apiWorkbenchModel";
import AppCustomSelect from "./AppCustomSelect";
import { highlightJsonText } from "./jsonSyntaxHighlight";
import {
  WORKBENCH_BODY_KIND_OPTIONS,
  bodyKindFromDraft,
  draftFromBodyKind,
  isJsonContentType,
  jsonBodyStatus,
  type WorkbenchBodyKind,
} from "./workbenchBodyKind";

const JSON_SNIPPET = `{
  "code": "",
  "fields": []
}
`;

type Props = {
  draft: WorkbenchDraft;
  onChange: (next: WorkbenchDraft) => void;
  onToast?: (text: string) => void;
};

export default function WorkbenchRequestBodyEditor({ draft, onChange, onToast }: Props) {
  const [expanded, setExpanded] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyKind = bodyKindFromDraft(draft);
  const kindOptions = useMemo(() => {
    const base = WORKBENCH_BODY_KIND_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
    if (bodyKind.startsWith("raw:") && !base.some((o) => o.value === bodyKind)) {
      base.push({ value: bodyKind, label: `raw (${draft.bodyContentType ?? "custom"})` });
    }
    return base;
  }, [bodyKind, draft.bodyContentType]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);
  const contentType = draft.bodyContentType ?? "application/json";
  const status = useMemo(
    () => jsonBodyStatus(draft.body, draft.bodyContentType),
    [draft.body, draft.bodyContentType],
  );

  const setKind = (kind: WorkbenchBodyKind) => {
    onChange(draftFromBodyKind(draft, kind));
  };

  const editor = (
    <WorkbenchRawBodyEditor
      value={draft.body}
      contentType={contentType}
      onChange={(body) => onChange({ ...draft, body })}
      className={expanded ? "workbench-body-editor-host--expanded" : undefined}
    />
  );

  if (bodyKind === "none") {
    return (
      <div className="workbench-body-editor">
        <div className="workbench-body-editor-toolbar" role="toolbar" aria-label="请求体">
          <AppCustomSelect
            variant="inline"
            className="workbench-body-kind-select"
            value={bodyKind}
            ariaLabel="请求体类型"
            options={kindOptions}
            onChange={(v) => setKind(v as WorkbenchBodyKind)}
          />
        </div>
        <p className="workbench-body-none-hint">当前请求不包含 Body 数据。</p>
      </div>
    );
  }

  const toolbar = (
    <div className="workbench-body-editor-toolbar" role="toolbar" aria-label="请求体">
      <AppCustomSelect
        variant="inline"
        className="workbench-body-kind-select"
        value={bodyKind}
        ariaLabel="请求体类型"
        options={kindOptions}
        onChange={(v) => setKind(v as WorkbenchBodyKind)}
      />
      <span className="workbench-body-editor-toolbar-spacer" />
      {status.hint ? (
        <span
          className={`workbench-body-json-status${
            status.valid ? " workbench-body-json-status--ok" : " workbench-body-json-status--err"
          }`}
          role="status"
        >
          {status.hint}
        </span>
      ) : null}
      <BodyToolBtn
        title="插入 JSON 示例"
        ariaLabel="插入 JSON 示例"
        onClick={() => {
          onChange({ ...draft, body: draft.body.trim() ? draft.body : JSON_SNIPPET });
          onToast?.("已插入示例");
        }}
      >
        <IconSnippet />
      </BodyToolBtn>
      {isJsonContentType(contentType) ? (
        <>
          <BodyToolBtn
            title="格式化 JSON"
            ariaLabel="格式化 JSON"
            onClick={() => {
              const parsed = tryParseJsonBody(draft.body);
              if (parsed === undefined && !jsonTextForParse(draft.body)) {
                onToast?.("请求体为空");
                return;
              }
              if (parsed === undefined) {
                onToast?.("JSON 无法解析");
                return;
              }
              const formatted = formatJsonBody(draft.body);
              if (formatted !== draft.body) {
                onChange({ ...draft, body: formatted });
                onToast?.("已格式化");
              } else {
                onToast?.("已是格式化状态");
              }
            }}
          >
            <IconFormat />
          </BodyToolBtn>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json,text/plain"
            className="loadtest-sampler-body-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void file.text().then((text) => {
                onChange({ ...draft, body: text });
                onToast?.(`已导入 ${file.name}`);
              });
            }}
          />
          <BodyToolBtn
            title="从文件导入"
            ariaLabel="从文件导入"
            onClick={() => fileRef.current?.click()}
          >
            <IconImport />
          </BodyToolBtn>
        </>
      ) : null}
      <BodyToolBtn
        title="复制"
        ariaLabel="复制请求体"
        onClick={() => void copyText(draft.body, onToast)}
      >
        <IconCopy />
      </BodyToolBtn>
      <BodyToolBtn
        title={expanded ? "退出全屏" : "全屏编辑"}
        ariaLabel={expanded ? "退出全屏" : "全屏编辑"}
        onClick={() => setExpanded((e) => !e)}
      >
        <IconExpand expanded={expanded} />
      </BodyToolBtn>
    </div>
  );

  if (expanded) {
    return createPortal(
      <div className="workbench-body-expand-overlay" role="dialog" aria-modal="true" aria-label="请求体全屏编辑">
        <div className="workbench-body-expand-panel">
          {toolbar}
          {editor}
          <div className="workbench-body-expand-actions">
            <button type="button" className="nav-btn nav-btn--compact" onClick={() => setExpanded(false)}>
              完成
            </button>
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <div className="workbench-body-editor">
      {toolbar}
      {editor}
    </div>
  );
}

async function copyText(text: string, onToast?: (t: string) => void) {
  try {
    await window.atp.copyText(text);
    onToast?.("已复制请求体");
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      onToast?.("已复制请求体");
    } catch {
      onToast?.("复制失败");
    }
  }
}

export function WorkbenchRawBodyEditor({
  value,
  contentType,
  onChange,
  className,
  placeholder,
  ariaLabel,
}: {
  value: string;
  contentType: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const lineCount = useMemo(() => Math.max(1, value.split("\n").length), [value]);
  const highlighted = useMemo(() => {
    if (!value) return null;
    return isJsonContentType(contentType) ? highlightJsonText(value) : value;
  }, [value, contentType]);

  const syncScroll = () => {
    const ta = taRef.current;
    const hl = highlightRef.current;
    if (!ta || !hl) return;
    hl.scrollTop = ta.scrollTop;
    hl.scrollLeft = ta.scrollLeft;
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
  };

  return (
    <div className={`workbench-body-editor-host loadtest-sampler-body-editor-host${className ? ` ${className}` : ""}`}>
      <div ref={gutterRef} className="loadtest-sampler-body-ln-gutter" aria-hidden>
        {Array.from({ length: lineCount }, (_, i) => (
          <span key={i} className="loadtest-sampler-body-ln">
            {i + 1}
          </span>
        ))}
      </div>
      <div className="loadtest-sampler-body-editor-stack">
        <div
          ref={highlightRef}
          className="loadtest-sampler-body-highlight capture-code-block-scroll"
          aria-hidden
        >
          <pre className="capture-code-block-pre">{highlighted ?? "\u00a0"}</pre>
        </div>
        <textarea
          ref={taRef}
          className="loadtest-sampler-body-input"
          value={value}
          spellCheck={false}
          placeholder={placeholder ?? '例如 {"key": "value"}'}
          aria-label={ariaLabel ?? "请求体正文"}
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
        />
      </div>
    </div>
  );
}

function BodyToolBtn({
  children,
  title,
  ariaLabel,
  onClick,
}: {
  children: ReactNode;
  title: string;
  ariaLabel: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="workbench-body-editor-tool" title={title} aria-label={ariaLabel} onClick={onClick}>
      {children}
    </button>
  );
}

function IconFormat() {
  return (
    <svg className="workbench-body-editor-tool-icon" width={15} height={15} viewBox="0 0 24 24" aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        d="M8 6c-2.5 0-4 2-4 5s1.5 5 4 5M16 6c2.5 0 4 2 4 5s-1.5 5-4 5M9 11h6M9 15h4"
      />
    </svg>
  );
}

function IconCopy() {
  return (
    <svg className="workbench-body-editor-tool-icon" width={15} height={15} viewBox="0 0 24 24" aria-hidden>
      <rect fill="none" stroke="currentColor" strokeWidth={2} x={9} y={9} width={13} height={13} rx={2} />
      <path fill="none" stroke="currentColor" strokeWidth={2} d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function IconSnippet() {
  return (
    <svg className="workbench-body-editor-tool-icon" width={15} height={15} viewBox="0 0 24 24" aria-hidden>
      <path fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

function IconImport() {
  return (
    <svg className="workbench-body-editor-tool-icon" width={15} height={15} viewBox="0 0 24 24" aria-hidden>
      <path fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" d="M12 3v12M7 10l5 5 5-5M5 21h14" />
    </svg>
  );
}

function IconExpand({ expanded }: { expanded: boolean }) {
  if (expanded) {
    return (
      <svg className="workbench-body-editor-tool-icon" width={15} height={15} viewBox="0 0 24 24" aria-hidden>
        <path fill="none" stroke="currentColor" strokeWidth={2} d="M4 14h6v6M14 4h6v6M14 20l7-7M4 10l7-7" />
      </svg>
    );
  }
  return (
    <svg className="workbench-body-editor-tool-icon" width={15} height={15} viewBox="0 0 24 24" aria-hidden>
      <path fill="none" stroke="currentColor" strokeWidth={2} d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  );
}
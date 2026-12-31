import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatJsonBody, tryParseJsonBody } from "./apiWorkbenchModel";
import { highlightJsonText } from "./jsonSyntaxHighlight";

export type WsLogLine = {
  at: string;
  kind: "sys" | "in" | "out" | "err";
  text: string;
};

export type WsConnState = "open" | "connecting" | "closed";

export const WS_LOG_MAX_LINES = 500;

type LogFilter = "all" | "out" | "in" | "sys";

type Props = {
  lines: WsLogLine[];
  connState: WsConnState;
  onClear: () => void;
  onToast?: (text: string) => void;
};

async function copyText(text: string, onToast?: (t: string) => void) {
  try {
    await window.atp.copyText(text);
    onToast?.("已复制");
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      onToast?.("已复制");
    } catch {
      onToast?.("复制失败");
    }
  }
}

function isLikelyJson(text: string): boolean {
  const t = text.trim();
  return t.startsWith("{") || t.startsWith("[");
}

function jsonFoldSummary(text: string): string | null {
  const parsed = tryParseJsonBody(text);
  if (!parsed || typeof parsed !== "object" || parsed === null) return null;
  const rec = parsed as Record<string, unknown>;
  if (Array.isArray(rec.quoteItems)) {
    const items = rec.quoteItems as Array<{ code?: string }>;
    const codes = items
      .map((x) => x.code)
      .filter((c): c is string => Boolean(c))
      .slice(0, 4);
    const more = items.length > codes.length ? " …" : "";
    return `quoteItems: [${items.length} 项] ${codes.join(", ")}${more}`;
  }
  if (Array.isArray(parsed)) {
    return `数组 [${parsed.length} 项]`;
  }
  const keys = Object.keys(rec);
  if (keys.length > 3) {
    return `{ ${keys.slice(0, 3).join(", ")} … +${keys.length - 3} }`;
  }
  return null;
}

function foldConnectUrl(text: string): { head: string; tail: string; full: string } | null {
  if (!text.startsWith("连接 ")) return null;
  const url = text.slice(3).trim();
  if (url.length < 96) return null;
  const tokenIdx = url.toLowerCase().indexOf("token=");
  if (tokenIdx === -1) {
    return {
      head: url.slice(0, 72),
      tail: url.slice(-8),
      full: url,
    };
  }
  const before = url.slice(0, tokenIdx + 6);
  const token = url.slice(tokenIdx + 6);
  const tokenShort = token.length > 16 ? `${token.slice(0, 8)}…${token.slice(-6)}` : token;
  return {
    head: before,
    tail: tokenShort,
    full: url,
  };
}

function connPill(state: WsConnState) {
  if (state === "open") return <span className="ws-log-conn ws-log-conn--open">OPEN</span>;
  if (state === "connecting") {
    return <span className="ws-log-conn ws-log-conn--connecting">CONNECTING</span>;
  }
  return <span className="ws-log-conn ws-log-conn--closed">CLOSED</span>;
}

function kindBadge(kind: WsLogLine["kind"]) {
  if (kind === "out") return <span className="ws-log-badge ws-log-badge--send">SEND</span>;
  if (kind === "in") return <span className="ws-log-badge ws-log-badge--recv">RECV</span>;
  if (kind === "err") return <span className="ws-log-badge ws-log-badge--err">ERR</span>;
  return <span className="ws-log-badge ws-log-badge--sys">SYS</span>;
}

function isConnectedSysLine(text: string): boolean {
  const t = text.trim();
  return t === "已连接" || t.startsWith("已连接");
}

function sysLineText(text: string, expanded: boolean, onToggle: () => void) {
  if (isConnectedSysLine(text)) {
    return (
      <>
        <span className="ws-log-connected-dot" aria-hidden />
        已连接
      </>
    );
  }
  const folded = foldConnectUrl(text);
  if (!folded) return text;
  if (expanded) {
    return (
      <span className="ws-log-connect-expanded">
        连接 {folded.full}{" "}
        <button type="button" className="ws-log-inline-btn" onClick={onToggle}>
          收起
        </button>
      </span>
    );
  }
  const oneLine = `${folded.head}…${folded.tail}`;
  return (
    <span className="ws-log-connect-fold">
      <span className="ws-log-connect-text" title={folded.full}>
        连接 {oneLine}
      </span>
      <button type="button" className="ws-log-inline-btn ws-log-inline-btn--tail" onClick={onToggle}>
        展开
      </button>
    </span>
  );
}

function jsonPayloadFoldable(text: string): boolean {
  if (!isLikelyJson(text)) return false;
  return jsonFoldSummary(text) !== null || text.length > 96;
}

function logLineToggleMode(line: WsLogLine, expanded: boolean): "expand" | "collapse" | false {
  if (line.kind === "sys" && line.text.startsWith("连接 ") && foldConnectUrl(line.text)) {
    return expanded ? "collapse" : "expand";
  }
  if (line.kind === "in" || line.kind === "out") {
    if (isLikelyJson(line.text)) {
      if (!jsonPayloadFoldable(line.text)) return false;
      return expanded ? "collapse" : "expand";
    }
    if (line.text.length > 120) return expanded ? "collapse" : "expand";
  }
  return false;
}

function LogPayload({
  line,
  expanded,
  onToggle,
  wordWrap,
}: {
  line: WsLogLine;
  expanded: boolean;
  onToggle: () => void;
  wordWrap: boolean;
}) {
  const { kind, text } = line;
  if (kind === "sys" || kind === "err") {
    return (
      <p className={`ws-log-payload ws-log-payload--plain ws-log-payload--${kind}`}>
        {kind === "sys" ? sysLineText(text, expanded, onToggle) : text}
      </p>
    );
  }
  if (isLikelyJson(text)) {
    const summary =
      !expanded && jsonPayloadFoldable(text)
        ? jsonFoldSummary(text) ?? "JSON 载荷"
        : null;
    if (summary) {
      return (
        <button type="button" className="ws-log-payload-summary" onClick={onToggle}>
          {summary}
          <span className="ws-log-inline-btn">展开</span>
        </button>
      );
    }
    const display = expanded || text.length < 160 ? formatJsonBody(text) : text;
    return (
      <div
        className={`ws-log-payload ws-log-payload--json${wordWrap ? " ws-log-payload--wrap" : " ws-log-payload--nowrap"}`}
      >
        <pre className="ws-log-json-pre">{highlightJsonText(display)}</pre>
      </div>
    );
  }
  return (
    <p className={`ws-log-payload ws-log-payload--plain ws-log-payload--${kind}`}>{text}</p>
  );
}

export default function WorkbenchWsLogPanel({ lines, connState, onClear, onToast }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filter, setFilter] = useState<LogFilter>("all");
  const [wordWrap, setWordWrap] = useState(true);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());

  const connStateLabel: WsConnState = connState;

  const counts = useMemo(
    () => ({
      all: lines.length,
      out: lines.filter((l) => l.kind === "out").length,
      in: lines.filter((l) => l.kind === "in").length,
      sys: lines.filter((l) => l.kind === "sys" || l.kind === "err").length,
    }),
    [lines],
  );

  const filtered = useMemo(() => {
    const withIdx = lines.map((line, index) => ({ line, index }));
    if (filter === "all") return withIdx;
    if (filter === "sys") {
      return withIdx.filter(({ line }) => line.kind === "sys" || line.kind === "err");
    }
    return withIdx.filter(({ line }) => line.kind === filter);
  }, [lines, filter]);

  const lineKey = (index: number) => `L${index}`;

  const toggleExpanded = useCallback((key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const copyAll = useCallback(() => {
    const text = lines
      .map((l) => `[${l.at}] ${l.kind.toUpperCase()} ${l.text}`)
      .join("\n");
    void copyText(text, onToast);
  }, [lines, onToast]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [lines, autoScroll, filtered.length]);

  const truncatedHint = lines.length >= WS_LOG_MAX_LINES;

  return (
    <section className="workbench-ws-log-panel" aria-label="WebSocket 消息日志">
      <header className="workbench-ws-log-header">
        <div className="workbench-ws-log-header-left">
          <span className="workbench-ws-log-title">消息日志</span>
          {connPill(connStateLabel)}
        </div>
        <div className="workbench-ws-log-header-right">
          <div className="workbench-ws-log-view-settings" role="group" aria-label="日志视图">
            <button
              type="button"
              className={`workbench-ws-log-chip${autoScroll ? " workbench-ws-log-chip--on" : ""}`}
              aria-pressed={autoScroll}
              onClick={() => setAutoScroll((v) => !v)}
            >
              自动滚动
            </button>
            <button
              type="button"
              className={`workbench-ws-log-chip${wordWrap ? " workbench-ws-log-chip--on" : ""}`}
              aria-pressed={wordWrap}
              title={wordWrap ? "改为横向滚动" : "改为自动换行"}
              onClick={() => setWordWrap((v) => !v)}
            >
              换行
            </button>
          </div>
          <span className="workbench-ws-log-header-sep" aria-hidden>
            |
          </span>
          <div className="workbench-ws-log-ops" role="group" aria-label="日志操作">
            <button type="button" className="workbench-ws-log-tool" onClick={() => void copyAll()}>
              复制全部
            </button>
            <button
              type="button"
              className="workbench-ws-log-tool workbench-ws-log-tool--danger"
              onClick={onClear}
              disabled={!lines.length}
            >
              清空
            </button>
          </div>
        </div>
      </header>
      <div className="workbench-ws-log-filters" role="tablist" aria-label="日志筛选">
        {(
          [
            ["all", "全部"],
            ["out", "发送"],
            ["in", "接收"],
            ["sys", "系统"],
          ] as const
        ).map(([id, label]) => {
          const count = counts[id];
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`workbench-ws-log-filter${filter === id ? " workbench-ws-log-filter--active" : ""}`}
              onClick={() => setFilter(id)}
            >
              {label}
              {count > 0 ? <span className="workbench-ws-log-filter-count">{count}</span> : null}
            </button>
          );
        })}
      </div>
      <div ref={scrollRef} className="workbench-ws-log-scroll">
        {truncatedHint ? (
          <p className="workbench-ws-log-truncated">仅保留最近 {WS_LOG_MAX_LINES} 条，更早日志已折叠</p>
        ) : null}
        {!lines.length ? (
          <div className="workbench-ws-log-empty">
            <p>此处为消息日志；在上方「发送消息」编辑 JSON，Connect 后点 Send。</p>
            {connState === "closed" ? <p className="workbench-ws-log-empty-sub">当前未连接</p> : null}
          </div>
        ) : filtered.length ? (
          <ul className="workbench-ws-log-list">
            {filtered.map(({ line, index }) => {
              const key = lineKey(index);
              const expanded = expandedKeys.has(key);
              return (
                <li key={key} className={`workbench-ws-log-entry workbench-ws-log-entry--${line.kind}`}>
                  <div className="workbench-ws-log-entry-head">
                    <span className="ws-log-ts">[{line.at}]</span>
                    {kindBadge(line.kind)}
                  </div>
                  <LogPayload
                    line={line}
                    expanded={expanded}
                    wordWrap={wordWrap}
                    onToggle={() => toggleExpanded(key)}
                  />
                  <div className="workbench-ws-log-entry-actions">
                    <button
                      type="button"
                      className="workbench-ws-log-entry-action"
                      onClick={() => void copyText(line.text, onToast)}
                    >
                      复制
                    </button>
                    {(() => {
                      const mode = logLineToggleMode(line, expanded);
                      if (!mode) return null;
                      return (
                        <button
                          type="button"
                          className="workbench-ws-log-entry-action"
                          onClick={() => toggleExpanded(key)}
                        >
                          {mode === "collapse" ? "收起" : "展开"}
                        </button>
                      );
                    })()}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="workbench-ws-log-empty">当前筛选下无日志</p>
        )}
      </div>
    </section>
  );
}
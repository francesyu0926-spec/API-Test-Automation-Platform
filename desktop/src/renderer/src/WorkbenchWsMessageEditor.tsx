import { useMemo } from "react";

import {
  formatJsonBody,
  jsonTextForParse,
  minifyJsonBody,
  tryParseJsonBody,
} from "./apiWorkbenchModel";
import { jsonBodyStatus } from "./workbenchBodyKind";
import { WorkbenchRawBodyEditor } from "./WorkbenchRequestBodyEditor";

type Props = {
  value: string;
  onChange: (next: string) => void;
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

function ActionBtn({
  label,
  title,
  onClick,
}: {
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="workbench-message-editor-action"
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export default function WorkbenchWsMessageEditor({ value, onChange, onToast }: Props) {
  const status = useMemo(() => jsonBodyStatus(value, "application/json"), [value]);
  const byteLen = useMemo(() => new TextEncoder().encode(value).length, [value]);
  const charLen = value.length;

  return (
    <div className="workbench-message-editor">
      <div className="workbench-message-editor-header" role="toolbar" aria-label="WebSocket 消息">
        <div className="workbench-message-editor-header-left">
          {status.hint ? (
            <span
              className={`workbench-message-editor-status${
                status.valid ? " workbench-message-editor-status--ok" : " workbench-message-editor-status--err"
              }`}
              role="status"
            >
              {status.hint}
            </span>
          ) : null}
          <span className="workbench-message-editor-meta">
            {charLen} 字符 · {byteLen} B
          </span>
        </div>
        <div className="workbench-message-editor-actions">
          <ActionBtn
            label="格式化"
            title="格式化 JSON"
            onClick={() => {
              const parsed = tryParseJsonBody(value);
              if (parsed === undefined && !jsonTextForParse(value)) {
                onToast?.("消息体为空");
                return;
              }
              if (parsed === undefined) {
                onToast?.("JSON 无法解析");
                return;
              }
              const formatted = formatJsonBody(value);
              if (formatted !== value) {
                onChange(formatted);
                onToast?.("已格式化");
              } else {
                onToast?.("已是格式化状态");
              }
            }}
          />
          <ActionBtn
            label="压缩"
            title="压缩为一行 JSON"
            onClick={() => {
              if (!jsonTextForParse(value)) {
                onToast?.("消息体为空");
                return;
              }
              if (tryParseJsonBody(value) === undefined) {
                onToast?.("JSON 无法解析");
                return;
              }
              const min = minifyJsonBody(value);
              if (min !== value) {
                onChange(min);
                onToast?.("已压缩");
              }
            }}
          />
          <ActionBtn
            label="复制"
            title="复制消息"
            onClick={() => void copyText(value, onToast)}
          />
          <ActionBtn
            label="清空"
            title="清空消息"
            onClick={() => {
              onChange("");
              onToast?.("已清空");
            }}
          />
        </div>
      </div>
      <WorkbenchRawBodyEditor
        value={value}
        contentType="application/json"
        onChange={onChange}
        className="workbench-message-editor-host"
        placeholder='示例：{"action": "heartbeat"}'
        ariaLabel="WebSocket 消息正文"
      />
    </div>
  );
}
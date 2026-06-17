"use client";

import { useState } from "react";
import { useHighlight } from "@/lib/highlight-context";
import type { ToolCallSegment } from "@/lib/types";

type Props = {
  segment: ToolCallSegment;
};

export function ToolCallCard({ segment }: Props) {
  const [open, setOpen] = useState(true);
  const { highlighted, highlight } = useHighlight();
  const isPending = segment.status === "pending";
  const isHighlighted = highlighted === `chat-tool-${segment.callId}`;

  function handleHeaderClick() {
    setOpen((v) => !v);
    // Scroll the timeline to the corresponding TOOL_CALL row
    highlight(`tl-toolcall-${segment.callId}`);
  }

  return (
    <div
      data-hid={`chat-tool-${segment.callId}`}
      className={`tool-card ${isHighlighted ? "tool-card-highlighted" : ""}`}
    >
      <div className="tool-card-header" onClick={handleHeaderClick}>
        <div className="tool-card-left">
          <span className="tool-icon">{isPending ? "⚙" : "✓"}</span>
          <span className="tool-name">{segment.toolName}</span>
          <span className={`tool-status ${isPending ? "pending" : "done"}`}>
            {isPending ? "running…" : "done"}
          </span>
        </div>
        <button className="tool-toggle">{open ? "▲" : "▼"}</button>
      </div>

      {open && (
        <div className="tool-card-body">
          <div className="tool-section">
            <div className="tool-section-label">args</div>
            <pre className="tool-json">{JSON.stringify(segment.args, null, 2)}</pre>
          </div>

          {segment.result !== undefined && (
            <div className="tool-section">
              <div className="tool-section-label">result</div>
              <pre className="tool-json">{JSON.stringify(segment.result, null, 2)}</pre>
            </div>
          )}

          {isPending && (
            <div className="tool-section">
              <div className="tool-waiting">waiting for result…</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

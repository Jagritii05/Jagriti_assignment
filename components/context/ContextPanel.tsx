"use client";

import { useState } from "react";
import { JsonTree } from "./JsonTree";
import { diffJson } from "@/lib/json-diff";
import type { ContextSnapshot } from "@/lib/types";

type Props = {
  contexts: Record<string, ContextSnapshot[]>;
};

export function ContextPanel({ contexts }: Props) {
  const contextIds = Object.keys(contexts);
  const [activeId, setActiveId] = useState<string | null>(null);
  // which snapshot in the history we're viewing (0 = latest)
  const [historyIdx, setHistoryIdx] = useState(0);

  const currentId = activeId ?? contextIds[0] ?? null;
  const history = currentId ? (contexts[currentId] ?? []) : [];
  const safeIdx = Math.min(historyIdx, history.length - 1);
  const current = history[safeIdx];
  const prev = history[safeIdx + 1]; // one step older

  const diff =
    current && prev
      ? diffJson(prev.data, current.data)
      : [];

  if (contextIds.length === 0) {
    return (
      <div className="panel context-panel context-empty">
        <div className="panel-header">
          <span className="panel-title">Context</span>
        </div>
        <div className="context-empty-msg">no context snapshots yet</div>
      </div>
    );
  }

  return (
    <div className="panel context-panel">
      <div className="panel-header">
        <span className="panel-title">Context</span>
        {diff.length > 0 && (
          <span className="ctx-diff-badge">diff</span>
        )}
      </div>

      {contextIds.length > 1 && (
        <div className="ctx-id-tabs">
          {contextIds.map((id) => (
            <button
              key={id}
              className={`ctx-tab ${currentId === id ? "active" : ""}`}
              onClick={() => {
                setActiveId(id);
                setHistoryIdx(0);
              }}
            >
              {id}
            </button>
          ))}
        </div>
      )}

      {history.length > 1 && (
        <div className="ctx-history-bar">
          <button
            disabled={safeIdx >= history.length - 1}
            onClick={() => setHistoryIdx((i) => i + 1)}
            className="ctx-nav-btn"
          >
            ← older
          </button>
          <span className="ctx-history-pos">
            {history.length - safeIdx} / {history.length}
          </span>
          <button
            disabled={safeIdx === 0}
            onClick={() => setHistoryIdx((i) => Math.max(0, i - 1))}
            className="ctx-nav-btn"
          >
            newer →
          </button>
        </div>
      )}

      {current && (
        <div className="ctx-tree-wrapper">
          {diff.length > 0 && safeIdx === 0 && (
            <div className="ctx-diff-legend">
              <span style={{ background: "#bbf7d0" }} className="ctx-legend-item">added</span>
              <span style={{ background: "#fecaca" }} className="ctx-legend-item">removed</span>
              <span style={{ background: "#fef08a" }} className="ctx-legend-item">changed</span>
            </div>
          )}
          <JsonTree data={current.data} diff={safeIdx === 0 ? diff : []} />
        </div>
      )}
    </div>
  );
}

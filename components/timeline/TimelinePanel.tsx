"use client";

import { useState, useRef, useEffect, memo } from "react";
import { useHighlight } from "@/lib/highlight-context";
import type { TimelineEntry } from "@/lib/types";

type Props = {
  entries: TimelineEntry[];
};

const TYPE_COLORS: Record<string, string> = {
  TOKEN: "#6ee7b7",
  TOOL_CALL: "#fbbf24",
  TOOL_RESULT: "#34d399",
  CONTEXT_SNAPSHOT: "#818cf8",
  PING: "#94a3b8",
  STREAM_END: "#64748b",
  ERROR: "#f87171",
};

// token batch row

const TokenBatchRow = memo(function TokenBatchRow({
  entry,
}: {
  entry: Extract<TimelineEntry, { kind: "token_batch" }>;
}) {
  const [expanded, setExpanded] = useState(false);
  const { highlighted, highlight } = useHighlight();
  const duration = ((entry.endTime - entry.startTime) / 1000).toFixed(1);
  const isHighlighted = highlighted === `tl-${entry.id}`;

  function handleClick() {
    setExpanded((v) => !v);
    // scroll the chat panel to the corresponding agent message
    highlight(`chat-stream-${entry.streamId}`);
  }

  return (
    <div
      data-hid={`tl-${entry.id}`}
      className={`tl-row tl-token-batch ${isHighlighted ? "tl-highlighted" : ""}`}
      onClick={handleClick}
    >
      <span className="tl-dot" style={{ background: TYPE_COLORS.TOKEN }} />
      <div className="tl-content">
        <span className="tl-type">TOKEN</span>
        <span className="tl-meta">
          {entry.count} tokens · {duration}s · seq {entry.firstSeq}–{entry.lastSeq}
        </span>
        {expanded && <div className="tl-token-text">{entry.text}</div>}
      </div>
      <span className="tl-expand">{expanded ? "▲" : "▼"}</span>
    </div>
  );
});

// generic event row

const EventRow = memo(function EventRow({
  entry,
  isLinked,
}: {
  entry: Extract<TimelineEntry, { kind: "event" }>;
  isLinked: boolean; // true for TOOL_RESULT that follows a TOOL_CALL
}) {
  const [expanded, setExpanded] = useState(false);
  const { highlighted, highlight } = useHighlight();
  const color = TYPE_COLORS[entry.msgType] ?? "#94a3b8";
  const hasData = Object.keys(entry.data).length > 0;
  // TOOL_CALL rows use tl-toolcall-{callId} so chat cards can jump directly
  // to them. Everything else uses the entry's own uuid.
  const domId =
    entry.msgType === "TOOL_CALL" && entry.callId
      ? `tl-toolcall-${entry.callId}`
      : `tl-${entry.id}`;

  const isHighlighted = highlighted === domId;

  function handleClick() {
    if (hasData) setExpanded((v) => !v);

    // tool rows link to the corresponding chat tool card when clicked
    if (entry.callId && (entry.msgType === "TOOL_CALL" || entry.msgType === "TOOL_RESULT")) {
      highlight(`chat-tool-${entry.callId}`);
    }
  }

  return (
    <div
      data-hid={domId}
      className={[
        "tl-row",
        "tl-event",
        isLinked ? "tl-linked" : "",
        entry.msgType === "ERROR" ? "tl-error" : "",
        isHighlighted ? "tl-highlighted" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={handleClick}
    >
      {/* Vertical connector line for TOOL_RESULT linked to a TOOL_CALL */}
      {isLinked && <span className="tl-connector" />}

      <span className="tl-dot" style={{ background: color }} />
      <div className="tl-content">
        <span className="tl-type">
          {isLinked && <span className="tl-link-arrow">↳ </span>}
          {entry.msgType}
        </span>
        <span className="tl-meta">seq {entry.seq}</span>
        {entry.callId && (
          <span className="tl-call-id">{entry.callId}</span>
        )}
        {expanded && hasData && (
          <pre className="tl-data">{JSON.stringify(entry.data, null, 2)}</pre>
        )}
      </div>
      {hasData && <span className="tl-expand">{expanded ? "▲" : "▼"}</span>}
    </div>
  );
});

// main panel

export function TimelinePanel({ entries }: Props) {
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pinToBottom, setPinToBottom] = useState(true);

  useEffect(() => {
    if (pinToBottom) {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [entries.length, pinToBottom]);

  function handleScroll() {
    const el = containerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    setPinToBottom(atBottom);
  }

  // build a set of call_ids for TOOL_CALLs so we can mark matching TOOL_RESULTs as linked
  const toolCallIds = new Set<string>();
  for (const e of entries) {
    if (e.kind === "event" && e.msgType === "TOOL_CALL" && e.callId) {
      toolCallIds.add(e.callId);
    }
  }

  const filtered = entries.filter((e) => {
    if (typeFilter !== "all") {
      const eType = e.kind === "token_batch" ? "TOKEN" : e.msgType;
      if (eType !== typeFilter) return false;
    }
    if (filter) {
      const text = JSON.stringify(e).toLowerCase();
      if (!text.includes(filter.toLowerCase())) return false;
    }
    return true;
  });

  return (
    <div className="panel timeline-panel">
      <div className="panel-header">
        <span className="panel-title">Trace</span>
        <span className="tl-count">{entries.length} events</span>
      </div>

      <div className="tl-filters">
        <input
          className="tl-search"
          placeholder="search…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          className="tl-type-select"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="all">all types</option>
          <option value="TOKEN">TOKEN</option>
          <option value="TOOL_CALL">TOOL_CALL</option>
          <option value="TOOL_RESULT">TOOL_RESULT</option>
          <option value="CONTEXT_SNAPSHOT">CONTEXT_SNAPSHOT</option>
          <option value="PING">PING</option>
          <option value="STREAM_END">STREAM_END</option>
          <option value="ERROR">ERROR</option>
        </select>
      </div>

      <div className="tl-list" ref={containerRef} onScroll={handleScroll}>
        {filtered.length === 0 && (
          <div className="tl-empty">no events yet</div>
        )}

        {filtered.map((entry) => {
          if (entry.kind === "token_batch") {
            return <TokenBatchRow key={entry.id} entry={entry} />;
          }
          // a TOOL_RESULT is "linked" if there's a matching TOOL_CALL above it
          const isLinked =
            entry.msgType === "TOOL_RESULT" &&
            !!entry.callId &&
            toolCallIds.has(entry.callId);

          return (
            <EventRow key={entry.id} entry={entry} isLinked={isLinked} />
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

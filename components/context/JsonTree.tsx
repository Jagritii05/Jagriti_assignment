"use client";

import { useState } from "react";
import type { DiffNode } from "@/lib/json-diff";

type JsonTreeProps = {
  data: unknown;
  diff?: DiffNode[];
  depth?: number;
};

// Don't render more than this many keys at once — show a "load more" button
// for large objects so 500KB+ context snapshots don't freeze the tab.
const PAGE_SIZE = 50;

const STATUS_COLORS: Record<string, string> = {
  added: "#bbf7d0",
  removed: "#fecaca",
  changed: "#fef08a",
  unchanged: "transparent",
};

function findDiff(diff: DiffNode[], key: string): DiffNode | undefined {
  return diff.find((d) => d.key === key);
}

function ValueDisplay({ value }: { value: unknown }) {
  if (value === null) return <span className="json-null">null</span>;
  if (typeof value === "boolean")
    return <span className="json-bool">{String(value)}</span>;
  if (typeof value === "number")
    return <span className="json-num">{value}</span>;
  if (typeof value === "string") {
    const display = value.length > 120 ? value.slice(0, 120) + "…" : value;
    return <span className="json-str">&quot;{display}&quot;</span>;
  }
  if (Array.isArray(value))
    return <span className="json-meta">[{value.length} items]</span>;
  if (typeof value === "object")
    return (
      <span className="json-meta">
        {"{"}{Object.keys(value as object).length} keys{"}"}
      </span>
    );
  return <span>{String(value)}</span>;
}

export function JsonTree({ data, diff = [], depth = 0 }: JsonTreeProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  if (typeof data !== "object" || data === null) {
    return <ValueDisplay value={data} />;
  }

  const allEntries: [string, unknown][] = Array.isArray(data)
    ? data.map((v, i) => [String(i), v])
    : Object.entries(data as Record<string, unknown>);

  const entries = allEntries.slice(0, visibleCount);
  const remaining = allEntries.length - visibleCount;

  return (
    <div className="json-tree" style={{ paddingLeft: depth > 0 ? 16 : 0 }}>
      {entries.map(([key, value]) => {
        const node = findDiff(diff, key);
        const bg = node ? (STATUS_COLORS[node.status] ?? "transparent") : "transparent";
        const isObj =
          typeof value === "object" && value !== null && !Array.isArray(value);
        const isExpanded = !collapsed.has(key);
        const childDiff = node?.children ?? [];

        return (
          <div key={key} className="json-row" style={{ background: bg }}>
            <span
              className="json-key"
              onClick={() => {
                if (!isObj) return;
                setCollapsed((prev) => {
                  const next = new Set(prev);
                  next.has(key) ? next.delete(key) : next.add(key);
                  return next;
                });
              }}
            >
              {isObj && (
                <span className="json-toggle">{isExpanded ? "▾" : "▸"}</span>
              )}
              {key}:{" "}
            </span>

            {/* Changed scalar: show old → new */}
            {node?.status === "changed" && !isObj && (
              <span className="json-changed-values">
                <span className="json-old">
                  <ValueDisplay value={node.oldValue} />
                </span>
                {" → "}
                <span className="json-new">
                  <ValueDisplay value={node.newValue} />
                </span>
              </span>
            )}

            {/* Normal value or nested object */}
            {(!node || node.status !== "changed" || isObj) && (
              <>
                {isObj && isExpanded ? (
                  <JsonTree data={value} diff={childDiff} depth={depth + 1} />
                ) : isObj ? (
                  <span className="json-meta json-collapsed">
                    {"{"}{Object.keys(value as object).length} keys{"}"}
                  </span>
                ) : (
                  <ValueDisplay value={value} />
                )}
              </>
            )}
          </div>
        );
      })}

      {/* Lazy load button for large objects */}
      {remaining > 0 && (
        <div className="json-load-more">
          <button
            className="json-load-btn"
            onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
          >
            show {Math.min(remaining, PAGE_SIZE)} more of {remaining} remaining…
          </button>
        </div>
      )}
    </div>
  );
}

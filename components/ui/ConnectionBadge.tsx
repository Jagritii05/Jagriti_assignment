"use client";

import type { ConnectionState } from "@/lib/types";

const LABELS: Record<ConnectionState, string> = {
  idle: "disconnected",
  connecting: "connecting…",
  connected: "connected",
  reconnecting: "reconnecting…",
};

const COLORS: Record<ConnectionState, string> = {
  idle: "#94a3b8",
  connecting: "#fbbf24",
  connected: "#34d399",
  reconnecting: "#f97316",
};

type Props = {
  state: ConnectionState;
};

export function ConnectionBadge({ state }: Props) {
  return (
    <div className="conn-badge">
      <span
        className={`conn-dot ${state === "reconnecting" || state === "connecting" ? "conn-dot-pulse" : ""}`}
        style={{ background: COLORS[state] }}
      />
      <span className="conn-label">{LABELS[state]}</span>
    </div>
  );
}

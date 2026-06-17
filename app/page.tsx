"use client";

import { useState } from "react";
import { useAgentSocket } from "@/hooks/use-agent-socket";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { TimelinePanel } from "@/components/timeline/TimelinePanel";
import { ContextPanel } from "@/components/context/ContextPanel";
import { ConnectionBadge } from "@/components/ui/ConnectionBadge";
import { MessageInput } from "@/components/ui/MessageInput";
import { HighlightProvider } from "@/lib/highlight-context";

type Panel = "timeline" | "context";

export default function Home() {
  const { connectionState, messages, timeline, contexts, sendMessage } =
    useAgentSocket();

  const [activePanel, setActivePanel] = useState<Panel>("timeline");

  const canSend =
    connectionState === "connected" || connectionState === "reconnecting";

  return (
    <HighlightProvider>
      <div className="app-shell">
        <header className="app-header">
          <span className="app-logo">Agent Console</span>
          <ConnectionBadge state={connectionState} />
        </header>

        <div className="app-body">
          <div className="chat-column">
            <ChatPanel messages={messages} />
            <MessageInput onSend={sendMessage} disabled={!canSend} />
          </div>

          <div className="side-column">
            <div className="side-tabs">
              <button
                className={`side-tab ${activePanel === "timeline" ? "active" : ""}`}
                onClick={() => setActivePanel("timeline")}
              >
                Trace
              </button>
              <button
                className={`side-tab ${activePanel === "context" ? "active" : ""}`}
                onClick={() => setActivePanel("context")}
              >
                Context
              </button>
            </div>

            <div className="side-content">
              {activePanel === "timeline" ? (
                <TimelinePanel entries={timeline} />
              ) : (
                <ContextPanel contexts={contexts} />
              )}
            </div>
          </div>
        </div>
      </div>
    </HighlightProvider>
  );
}

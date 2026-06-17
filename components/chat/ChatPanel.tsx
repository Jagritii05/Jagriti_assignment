"use client";

import { useEffect, useRef } from "react";
import { AgentMessage } from "./AgentMessage";
import type { ChatMessage } from "@/lib/types";

type Props = {
  messages: ChatMessage[];
};

export function ChatPanel({ messages }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  if (messages.length === 0) {
    return (
      <div className="chat-panel chat-empty">
        <p>Send a message to start a session.</p>
        <p className="chat-empty-hint">
          Try: &quot;Summarise the Q3 report&quot; or &quot;what are the revenue metrics&quot;
        </p>
      </div>
    );
  }

  return (
    <div className="chat-panel">
      <div className="message-list">
        {messages.map((msg) => {
          if (msg.role === "user") {
            const text =
              msg.segments[0]?.kind === "text" ? msg.segments[0].text : "";
            return (
              <div key={msg.id} className="user-message-wrapper">
                <div className="user-message">
                  <div className="message-avatar user-avatar">U</div>
                  <div className="message-text user-text">{text}</div>
                </div>
              </div>
            );
          }
          return <AgentMessage key={msg.id} message={msg} />;
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

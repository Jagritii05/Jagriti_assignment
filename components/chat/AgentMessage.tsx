"use client";

import { useHighlight } from "@/lib/highlight-context";
import { ToolCallCard } from "./ToolCallCard";
import type { ChatMessage } from "@/lib/types";

type Props = {
  message: ChatMessage;
};

export function AgentMessage({ message }: Props) {
  const { highlighted } = useHighlight();
  const streamHid = `chat-stream-${message.streamId ?? message.id}`;
  const isHighlighted = highlighted === streamHid;

  return (
    <div
      data-hid={streamHid}
      className={`agent-message ${isHighlighted ? "message-highlighted" : ""}`}
    >
      <div className="message-avatar agent-avatar">A</div>
      <div className="message-body">
        {message.segments.map((seg, i) => {
          if (seg.kind === "text") {
            return (
              <span key={i} className="message-text">
                {seg.text}
                {!seg.frozen && !message.done && i === message.segments.length - 1 && (
                  <span className="cursor" />
                )}
              </span>
            );
          }
          return <ToolCallCard key={seg.callId} segment={seg} />;
        })}
      </div>
    </div>
  );
}

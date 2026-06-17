"use client";

import { useReducer, useEffect, useRef, useCallback } from "react";
import { WsMachine } from "@/lib/ws-machine";
import type {
  ServerMsg,
  ChatMessage,
  TimelineEntry,
  TokenBatch,
  ContextSnapshot,
  ConnectionState,
  Segment,
} from "@/lib/types";

const WS_URL = "ws://localhost:4747/ws";

// app state

type State = {
  connectionState: ConnectionState;
  messages: ChatMessage[];
  timeline: TimelineEntry[];
  // keyed by context_id, newest-first
  contexts: Record<string, ContextSnapshot[]>;
};

type Action =
  | { type: "connection_state"; state: ConnectionState }
  | { type: "user_message"; id: string; content: string }
  | { type: "server_msgs"; msgs: ServerMsg[]; machineRef: React.MutableRefObject<WsMachine | null> };

function initState(): State {
  return {
    connectionState: "idle",
    messages: [],
    timeline: [],
    contexts: {},
  };
}

// reducer

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "connection_state":
      return { ...state, connectionState: action.state };

    case "user_message": {
      const msg: ChatMessage = {
        id: action.id,
        role: "user",
        segments: [{ kind: "text", text: action.content, frozen: true }],
        done: true,
        timestamp: Date.now(),
      };
      return { ...state, messages: [...state.messages, msg] };
    }

    case "server_msgs": {
      return applyServerMsgs(state, action.msgs, action.machineRef);
    }
  }
}

function applyServerMsgs(
  state: State,
  msgs: ServerMsg[],
  machineRef: React.MutableRefObject<WsMachine | null>
): State {
  let messages = [...state.messages];
  let timeline = [...state.timeline];
  let contexts = { ...state.contexts };

  for (const msg of msgs) {
    switch (msg.type) {
      case "TOKEN": {
        messages = handleToken(messages, msg.text, msg.stream_id);
        timeline = appendToken(timeline, msg);
        break;
      }

      case "TOOL_CALL": {
        // Freeze current text segment, add tool call card
        messages = handleToolCall(
          messages,
          msg.call_id,
          msg.tool_name,
          msg.args,
          msg.stream_id
        );

        // send TOOL_ACK via the machine ref — can't do it inside the reducer
        // since reducers must be pure (no side effects)
        setTimeout(() => {
          machineRef.current?.send({ type: "TOOL_ACK", call_id: msg.call_id });
        }, 0);

        timeline = appendEvent(timeline, msg, { call_id: msg.call_id });
        break;
      }

      case "TOOL_RESULT": {
        messages = handleToolResult(messages, msg.call_id, msg.result);
        timeline = appendEvent(timeline, msg, { call_id: msg.call_id });
        break;
      }

      case "STREAM_END": {
        messages = markStreamDone(messages, msg.stream_id);
        timeline = appendEvent(timeline, msg, {});
        break;
      }

      case "CONTEXT_SNAPSHOT": {
        const snap: ContextSnapshot = {
          contextId: msg.context_id,
          data: msg.data,
          seq: msg.seq,
          timestamp: Date.now(),
        };
        const prev = contexts[msg.context_id] ?? [];
        contexts = {
          ...contexts,
          [msg.context_id]: [snap, ...prev],
        };
        timeline = appendEvent(timeline, msg, {
          context_id: msg.context_id,
          keys: Object.keys(msg.data).length,
        });
        break;
      }

      case "PING": {
        // PONG is sent by the machine itself. We just track it in the timeline.
        timeline = appendEvent(timeline, msg, { challenge: msg.challenge || "(corrupt)" });
        break;
      }

      case "ERROR": {
        timeline = appendEvent(timeline, msg, {
          code: msg.code,
          message: msg.message,
        });
        break;
      }
    }
  }

  return { ...state, messages, timeline, contexts };
}

// chat update helpers

function findAgentStream(messages: ChatMessage[], streamId: string): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "agent" && messages[i].streamId === streamId) {
      return i;
    }
  }
  return -1;
}

function handleToken(
  messages: ChatMessage[],
  text: string,
  streamId: string
): ChatMessage[] {
  const idx = findAgentStream(messages, streamId);

  if (idx === -1) {
    // first token for this stream — create a new agent message
    const newMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "agent",
      streamId,
      segments: [{ kind: "text", text, frozen: false }],
      done: false,
      timestamp: Date.now(),
    };
    return [...messages, newMsg];
  }

  const msg = messages[idx];
  const lastSeg = msg.segments[msg.segments.length - 1];

  // if the last segment is a frozen text or tool card, we start a fresh text segment
  if (lastSeg.kind !== "text" || lastSeg.frozen) {
    const updated = {
      ...msg,
      segments: [...msg.segments, { kind: "text" as const, text, frozen: false }],
    };
    return messages.map((m, i) => (i === idx ? updated : m));
  }

  // otherwise just append to the current text segment
  const updatedSeg: Segment = { kind: "text", text: lastSeg.text + text, frozen: false };
  const updated: ChatMessage = {
    ...msg,
    segments: [...msg.segments.slice(0, -1), updatedSeg],
  };
  return messages.map((m, i) => (i === idx ? updated : m));
}

function handleToolCall(
  messages: ChatMessage[],
  callId: string,
  toolName: string,
  args: Record<string, unknown>,
  streamId: string
): ChatMessage[] {
  const idx = findAgentStream(messages, streamId);

  const toolSeg: Segment = {
    kind: "tool_call",
    callId,
    toolName,
    args,
    status: "pending",
  };

  if (idx === -1) {
    const newMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "agent",
      streamId,
      segments: [toolSeg],
      done: false,
      timestamp: Date.now(),
    };
    return [...messages, newMsg];
  }

  const msg = messages[idx];
  // freeze the last text segment if there is one
  const segments = msg.segments.map((s) =>
    s.kind === "text" && !s.frozen ? { ...s, frozen: true } : s
  );

  const updated: ChatMessage = {
    ...msg,
    segments: [...segments, toolSeg],
  };
  return messages.map((m, i) => (i === idx ? updated : m));
}

function handleToolResult(
  messages: ChatMessage[],
  callId: string,
  result: Record<string, unknown>
): ChatMessage[] {
  return messages.map((msg) => {
    const hasCall = msg.segments.some(
      (s) => s.kind === "tool_call" && s.callId === callId
    );
    if (!hasCall) return msg;

    return {
      ...msg,
      segments: msg.segments.map((s) =>
        s.kind === "tool_call" && s.callId === callId
          ? { ...s, status: "done" as const, result }
          : s
      ),
    };
  });
}

function markStreamDone(messages: ChatMessage[], streamId: string): ChatMessage[] {
  return messages.map((m) =>
    m.streamId === streamId ? { ...m, done: true } : m
  );
}

// timeline helpers

function appendToken(timeline: TimelineEntry[], msg: ServerMsg & { type: "TOKEN" }): TimelineEntry[] {
  const last = timeline[timeline.length - 1];

  // merge into existing batch for the same stream if possible
  if (last && last.kind === "token_batch" && last.streamId === msg.stream_id) {
    const updated: TokenBatch = {
      ...last,
      count: last.count + 1,
      text: last.text + msg.text,
      lastSeq: msg.seq,
      endTime: Date.now(),
    };
    return [...timeline.slice(0, -1), updated];
  }

  const batch: TokenBatch = {
    kind: "token_batch",
    id: crypto.randomUUID(),
    streamId: msg.stream_id,
    count: 1,
    text: msg.text,
    firstSeq: msg.seq,
    lastSeq: msg.seq,
    startTime: Date.now(),
    endTime: Date.now(),
  };
  return [...timeline, batch];
}

function appendEvent(
  timeline: TimelineEntry[],
  msg: Exclude<ServerMsg, { type: "TOKEN" }>,
  extra: Record<string, unknown>
): TimelineEntry[] {
  const entry = {
    kind: "event" as const,
    id: crypto.randomUUID(),
    msgType: msg.type,
    seq: msg.seq,
    timestamp: Date.now(),
    data: extra,
    callId: "call_id" in msg ? (msg as { call_id: string }).call_id : undefined,
  };
  return [...timeline, entry];
}

// hook

export function useAgentSocket() {
  const [state, dispatch] = useReducer(reducer, undefined, initState);
  const machineRef = useRef<WsMachine | null>(null);

  useEffect(() => {
    const machine = new WsMachine(WS_URL, {
      onStateChange: (s) => dispatch({ type: "connection_state", state: s }),
      onMessages: (msgs) =>
        dispatch({ type: "server_msgs", msgs, machineRef }),
    });

    machineRef.current = machine;
    machine.connect();

    return () => {
      machine.destroy();
      machineRef.current = null;
    };
  }, []);

  const sendMessage = useCallback((content: string) => {
    const id = crypto.randomUUID();
    dispatch({ type: "user_message", id, content });
    machineRef.current?.send({ type: "USER_MESSAGE", content });
  }, []);

  return {
    connectionState: state.connectionState,
    messages: state.messages,
    timeline: state.timeline,
    contexts: state.contexts,
    sendMessage,
  };
}

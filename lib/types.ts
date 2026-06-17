// protocol types : mirrors what the agent-server sends/expects

// server → client

export type TokenMsg = {
  type: "TOKEN";
  seq: number;
  text: string;
  stream_id: string;
};

export type ToolCallMsg = {
  type: "TOOL_CALL";
  seq: number;
  call_id: string;
  tool_name: string;
  args: Record<string, unknown>;
  stream_id: string;
};

export type ToolResultMsg = {
  type: "TOOL_RESULT";
  seq: number;
  call_id: string;
  result: Record<string, unknown>;
  stream_id: string;
};

export type ContextSnapshotMsg = {
  type: "CONTEXT_SNAPSHOT";
  seq: number;
  context_id: string;
  data: Record<string, unknown>;
};

export type PingMsg = {
  type: "PING";
  seq: number;
  challenge: string;
};

export type StreamEndMsg = {
  type: "STREAM_END";
  seq: number;
  stream_id: string;
};

export type ErrorMsg = {
  type: "ERROR";
  seq: number;
  code: string;
  message: string;
};

export type ServerMsg =
  | TokenMsg
  | ToolCallMsg
  | ToolResultMsg
  | ContextSnapshotMsg
  | PingMsg
  | StreamEndMsg
  | ErrorMsg;

// client → server

export type ClientMsg =
  | { type: "USER_MESSAGE"; content: string }
  | { type: "PONG"; echo: string }
  | { type: "RESUME"; last_seq: number }
  | { type: "TOOL_ACK"; call_id: string };

// chat state

export type TextSegment = {
  kind: "text";
  text: string;
  frozen: boolean; // true once a TOOL_CALL interrupts the stream
};

export type ToolCallSegment = {
  kind: "tool_call";
  callId: string;
  toolName: string;
  args: Record<string, unknown>;
  status: "pending" | "done";
  result?: Record<string, unknown>;
};

export type Segment = TextSegment | ToolCallSegment;

export type ChatMessage = {
  id: string;
  role: "user" | "agent";
  segments: Segment[];
  streamId?: string;
  done: boolean;
  timestamp: number;
};

// timeline state

// consecutive TOKEN events get grouped into one batch row
export type TokenBatch = {
  kind: "token_batch";
  id: string;
  streamId: string;
  count: number;
  text: string;
  firstSeq: number;
  lastSeq: number;
  startTime: number;
  endTime: number;
};

export type TimelineEvent = {
  kind: "event";
  id: string;
  msgType: Exclude<ServerMsg["type"], "TOKEN">;
  seq: number;
  timestamp: number;
  // Raw data for display
  data: Record<string, unknown>;
  // For linking TOOL_CALL ↔ TOOL_RESULT
  callId?: string;
};

export type TimelineEntry = TokenBatch | TimelineEvent;

// context inspector

export type ContextSnapshot = {
  contextId: string;
  data: Record<string, unknown>;
  seq: number;
  timestamp: number;
};

// connection state

export type ConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting";

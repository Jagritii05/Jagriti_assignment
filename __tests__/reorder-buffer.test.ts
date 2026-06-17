import { describe, it, expect, beforeEach } from "vitest";
import { ReorderBuffer } from "../lib/reorder-buffer";
import type { ServerMsg } from "../lib/types";

function tok(seq: number, text = "x"): ServerMsg {
  return { type: "TOKEN", seq, text, stream_id: "s1" };
}

describe("ReorderBuffer", () => {
  let buf: ReorderBuffer;

  beforeEach(() => {
    buf = new ReorderBuffer();
  });

  it("passes through messages that arrive in order", () => {
    expect(buf.push(tok(1))).toHaveLength(1);
    expect(buf.push(tok(2))).toHaveLength(1);
    expect(buf.push(tok(3))).toHaveLength(1);
    expect(buf.getLastProcessed()).toBe(3);
  });

  it("buffers an out-of-order message and flushes when gap fills", () => {
    expect(buf.push(tok(2))).toHaveLength(0); // buffered — gap at 1
    expect(buf.push(tok(1))).toHaveLength(2); // flush 1 + 2
    expect(buf.getLastProcessed()).toBe(2);
  });

  it("handles a fully reversed sequence", () => {
    expect(buf.push(tok(4))).toHaveLength(0);
    expect(buf.push(tok(3))).toHaveLength(0);
    expect(buf.push(tok(2))).toHaveLength(0);
    const out = buf.push(tok(1));
    expect(out).toHaveLength(4);
    expect(out.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  it("deduplicates messages with the same seq", () => {
    expect(buf.push(tok(1))).toHaveLength(1);
    expect(buf.push(tok(1))).toHaveLength(0); // duplicate ignored
  });

  it("deduplicates a duplicate that is still buffered", () => {
    buf.push(tok(2));
    buf.push(tok(2)); // duplicate while buffered
    const out = buf.push(tok(1));
    expect(out).toHaveLength(2); // only 1 + 2, not 1 + 2 + 2
  });

  it("discards messages below the current processed seq", () => {
    buf.push(tok(1));
    buf.push(tok(2));
    // seq 1 and 2 are already processed
    expect(buf.push(tok(1))).toHaveLength(0);
    expect(buf.push(tok(2))).toHaveLength(0);
  });

  it("handles an empty buffer", () => {
    expect(buf.getLastProcessed()).toBe(0);
  });

  it("handles a single element", () => {
    const out = buf.push(tok(1));
    expect(out).toHaveLength(1);
    expect(out[0].seq).toBe(1);
  });

  it("advanceTo skips already-processed seqs for reconnect", () => {
    buf.push(tok(1));
    buf.push(tok(2));
    buf.push(tok(3));
    // simulate reconnect: tell buffer we've already processed up to seq 3
    buf.advanceTo(3);
    // replayed events should be ignored
    expect(buf.push(tok(1))).toHaveLength(0);
    expect(buf.push(tok(2))).toHaveLength(0);
    expect(buf.push(tok(3))).toHaveLength(0);
    // new events after the reconnect resume correctly
    expect(buf.push(tok(4))).toHaveLength(1);
  });

  it("flushes multiple batches correctly in chaos sequence", () => {
    // Simulate chaos: 5, 3, 1, 4, 2
    expect(buf.push(tok(5))).toHaveLength(0);
    expect(buf.push(tok(3))).toHaveLength(0);
    expect(buf.push(tok(1))).toHaveLength(1); // only 1
    expect(buf.push(tok(4))).toHaveLength(0);
    const out = buf.push(tok(2));
    // 2 arrives → flush 2, 3, 4, 5
    expect(out).toHaveLength(4);
    expect(out.map((m) => m.seq)).toEqual([2, 3, 4, 5]);
    expect(buf.getLastProcessed()).toBe(5);
  });
});

import type { ServerMsg } from "./types";

// handles out-of-order and duplicate seq values from the server.
// in normal mode messages arrive in order. in chaos mode they can be shuffled.
// we buffer anything we can't process yet and flush once the gap fills.
export class ReorderBuffer {
  private pending = new Map<number, ServerMsg>();
  private nextExpected = 1;

  push(msg: ServerMsg): ServerMsg[] {
    // Already processed — discard (dedup)
    if (msg.seq < this.nextExpected) return [];

    // Don't overwrite a buffered message with the same seq (also dedup)
    if (this.pending.has(msg.seq)) return [];

    this.pending.set(msg.seq, msg);

    // Flush as many contiguous messages as possible
    const out: ServerMsg[] = [];
    while (this.pending.has(this.nextExpected)) {
      out.push(this.pending.get(this.nextExpected)!);
      this.pending.delete(this.nextExpected);
      this.nextExpected++;
    }
    return out;
  }

  // Last seq that was fully handed to the consumer
  getLastProcessed(): number {
    return this.nextExpected - 1;
  }

  // After reconnect: skip seqs we already rendered to the DOM
  advanceTo(seq: number) {
    if (seq < this.nextExpected) return;
    this.nextExpected = seq + 1;
    for (const k of this.pending.keys()) {
      if (k <= seq) this.pending.delete(k);
    }
  }

  reset() {
    this.pending.clear();
    this.nextExpected = 1;
  }
}

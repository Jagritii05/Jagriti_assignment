import { describe, it, expect } from "vitest";
import { diffJson } from "../lib/json-diff";

describe("diffJson", () => {
  it("returns unchanged for identical objects", () => {
    const result = diffJson({ a: 1 }, { a: 1 });
    expect(result[0].status).toBe("unchanged");
  });

  it("detects added keys", () => {
    const result = diffJson({}, { newKey: "hello" });
    expect(result[0].status).toBe("added");
    expect(result[0].key).toBe("newKey");
  });

  it("detects removed keys", () => {
    const result = diffJson({ gone: true }, {});
    expect(result[0].status).toBe("removed");
  });

  it("detects changed scalar values", () => {
    const result = diffJson({ x: 1 }, { x: 2 });
    expect(result[0].status).toBe("changed");
    expect(result[0].oldValue).toBe(1);
    expect(result[0].newValue).toBe(2);
  });

  it("recurses into nested objects", () => {
    const result = diffJson(
      { obj: { inner: "old" } },
      { obj: { inner: "new" } }
    );
    expect(result[0].status).toBe("changed");
    expect(result[0].children?.[0].status).toBe("changed");
  });

  it("marks parent as unchanged when nested values are equal", () => {
    const result = diffJson(
      { obj: { x: 1, y: 2 } },
      { obj: { x: 1, y: 2 } }
    );
    expect(result[0].status).toBe("unchanged");
  });
});

export type DiffStatus = "added" | "removed" | "changed" | "unchanged";

export type DiffNode = {
  key: string;
  path: string;
  status: DiffStatus;
  oldValue?: unknown;
  newValue?: unknown;
  children?: DiffNode[];
  isObject: boolean;
};

export function diffJson(
  oldObj: Record<string, unknown>,
  newObj: Record<string, unknown>,
  parentPath = ""
): DiffNode[] {
  const keys = new Set([...Object.keys(oldObj), ...Object.keys(newObj)]);
  const nodes: DiffNode[] = [];

  for (const key of keys) {
    const path = parentPath ? `${parentPath}.${key}` : key;
    const inOld = key in oldObj;
    const inNew = key in newObj;

    if (!inOld) {
      nodes.push({
        key,
        path,
        status: "added",
        newValue: newObj[key],
        isObject: isPlainObject(newObj[key]),
      });
      continue;
    }

    if (!inNew) {
      nodes.push({
        key,
        path,
        status: "removed",
        oldValue: oldObj[key],
        isObject: isPlainObject(oldObj[key]),
      });
      continue;
    }

    const ov = oldObj[key];
    const nv = newObj[key];

    if (isPlainObject(ov) && isPlainObject(nv)) {
      const children = diffJson(
        ov as Record<string, unknown>,
        nv as Record<string, unknown>,
        path
      );
      const hasChange = children.some((c) => c.status !== "unchanged");
      nodes.push({
        key,
        path,
        status: hasChange ? "changed" : "unchanged",
        children,
        isObject: true,
      });
    } else {
      const changed = JSON.stringify(ov) !== JSON.stringify(nv);
      nodes.push({
        key,
        path,
        status: changed ? "changed" : "unchanged",
        oldValue: changed ? ov : undefined,
        newValue: changed ? nv : undefined,
        isObject: false,
      });
    }
  }

  return nodes;
}

function isPlainObject(v: unknown): boolean {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

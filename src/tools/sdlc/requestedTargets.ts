/**
 * The `objects` parameter that run_bp_check and validate_code share: names and
 * `{ objectType, objectName }` entries, as one list.
 */

/** One object as the caller asked for it — the type may still be missing. */
export interface RequestedTarget {
  name: string;
  /** Explicit element type, when the caller supplied one. */
  type?: string;
}

/**
 * Normalize the two accepted call shapes into one list: the batch form
 * `objects: [{objectType, objectName}]` (mirrors verify_d365fo_project) and the
 * original single-target `targetElementType` + `targetFilter`. A bare string is
 * accepted wherever an object entry is — `objects: "MyClass"` and
 * `objects: ["MyClass"]` both mean a one-element list.
 */
export function normalizeTargets(params: any): RequestedTarget[] {
  const raw = Array.isArray(params?.objects) ? params.objects : params?.objects ? [params.objects] : [];

  const targets: RequestedTarget[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      if (entry.trim()) targets.push({ name: entry.trim() });
    } else if (entry && typeof entry === 'object' && typeof entry.objectName === 'string' && entry.objectName.trim()) {
      const type =
        typeof entry.objectType === 'string' && entry.objectType.trim() ? entry.objectType.trim() : undefined;
      targets.push({ name: entry.objectName.trim(), type });
    }
  }

  if (targets.length === 0 && typeof params?.targetFilter === 'string' && params.targetFilter.trim()) {
    const type =
      typeof params?.targetElementType === 'string' && params.targetElementType.trim()
        ? params.targetElementType.trim()
        : undefined;
    targets.push({ name: params.targetFilter.trim(), type });
  }
  return targets;
}

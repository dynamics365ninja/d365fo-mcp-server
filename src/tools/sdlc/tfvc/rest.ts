/**
 * Azure DevOps work item REST calls made around a TFVC check-in.
 *
 * TF.exe 17.x `checkin` has no /associate or /resolve: Visual Studio links and resolves work
 * items itself after the check-in (VersionControl.Client UpdateWorkItems), moving a resolved item
 * along the transition whose actions contain Microsoft.VSTS.Actions.Checkin. The same is done
 * here over REST: validate before the check-in, PATCH after it.
 */

export const API_VERSION = '7.1';
export const CHECKIN_ACTION = 'Microsoft.VSTS.Actions.Checkin';

export interface WorkItemSummary {
  id: number;
  title?: string;
  state?: string;
  type?: string;
  project?: string;
}

/** The transitions of a work item type: from-state → [{ to, actions }]. */
export interface WorkItemTypeInfo {
  transitions?: Record<string, Array<{ to?: string; actions?: string[] | null }> | null>;
}

export type JsonPatchOp = { op: 'add' | 'replace' | 'test'; path: string; value: unknown };

const trimCollection = (collection: string) => collection.replace(/\/+$/, '');

export function workItemsBatchUrl(collection: string, ids: number[]): string {
  const fields = ['System.Id', 'System.Title', 'System.State', 'System.WorkItemType', 'System.TeamProject'].join(',');
  // errorPolicy=omit: a missing id comes back as null instead of failing the whole batch.
  return `${trimCollection(collection)}/_apis/wit/workitems?ids=${ids.join(',')}&fields=${fields}&errorPolicy=omit&api-version=${API_VERSION}`;
}

export function workItemTypeUrl(collection: string, project: string, type: string): string {
  return `${trimCollection(collection)}/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(type)}?api-version=${API_VERSION}`;
}

export function workItemUrl(collection: string, id: number): string {
  return `${trimCollection(collection)}/_apis/wit/workitems/${id}?api-version=${API_VERSION}`;
}

export function changesetArtifactUrl(changesetId: number): string {
  return `vstfs:///VersionControl/Changeset/${changesetId}`;
}

/** Read the batch reply; ids the server did not return (deleted, no access, never existed) are `missing`. */
export function parseWorkItemsBatch(json: unknown, requested: number[]): { found: WorkItemSummary[]; missing: number[] } {
  const values = Array.isArray((json as { value?: unknown })?.value) ? (json as { value: unknown[] }).value : [];
  const found: WorkItemSummary[] = [];
  for (const v of values) {
    if (!v || typeof v !== 'object') continue;
    const item = v as { id?: number; fields?: Record<string, unknown> };
    const f = item.fields ?? {};
    const id = Number(item.id ?? f['System.Id']);
    if (!Number.isInteger(id)) continue;
    const str = (key: string) => (typeof f[key] === 'string' ? (f[key] as string) : undefined);
    found.push({
      id, title: str('System.Title'), state: str('System.State'), type: str('System.WorkItemType'), project: str('System.TeamProject'),
    });
  }
  const seen = new Set(found.map(w => w.id));
  return { found, missing: requested.filter(id => !seen.has(id)) };
}

/**
 * The state a check-in moves a work item to, as Visual Studio computes it: the transition out of
 * `currentState` whose actions include Microsoft.VSTS.Actions.Checkin. Undefined when the type has
 * none, which is when Visual Studio greys out "Resolve" for that item.
 */
export function checkinTargetState(type: WorkItemTypeInfo, currentState: string): string | undefined {
  const transitions = type.transitions ?? {};
  const key = Object.keys(transitions).find(k => k.toLowerCase() === currentState.toLowerCase());
  const list = key !== undefined ? transitions[key] ?? [] : [];
  return list.find(t => (t.actions ?? []).some(a => a.toLowerCase() === CHECKIN_ACTION.toLowerCase()))?.to;
}

/** The JSON Patch linking a work item to the changeset and, for resolve, moving its state. */
export function buildWorkItemPatch(changesetId: number, resolveState?: string): JsonPatchOp[] {
  const ops: JsonPatchOp[] = [{
    op: 'add',
    path: '/relations/-',
    value: { rel: 'ArtifactLink', url: changesetArtifactUrl(changesetId), attributes: { name: 'Fixed in Changeset' } },
  }];
  if (resolveState) ops.push({ op: 'add', path: '/fields/System.State', value: resolveState });
  return ops;
}

export function basicAuth(pat: string): string {
  return `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
}

export interface AdoResponse { ok: boolean; status: number; json?: unknown; text: string }

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/**
 * One REST call with the PAT. Never throws for an HTTP status; the message of a network error is
 * returned as text. The PAT is only in the Authorization header, never in a URL or message.
 */
export async function adoRequest(
  method: 'GET' | 'PATCH',
  url: string,
  pat: string,
  body?: unknown,
  fetcher: Fetcher = fetch,
  timeoutMs = 30_000,
): Promise<AdoResponse> {
  try {
    const res = await fetcher(url, {
      method,
      headers: {
        Authorization: basicAuth(pat),
        Accept: 'application/json',
        // Without it an expired/invalid PAT gets a 203 sign-in page instead of a 401.
        'X-TFS-FedAuthRedirect': 'Suppress',
        ...(body !== undefined ? { 'Content-Type': 'application/json-patch+json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: unknown;
    try { json = text ? JSON.parse(text) : undefined; } catch { /* HTML or empty */ }
    const ok = res.ok && res.status !== 203;
    return { ok, status: res.status, json, text: text.slice(0, 2000) };
  } catch (error) {
    return { ok: false, status: 0, text: String(error instanceof Error ? error.message : error).slice(0, 500) };
  }
}

/** A short reason for a failed call, from the Azure DevOps error body when there is one. */
export function adoError(res: AdoResponse): string {
  const message = (res.json as { message?: unknown } | undefined)?.message;
  if (res.status === 401 || res.status === 203) return 'Azure DevOps refused the PAT (401): it is missing, expired, or lacks the Work Items scope.';
  return `HTTP ${res.status || 'error'}: ${typeof message === 'string' ? message : res.text.slice(0, 300)}`;
}

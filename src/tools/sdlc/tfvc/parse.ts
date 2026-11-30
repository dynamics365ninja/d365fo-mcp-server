/**
 * Parsers for TF.exe output. Pure functions, so they are unit-tested on captured output.
 */
import * as path from 'node:path';

export interface TfPendingChange {
  /** Local path, as TF.exe reported it. */
  local: string;
  /** Server path ($/...), when reported. */
  item?: string;
  /** Change types, e.g. ["Edit"], ["Add", "Encoding"]. */
  changes: string[];
  /** "file" or "folder". */
  type?: string;
}


const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = decodeXml(m[2]);
  return out;
}

function changesIn(section: string): TfPendingChange[] {
  const out: TfPendingChange[] = [];
  for (const m of section.matchAll(/<PendingChange\b([^>]*?)\/?>/g)) {
    const a = attributes(m[1]);
    if (!a.local && !a.item) continue;
    out.push({
      local: a.local ?? '',
      ...(a.item ? { item: a.item } : {}),
      changes: (a.chg ?? '').split(/[\s,]+/).filter(Boolean),
      ...(a.type ? { type: a.type } : {}),
    });
  }
  return out;
}

/**
 * The pending changes of `tf vc status /format:xml` (<PendingSet><PendingChanges><PendingChange …/>).
 * TF.exe 17.x leaves the detected changes of a local workspace OUT of the XML (a folder with only
 * detected changes answers `<PendingSet … />`); they come from parseDetectedChanges.
 */
export function parsePendingXml(xml: string): TfPendingChange[] {
  const sections = [...xml.matchAll(/<PendingChanges\b[^>]*>([\s\S]*?)<\/PendingChanges>/g)].map(m => m[1]);
  return changesIn(sections.join('\n'));
}

const pascal = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/**
 * The "Detected Changes:" section of `tf vc status /format:detailed`: one block per item, a server
 * path line and then "Key : value" lines, of which "Change" (add, delete, … in lower case) and
 * "Local item" ("[workspace] K:\…") matter. Anything before the section — the pending changes —
 * and the closing "N change(s), M detected change(s)" are ignored.
 */
export function parseDetectedChanges(output: string): TfPendingChange[] {
  const lines = output.split(/\r?\n/);
  const start = lines.findIndex(l => /^\s*Detected Changes\s*:\s*$/i.test(l));
  if (start < 0) return [];
  const out: TfPendingChange[] = [];
  let current: TfPendingChange | undefined;
  const flush = () => { if (current?.local) out.push(current); current = undefined; };
  for (const line of lines.slice(start + 1)) {
    if (/^-{5,}\s*$/.test(line)) continue;
    if (/^\s*\d+\s+change\(s\)/i.test(line)) break;
    if (/^\$\//.test(line)) { flush(); current = { local: '', item: line.trim(), changes: [] }; continue; }
    const field = line.match(/^\s+([A-Za-z][A-Za-z ]*?)\s*:\s?(.*)$/);
    if (!field || !current) continue;
    const key = field[1].toLowerCase();
    if (key === 'change') current.changes = field[2].split(/[\s,]+/).filter(Boolean).map(pascal);
    else if (key === 'local item') current.local = field[2].replace(/^\[[^\]]*\]\s*/, '').trim();
  }
  flush();
  return out;
}

export interface TfWorkfold {
  workspace?: string;
  owner?: string;
  collection?: string;
  mappings: Array<{ server: string; local?: string; cloaked: boolean }>;
}

/** `tf vc workfold` (text): workspace, collection and the working folder mappings. */
export function parseWorkfold(output: string): TfWorkfold {
  const result: TfWorkfold = { mappings: [] };
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const ws = line.match(/^\s*Workspace\s*:\s*(.+?)\s*(?:\(([^)]*)\))?\s*$/i);
    if (ws) { result.workspace = ws[1]; if (ws[2]) result.owner = ws[2]; continue; }
    const col = line.match(/^\s*Collection\s*:\s*(\S+)\s*$/i);
    if (col) { result.collection = col[1].replace(/\/+$/, ''); continue; }
    const map = line.match(/^\s*(\(cloaked\)\s*)?(\$\/.*?):(?:\s+(.*))?$/i);
    if (map) {
      const local = map[3]?.trim();
      result.mappings.push({ server: map[2], ...(local ? { local } : {}), cloaked: !!map[1] });
    }
  }
  return result;
}

export interface TfChangeset {
  changeset: number;
  user?: string;
  checkedInBy?: string;
  date?: string;
  comment?: string;
  /** deletionId: a deleted item's path carries ";X<n>", which tells it from a later item at that path. */
  items: Array<{ change: string; path: string; deletionId?: number }>;
  workItems: number[];
}

/**
 * `tf vc history /format:detailed`: blocks separated by a line of dashes, each with
 * "Changeset: N", "User:", "Date:", then indented sections under "Comment:", "Items:" and
 * "Work Items:" (a table whose rows start with the id).
 */
export function parseHistory(output: string): TfChangeset[] {
  const out: TfChangeset[] = [];
  for (const block of output.split(/\r?\n-{10,}\s*(?=\r?\n|$)/)) {
    const lines = block.split(/\r?\n/);
    const head = (key: string) => lines.find(l => new RegExp(`^${key}\\s*:`, 'i').test(l))?.replace(/^[^:]*:\s*/, '').trim();
    const id = Number(head('Changeset'));
    if (!Number.isInteger(id) || id <= 0) continue;
    const section = (name: string) => {
      const start = lines.findIndex(l => new RegExp(`^${name}\\s*:\\s*$`, 'i').test(l));
      if (start < 0) return [];
      const body: string[] = [];
      for (const l of lines.slice(start + 1)) {
        if (l.trim() && !/^\s/.test(l)) break;
        body.push(l);
      }
      return body.map(l => l.trim()).filter(Boolean);
    };
    const comment = section('Comment').join('\n');
    const items = section('Items').map(l => l.match(/^(.+?)\s+(\$\/.*)$/)).filter((m): m is RegExpMatchArray => !!m)
      .map(m => {
        const deleted = m[2].match(/^(.*);X(\d+)$/);
        return deleted ? { change: m[1].trim(), path: deleted[1], deletionId: Number(deleted[2]) } : { change: m[1].trim(), path: m[2] };
      });
    const workItems = section('Work Items').map(l => l.match(/^(\d+)\s/)).filter((m): m is RegExpMatchArray => !!m).map(m => Number(m[1]));
    const user = head('User');
    const checkedInBy = head('Checked in by');
    const date = head('Date');
    out.push({
      changeset: id, ...(user ? { user } : {}), ...(checkedInBy ? { checkedInBy } : {}), ...(date ? { date } : {}),
      ...(comment ? { comment } : {}), items, workItems,
    });
  }
  return out;
}

/** "Changeset #1234 checked in." → 1234. */
export function parseChangesetId(output: string): number | undefined {
  const m = output.match(/Changeset\s+#?(\d+)\s+checked\s+in/i);
  return m ? Number(m[1]) : undefined;
}

/**
 * The server path of a local file under one of the workspace's mappings: the most specific
 * non-cloaked mapping wins. Undefined when no mapping covers it.
 */
export function serverPathFor(local: string, mappings: TfWorkfold['mappings']): string | undefined {
  const norm = (p: string) => path.win32.normalize(p.trim()).replace(/[\\/]+$/, '');
  const target = norm(local);
  let best: { server: string; base: string } | undefined;
  for (const m of mappings) {
    if (m.cloaked || !m.local) continue;
    const base = norm(m.local);
    const t = target.toLowerCase();
    const b = base.toLowerCase();
    if ((t === b || t.startsWith(`${b}\\`)) && (!best || base.length > best.base.length)) best = { server: m.server, base };
  }
  if (!best) return undefined;
  return best.server.replace(/\/+$/, '') + target.slice(best.base.length).replace(/\\/g, '/');
}

/** TF204017: the logged-in user may not use this workspace (it belongs to someone else). */
export function workspacePermissionDenied(output: string): { workspace?: string } | undefined {
  if (!/TF204017/.test(output)) return undefined;
  const m = output.match(/for workspace\s+(.+?)\.?\s*$/m);
  return m ? { workspace: m[1] } : {};
}

/** TF30063 / TF400813 / 401: the server refused the credentials (or there were none). */
export function isAuthFailure(output: string): boolean {
  return /TF30063|TF400813|TF30064|\b401\b|not authorized/i.test(output);
}

/** The path is not under any working folder mapping of a workspace on this machine. */
export function isUnmapped(output: string): boolean {
  // TF.exe 17.x: "There is no working folder mapping for <path>." (exit 100, no TF code).
  return /There is no working folder mapping|TF14061|TF10102|TF203038|Unable to determine the workspace|is not mapped/i.test(output);
}

/** Hide a secret wherever it appears (TF.exe echoes its command line in some errors). */
export function redact(text: string, secret: string | undefined): string {
  if (!secret) return text;
  return text.split(secret).join('***');
}

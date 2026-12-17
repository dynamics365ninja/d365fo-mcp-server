/**
 * Team rules per object type, served by the server itself.
 *
 * Clients load scoped rule files (Claude Code `.claude/rules/*.md`, Copilot
 * `*.instructions.md`) only when the agent touches a matching FILE. An MCP write
 * never does, so a team's table, menu item or security rules are skipped exactly
 * when the agent is writing one of those objects. Some clients have hooks to work
 * around that, Copilot in Visual Studio has none. The server is the one place
 * every client's writes pass through, so it hands the rules over itself.
 *
 * D365FO_RULES_PATH (workspace.rulesPath) names a folder of markdown files. Each
 * declares the object types it applies to in front matter:
 *
 *   ---
 *   objectTypes: [table, table-extension]
 *   ---
 *   Every new table gets a TableGroup and a primary key index.
 *
 * The types are the `objectType` values of d365fo_file. prepare includes the
 * matching rules, and the first d365fo_file write of a matching type in this
 * process appends them once. A file is read again when its mtime or size changes.
 * A missing or unreadable folder is logged once and otherwise ignored.
 */

import { readdirSync, statSync } from 'fs';
import path from 'path';
import { readTextSync } from '../utils/textFile.js';

/** Ceiling on the rules text one reply carries. Longer rules are cut, with a pointer to the file. */
export const MAX_RULES_CHARS = 4_000;

export interface ProjectRule {
  file: string;
  objectTypes: string[];
  body: string;
  /** Changes when the file does, so an edited rule is delivered again. */
  key: string;
}

interface CachedRule {
  mtimeMs: number;
  size: number;
  rule: ProjectRule | undefined;
}

const cache = new Map<string, CachedRule>();
/** Rule keys already handed over by a write (or a prepare) in this process. */
const delivered = new Set<string>();
/** Folders already reported as unreadable, so the log says it once. */
const warned = new Set<string>();

/** Exported for tests: the delivered set and the file cache are process-lifetime state. */
export function resetProjectRulesSession(): void {
  delivered.clear();
  cache.clear();
  warned.clear();
}

function rulesPath(): string | undefined {
  const value = process.env.D365FO_RULES_PATH?.trim();
  return value ? path.resolve(value) : undefined;
}

/** `objectTypes: [a, b]`, `objectTypes: a, b` or a YAML block list under `objectTypes:`. */
function parseObjectTypes(frontMatter: string): string[] {
  const lines = frontMatter.split(/\r?\n/);
  const at = lines.findIndex(l => /^objectTypes\s*:/i.test(l));
  if (at < 0) return [];
  const inline = lines[at].replace(/^objectTypes\s*:/i, '').trim();
  const raw: string[] = [];
  if (inline) {
    raw.push(...inline.replace(/^\[|\]$/g, '').split(','));
  } else {
    for (const l of lines.slice(at + 1)) {
      if (!/^\s*-\s*/.test(l)) break;
      raw.push(l.replace(/^\s*-\s*/, ''));
    }
  }
  return raw.map(t => t.trim().replace(/^['"]|['"]$/g, '').toLowerCase()).filter(Boolean);
}

function parseRule(file: string, text: string, mtimeMs: number): ProjectRule | undefined {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return undefined;
  const objectTypes = parseObjectTypes(m[1]);
  const body = m[2].trim();
  if (objectTypes.length === 0 || !body) return undefined;
  return { file, objectTypes, body, key: `${file}@${mtimeMs}` };
}

function loadRules(): ProjectRule[] {
  const dir = rulesPath();
  if (!dir) return [];
  let names: string[];
  try {
    names = readdirSync(dir).filter(n => n.toLowerCase().endsWith('.md')).sort();
  } catch (e: any) {
    if (!warned.has(dir)) {
      warned.add(dir);
      console.error(`[projectRules] D365FO_RULES_PATH "${dir}" cannot be read (${e?.code ?? e?.message ?? e}) — no team rules are served.`);
    }
    return [];
  }
  const rules: ProjectRule[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const st = statSync(file);
      if (!st.isFile()) continue;
      let entry = cache.get(file);
      if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
        entry = { mtimeMs: st.mtimeMs, size: st.size, rule: parseRule(file, readTextSync(file), st.mtimeMs) };
        cache.set(file, entry);
      }
      if (entry.rule) rules.push(entry.rule);
    } catch {
      // One unreadable file must not take the others with it.
    }
  }
  return rules;
}

/** The rules that declare any of these object types, in file-name order. */
export function rulesForObjectTypes(types: ReadonlyArray<string | undefined>): ProjectRule[] {
  const wanted = new Set(types.filter((t): t is string => !!t).map(t => t.toLowerCase()));
  if (wanted.size === 0) return [];
  return loadRules().filter(r => r.objectTypes.some(t => wanted.has(t)));
}

function render(rules: ProjectRule[], label: string): string {
  const parts = rules.map(r => `#### ${path.basename(r.file)}\n${r.body}`);
  const text = `### Team rules for ${label} _(D365FO_RULES_PATH)_\n\n${parts.join('\n\n')}`;
  if (text.length <= MAX_RULES_CHARS) return text;
  return `${text.slice(0, MAX_RULES_CHARS).trimEnd()}\n\n> ✂️ Team rules cut at ${MAX_RULES_CHARS} chars. ` +
    `Read the rest in: ${rules.map(r => r.file).join(', ')}`;
}

/**
 * The rules block for these object types, or '' when none match.
 *
 * `onlyNew` (writes): leave out rules this process has already handed over, so a
 * session sees each rule once. Either way the rules returned count as delivered.
 */
export function projectRulesNote(types: ReadonlyArray<string | undefined>, onlyNew: boolean): string {
  let rules = rulesForObjectTypes(types);
  if (onlyNew) rules = rules.filter(r => !delivered.has(r.key));
  if (rules.length === 0) return '';
  for (const r of rules) delivered.add(r.key);
  const label = [...new Set(types.filter((t): t is string => !!t))].join(' / ');
  return render(rules, label);
}

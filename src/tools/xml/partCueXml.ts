/**
 * Builders for AxPartCue and AxPartCueGroup XML: the cue (a count, or a sum, of the records a
 * menu item opens, shown as a tile on a role center or workspace) and the group that lists cues.
 *
 * Shapes from the shipped files (106 AxPartCue and 46 AxPartCueGroup in the platform packages):
 * no default namespace, <Name> first, then the properties in the order the metamodel declares
 * them. AxPartCue: Label, MenuItemName, CueMax, ShowAlert, ShowAlertWhen, ShowAlertValue,
 * ShowSum, Table, DataField, PreviewPartReference. AxPartCueGroup: Label, then <Cues> with one
 * <AxPartCueReference> (Name, Cue, ElementPosition) per cue. Neither type has a Tags property.
 *
 * CueMax is written as 50 when the caller does not state it: every shipped cue carries it, and
 * 50 is what the designer writes. ElementPosition spreads the references over the int range the
 * way the designer does (step = floor(2147483647 / (n + 1)), position i = i * step).
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

const NO_YES = ['No', 'Yes'] as const;
const SHOW_ALERT_WHEN = [
  'GreaterThan', 'LessThan', 'EqualTo', 'NotEqualTo', 'GreaterThanOrEqualTo', 'LessThanOrEqualTo',
] as const;

/** AxPartCue scalars after <Name>, in metamodel order. `kind` says how a value is checked. */
const CUE_ELEMENTS: ReadonlyArray<{ element: string; key: string; kind: 'text' | 'int' | readonly string[] }> = [
  { element: 'Label', key: 'label', kind: 'text' },
  { element: 'MenuItemName', key: 'menuItemName', kind: 'text' },
  { element: 'CueMax', key: 'cueMax', kind: 'int' },
  { element: 'ShowAlert', key: 'showAlert', kind: NO_YES },
  { element: 'ShowAlertWhen', key: 'showAlertWhen', kind: SHOW_ALERT_WHEN },
  { element: 'ShowAlertValue', key: 'showAlertValue', kind: 'int' },
  { element: 'ShowSum', key: 'showSum', kind: NO_YES },
  { element: 'Table', key: 'table', kind: 'text' },
  { element: 'DataField', key: 'dataField', kind: 'text' },
  { element: 'PreviewPartReference', key: 'previewPartReference', kind: 'text' },
];

const CUE_KNOWN = new Set([...CUE_ELEMENTS.map(e => e.key), 'tags']);
const GROUP_KNOWN = new Set(['label', 'cues', 'tags']);

const stated = (p: Record<string, any>, k: string) => p[k] !== undefined && p[k] !== null && p[k] !== '';

/** `properties` keys the cue generator does not read; the create reply lists them. */
export function findIgnoredCueProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !CUE_KNOWN.has(k) && properties![k] !== undefined);
}

/** `properties` keys the cue-group generator does not read; the create reply lists them. */
export function findIgnoredCueGroupProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !GROUP_KNOWN.has(k) && properties![k] !== undefined);
}

function intValue(what: string, value: unknown): string {
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 0 || n > 2147483647) {
    throw new Error(`${what} must be a whole number from 0 to 2147483647, got '${String(value)}'.`);
  }
  return String(n);
}

export function buildAxPartCueXml(name: string, properties?: Record<string, any>): string {
  const p: Record<string, any> = { cueMax: 50, ...(properties ?? {}) };
  for (const k of ['showAlert', 'showSum']) if (typeof p[k] === 'boolean') p[k] = p[k] ? 'Yes' : 'No';
  if (!stated(p, 'menuItemName')) {
    throw new Error(
      `cue '${name}': properties.menuItemName is required — the menu item whose records the cue counts ` +
      `and opens when it is clicked (a display menu item of a list page, usually with a query).`,
    );
  }
  const sum = stated(p, 'showSum') && String(p.showSum).trim().toLowerCase() === 'yes';
  if (sum && (!stated(p, 'table') || !stated(p, 'dataField'))) {
    throw new Error(
      `cue '${name}': showSum=Yes sums a field, so it needs properties.table and properties.dataField ` +
      `(the table of the menu item's root data source and the field to add up).`,
    );
  }
  const lines: string[] = [];
  for (const { element, key, kind } of CUE_ELEMENTS) {
    if (!stated(p, key)) continue;
    const value =
      kind === 'int' ? intValue(`cue '${name}': ${key}`, p[key])
        : kind === 'text' ? String(p[key])
          : assertKnownEnumValue(`cue '${name}': ${key}`, String(p[key]), kind, '');
    lines.push(`\t<${element}>${escapeXml(value)}</${element}>`);
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<AxPartCue xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
${lines.map(l => `${l}\n`).join('')}</AxPartCue>
`;
}

/** The cue references of a group: `["CueName"]` or `[{ cue, name? }]`, the name defaulting to the cue. */
function cueReferences(groupName: string, cues: unknown): Array<{ name: string; cue: string }> {
  if (cues === undefined || cues === null) return [];
  if (!Array.isArray(cues)) {
    throw new Error(`cue-group '${groupName}': properties.cues must be a list of cue names or { cue, name? } objects.`);
  }
  const refs = cues.map((c, i) => {
    const cue = typeof c === 'string' ? c.trim() : String(c?.cue ?? '').trim();
    if (!cue) throw new Error(`cue-group '${groupName}': cues[${i}] names no cue.`);
    const name = typeof c === 'object' && c && c.name ? String(c.name).trim() : cue;
    return { name, cue };
  });
  const seen = new Set<string>();
  for (const r of refs) {
    const key = r.name.toLowerCase();
    if (seen.has(key)) {
      throw new Error(
        `cue-group '${groupName}': two references are named '${r.name}'. Give one of them its own name ` +
        `({ cue: "${r.cue}", name: "${r.name}2" }).`,
      );
    }
    seen.add(key);
  }
  return refs;
}

export function buildAxPartCueGroupXml(name: string, properties?: Record<string, any>): string {
  const p = properties ?? {};
  const refs = cueReferences(name, p.cues);
  const step = Math.floor(2147483647 / (refs.length + 1));
  const label = stated(p, 'label') ? `\t<Label>${escapeXml(String(p.label))}</Label>\n` : '';
  const cues = refs.length
    ? `\t<Cues>\n${refs
      .map((r, i) =>
        `\t\t<AxPartCueReference>\n\t\t\t<Name>${escapeXml(r.name)}</Name>\n\t\t\t<Cue>${escapeXml(r.cue)}</Cue>\n` +
        `\t\t\t<ElementPosition>${step * (i + 1)}</ElementPosition>\n\t\t</AxPartCueReference>\n`)
      .join('')}\t</Cues>\n`
    : '\t<Cues />\n';
  return `<?xml version="1.0" encoding="utf-8"?>
<AxPartCueGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
${label}${cues}</AxPartCueGroup>
`;
}

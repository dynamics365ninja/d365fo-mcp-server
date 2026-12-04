/**
 * Does any form render a table field group? The probes behind the note add-field-to-field-group
 * appends — shared with the add-control guard by reading the same form XML through the same
 * <DataGroup> reader (analysis/validateFormPattern.ts), so the two cannot contradict each other.
 */

import { findBaseObjectXml, findBaseFormXml } from '../../utils/baseObjectXml.js';
import { findDataGroupRenderers, listDataGroupRenderers } from '../analysis/validateFormPattern.js';

/** How many forms on the base table are opened looking for a <DataGroup> renderer. */
const DATA_GROUP_FORM_PROBE_LIMIT = 15;

/** One form bound to the table, with every data source of that form that uses the table. */
interface FormProbeRow { form_name: string; datasources: string[] }

/** Does a container bound to `dataSource` (undefined = unbound) render this form's use of the table? */
const rendersFor = (row: FormProbeRow, dataSource: string | undefined): boolean =>
  !dataSource || row.datasources.some(d => d.toLowerCase() === dataSource.toLowerCase());

/**
 * The forms to open when asking "does a form render this table's field group?".
 *
 * A table is bound by many forms and only some render a given group, so a fixed
 * handful in index order can miss the one that matters — the table's own main form
 * is the usual renderer. Forms are ordered so the likeliest come first: the form
 * named after the table, then forms where the table is the data source's own name,
 * then the rest. `total` is how many forms use the table, so the note can say how
 * much of that was actually looked at instead of claiming "no form".
 */
function probeFormsForTable(rdb: any, baseTableName: string): { rows: FormProbeRow[]; total: number } {
  const order = `ORDER BY (LOWER(form_name) = LOWER(?)) DESC, (LOWER(datasource_name) = LOWER(?)) DESC, form_name`;
  const sql = (collate: string) =>
    `SELECT DISTINCT form_name, datasource_name FROM form_datasources ` +
    `WHERE table_name = ?${collate} ${order}`;
  type Raw = { form_name: string; datasource_name: string };
  let all = rdb.prepare(sql('')).all(baseTableName, baseTableName, baseTableName) as Raw[];
  if (all.length === 0) {
    all = rdb.prepare(sql(' COLLATE NOCASE')).all(baseTableName, baseTableName, baseTableName) as Raw[];
  }
  // One entry per form (a form can bind the table through several data sources), in the order above;
  // the limit counts forms, and each form is opened once.
  const byForm = new Map<string, FormProbeRow>();
  for (const r of all) {
    const row = byForm.get(r.form_name) ?? { form_name: r.form_name, datasources: [] };
    row.datasources.push(r.datasource_name);
    byForm.set(r.form_name, row);
  }
  const forms = [...byForm.values()];
  return { rows: forms.slice(0, DATA_GROUP_FORM_PROBE_LIMIT), total: forms.length };
}

/**
 * Note for a successful add-field-to-field-group: is this field group already
 * rendered on a form through a container's <DataGroup>?
 *
 * If it is, the compiler puts the new field on that form by itself and any
 * hand-added control for it collides with the generated one. The add-control
 * guard says the same thing, but only once a form extension exists and a control
 * is being added to it — a create that then has to be undone. Said here it costs
 * one indexed lookup.
 *
 * Returns '' on any miss — no form on the table, no container with that
 * DataGroup, an unreadable form, a database that cannot answer — which leaves
 * the reactive guard exactly as it was.
 */
export async function describeFieldGroupRendering(
  baseTableName: string,
  groupName: string,
  fieldName: string,
  symbolIndex: any,
): Promise<string> {
  try {
    const rdb = symbolIndex?.getReadDb?.();
    if (!rdb) return '';

    const { rows } = probeFormsForTable(rdb, baseTableName);

    for (const row of rows) {
      const xml = await findBaseFormXml(row.form_name, symbolIndex);
      if (!xml) continue;
      const renderers = await findDataGroupRenderers(xml, groupName);
      // A container bound to a different datasource renders a different table's
      // group of the same name — not this field's.
      const hit = renderers.find(r => rendersFor(row, r.dataSource));
      if (!hit) continue;

      return (
        `\n\n🖼️ Form \`${row.form_name}\` renders field group **${groupName}** via ` +
        `\`<DataGroup>\` on control "${hit.controlName}" — the compiler generates ` +
        `\`${hit.generatedNameFor(fieldName)}\` for this field, so **it is already on the form**. ` +
        `Do not create a form extension or an add-control for it: that control and the ` +
        `generated one collide as a duplicate name, which only the build reports.`
      );
    }
  } catch {
    // A hint must never be the reason a successful write reports failure.
  }
  return '';
}

/**
 * The other half of {@link describeFieldGroupRendering}: the field group reaches
 * no form, and these are the groups on this table that do.
 *
 * A field group a form does not name in `<DataGroup>` generates no controls, so a
 * field parked in a brand-new group on a table extension is on no form at all.
 * Nothing said so, and the two paths look identical from the outside: put the
 * field in a rendered base group and it appears for free, or invent a group and
 * then need a form extension, an add-control, the duplicate-name guard and an
 * undo. Run 81803f01 spent ~24 AIU discovering the difference.
 *
 * Returns '' whenever the answer would be a guess — no form on the table, no
 * `<DataGroup>` anywhere, an unreadable form, an index that cannot answer — and
 * also when the group IS rendered, which is the sibling's sentence to say.
 */
export async function describeUnrenderedFieldGroup(
  baseTableName: string,
  groupName: string,
  symbolIndex: any,
): Promise<string> {
  try {
    const rdb = symbolIndex?.getReadDb?.();
    if (!rdb) return '';

    const { rows, total } = probeFormsForTable(rdb, baseTableName);

    const needle = groupName.trim().toLowerCase();
    const rendered = new Map<string, string>();
    for (const row of rows) {
      const xml = await findBaseFormXml(row.form_name, symbolIndex);
      if (!xml) continue;
      for (const r of await listDataGroupRenderers(xml)) {
        // A container bound to another datasource renders another table's group.
        if (!rendersFor(row, r.dataSource)) continue;
        // Rendered after all — describeFieldGroupRendering owns this case.
        if (r.dataGroup.toLowerCase() === needle) return '';
        if (!rendered.has(r.dataGroup.toLowerCase())) {
          rendered.set(r.dataGroup.toLowerCase(), `\`${r.dataGroup}\` (form \`${row.form_name}\`, control "${r.controlName}")`);
        }
      }
    }
    if (rendered.size === 0) return '';

    return (
      `\n\n🖼️ No form checked on \`${baseTableName}\` (${rows.length} of ${total}) renders field group **${groupName}** — a group ` +
      `no container names in \`<DataGroup>\` generates no controls, so a field in it is on no form.\n` +
      `Rendered instead: ${[...rendered.values()].join(', ')}.\n` +
      `Add the field to one of those (\`add-field-to-field-group\` with \`extendBaseFieldGroup=true\`) and it ` +
      `appears with no form extension. Keeping **${groupName}** means a form extension plus an explicit ` +
      `control — and that control must not collide with a generated one.`
    );
  } catch {
    // A hint must never be the reason a successful write reports failure.
  }
  return '';
}

/**
 * One sentence for add-field-to-field-group on a BASE-table group: no form that
 * was checked renders it, so the field will not appear anywhere on its own.
 *
 * {@link describeUnrenderedFieldGroup} says the same with alternatives, but only
 * when some other group IS rendered; this covers the rest (no <DataGroup> on any
 * checked form, or only on another datasource) so a developer is never left to
 * assume that listing the field in the group puts it on a form. Returns '' when
 * the group is rendered, or when no form could be read — an answer that would be
 * a guess is no answer.
 */
export async function warnBaseFieldGroupUnrendered(
  baseTableName: string,
  groupName: string,
  symbolIndex: any,
): Promise<string> {
  try {
    const rdb = symbolIndex?.getReadDb?.();
    if (!rdb) return '';
    const { rows, total } = probeFormsForTable(rdb, baseTableName);
    let read = 0;
    for (const row of rows) {
      const xml = await findBaseFormXml(row.form_name, symbolIndex);
      if (!xml) continue;
      read++;
      const hit = (await findDataGroupRenderers(xml, groupName)).find(r => rendersFor(row, r.dataSource));
      if (hit) return '';
    }
    if (read === 0) return '';
    return (
      `\n\n⚠️ No form checked (${read} of ${total} bound to \`${baseTableName}\`) renders base field group ` +
      `**${groupName}** through a \`<DataGroup>\`, so this field will not appear on any form by itself — ` +
      `do not rely on it; it needs a form extension control or a group that is rendered.`
    );
  } catch {
    // A hint must never be the reason a successful write reports failure.
  }
  return '';
}

/** True when the base table's own <FieldGroups> defines `groupName`. */
export async function baseObjectDefinesFieldGroup(
  baseTableName: string,
  groupName: string,
  symbolIndex: any,
): Promise<boolean> {
  const xml = await findBaseObjectXml('table', baseTableName, symbolIndex);
  if (!xml) return false;
  // <Name> is the first child of every <AxTableFieldGroup>, so a non-greedy hop
  // from the opening tag to the first Name reads one group name per block.
  for (const m of xml.matchAll(/<AxTableFieldGroup>[\s\S]*?<Name>([^<]+)<\/Name>/g)) {
    if (m[1].trim().toLowerCase() === groupName.trim().toLowerCase()) return true;
  }
  return false;
}

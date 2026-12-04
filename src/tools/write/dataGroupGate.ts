/**
 * add-control under a form container that carries <DataGroup>.
 *
 * The compiler fills such a container from that table field group, so a
 * hand-added control for a MEMBER of the group duplicates the generated one — an
 * error that exists only after compilation, so it cannot be found by inspecting
 * the XML on disk. A field outside the group has no generated control: shipped
 * form extensions add such controls there (TAMRebateDeal.GlobalUnifiedPricing, a
 * check box under a grid with <DataGroup>Overview</DataGroup>).
 */

import * as fs from 'fs/promises';
import { Parser } from '../../utils/xml.js';
import { findBaseObjectXml } from '../../utils/baseObjectXml.js';
import { findAotFilesInAllPackages } from '../../utils/objectFileLookup.js';
import {
  checkAddControlAgainstDataGroup,
  isFormPatternEnforceEnabled,
} from '../analysis/validateFormPattern.js';

const asArray = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []);

async function parse(xml: string): Promise<any> {
  return new Parser({ explicitArray: false, mergeAttrs: true, trim: true }).parseStringPromise(xml);
}

/** Lower-case names of the fields these field-group elements named `groupName` list. */
function membersOf(groups: any[], groupName: string): { declared: boolean; autoPopulate: boolean; fields: string[] } {
  const hits = groups.filter(g => String(g?.Name ?? '').toLowerCase() === groupName.toLowerCase());
  return {
    declared: hits.length > 0,
    autoPopulate: hits.some(g => /^yes$/i.test(String(g.AutoPopulate ?? ''))),
    fields: hits.flatMap(g => asArray(g.Fields?.AxTableFieldGroupField))
      .map(f => String(f?.DataField ?? '').toLowerCase()),
  };
}

/**
 * true — listed; false — the table declares the group and nothing lists the field;
 * undefined — the answer would be a guess (table or an extension unreadable, group
 * not declared by the table, inherited or auto-populated groups).
 */
export async function isFieldGroupMember(
  tableName: string,
  groupName: string,
  fieldName: string,
  symbolIndex: any,
): Promise<boolean | undefined> {
  // An array element (Field[2]) is listed in a group under the field's own name.
  const field = fieldName.replace(/\[\d+\]$/, '').toLowerCase();
  try {
    const baseXml = await findBaseObjectXml('table', tableName, symbolIndex);
    if (!baseXml) return undefined;
    const table = (await parse(baseXml))?.AxTable;
    if (!table) return undefined;
    const base = membersOf(asArray(table.FieldGroups?.AxTableFieldGroup), groupName);
    if (base.fields.includes(field)) return true;

    const prefix = `${tableName.toLowerCase()}.`;
    const files = await findAotFilesInAllPackages(
      'AxTableExtension', n => n.toLowerCase().startsWith(prefix) && n.toLowerCase().endsWith('.xml'),
    );
    for (const file of files) {
      const ext = (await parse(await fs.readFile(file, 'utf-8')))?.AxTableExtension;
      if (!ext) return undefined;
      const added = membersOf([
        ...asArray(ext.FieldGroups?.AxTableFieldGroup),
        ...asArray(ext.FieldGroupExtensions?.AxTableFieldGroupExtension),
      ], groupName);
      if (added.fields.includes(field)) return true;
    }

    if (!base.declared || base.autoPopulate || table.Extends) return undefined;
    return false;
  } catch {
    return undefined;
  }
}

/**
 * The pre-flight itself: `refusal` is set when the control must not be written,
 * otherwise `note` is what the reply adds ('' when the parent has no <DataGroup>).
 */
export async function gateAddControlUnderDataGroup(
  baseFormXml: string,
  args: { parentControl: string; controlDataField: string; controlName?: string; controlDataSource?: string },
  symbolIndex: any,
): Promise<{ refusal?: string; note: string }> {
  const { parentControl, controlDataField: field, controlName, controlDataSource } = args;
  const verdict = await checkAddControlAgainstDataGroup(baseFormXml, parentControl, field, controlName, controlDataSource);
  if (!verdict) return { note: '' };
  const { dataGroup, dataSource, table, generatedName } = verdict;
  const member = table ? await isFieldGroupMember(table, dataGroup, field, symbolIndex) : undefined;

  if (member === false) {
    return {
      note:
        `\n\n> ℹ️ Parent "${parentControl}" renders field group ${dataGroup}, which does not list ` +
        `\`${field}\`, so the explicit control is what puts the field there. Do not add ${field} to ` +
        `${dataGroup} as well: it would be on the form twice.`,
    };
  }

  if (!isFormPatternEnforceEnabled()) {
    return {
      note:
        `\n\n> ⚠️ DataGroup warning: parent "${parentControl}" renders field group ` +
        `${dataGroup} via <DataGroup>, which generates \`${generatedName}\`. ` +
        `If ${field} is also in that field group the build fails with a duplicate-name error. ` +
        `FORM_PATTERN_ENFORCE is disabled — proceeding anyway.`,
    };
  }

  const onTable = dataSource ? ` on \`${dataSource}\`` : '';
  return {
    note: '',
    refusal:
      `⛔ add-control blocked — parent control "${parentControl}" renders field group ` +
      `**${dataGroup}**${onTable} via ` +
      (verdict.viaAncestor
        ? `the \`<DataGroup>\` of its ancestor "${verdict.viaAncestor}".\n\n`
        : `its own \`<DataGroup>\` element.\n\n`) +
      `The compiler generates one control per member of that field group, named ` +
      `\`${generatedName}\`. Adding \`${field}\` to the field group AND an explicit ` +
      `control for it fails the build with "The duplicate name '${generatedName}' was detected"` +
      (verdict.exactNameCollision
        ? ` — and your \`controlName\` is exactly that generated name, so this is certain.\n\n`
        : `.\n\n`) +
      `That duplicate is NOT visible in the XML on disk — only one of the two controls is ` +
      `ever written to a file.\n\n` +
      (member
        ? `\`${field}\` is in that field group, so the control appears on the form by itself: ` +
          `drop this add-control. If you need a different position, type or properties and the ` +
          `group entry is in your own table extension, remove ${field} from ${dataGroup} first, ` +
          `then repeat this call.\n`
        : `Whether \`${field}\` is in that field group could not be read from the form's data ` +
          `source, its table and the table extensions, so the control is refused. To have the ` +
          `form generate it instead, add the field to the group only — d365fo_file(action="modify", ` +
          `objectType="table-extension", operations=[{operation:"add-field-to-field-group", ` +
          `fieldGroupName:"${dataGroup}", fieldName:"${field}", extendBaseFieldGroup:true}]).\n`) +
      `Set FORM_PATTERN_ENFORCE=false to bypass this check.`,
  };
}

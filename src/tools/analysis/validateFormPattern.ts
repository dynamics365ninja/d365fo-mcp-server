/**
 * validate_form_pattern — structural validator for AxForm XML against the
 * curated D365FO form pattern catalog (src/knowledge/formPatterns).
 *
 * Validates control hierarchy, ordering, sub-pattern usage, pattern versions
 * and datasource expectations against the platform pattern definitions. Rules FP001-FP011 (see
 * src/validation/formPatternValidator.ts). Errors block form writes in
 * create_d365fo_file when FORM_PATTERN_ENFORCE is enabled (default: true).
 */

import * as fs from 'fs/promises';
import { z } from 'zod';
import { Parser } from '../../utils/xml.js';
import {
  validateFormPatternXml,
  hasPatternErrors,
  type FormPatternReport,
  type FormPatternViolation,
} from '../../validation/formPatternValidator.js';
import { resolveSubPattern } from '../../knowledge/formPatterns/index.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { resolveIndexedFilePath } from '../../utils/indexedFilePath.js';
import { readXmlFile } from '../../utils/indexedXmlLookup.js';
import { dataMethodViolation, findFormDataMethodErrors } from '../write/formDataMethodGate.js';
import {
  walkFormDesign,
  type FormControlNode,
} from '../../metadata/formPatternMiner.js';

export const validateFormPatternArgsSchema = z.object({
  xml: z.string().optional().describe(
    'Complete AxForm XML to validate. Provide this OR formName/filePath.'
  ),
  formName: z.string().optional().describe(
    'Name of an indexed form — its XML is loaded from the metadata store via the symbol index.'
  ),
  filePath: z.string().optional().describe(
    'Explicit path to an AxForm XML file (e.g. a freshly created form not yet indexed).'
  ),
});

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.

function formatReport(report: FormPatternReport, source: string): string {
  const errors = report.violations.filter((v) => v.severity === 'error');
  const warnings = report.violations.filter((v) => v.severity === 'warning');
  const lines: string[] = [];

  const header = report.pattern
    ? `pattern **${report.pattern}**${report.patternVersion ? ` v${report.patternVersion}` : ''}`
    : 'no pattern declared';

  if (report.violations.length === 0) {
    lines.push(`✅ object_patterns(domain="form", action="validate"): ${source} conforms to ${header}.`);
  } else {
    lines.push(
      `${errors.length > 0 ? '❌' : '⚠️'} object_patterns(domain="form", action="validate"): ` +
        `${errors.length} error(s), ${warnings.length} warning(s) — ${source}, ${header}`,
    );
    lines.push('');
    report.violations.forEach((v: FormPatternViolation, idx: number) => {
      const icon = v.severity === 'error' ? '🔴' : '🟡';
      lines.push(`${icon} [${v.rule}] — ${v.severity.toUpperCase()} at \`${v.path}\``);
      lines.push(`   Issue : ${v.excerpt}`);
      lines.push(`   Fix   : ${v.fix}`);
      if (idx < report.violations.length - 1) lines.push('');
    });
  }

  lines.push('');
  lines.push(
    `Pattern coverage: ${report.coverage.containersPatterned}/${report.coverage.containersTotal} containers carry a sub-pattern.`,
  );
  if (errors.length > 0) {
    lines.push('⛔ Fix all errors before calling d365fo_file(action="create") — they will block the write.');
  }
  return lines.join('\n');
}

export async function validateFormPatternTool(
  request: any,
  context?: { symbolIndex?: any },
): Promise<any> {
  const raw = request?.params?.arguments ?? request;
  const parsed = validateFormPatternArgsSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      isError: true,
      content: [{ type: 'text', text: `❌ Invalid parameters: ${parsed.error.message}` }],
    };
  }

  const { xml, formName, filePath } = parsed.data;

  let formXml = xml;
  let source = 'provided XML';

  try {
    if (!formXml && filePath) {
      formXml = await fs.readFile(filePath, 'utf-8');
      source = filePath;
    } else if (!formXml && formName) {
      const db = context?.symbolIndex?.getReadDb?.();
      // Resolve the caller's casing to the canonical AOT name first (#686).
      const canonicalForm = db ? (canonicalSymbolName(db, formName, ['form']) ?? formName) : formName;
      const row = db
        ?.prepare(`SELECT file_path FROM symbols WHERE type = 'form' AND name = ? LIMIT 1`)
        ?.get(canonicalForm) as { file_path?: string } | undefined;
      const indexedPath = row?.file_path;
      if (!indexedPath) {
        return {
          isError: true,
          content: [{
            type: 'text',
            text: `❌ Form "${formName}" not found in the symbol index. Pass filePath or xml directly.`,
          }],
        };
      }
      // The index stores some file_path values package-relative; read them
      // against the packages root, not the process cwd. See resolveIndexedFilePath.
      const resolved = resolveIndexedFilePath(indexedPath);
      // That path is not always the AOT source: a row whose cached object carried
      // no sourcePath points at the extracted-metadata JSON instead (see
      // isAotSourcePath). Handing that to the XML parser fails in a place with no
      // useful message — but the JSON holds the original XML in `raw`, so the
      // right move is to unwrap it, not to refuse. readXmlFile reads both shapes
      // and returns null only when neither yields XML.
      const indexedXml = await readXmlFile(resolved);
      if (indexedXml === null) {
        return {
          isError: true,
          content: [{
            type: 'text',
            text: `❌ Form "${formName}" is indexed at ${resolved}, but no form XML could be read there. ` +
              `Pass filePath or xml directly.`,
          }],
        };
      }
      formXml = indexedXml;
      source = `${formName} (${resolved})`;
    }
  } catch (error) {
    return {
      isError: true,
      content: [{
        type: 'text',
        text: `❌ Could not read form XML: ${error instanceof Error ? error.message : error}`,
      }],
    };
  }

  if (!formXml) {
    return {
      isError: true,
      content: [{ type: 'text', text: '❌ Provide one of: xml, formName, or filePath.' }],
    };
  }

  const report = await validateFormPatternXml(formXml);
  // Control DataMethods a full xppc build rejects (formDataMethodGate.ts) — the pipeline's verdict too.
  for (const f of await findFormDataMethodErrors(formXml, context?.symbolIndex)) {
    report.violations.push(dataMethodViolation(f));
  }
  return {
    isError: hasPatternErrors(report),
    content: [{ type: 'text', text: formatReport(report, source) }],
  };
}

/** FORM_PATTERN_ENFORCE defaults to enabled; set to 'false'/'0' to disable blocking. */
export function isFormPatternEnforceEnabled(): boolean {
  const v = (process.env.FORM_PATTERN_ENFORCE ?? 'true').toLowerCase();
  return v !== 'false' && v !== '0' && v !== 'off';
}

/** Result of the add-control pre-flight check */
export interface AddControlPatternVerdict {
  /** Sub-pattern declared on the parent container */
  parentPattern: string;
  allowed: boolean;
  allowedTypes: string[] | 'any';
}

/**
 * Pre-flight for d365fo_file(action="modify", operation="add-control"): when the target parent
 * container declares a sub-pattern, check the new control's type against the
 * children that sub-pattern allows. Returns null when the parent cannot be
 * found, declares no pattern, or the pattern is unknown — those cases never
 * block (the compiler / post-validation catches real issues).
 */
export async function checkAddControlAgainstParentPattern(
  baseFormXml: string,
  parentControlName: string,
  controlType: string,
): Promise<AddControlPatternVerdict | null> {
  let parsed: any;
  try {
    const parser = new Parser({ explicitArray: false, mergeAttrs: true, trim: true });
    parsed = await parser.parseStringPromise(baseFormXml);
  } catch {
    return null;
  }
  if (!parsed?.AxForm?.Design) return null;

  const design = walkFormDesign(parsed.AxForm.Design);
  const needle = parentControlName.toLowerCase();
  let parent: FormControlNode | undefined;
  const visit = (nodes: FormControlNode[]): void => {
    for (const n of nodes) {
      if (n.name.toLowerCase() === needle) { parent = n; return; }
      visit(n.children);
      if (parent) return;
    }
  };
  visit(design.controls);

  if (!parent?.pattern) return null;
  const sp = resolveSubPattern(parent.pattern);
  if (!sp) return null;

  const extra = sp.extraRootChildren ?? 'any';
  if (extra === 'any') {
    return { parentPattern: sp.xmlName, allowed: true, allowedTypes: 'any' };
  }

  const allowedTypes = new Set<string>(Array.isArray(extra) ? extra : []);
  for (const node of sp.root) node.controlTypes.forEach((t) => allowedTypes.add(t));
  const allowed = allowedTypes.has('*') || allowedTypes.has(controlType);
  return { parentPattern: sp.xmlName, allowed, allowedTypes: [...allowedTypes] };
}

/**
 * Pre-flight for add-control: the Tab / TabPage pairing against the BASE form. A Tab holds TabPage
 * controls only, and a TabPage goes into a Tab only; anything else is a structure the designer cannot
 * draw. Returns the refusal text, or null when the parent is not found (never guessed at) or the
 * pairing is fine.
 */
export async function checkAddControlTabPairing(
  baseFormXml: string,
  parentControlName: string,
  controlType: string,
): Promise<string | null> {
  let parsed: any;
  try {
    const parser = new Parser({ explicitArray: false, mergeAttrs: true, trim: true });
    parsed = await parser.parseStringPromise(baseFormXml);
  } catch {
    return null;
  }
  if (!parsed?.AxForm?.Design) return null;

  const needle = parentControlName.toLowerCase();
  let parent: FormControlNode | undefined;
  const visit = (nodes: FormControlNode[]): void => {
    for (const n of nodes) {
      if (parent) return;
      if (n.name.toLowerCase() === needle) { parent = n; return; }
      visit(n.children);
    }
  };
  visit(walkFormDesign(parsed.AxForm.Design).controls);
  if (!parent) return null;

  const wanted = controlType.trim().toLowerCase();
  const parentIsTab = (parent as FormControlNode).type === 'Tab';
  if (wanted === 'tabpage' && !parentIsTab) {
    return (
      `A TabPage goes into a Tab control, but "${parentControlName}" is a ${(parent as FormControlNode).type || 'control'}. ` +
      `Pass the name of the Tab control that holds the existing pages as parentControl.`
    );
  }
  if (parentIsTab && wanted !== 'tabpage') {
    return (
      `"${parentControlName}" is a Tab control, which holds only TabPage controls. Create a TabPage first ` +
      `(controlType="TabPage", parentControl="${parentControlName}"), then add the ${controlType} inside it.`
    );
  }
  return null;
}

/**
 * Pre-flight for add-control and rename-control: names a form extension is about to introduce that the
 * BASE form already uses. A control name is unique per form, so the build fails with a duplicate-name
 * error only after the write. Returns the refusal text, or null when no name clashes (or the base form
 * cannot be read — never guessed at). Names compare case-insensitively, as the AOT does.
 */
export async function checkNewControlNamesAgainstBase(
  baseFormXml: string,
  newNames: string[],
): Promise<string | null> {
  let parsed: any;
  try {
    const parser = new Parser({ explicitArray: false, mergeAttrs: true, trim: true });
    parsed = await parser.parseStringPromise(baseFormXml);
  } catch {
    return null;
  }
  if (!parsed?.AxForm?.Design) return null;

  const existing = new Set<string>();
  const visit = (nodes: FormControlNode[]): void => {
    for (const n of nodes) {
      existing.add(n.name.toLowerCase());
      visit(n.children);
    }
  };
  visit(walkFormDesign(parsed.AxForm.Design).controls);

  const clash = newNames.filter(n => existing.has(n.toLowerCase()));
  if (clash.length === 0) return null;
  return (
    `The base form already has a control named ${clash.map(n => `"${n}"`).join(', ')} — every control in a form ` +
    `needs a name of its own, and the build would fail with a duplicate-name error. Pick another name.`
  );
}

/** Result of the add-control DataGroup pre-flight */
export interface AddControlDataGroupVerdict {
  /** Field group the parent container renders (its <DataGroup> value) */
  dataGroup: string;
  /** Datasource the field group resolves against, when the parent declares one */
  dataSource?: string;
  /** Table of that datasource, when the form's own <DataSources> names it */
  table?: string;
  /** Control name the compiler generates for this field: <DataGroup>_<DataField> */
  generatedName: string;
  /** True when the requested controlName is exactly the generated one — a certain build error */
  exactNameCollision: boolean;
  /** Set when the <DataGroup> sits on an ANCESTOR of the parent, not on the parent itself: that ancestor's name */
  viaAncestor?: string;
}

/**
 * Pre-flight for add-control: find the <DataGroup> a BOUND control would be added
 * under, so the caller can refuse a field that group lists (write/dataGroupGate).
 *
 * Such a container is populated by the compiler from that table field group —
 * one control per member, named `<DataGroup>_<FieldName>`. Adding the field to
 * the field group (add-field-to-field-group on the table extension) AND an
 * explicit control for it produces "The duplicate name '…' was detected". The
 * duplicate is invisible on disk: only the explicit control is written to a
 * file, so inspecting the XML never reveals it.
 *
 * Returns null when the parent cannot be found, declares no DataGroup, or the
 * new control is unbound (a button or static text in such a group is fine).
 */
export async function checkAddControlAgainstDataGroup(
  baseFormXml: string,
  parentControlName: string,
  controlDataField: string | undefined,
  controlName: string | undefined,
  controlDataSource?: string,
): Promise<AddControlDataGroupVerdict | null> {
  if (!controlDataField) return null;

  const resolved = await resolveDataGroupForControl(baseFormXml, parentControlName);
  if (!resolved) return null;

  // A DataGroup resolves against a datasource. A new control bound to a DIFFERENT
  // datasource is not a member of that field group, so nothing generated collides.
  if (
    controlDataSource &&
    resolved.dataSource &&
    controlDataSource.toLowerCase() !== resolved.dataSource.toLowerCase()
  ) {
    return null;
  }

  const generatedName = `${resolved.dataGroup}_${controlDataField}`;
  return {
    dataGroup: resolved.dataGroup,
    dataSource: resolved.dataSource,
    table: await tableOfFormDataSource(baseFormXml, resolved.dataSource),
    generatedName,
    exactNameCollision: (controlName ?? '').toLowerCase() === generatedName.toLowerCase(),
    ...(resolved.viaAncestor ? { viaAncestor: resolved.viaAncestor } : {}),
  };
}

/** The table a data source of the form names in its own <DataSources>, or undefined. */
async function tableOfFormDataSource(baseFormXml: string, dataSource: string | undefined): Promise<string | undefined> {
  if (!dataSource) return undefined;
  try {
    const parsed: any = await new Parser({ explicitArray: false, mergeAttrs: true, trim: true }).parseStringPromise(baseFormXml);
    const declared = parsed?.AxForm?.DataSources?.AxFormDataSource;
    const table = (Array.isArray(declared) ? declared : [declared]).find(
      (d: any) => String(d?.Name ?? '').toLowerCase() === dataSource.toLowerCase(),
    )?.Table;
    return typeof table === 'string' && table ? table : undefined;
  } catch {
    return undefined;
  }
}

/** What {@link resolveDataGroupForControl} reports for a control that gets generated children. */
export interface ResolvedDataGroup {
  /** The field group rendered into the control */
  dataGroup: string;
  /** Effective datasource (the control's own, else the nearest ancestor's) */
  dataSource?: string;
  /** Set when an ANCESTOR carries the <DataGroup>, not the control itself: that ancestor's name */
  viaAncestor?: string;
}

/**
 * The single source of truth for "does the compiler generate children for this
 * control from a table field group?" — read from the control's own <DataGroup>
 * element (or an ancestor's) in the base form XML, and from nothing else.
 *
 * A control's NAME proves nothing: forms routinely name a group after a field
 * group of the table (Delivery, General, Identification) without binding it, and
 * bind a differently named group to one. add-control's guard and the
 * add-field-to-field-group render probe both read the same tree with the same
 * effective-datasource rule (this function and {@link listDataGroupRenderers}),
 * so the two checks cannot contradict each other.
 *
 * Returns null when the form is unparseable, the control is not in it, or neither
 * it nor any ancestor carries <DataGroup>.
 */
export async function resolveDataGroupForControl(
  baseFormXml: string,
  controlName: string,
): Promise<ResolvedDataGroup | null> {
  let parsed: any;
  try {
    const parser = new Parser({ explicitArray: false, mergeAttrs: true, trim: true });
    parsed = await parser.parseStringPromise(baseFormXml);
  } catch {
    return null;
  }
  if (!parsed?.AxForm?.Design) return null;

  const design = walkFormDesign(parsed.AxForm.Design);
  const needle = controlName.toLowerCase();

  let result: ResolvedDataGroup | null = null;
  let done = false;
  const visit = (
    nodes: FormControlNode[],
    inheritedSource: string | undefined,
    generating: { name: string; dataGroup: string; dataSource?: string } | undefined,
  ): void => {
    for (const n of nodes) {
      if (done) return;
      const ownGroup = n.properties?.DataGroup || undefined;
      const effectiveSource = n.properties?.DataSource || inheritedSource;
      const nextGenerating = ownGroup
        ? { name: n.name, dataGroup: ownGroup, dataSource: effectiveSource }
        : generating;
      if (n.name.toLowerCase() === needle) {
        done = true;
        if (ownGroup) {
          result = { dataGroup: ownGroup, dataSource: effectiveSource };
        } else if (generating) {
          result = { dataGroup: generating.dataGroup, dataSource: generating.dataSource, viaAncestor: generating.name };
        }
        return;
      }
      visit(n.children, effectiveSource, nextGenerating);
    }
  };
  visit(design.controls, design.properties?.DataSource || undefined, undefined);
  return result;
}

/** A control that renders a table field group through its <DataGroup> property */
export interface DataGroupRenderer {
  /** Name of the container control carrying <DataGroup> */
  controlName: string;
  /** Its <DataSource>, when it declares one */
  dataSource?: string;
  /** Control the compiler generates for a member field: <DataGroup>_<FieldName> */
  generatedNameFor: (fieldName: string) => string;
  /** The field group it renders, as spelled in the form XML */
  dataGroup: string;
}

/**
 * Every container in a form that renders a table field group via <DataGroup>.
 *
 * {@link findDataGroupRenderers} answers "is THIS group on the form"; this one
 * answers "which groups are", which is what a caller needs when the answer to
 * the first is no — a field group nothing renders puts the field on no form, and
 * naming the groups that ARE rendered turns that dead end into one call.
 *
 * Returns [] when the XML is unparseable or no container carries a <DataGroup>.
 */
export async function listDataGroupRenderers(baseFormXml: string): Promise<DataGroupRenderer[]> {
  let parsed: any;
  try {
    const parser = new Parser({ explicitArray: false, mergeAttrs: true, trim: true });
    parsed = await parser.parseStringPromise(baseFormXml);
  } catch {
    return [];
  }
  if (!parsed?.AxForm?.Design) return [];

  const found: DataGroupRenderer[] = [];
  const visit = (nodes: FormControlNode[], inheritedSource: string | undefined): void => {
    for (const n of nodes) {
      const dataGroup = n.properties?.DataGroup;
      // Same rule as resolveDataGroupForControl: the datasource a <DataGroup>
      // resolves against is the control's own, else the nearest ancestor's.
      const effectiveSource = n.properties?.DataSource || inheritedSource;
      if (dataGroup) {
        found.push({
          controlName: n.name,
          dataSource: effectiveSource,
          generatedNameFor: (fieldName: string) => `${dataGroup}_${fieldName}`,
          dataGroup,
        });
      }
      visit(n.children, effectiveSource);
    }
  };
  const design = walkFormDesign(parsed.AxForm.Design);
  visit(design.controls, design.properties?.DataSource || undefined);

  return found;
}

/**
 * The reverse of {@link checkAddControlAgainstDataGroup}: given a field group,
 * find the controls that already render it via <DataGroup>.
 *
 * Same fact, asked one step earlier. The add-control guard can only fire once a
 * form extension exists and a control is being added to it — by then the agent
 * has spent a create it will have to undo. Asked at add-field-to-field-group
 * time, the answer ("this group is already on the form; the control appears by
 * itself") arrives before any of that is written.
 *
 * Returns [] when the XML is unparseable or no container renders the group.
 */
export async function findDataGroupRenderers(
  baseFormXml: string,
  fieldGroupName: string,
): Promise<DataGroupRenderer[]> {
  const needle = fieldGroupName.toLowerCase();
  return (await listDataGroupRenderers(baseFormXml))
    .filter(r => r.dataGroup.toLowerCase() === needle);
}

/**
 * Gate a form write on pattern errors. Returns an MCP error result when the
 * XML has error-severity pattern violations and enforcement is enabled;
 * returns null (optionally with warnings text) when the write may proceed.
 */
export async function gateOnFormPatternErrors(
  xmlContent: string,
  operationDescription: string,
): Promise<{ blocked: { isError: true; content: Array<{ type: 'text'; text: string }> } | null; warningsText: string | null }> {
  const report = await validateFormPatternXml(xmlContent);
  const errors = report.violations.filter((v) => v.severity === 'error');
  const warnings = report.violations.filter((v) => v.severity === 'warning');

  const warningsText = warnings.length > 0
    ? `⚠️ Form pattern recommendations (${warnings.length}):\n` +
      warnings.map((v) => `   🟡 [${v.rule}] ${v.path}: ${v.excerpt}`).join('\n')
    : null;

  if (errors.length === 0 || !isFormPatternEnforceEnabled()) {
    if (errors.length > 0) {
      const downgraded =
        `⚠️ FORM_PATTERN_ENFORCE is disabled — ${errors.length} pattern error(s) NOT blocking:\n` +
        errors.map((v) => `   🔴 [${v.rule}] ${v.path}: ${v.excerpt}`).join('\n');
      return { blocked: null, warningsText: warningsText ? `${downgraded}\n${warningsText}` : downgraded };
    }
    return { blocked: null, warningsText };
  }

  return {
    blocked: {
      isError: true,
      content: [{
        type: 'text',
        text:
          `⛔ ${operationDescription} blocked — the form XML violates its declared pattern ` +
          `(${report.pattern ?? 'unknown'}${report.patternVersion ? ` v${report.patternVersion}` : ''}).\n\n` +
          formatReport(report, 'form XML') +
          `\n\nFix the structure (or set FORM_PATTERN_ENFORCE=false to bypass) and retry. ` +
          `Use object_patterns(domain="form", action="validate") to iterate quickly.`,
      }],
    },
    warningsText,
  };
}

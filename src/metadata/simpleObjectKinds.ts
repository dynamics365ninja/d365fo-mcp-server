/**
 * AOT object kinds the index holds as one row each: name, label and a short signature.
 *
 * Tiles, KPIs, resources, form parts, composite data entities and the workflow kinds
 * (category, type, approval, task, automated task, provider) were not extracted by the full build
 * at all, so `search` could not find a shipped one, and an incremental index stored them
 * under a type derived from the folder ("workflowtemplate") with no label. One table
 * here drives the extractor (scripts/extract-metadata.ts), the full-build indexer
 * (XppSymbolIndex.indexMetadataDirectory) and the one-file indexer
 * (update_symbol_index), so the three cannot drift apart.
 *
 * The XML is read with a small depth-aware scan rather than a DOM: only direct children
 * of the root are wanted (a workflow approval's outcomes carry their own <Name>), and
 * these files are small. A menu's row has the size of its tree; get_object_info reads the tree.
 */

export interface SimpleObjectKind {
  /** AOT folder, PascalCase. */
  folder: string;
  /** Symbol type stored in the index. */
  type: string;
  /** Folder of the extracted JSON under the model's output directory. */
  outDir: string;
  /** Root children (or, with deep=true, elements at any depth) that make up the signature. */
  signature: Array<{ element: string; label: string; deep?: boolean }>;
  /** Tags counted at any depth, after the elements: a menu's submenus and items. */
  counts?: Array<{ tag: RegExp; label: string }>;
}

/** Which workflow types a provider is for is read from its XML (workflowProviders.ts). */
const PROVIDER_SIGNATURE = [{ element: 'AssociationType', label: 'association' }, { element: 'ProviderClass', label: 'class' }];

export const SIMPLE_OBJECT_KINDS: readonly SimpleObjectKind[] = [
  { folder: 'AxTile', type: 'tile', outDir: 'tiles', signature: [{ element: 'MenuItemName', label: 'menu item' }, { element: 'Type', label: 'type' }] },
  { folder: 'AxKPI', type: 'kpi', outDir: 'kpis', signature: [{ element: 'Measurement', label: 'measurement' }, { element: 'MeasureGroup', label: 'measure group', deep: true }, { element: 'Measure', label: 'measure', deep: true }] },
  { folder: 'AxResource', type: 'resource', outDir: 'resources', signature: [{ element: 'FileName', label: 'file' }] },
  { folder: 'AxFormPart', type: 'form-part', outDir: 'form-parts', signature: [{ element: 'Form', label: 'form' }] },
  { folder: 'AxCompositeDataEntityView', type: 'composite-entity', outDir: 'composite-entities', signature: [{ element: 'DataEntity', label: 'entities', deep: true }, { element: 'PublicEntityName', label: 'public name' }] },
  { folder: 'AxWorkflowCategory', type: 'workflow-category', outDir: 'workflow-categories', signature: [{ element: 'Module', label: 'module' }] },
  { folder: 'AxWorkflowTemplate', type: 'workflow-type', outDir: 'workflow-types', signature: [{ element: 'Category', label: 'category' }, { element: 'Document', label: 'document' }] },
  { folder: 'AxWorkflowApproval', type: 'workflow-approval', outDir: 'workflow-approvals', signature: [{ element: 'Document', label: 'document' }] },
  { folder: 'AxWorkflowTask', type: 'workflow-task', outDir: 'workflow-tasks', signature: [{ element: 'Document', label: 'document' }] },
  { folder: 'AxWorkflowAutomatedTask', type: 'workflow-automated-task', outDir: 'workflow-automated-tasks', signature: [{ element: 'Document', label: 'document' }] },
  { folder: 'AxWorkflowParticipantAssignmentProvider', type: 'workflow-participant-provider', outDir: 'workflow-participant-providers', signature: PROVIDER_SIGNATURE },
  { folder: 'AxWorkflowHierarchyAssignmentProvider', type: 'workflow-hierarchy-provider', outDir: 'workflow-hierarchy-providers', signature: PROVIDER_SIGNATURE },
  { folder: 'AxWorkflowQueueAssignmentProvider', type: 'workflow-queue-provider', outDir: 'workflow-queue-providers', signature: PROVIDER_SIGNATURE },
  { folder: 'AxWorkflowDueDateCalculationProvider', type: 'workflow-due-date-provider', outDir: 'workflow-due-date-providers', signature: PROVIDER_SIGNATURE },
  { folder: 'AxPartCue', type: 'cue', outDir: 'cues', signature: [{ element: 'MenuItemName', label: 'menu item' }] },
  { folder: 'AxPartCueGroup', type: 'cue-group', outDir: 'cue-groups', signature: [{ element: 'Cue', label: 'cues', deep: true }] },
  { folder: 'AxAggregateDimension', type: 'aggregate-dimension', outDir: 'aggregate-dimensions', signature: [{ element: 'Table', label: 'table' }] },
  { folder: 'AxAggregateMeasurement', type: 'aggregate-measurement', outDir: 'aggregate-measurements', signature: [{ element: 'Table', label: 'tables', deep: true }] },
  { folder: 'AxAggregateDataEntity', type: 'aggregate-data-entity', outDir: 'aggregate-data-entities', signature: [{ element: 'Measurement', label: 'measurement', deep: true }, { element: 'PublicEntityName', label: 'public name' }] },
  { folder: 'AxSkill', type: 'skill', outDir: 'skills', signature: [{ element: 'Instructions', label: 'instructions' }, { element: 'FeatureClass', label: 'feature' }] },
  { folder: 'AxMenu', type: 'menu', outDir: 'menus', signature: [], counts: [{ tag: /\bi:type="AxMenuElementSubMenu"/g, label: 'submenus' }, { tag: /\bi:type="AxMenuElement(?!SubMenu")\w+"/g, label: 'items' }] },
];

/** The kind of an AOT folder, case-insensitive. */
export function simpleKindForFolder(folder: string): SimpleObjectKind | undefined {
  const key = folder.toLowerCase();
  return SIMPLE_OBJECT_KINDS.find(k => k.folder.toLowerCase() === key);
}

/** The kind of a symbol type. */
export function simpleKindForType(type: string): SimpleObjectKind | undefined {
  return SIMPLE_OBJECT_KINDS.find(k => k.type === type);
}

export interface SimpleObjectData {
  name: string;
  label?: string;
  signature?: string;
}

const decode = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Code, comments and processing instructions, found in one pass: a mark of one inside another is only text. */
const NOT_METADATA = /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/;

/**
 * Name, label and signature of one object file. Null when the root element is not the
 * kind's own (a file in the wrong folder).
 */
export function parseSimpleObjectXml(xml: string, kind: SimpleObjectKind): SimpleObjectData | null {
  // Code is never metadata: a composite entity's class declaration must not be scanned.
  const text = xml.split(NOT_METADATA).join('');
  const tagRe = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>/g;
  let depth = 0;
  let root = '';
  const direct = new Map<string, string>();
  const deep = new Map<string, string[]>();
  let open: { name: string; depth: number; start: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(text)) !== null) {
    const [, closing, name, , selfClosing] = m;
    if (closing) {
      depth--;
      if (open && open.name === name && open.depth === depth) {
        const value = decode(text.slice(open.start, m.index)).trim();
        if (value && !value.includes('<')) {
          if (depth === 1 && !direct.has(name)) direct.set(name, value);
          deep.set(name, [...(deep.get(name) ?? []), value]);
        }
      }
      open = null;
      continue;
    }
    if (depth === 0) root = name;
    if (selfClosing) continue;
    open = { name, depth, start: m.index + m[0].length };
    depth++;
  }
  if (root.toLowerCase() !== kind.folder.toLowerCase()) return null;
  const name = direct.get('Name');
  if (!name) return null;
  const parts: string[] = [];
  for (const s of kind.signature) {
    const values = s.deep ? [...new Set(deep.get(s.element) ?? [])] : (direct.has(s.element) ? [direct.get(s.element)!] : []);
    if (values.length) parts.push(`${s.label}: ${values.slice(0, 6).join(', ')}${values.length > 6 ? ', …' : ''}`);
  }
  for (const c of kind.counts ?? []) {
    const n = text.match(c.tag)?.length ?? 0;
    if (n) parts.push(`${c.label}: ${n}`);
  }
  // A form part has a Caption where the others have a Label.
  const label = direct.get('Label') ?? direct.get('Caption');
  return { name, ...(label ? { label } : {}), ...(parts.length ? { signature: parts.join('; ') } : {}) };
}

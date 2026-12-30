/**
 * The get_object_info reader for workflow objects, and what it adds for providers: the
 * participant, hierarchy and queue providers a workflow step can be assigned with, and the
 * due date providers.
 *
 * The link to a workflow type is stored on the provider only: it lists the types it is
 * for, or is available for all of them. A workflow type's own XML says nothing about it,
 * so the reader goes through the providers (a few dozen small files) to answer.
 */
import fs from 'fs/promises';
import path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { readXmlFile, resolveIndexedObject, storedCopyFor } from '../../utils/indexedXmlLookup.js';
import { findAotFilesInAllPackages } from '../../utils/objectFileLookup.js';
import {
  indexDb,
  makeAxObjectInfoTool,
  WORKFLOW_PROVIDER_KINDS,
  type AxKind,
  type FoundAxXml,
} from './aotObjectInfo.js';
import { childText, parseAxXml, type AxXmlNode } from './aotXmlSummary.js';

interface WorkflowProvider {
  name: string;
  /** The X++ class that does the work. */
  providerClass?: string;
  association: string;
  forAllTypes: boolean;
  /** The workflow types it names; what counts when `forAllTypes` is false. */
  workflowTypes: string[];
}

interface ProvidersOfKind {
  providers: WorkflowProvider[];
  /** Providers whose XML could not be read here. */
  unreadable: string[];
  /** Whether the index has providers of this kind; an index built by an older version has none. */
  inIndex: boolean;
}

/** Company, Global or Other. A file leaves the platform's default, Company, out. */
const associationOf = (root: AxXmlNode) => childText(root, 'AssociationType') || 'Company';

function parseProvider(name: string, xml: string): WorkflowProvider | null {
  const root = parseAxXml(xml);
  if (!root) return null;
  const references = root.children.find(c => c.tag === 'WorkflowTemplates')?.children ?? [];
  return {
    name,
    providerClass: childText(root, 'ProviderClass'),
    association: associationOf(root),
    // The platform's default is Yes, and a file leaves a default value out.
    forAllTypes: childText(root, 'AvailableForAllWorkflowTemplates')?.toLowerCase() !== 'no',
    workflowTypes: references.map(r => childText(r, 'Name')).filter((n): n is string => !!n),
  };
}

function indexedNames(db: any, kind: AxKind): string[] {
  if (!db) return [];
  try {
    const rows = db
      .prepare(
        `SELECT DISTINCT name FROM symbols WHERE type IN (${kind.symbolTypes.map(() => '?').join(',')}) AND parent_name IS NULL`,
      )
      .all(...kind.symbolTypes) as Array<{ name: string }>;
    return rows.map(r => r.name);
  } catch {
    return []; // the index cannot be read
  }
}

/**
 * Every provider of a kind: the files in the package folders, then those only the index
 * has. Both, because an index built before providers were extracted holds none, or only
 * the ones re-indexed since, and a hosted server has the files of some models only.
 */
async function providersOfKind(db: any, kind: AxKind): Promise<ProvidersOfKind> {
  const providers = new Map<string, WorkflowProvider>();
  const isXml = (file: string) => file.toLowerCase().endsWith('.xml');
  const files = await findAotFilesInAllPackages(kind.folder, isXml).catch(() => [] as string[]);
  for (const file of files) {
    const name = path.basename(file, '.xml');
    // One provider can be reached under two package roots.
    if (providers.has(name.toLowerCase())) continue;
    const xml = await fs.readFile(file, 'utf-8').catch(() => null);
    const provider = xml === null ? null : parseProvider(name, xml);
    if (provider) providers.set(name.toLowerCase(), provider);
  }
  const indexed = indexedNames(db, kind);
  const unreadable = new Map<string, string>();
  // A file that could not be read above is tried again through the index.
  for (const name of [...files.map(f => path.basename(f, '.xml')), ...indexed]) {
    if (providers.has(name.toLowerCase())) continue;
    const ref = await resolveIndexedObject(db, name, kind.symbolTypes);
    if (ref?.sourceFileMissing) continue; // the row outlived its file: no provider
    const xml = ref && ((ref.localPath && (await readXmlFile(ref.localPath))) || storedCopyFor(db, ref)?.xml);
    const provider = xml ? parseProvider(name, xml) : null;
    if (provider) providers.set(name.toLowerCase(), provider);
    else unreadable.set(name.toLowerCase(), name);
  }
  return {
    providers: [...providers.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unreadable: [...unreadable.values()],
    inIndex: indexed.length > 0,
  };
}

const nameList = (providers: WorkflowProvider[]) =>
  providers
    .map(p => {
      const otherClass = p.providerClass && p.providerClass.toLowerCase() !== p.name.toLowerCase();
      return `\`${p.name}\`${otherClass ? ` (class \`${p.providerClass}\`)` : ''}`;
    })
    .join(', ');

/**
 * Whether a provider for all types is offered for a workflow type of this association
 * type: the platform's own rule (SysDictWorkflowProvider.getProviders). It does not apply
 * to a provider that names its types.
 */
const fitsAssociation = (provider: WorkflowProvider, association: string) =>
  ['global', association.toLowerCase()].includes(provider.association.toLowerCase());

/** One line: the providers of a kind that a workflow type can use, and why others are left out. */
function kindLine(label: string, found: ProvidersOfKind, typeName: string, association: string): string {
  const { providers, unreadable } = found;
  const wanted = typeName.toLowerCase();
  const naming = providers.filter(p => !p.forAllTypes && p.workflowTypes.some(t => t.toLowerCase() === wanted));
  const forAll = providers.filter(p => p.forAllTypes);
  const offeredForAll = forAll.filter(p => fitsAssociation(p, association));
  const notOffered = forAll.filter(p => !fitsAssociation(p, association));
  const parts: string[] = [];
  if (naming.length) parts.push(`names this type: ${nameList(naming)}`);
  if (offeredForAll.length) parts.push(`for all types: ${nameList(offeredForAll)}`);
  // The platform ships providers of every kind, so finding none at all is no answer.
  if (!parts.length && !unreadable.length) {
    parts.push(providers.length ? 'none' : 'not known (no provider of this kind in the index or the package folders)');
  }
  for (const p of notOffered) {
    parts.push(
      `not offered: \`${p.name}\` (only for types with AssociationType ${p.association}, this one is ${association})`,
    );
  }
  if (unreadable.length) {
    parts.push(`not checked, the XML could not be read: ${unreadable.map(n => `\`${n}\``).join(', ')}`);
  }
  return `- ${label}: ${parts.join('; ')}`;
}

/** The section of a workflow type: the providers it can use, per kind. */
async function providersForType(workflowType: FoundAxXml, context: XppServerContext): Promise<string> {
  const db = indexDb(context);
  const root = parseAxXml(workflowType.xml);
  const association = root ? associationOf(root) : 'Company';
  const found = await Promise.all(WORKFLOW_PROVIDER_KINDS.map(kind => providersOfKind(db, kind)));
  const lines = WORKFLOW_PROVIDER_KINDS.map((kind, i) =>
    kindLine(kind.label, found[i], workflowType.name, association),
  );
  const count = found.reduce((sum, k) => sum + k.providers.length, 0);
  const source = found.some(k => k.inIndex) ? 'the package folders and the index' : 'the package folders';
  return `## Providers for this workflow type\n${lines.join('\n')}\n\nFrom the ${count} provider(s) in ${source}.`;
}

/** Which workflow types a provider is for, including what its XML leaves out as a default. */
function availability(found: FoundAxXml): string {
  const provider = parseProvider(found.name, found.xml);
  if (!provider) return '';
  if (!provider.forAllTypes) {
    return provider.workflowTypes.length
      ? 'Available only for the workflow types under WorkflowTemplates.'
      : 'Available for no workflow type: AvailableForAllWorkflowTemplates is No and it names none.';
  }
  const scope = provider.association.toLowerCase() === 'global' ? '' : ` with AssociationType ${provider.association}`;
  const root = parseAxXml(found.xml);
  const defaults = [
    ['AvailableForAllWorkflowTemplates', 'Yes'],
    ['AssociationType', 'Company'],
  ].filter(([tag]) => !root || !childText(root, tag));
  const note = defaults.length
    ? ` Not set in the file, so the default: ${defaults.map(d => d.join(' ')).join(', ')}.`
    : '';
  return `Available for all workflow types${scope}.${note}`;
}

export const workflowInfoTool = makeAxObjectInfoTool('workflow', async (found, context) => {
  if (found.kind.folder === 'AxWorkflowTemplate') return providersForType(found, context);
  return WORKFLOW_PROVIDER_KINDS.some(kind => kind === found.kind) ? availability(found) : '';
});

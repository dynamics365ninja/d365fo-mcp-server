/**
 * Elements of a written AOT XML file that the platform's metadata reader skips.
 *
 * The reader is a DataContractSerializer: it reads the members of an element in a
 * fixed order and skips, without an error, one that comes after a member it has
 * already passed. A privilege grant written `Read, Update, Create, Delete` loads
 * with Read and Update only, and a table property placed after `ReplacementKey` is
 * not there for Visual Studio, the build or the runtime. The file looks right, the
 * build is clean, and the loss shows up in the running application.
 *
 * So after a raw-XML write the bridge reads the file and serializes it again, and
 * every leaf element of the written file that is missing from that round trip is a
 * candidate. A candidate is not yet a loss: the serializer leaves out a property
 * whose value is the default, so `<IsObsolete>No</IsObsolete>` disappears on every
 * round trip, in any position. Each candidate is therefore read once more, alone
 * inside its ancestors (where nothing can precede it), and reported only when that
 * second round trip keeps it: then its value is not the default, and the full read
 * lost something the file says.
 *
 * Advisory: never throws, never blocks, and says nothing when no bridge is running.
 */

import * as fs from 'fs/promises';
import { createXmlTokenScanner } from '../../utils/xmlScan.js';
import { bridgeRoundTripXml } from '../../bridge/index.js';
import type { BridgeClient, BridgeRoundTripDocument } from '../../bridge/index.js';

/** Distinct probes per write. A document that loses more than this is broken enough to say so with these. */
const MAX_PROBES = 200;
/** Drops listed in the reply; the rest are counted. */
const MAX_LISTED = 10;

export interface XmlLeafEntry {
  /** Ancestors and leaf by position among same-named siblings. Stable across the round trip. */
  path: string;
  /** For the reply: list items named by their `<Name>`, the root left out. */
  display: string;
  /** Element names only, for finding the leaf in a probe's answer. */
  shape: string;
  /** Raw text between the tags. */
  value: string;
  /** The leaf alone inside its ancestors' start tags, as written. */
  probe: string;
}

interface Frame {
  name: string;
  startTag: string;
  /** Offset of the start tag in the document. */
  at: number;
  index: number;
  key?: string;
  /** The element's own `<Name>` child as written, and where it starts. */
  nameLeaf?: { raw: string; at: number };
  parent: Frame | null;
  childCounts: Map<string, number>;
}

const pathOf = (chain: readonly Frame[]): string => chain.map(f => `${f.name}#${f.index}`).join('/');

function displayOf(chain: readonly Frame[]): string {
  return chain
    .slice(1)
    .map(f => (f.key ? `${f.name}[${f.key}]` : f.index > 0 ? `${f.name}[${f.index + 1}]` : f.name))
    .join('/');
}

/** Every leaf element with text, with what the comparison and the probe need. */
export function xmlLeafEntries(xml: string): XmlLeafEntry[] {
  const leaves: { chain: Frame[]; value: string }[] = [];
  const stack: Frame[] = [];
  let open: { frame: Frame; contentAt: number } | null = null;
  const scanner = createXmlTokenScanner();
  let token: RegExpExecArray | null;
  while ((token = scanner.exec(xml)) !== null) {
    const closing = token[1];
    const starting = token[2];
    if (closing) {
      const frame = stack.pop();
      if (frame && open && open.frame === frame && frame.name === closing) {
        const value = xml.slice(open.contentAt, token.index);
        leaves.push({ chain: [...stack, frame], value });
        // A list item is named by its <Name>, wherever in the item that element sits.
        if (closing === 'Name' && frame.parent && frame.parent.key === undefined) {
          frame.parent.key = value.trim();
          frame.parent.nameLeaf = { raw: xml.slice(frame.at, token.index + token[0].length), at: frame.at };
        }
      }
      open = null;
      continue;
    }
    if (!starting) continue;
    const parent = stack[stack.length - 1] ?? null;
    const index = parent ? parent.childCounts.get(starting) ?? 0 : 0;
    if (parent) parent.childCounts.set(starting, index + 1);
    if (token[4] === '/') {
      open = null;
      continue;
    }
    const frame: Frame = { name: starting, startTag: token[0], at: token.index, index, parent, childCounts: new Map() };
    stack.push(frame);
    open = { frame, contentAt: token.index + token[0].length };
  }

  return leaves.map(({ chain, value }) => ({
    path: pathOf(chain),
    display: displayOf(chain),
    shape: chain.map(f => f.name).join('/'),
    value,
    probe: probeOf(chain, value),
  }));
}

/**
 * The leaf alone inside its ancestors. A list item below the root keeps its own
 * `<Name>`, on the same side of the chain as in the written file: keyed collections
 * (form controls, for one) refuse two unnamed items, and the side keeps the probe
 * from putting Name after a member that is read before it.
 */
function probeOf(chain: readonly Frame[], value: string): string {
  const leaf = chain[chain.length - 1];
  let inner = `${leaf.startTag}${value}</${leaf.name}>`;
  for (let i = chain.length - 2; i >= 0; i--) {
    const frame = chain[i];
    const child = chain[i + 1];
    const name = i > 0 && frame.nameLeaf && frame.nameLeaf.at !== child.at ? frame.nameLeaf : undefined;
    const body = !name ? inner : name.at < child.at ? name.raw + inner : inner + name.raw;
    inner = `${frame.startTag}${body}</${frame.name}>`;
  }
  return `<?xml version="1.0" encoding="utf-8"?>\n${inner}`;
}

/** Leaves of the written document with text that the round-tripped document does not have. */
export function roundTripCandidates(written: string, reread: string): XmlLeafEntry[] {
  const kept = new Set(xmlLeafEntries(reread).map(e => e.path));
  return xmlLeafEntries(written).filter(e => e.value.trim() !== '' && !kept.has(e.path));
}

/** True when a probe's round trip still has its leaf, so the value is not the serializer's default. */
export function probeKeepsLeaf(candidate: XmlLeafEntry, reread: string): boolean {
  return xmlLeafEntries(reread).some(e => e.shape === candidate.shape);
}

type RoundTrip = (documents: string[]) => Promise<BridgeRoundTripDocument[] | null>;

const xmlOf = (doc: BridgeRoundTripDocument | undefined): string | null =>
  doc?.ok && typeof doc.xml === 'string' ? doc.xml : null;

/**
 * The leaf elements of `written` that a read through the metamodel loses. Empty when
 * nothing is lost, or when the round trip is not available or fails.
 */
export async function findDroppedElements(written: string, roundTrip: RoundTrip): Promise<XmlLeafEntry[]> {
  const reread = xmlOf((await roundTrip([written]))?.[0]);
  if (reread === null) return [];
  const candidates = roundTripCandidates(written, reread);
  if (candidates.length === 0) return [];
  // Defaults repeat (every query range says <Enabled>Yes</Enabled>): one probe each.
  const distinct = [...new Set(candidates.map(c => c.probe))].slice(0, MAX_PROBES);
  const answers = await roundTrip(distinct);
  if (!answers) return [];
  const kept = new Map(distinct.map((probe, i) => [probe, xmlOf(answers[i])]));
  return candidates.filter(c => {
    const answer = kept.get(c.probe);
    return typeof answer === 'string' && probeKeepsLeaf(c, answer);
  });
}

function shortValue(value: string): string {
  const v = value.trim();
  if (v.startsWith('<![CDATA[')) return '(source)';
  return v.length > 60 ? `${v.slice(0, 57)}...` : v;
}

/** The warning block for the write's reply. Empty when nothing was dropped. */
export function renderDroppedElements(drops: readonly XmlLeafEntry[]): string {
  if (drops.length === 0) return '';
  const listed = drops.slice(0, MAX_LISTED).map(d => `  ⚠️ ${d.display} = ${shortValue(d.value)}`);
  if (drops.length > MAX_LISTED) listed.push(`  ...and ${drops.length - MAX_LISTED} more`);
  const grant = drops.some(d => /(^|\/)Grant\//.test(d.display))
    ? ' Grant children are read in this order: Correct, Create, Delete, Invoke, Read, Update.'
    : '';
  return (
    `\n\n⚠️ Round-trip: the platform's metadata reader skips ${drops.length} element(s) of this file, ` +
    `so Visual Studio, the build and the runtime do not see them:\n` +
    listed.join('\n') +
    `\nThe reader takes the child elements of each element in a fixed order and skips one placed after ` +
    `a sibling that comes later in that order.${grant} Move each listed element to where Visual Studio ` +
    `writes it and write the file again. The file was written as given.`
  );
}

/**
 * The round-trip warning for a file just written from raw XML. Empty when there is
 * nothing to report, no bridge, or any failure: the write has already succeeded.
 */
export async function roundTripNote(bridge: BridgeClient | undefined, filePath: string): Promise<string> {
  if (!bridge?.isReady || !bridge.metadataAvailable) return '';
  try {
    const written = await fs.readFile(filePath, 'utf-8');
    if (typeof written !== 'string' || !written.trim()) return '';
    return renderDroppedElements(await findDroppedElements(written, docs => bridgeRoundTripXml(bridge, docs)));
  } catch {
    return '';
  }
}

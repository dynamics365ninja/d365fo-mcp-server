/**
 * Elements of a raw-XML write that the platform's metadata reader skips.
 *
 * The reader takes the child elements of each element in a fixed order and skips,
 * without an error, one placed after a later sibling. The fixtures are two such
 * documents (a privilege grant written Read, Update, Create, Delete, and a table
 * with properties after ReplacementKey) together with the bridge's REAL answers for
 * them and for every probe the check derives (bridgeRoundTrips.json). Each document
 * also holds a default written out of order (IsObsolete=No, SaveDataPerCompany=Yes):
 * the serializer leaves defaults out of every round trip, so they must not be
 * reported.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURES = join(__dirname, '..', 'fixtures', 'roundTrip');
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8').replace(/\r\n/g, '\n');
const PRIVILEGE = fixture('privilegeGrantOutOfOrder.xml');
const TABLE = fixture('tablePropertiesAfterReplacementKey.xml');
const ANSWERS = new Map<string, unknown>(
  (JSON.parse(fixture('bridgeRoundTrips.json')).roundTrips as { input: string; output: unknown }[])
    .map(r => [r.input.replace(/\r\n/g, '\n'), r.output]),
);

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));
vi.mock('fs/promises', async (orig) => {
  const actual = await orig<typeof import('fs/promises')>();
  return {
    ...actual,
    readFile: vi.fn(async (p: string, enc?: unknown) => (files.has(p) ? files.get(p)! : actual.readFile(p, enc as any))),
  };
});

import {
  xmlLeafEntries,
  roundTripCandidates,
  findDroppedElements,
  renderDroppedElements,
  roundTripNote,
} from '../../src/tools/write/roundTripDrops';

/** The bridge, answering from the recorded round trips. */
const recordedRoundTrip = vi.fn(async (docs: string[]) => docs.map(d => ANSWERS.get(d.replace(/\r\n/g, '\n')) as any));

beforeEach(() => {
  recordedRoundTrip.mockClear();
  files.clear();
});

describe('xmlLeafEntries', () => {
  it('names list items by their <Name> wherever it sits, and keys the path by position', () => {
    const xml =
      '<AxSecurityPrivilege xmlns:i="x"><DirectAccessPermissions><AxSecurityDataEntityReference>' +
      '<Grant><Read>Allow</Read></Grant><Name>CustTable</Name></AxSecurityDataEntityReference>' +
      '</DirectAccessPermissions></AxSecurityPrivilege>';
    const read = xmlLeafEntries(xml).find(e => e.shape.endsWith('/Read'))!;
    expect(read.display).toBe('DirectAccessPermissions/AxSecurityDataEntityReference[CustTable]/Grant/Read');
    expect(read.path).toBe('AxSecurityPrivilege#0/DirectAccessPermissions#0/AxSecurityDataEntityReference#0/Grant#0/Read#0');
  });

  it('builds a probe that holds the leaf alone inside its ancestors, attributes and item Name kept', () => {
    const edt = xmlLeafEntries(TABLE).find(e => e.shape.endsWith('/ExtendedDataType'))!;
    expect(edt.probe).toBe(
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Fields>' +
      '<AxTableField xmlns="" i:type="AxTableFieldString"><Name>ContosoId</Name><ExtendedDataType>Name</ExtendedDataType>' +
      '</AxTableField></Fields></AxTable>',
    );
  });

  it('keeps a list item Name on the side of the chain it was written on', () => {
    // Grant is read BEFORE Name in a data entity reference: a probe with Name first would lose it.
    const xml =
      '<AxSecurityPrivilege xmlns:i="x"><DirectAccessPermissions><AxSecurityDataEntityReference>' +
      '<Grant><Create>Allow</Create></Grant><Name>CustTable</Name></AxSecurityDataEntityReference>' +
      '</DirectAccessPermissions></AxSecurityPrivilege>';
    const create = xmlLeafEntries(xml).find(e => e.shape.endsWith('/Create'))!;
    expect(create.probe).toContain('<Grant><Create>Allow</Create></Grant><Name>CustTable</Name>');
    // Two form controls without a Name collide in the keyed collection: a probe never sends one unnamed.
    const name = xmlLeafEntries(xml).find(e => e.shape.endsWith('/Name'))!;
    expect(name.probe.match(/<Name>/g)).toHaveLength(1);
  });

  it('keeps X++ in CDATA as one leaf, without reading markup out of it', () => {
    const entries = xmlLeafEntries(TABLE);
    expect(entries.filter(e => e.shape === 'AxTable/SourceCode/Declaration')).toHaveLength(1);
    expect(entries.some(e => e.shape.includes('common'))).toBe(false);
  });
});

describe('roundTripCandidates', () => {
  it('lists every written leaf the round trip lost, defaults included', () => {
    const reread = (ANSWERS.get(PRIVILEGE) as { xml: string }).xml;
    expect(roundTripCandidates(PRIVILEGE, reread).map(c => c.display)).toEqual([
      'EntryPoints/AxSecurityEntryPointReference[CustTable]/Grant/Create',
      'EntryPoints/AxSecurityEntryPointReference[CustTable]/Grant/Delete',
      'IsObsolete',
    ]);
  });

  it('finds nothing when the document is read back whole', () => {
    expect(roundTripCandidates(PRIVILEGE, PRIVILEGE)).toEqual([]);
  });
});

describe('findDroppedElements', () => {
  it('reports grant flags written after Read and Update, not the default IsObsolete=No', async () => {
    const drops = await findDroppedElements(PRIVILEGE, recordedRoundTrip);
    expect(drops.map(d => `${d.display}=${d.value}`)).toEqual([
      'EntryPoints/AxSecurityEntryPointReference[CustTable]/Grant/Create=Allow',
      'EntryPoints/AxSecurityEntryPointReference[CustTable]/Grant/Delete=Allow',
    ]);
  });

  it('reports table properties after ReplacementKey and a field EDT after Mandatory, not SaveDataPerCompany=Yes', async () => {
    const drops = await findDroppedElements(TABLE, recordedRoundTrip);
    expect(drops.map(d => `${d.display}=${d.value.trim()}`)).toEqual([
      'OperationalDomain=Company',
      'SubscriberAccessLevel/Read=Allow',
      'TableGroup=Main',
      'Fields/AxTableField[ContosoId]/ExtendedDataType=Name',
    ]);
  });

  it('probes each distinct candidate once, in one call', async () => {
    await findDroppedElements(TABLE, recordedRoundTrip);
    expect(recordedRoundTrip).toHaveBeenCalledTimes(2);
    expect(recordedRoundTrip.mock.calls[1][0]).toHaveLength(5);
  });

  it('says nothing when the bridge has no answer or could not read the document', async () => {
    expect(await findDroppedElements(TABLE, async () => null)).toEqual([]);
    expect(await findDroppedElements(TABLE, async () => [{ ok: false, error: 'boom' }])).toEqual([]);
  });

  it('does not report a candidate whose probe failed', async () => {
    const roundTrip = async (docs: string[]) =>
      docs.length === 1 && docs[0] === TABLE ? [ANSWERS.get(TABLE) as any] : docs.map(() => ({ ok: false, error: 'x' }));
    expect(await findDroppedElements(TABLE, roundTrip)).toEqual([]);
  });
});

describe('renderDroppedElements', () => {
  it('lists the drops, names the grant order and says the file was written as given', async () => {
    const text = renderDroppedElements(await findDroppedElements(PRIVILEGE, recordedRoundTrip));
    expect(text).toContain("the platform's metadata reader skips 2 element(s)");
    expect(text).toContain('⚠️ EntryPoints/AxSecurityEntryPointReference[CustTable]/Grant/Create = Allow');
    expect(text).toContain('Correct, Create, Delete, Invoke, Read, Update');
    expect(text).toContain('The file was written as given.');
  });

  it('is empty when nothing was dropped, and caps the list', () => {
    expect(renderDroppedElements([])).toBe('');
    const many = Array.from({ length: 12 }, (_, i) => ({ path: `${i}`, display: `P${i}`, shape: 'x', value: 'v', probe: '' }));
    expect(renderDroppedElements(many)).toContain('...and 2 more');
  });
});

describe('roundTripNote', () => {
  const PATH = 'K:\\Pkg\\ContosoExt\\ContosoExt\\AxTable\\ContosoTable.xml';
  const bridge = (roundTripXml: (docs: string[]) => Promise<unknown>) =>
    ({ isReady: true, metadataAvailable: true, roundTripXml }) as any;

  it('reads the written file and warns through the bridge', async () => {
    files.set(PATH, TABLE);
    const note = await roundTripNote(bridge(async docs => ({ results: await recordedRoundTrip(docs) })), PATH);
    expect(note).toContain('skips 4 element(s)');
    expect(note).toContain('OperationalDomain = Company');
  });

  it('is silent without a bridge, with an older bridge that lacks the method, and when the bridge throws', async () => {
    files.set(PATH, TABLE);
    expect(await roundTripNote(undefined, PATH)).toBe('');
    expect(await roundTripNote({ isReady: false, metadataAvailable: true } as any, PATH)).toBe('');
    expect(await roundTripNote(bridge(async () => { throw new Error('Unknown method: roundTripXml'); }), PATH)).toBe('');
  });
});

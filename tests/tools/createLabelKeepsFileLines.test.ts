/**
 * labels(action="create"|"update") keeps every line of the .label.txt it rewrites.
 *
 * The writer parsed the file into a map of label → text and comment and printed the
 * map back. Every line that was no label was lost on the next write: blank lines,
 * `#` lines, comment lines above the first label. A comment of several lines came
 * back as one line, and a comment's leading spaces were trimmed. So adding one label
 * produced a diff of the whole file. Golden file: the diff is the one added line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createLabelTool } from '../../src/tools/write/createLabel';
import type { XppServerContext } from '../../src/types/context';

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: () => ({
    ensureLoaded: async () => {},
    getProjectPath: async () => null,
    getDevEnvironmentType: async () => 'traditional',
    getWriteAnchorModel: () => 'ContosoExt',
    getToolProjectSwitch: () => null,
  }),
}));

const BOM = '\uFEFF';

/** A hand-kept label file: header lines, a blank line between groups, a two-line comment. */
const GOLDEN = [
  '# Contoso rental labels',
  ' ;Owner: rental team',
  '',
  'ContosoAgreement=Rental agreement',
  ' ;Header of the agreement form',
  ' ;  shown in the caption, keep it short',
  'ContosoAgreementLine=Agreement line',
  '',
  '# Equipment',
  'ContosoEquipment=Equipment',
  ' ;  indented comment',
  'ContosoReturn=Return equipment',
];

describe('create_label keeps the lines of the label file it rewrites', () => {
  let root: string;
  let txt: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'label-keep-lines-'));
    const labelDir = path.join(root, 'ContosoPkg', 'ContosoExt', 'AxLabelFile');
    await fs.mkdir(path.join(labelDir, 'LabelResources', 'en-US'), { recursive: true });
    txt = path.join(labelDir, 'LabelResources', 'en-US', 'ContosoExt.en-US.label.txt');
    await fs.writeFile(txt, BOM + GOLDEN.join('\r\n') + '\r\n');
    await fs.writeFile(path.join(labelDir, 'ContosoExt_en-US.xml'), '<AxLabelFile />');
  });

  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  /** Writes one en-US label. The comment is empty unless given (null: not stated), so a new label is one line. */
  async function write(labelId: string, text: string, extra: Record<string, unknown> = {}, comment: string | null = '') {
    const result = await createLabelTool({
      method: 'tools/call',
      params: { name: 'create_label', arguments: {
        labelId, labelFileId: 'ContosoExt', model: 'ContosoExt', packageName: 'ContosoPkg', packagePath: root,
        addToProject: false, translations: [comment === null ? { language: 'en-US', text } : { language: 'en-US', text, comment }], ...extra,
      } },
    }, { symbolIndex: { bulkAddLabels: vi.fn() } } as unknown as XppServerContext);
    expect(result.isError).toBeFalsy();
    const written = await fs.readFile(txt, 'utf8');
    expect(written.startsWith(BOM)).toBe(true);
    expect(written.slice(1).endsWith('\r\n')).toBe(true);
    return written.slice(1).replace(/\r\n$/, '').split('\r\n');
  }

  it('adding a label in sorted order adds exactly that line', async () => {
    const lines = await write('ContosoDeposit', 'Deposit');
    // Right after ContosoAgreementLine: the blank line and "# Equipment" stay with ContosoEquipment.
    expect(lines).toEqual([...GOLDEN.slice(0, 7), 'ContosoDeposit=Deposit', ...GOLDEN.slice(7)]);
    expect(lines.length).toBe(GOLDEN.length + 1);
  });

  it('a label with a comment adds exactly its two lines', async () => {
    const lines = await write('ContosoDeposit', 'Deposit', {}, 'Paid up front');
    expect(lines).toEqual([...GOLDEN.slice(0, 7), 'ContosoDeposit=Deposit', ' ;Paid up front', ...GOLDEN.slice(7)]);
  });

  it('appending (sortLabels=false) adds exactly the last line', async () => {
    const lines = await write('ContosoDeposit', 'Deposit', { sortLabels: false });
    expect(lines).toEqual([...GOLDEN, 'ContosoDeposit=Deposit']);
  });

  it('updating a label\'s text changes exactly its line', async () => {
    const lines = await write('ContosoEquipment', 'Rental equipment', { overwriteExisting: true }, null);
    expect(lines).toEqual(GOLDEN.map(l => (l === 'ContosoEquipment=Equipment' ? 'ContosoEquipment=Rental equipment' : l)));
  });

  it('reports a label already in the file without writing it', async () => {
    const before = await fs.readFile(txt, 'utf8');
    const result = await createLabelTool({
      method: 'tools/call',
      params: { name: 'create_label', arguments: {
        labelId: 'ContosoReturn', labelFileId: 'ContosoExt', model: 'ContosoExt', packageName: 'ContosoPkg',
        packagePath: root, addToProject: false, translations: [{ language: 'en-US', text: 'Return' }],
      } },
    }, { symbolIndex: { bulkAddLabels: vi.fn() } } as unknown as XppServerContext);
    expect(result.isError).toBeFalsy();
    expect(await fs.readFile(txt, 'utf8')).toBe(before);
  });

  it('does not read a # line as a label', async () => {
    await fs.writeFile(txt, BOM + ['#ContosoNote=not a label', 'ContosoA=A'].join('\r\n') + '\r\n');
    const lines = await write('ContosoNote', 'Note');
    expect(lines).toEqual(['#ContosoNote=not a label', 'ContosoA=A', 'ContosoNote=Note']);
  });
});

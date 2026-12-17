/**
 * An enum reader reports the number the metadata stores, whatever UseEnumValue says.
 *
 * Both were wrong: the bridge answered with the position in the list for every UseEnumValue=No
 * enum (AtlIntercompanyOrderType: PurchaseOrder 1, SalesOrder 2, stored and deployed 2 and 1),
 * and the XML path called every extensible enum closed, because files store `true`, not `Yes`.
 */

import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { methodBody, readStripped, READ_SERVICE_CS } from '../bridge/csharpSource';
import { tryBridgeEnum } from '../../src/bridge/bridgeAdapter';
import { getEnumInfoTool } from '../../src/tools/readers/enumInfo';

type Member = { name: string; value?: number };

const bridgeReply = async (isExtensible: boolean, values: Member[]) => {
  const bridge = {
    isReady: true, metadataAvailable: true,
    readEnum: vi.fn(async (name: string) => ({ name, isExtensible, values: values.map(v => ({ value: 0, ...v })) })),
  };
  return (await tryBridgeEnum(bridge as any, 'ContosoRentStatus'))!.content[0].text;
};

/** The XML path: no bridge, the enum only in the index, its file on disk. */
const xmlReply = async (props: { use?: string; extensible?: string }, values: Member[]) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enum-stored-'));
  try {
    const file = path.join(dir, 'ContosoRentStatus.xml');
    fs.writeFileSync(file,
      `<?xml version="1.0" encoding="utf-8"?><AxEnum><Name>ContosoRentStatus</Name>` +
      (props.use ? `<UseEnumValue>${props.use}</UseEnumValue>` : '') + '<EnumValues>' +
      values.map(v => `<AxEnumValue><Name>${v.name}</Name>${v.value === undefined ? '' : `<Value>${v.value}</Value>`}</AxEnumValue>`).join('') +
      `</EnumValues>${props.extensible ? `<IsExtensible>${props.extensible}</IsExtensible>` : ''}</AxEnum>`);
    const row = { name: 'ContosoRentStatus', type: 'enum', model: 'ContosoExt', file_path: file };
    const db = { prepare: () => ({ all: () => [row], get: () => row }) };
    const r = await getEnumInfoTool(
      { method: 'tools/call', params: { name: 'get_enum_info', arguments: { enumName: 'ContosoRentStatus' } } },
      { symbolIndex: { getReadDb: () => db } } as any,
    );
    return r.content[0].text as string;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

const NON_POSITIONAL: Member[] = [{ name: 'None' }, { name: 'Returned', value: 2 }, { name: 'Rented', value: 1 }];

describe('enum readers report the stored number', () => {
  it('ReadEnum takes v.Value and never the position', () => {
    const body = methodBody(readStripped(READ_SERVICE_CS), 'EnumInfoModel? ReadEnum(');
    expect(body).toMatch(/Value = v\.Value\b/);
    expect(body).not.toMatch(/UseEnumValue|\bidx\b/);
  });

  it('the XML path reads stored numbers and an IsExtensible of `true`', async () => {
    const text = await xmlReply({ use: 'No', extensible: 'true' }, NON_POSITIONAL);
    expect(text).toContain('**Extensible:** Yes');
    expect(text).toContain('**Use Enum Value:** No');
    expect(text).toMatch(/\| None \| 0 /);
    expect(text).toMatch(/\| Returned \| 2 /);
    expect(text).toMatch(/\| Rented \| 1 /);
    expect(text).not.toContain('store the same number');
  });

  it('an absent UseEnumValue is the metamodel default, Yes; an absent IsExtensible is No', async () => {
    const text = await xmlReply({}, NON_POSITIONAL);
    expect(text).toContain('**Use Enum Value:** Yes');
    expect(text).toContain('**Extensible:** No');
  });
});

describe('members that store the same number', () => {
  const UNNUMBERED: Member[] = [{ name: 'None' }, { name: 'Open' }, { name: 'Closed', value: 2 }];

  it.each([
    ['bridge', () => bridgeReply(true, UNNUMBERED)],
    ['XML', () => xmlReply({ use: 'No', extensible: 'true' }, UNNUMBERED)],
  ])('%s: named, and not claimed as run-time values of an extensible enum', async (_, reply) => {
    const text = await reply();
    expect(text).toContain('store the same number (0: None, Open)');
    expect(text).toContain('runtime values are not known');
  });

  it('a closed enum is told how to repair them', async () => {
    const text = await bridgeReply(false, UNNUMBERED);
    expect(text).toContain('A full build refuses that unless UseEnumValue=No');
    expect(text).toContain('modify-enum-value (enumValueInt)');
  });

  it('distinct numbers get no note', async () => {
    expect(await bridgeReply(true, NON_POSITIONAL)).not.toContain('same number');
  });

  it('a long list is cut with the count of the rest', async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `M${i}` }));
    expect(await bridgeReply(true, many)).toContain('M5, +3 more');
  });
});

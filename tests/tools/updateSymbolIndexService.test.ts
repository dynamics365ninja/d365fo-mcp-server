/**
 * update_symbol_index on AxService / AxServiceGroup files: the incremental path fills the
 * service tables the way the full build does, so get_service_info reads the backing class,
 * operations and group of an object created in this session. It used to write a bare symbol,
 * and the reader reported no class, no operations and no group.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { indexOneFile } from '../../src/tools/sdlc/updateSymbolIndex';
import { getServiceInfoTool } from '../../src/tools/readers/serviceInfo';

const serviceXml = (ops: string[]) => `<?xml version="1.0" encoding="utf-8"?>
<AxService xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoDemoService</Name>
\t<Class>ContosoDemoServiceClass</Class>
\t<ExternalName>ContosoDemo</ExternalName>
\t<ServiceOperations>
${ops.map(o => `\t\t<AxServiceOperation>\n\t\t\t<Name>${o}</Name>\n\t\t\t<Method>${o}</Method>\n\t\t</AxServiceOperation>`).join('\n')}
\t</ServiceOperations>
</AxService>`;

const groupXml = `<?xml version="1.0" encoding="utf-8"?>
<AxServiceGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoDemoGroup</Name>
\t<AutoDeploy>Yes</AutoDeploy>
\t<Services>
\t\t<AxServiceGroupService>
\t\t\t<Name>ContosoDemoService</Name>
\t\t\t<Service>ContosoDemoService</Service>
\t\t</AxServiceGroupService>
\t</Services>
</AxServiceGroup>`;

let index: XppSymbolIndex;
let root: string;
let svcFile: string;
let grpFile: string;

beforeEach(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'incremental-service-'));
  const base = path.join(root, 'PackagesLocalDirectory', 'ContosoPkg', 'ContosoExt');
  fs.mkdirSync(path.join(base, 'AxService'), { recursive: true });
  fs.mkdirSync(path.join(base, 'AxServiceGroup'), { recursive: true });
  svcFile = path.join(base, 'AxService', 'ContosoDemoService.xml');
  grpFile = path.join(base, 'AxServiceGroup', 'ContosoDemoGroup.xml');
});
afterEach(() => {
  index.close();
  fs.rmSync(root, { recursive: true, force: true });
});

const ctx = () => ({ symbolIndex: index } as any);
const rows = (sql: string) => index.db.prepare(sql).all() as any[];
const read = async () =>
  (await getServiceInfoTool({ params: { name: 'get_service_info', arguments: { serviceName: 'ContosoDemoService' } } } as any, ctx()))
    .content[0].text as string;

describe('indexOneFile — a service and its group', () => {
  it('fills class, external name, operations and group for get_service_info', async () => {
    fs.writeFileSync(svcFile, serviceXml(['getA', 'getB']));
    fs.writeFileSync(grpFile, groupXml);
    expect((await indexOneFile(svcFile, ctx())).isError).toBe(false);
    expect((await indexOneFile(grpFile, ctx())).isError).toBe(false);

    const text = await read();
    expect(text).toContain('`ContosoDemoServiceClass`');
    expect(text).toContain('ContosoDemo');
    expect(text).toContain('`getA`');
    expect(text).toContain('`getB`');
    expect(text).toContain('/api/services/ContosoDemoGroup/ContosoDemoService/getA');
  });

  it('replaces operations on an edit and drops service rows on delete', async () => {
    fs.writeFileSync(svcFile, serviceXml(['getA', 'getB']));
    await indexOneFile(svcFile, ctx());
    fs.writeFileSync(svcFile, serviceXml(['getA']));
    await indexOneFile(svcFile, ctx());
    expect(rows('SELECT operation_name FROM service_operations').map(r => r.operation_name)).toEqual(['getA']);

    fs.writeFileSync(grpFile, groupXml);
    await indexOneFile(grpFile, ctx());
    await indexOneFile(grpFile, ctx());
    expect(rows('SELECT * FROM service_group_members')).toHaveLength(1);

    fs.rmSync(svcFile);
    await indexOneFile(svcFile, ctx());
    fs.rmSync(grpFile);
    await indexOneFile(grpFile, ctx());
    expect(rows('SELECT * FROM service_operations')).toHaveLength(0);
    expect(rows('SELECT * FROM service_group_members')).toHaveLength(0);
  });
});

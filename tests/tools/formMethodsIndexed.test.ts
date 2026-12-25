/**
 * Form code is indexed: the form's own methods and those of its data sources, data
 * source fields and controls.
 *
 * indexForms added only the `form` row. parseFormFile already read the form-level
 * methods with their source, but nothing stored them, and the data source, field and
 * control methods were not even parsed. A where-used without a cross-reference database
 * therefore never saw code inside a form, where much of the custom logic lives
 * (validateWrite on a data source, modified on a field, clicked on a button).
 */

import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XppMetadataParser } from '../../src/metadata/xmlParser.js';
import { DELETE_FORM_MEMBER_METHODS, DELETE_FORM_METHODS, XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { findReferencesTool } from '../../src/tools/analysis/findReferences.js';

const FORM = `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">
	<Name>ContosoRentalTable</Name>
	<SourceCode>
		<Methods xmlns="">
			<Method>
				<Name>init</Name>
				<Source><![CDATA[
    public void init()
    {
        super();
        ContosoRentalSetup::checkParameters();
    }
]]></Source>
			</Method>
		</Methods>
		<DataSources xmlns="">
			<DataSource>
				<Name>ContosoRentalTable</Name>
				<Methods>
					<Method>
						<Name>validateWrite</Name>
						<Source><![CDATA[
        public boolean validateWrite()
        {
            boolean ret = super();
            ret = ret && ContosoRentalValidator::validateRental(ContosoRentalTable);
            return ret;
        }
]]></Source>
					</Method>
				</Methods>
				<Fields>
					<Field>
						<DataField>RentalRate</DataField>
						<Methods>
							<Method>
								<Name>modified</Name>
								<Source><![CDATA[
            public void modified()
            {
                super();
                ContosoRentalTable.RentalAmount = ContosoRentalCalc::amount(ContosoRentalTable);
            }
]]></Source>
							</Method>
						</Methods>
					</Field>
				</Fields>
			</DataSource>
		</DataSources>
		<DataControls xmlns="">
			<Control>
				<Name>PostButton</Name>
				<Type>Button</Type>
				<Methods>
					<Method>
						<Name>clicked</Name>
						<Source><![CDATA[
        public void clicked()
        {
            super();
            ContosoRentalPost::construct().run();
        }
]]></Source>
					</Method>
				</Methods>
			</Control>
		</DataControls>
	</SourceCode>
	<DataSources>
		<AxFormDataSource xmlns="">
			<Name>ContosoRentalTable</Name>
			<Table>ContosoRentalTable</Table>
		</AxFormDataSource>
	</DataSources>
	<Design />
</AxForm>`;

const open: any[] = [];
afterEach(() => { for (const i of open.splice(0)) i.close?.(); });

async function parsedForm() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contoso-form-'));
  const file = path.join(dir, 'ContosoRentalTable.xml');
  fs.writeFileSync(file, FORM);
  const res = await new XppMetadataParser().parseFormFile(file, 'ContosoExt');
  fs.rmSync(dir, { recursive: true, force: true });
  expect(res.success).toBe(true);
  return { data: res.data, file };
}

describe('form methods', () => {
  it('the parser reads data source, data field and control methods', async () => {
    const { data } = await parsedForm();
    expect(data.methods.map((m: any) => m.name)).toEqual(['init']);
    expect(data.memberMethods.map((m: any) => `${m.kind}:${m.member}.${m.methodName}`)).toEqual([
      'datasource:ContosoRentalTable.validateWrite',
      'datafield:ContosoRentalTable.RentalRate.modified',
      'control:PostButton.clicked',
    ]);
  });

  it('the index stores them as form-method rows, replaced on re-index', async () => {
    const { data, file } = await parsedForm();
    const ix: any = new XppSymbolIndex(':memory:', ':memory:');
    open.push(ix);
    ix.writeFormSymbols(data, 'ContosoExt', file);
    ix.writeFormSymbols(data, 'ContosoExt', file);
    const rows = ix.db.prepare(
      "SELECT parent_name || '.' || name AS m FROM symbols WHERE type = 'form-method' ORDER BY m",
    ).all().map((r: any) => r.m);
    expect(rows).toEqual([
      'ContosoRentalTable.ContosoRentalTable.RentalRate.modified',
      'ContosoRentalTable.ContosoRentalTable.validateWrite',
      'ContosoRentalTable.PostButton.clicked',
      'ContosoRentalTable.init',
    ]);
    // A table of the same name keeps its own methods apart.
    expect(ix.db.prepare("SELECT COUNT(*) AS n FROM symbols WHERE type = 'method'").get().n).toBe(0);
  });

  it('find_references without xref finds a call inside a form method', async () => {
    const { data, file } = await parsedForm();
    const ix: any = new XppSymbolIndex(':memory:', ':memory:');
    open.push(ix);
    ix.writeFormSymbols(data, 'ContosoExt', file);
    ix.rebuildFTS();
    const res = await findReferencesTool(
      { params: { name: 'find_references', arguments: { targetName: 'ContosoRentalValidator', targetType: 'class' } } } as any,
      { symbolIndex: ix } as any,
    );
    expect(res.content[0].text).toContain('ContosoRentalTable');
    expect(res.content[0].text).not.toMatch(/Total References Found:\*\* 0/);
  });

  // The build runs both once per form. On (type) alone each walks the methods of every form
  // stored so far: the largest model took 13 minutes instead of 2.
  it.each([[DELETE_FORM_METHODS, 2], [DELETE_FORM_MEMBER_METHODS, 3]])('clears a form by its name: %s', (sql, params) => {
    const ix: any = new XppSymbolIndex(':memory:', ':memory:');
    open.push(ix);
    const plan = ix.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(params).fill('x')).map((r: any) => r.detail).join('\n');
    expect(plan).toMatch(/idx_type_parent \(type=\? AND parent_name/);
  });
});

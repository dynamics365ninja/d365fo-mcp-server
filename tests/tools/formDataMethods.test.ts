/**
 * A form control's DataMethod naming a display method that a table EXTENSION CLASS adds must be
 * written <ExtensionClass>.<method>. Bare, an incremental build passes and the pipeline's full
 * xppc build fails with "The data method '…' was not found on the data source '…' or its base
 * table/view" — which is how it reached a pipeline twice.
 *
 * Two layers: the rule over a fake lookup (formDataMethods.ts), then the real thing — a `:memory:`
 * index filled by the real indexOneFile from AOT XML on disk — through the writer gate, the two
 * validators and the build's scan of the package.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { applyDataMethodFixes, checkFormDataMethods, type DataMethodLookup } from '../../src/tools/xml/formDataMethods';
import { gateFormDataMethods, recheckWrittenForm } from '../../src/tools/write/formDataMethodGate';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { indexOneFile } from '../../src/tools/sdlc/updateSymbolIndex';
import { validateCodeTool } from '../../src/tools/analysis/validateCode';
import { validateFormPatternTool } from '../../src/tools/analysis/validateFormPattern';
import { scanFormPatternErrors } from '../../src/tools/sdlc/formPatternGuard';

const TABLE = 'ContosoRentTable';

/** A control in a form extension's envelope, the shape of the reported failure. */
const extensionControl = (name: string, dataMethod: string, dataSource = TABLE) => `
		<AxFormExtensionControl xmlns="">
			<Name>FormExtensionControlContoso${name}</Name>
			<FormControl xmlns=""
				i:type="AxFormStringControl">
				<Name>${name}</Name>
				<Type>String</Type>
				<FormControlExtension
					i:nil="true" />
				<DataMethod>${dataMethod}</DataMethod>
				<DataSource>${dataSource}</DataSource>
			</FormControl>
			<Parent>Overview</Parent>
		</AxFormExtensionControl>`;

const formExtension = (controls: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentForm.ContosoExt</Name>
	<ControlModifications />
	<Controls>${controls}
	</Controls>
	<DataSourceModifications />
	<DataSourceReferences />
	<DataSources />
	<Parts />
	<PropertyModifications />
</AxFormExtension>`;

// ── The rule, over a fake lookup ─────────────────────────────────────────────

const fake: DataMethodLookup = {
  dataSourceTable: async ds => (ds === TABLE ? TABLE : undefined),
  dataSourceDeclares: async (_ds, m) => m === 'contosoOnDataSource',
  tableDeclares: async (t, m) => (t === TABLE ? m === 'contosoTableName' : undefined),
  extensionClassesDeclaring: async (_t, m) =>
    m === 'contosoRentName' ? ['ContosoRentTable_Extension']
      : m === 'contosoShared' ? ['ContosoRentTableAlt_Extension', 'ContosoRentTableFee_Extension'] : [],
  classExtendsTable: async c => (c.startsWith('ContosoRentTable') ? true : c === 'ContosoCustTable_Extension' ? false : undefined),
  classDeclares: async (c, m) => c === 'ContosoRentTable_Extension' && m === 'contosoRentName',
};

const verdictOf = async (dataMethod: string) => {
  const findings = await checkFormDataMethods(formExtension(extensionControl('ContosoControl', dataMethod)), fake);
  return findings[0]?.verdict ?? 'ok';
};

describe('the DataMethod rule', () => {
  it('leaves a method the table declares bare', async () => {
    expect(await verdictOf('contosoTableName')).toBe('ok');
  });

  it('qualifies a method only a table extension class declares with that class', async () => {
    const xml = formExtension(extensionControl('ContosoRentName', 'contosoRentName'));
    const findings = await checkFormDataMethods(xml, fake);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ verdict: 'qualify', suggestion: 'ContosoRentTable_Extension.contosoRentName' });
    const fixed = applyDataMethodFixes(xml, findings);
    expect(fixed).toContain('<DataMethod>ContosoRentTable_Extension.contosoRentName</DataMethod>');
    // Nothing else of the file moves.
    expect(fixed.replace('ContosoRentTable_Extension.contosoRentName', 'contosoRentName')).toBe(xml);
  });

  it('refuses a method several extension classes declare, naming them', async () => {
    const findings = await checkFormDataMethods(formExtension(extensionControl('ContosoShared', 'contosoShared')), fake);
    expect(findings[0]).toMatchObject({ verdict: 'ambiguous', classes: ['ContosoRentTableAlt_Extension', 'ContosoRentTableFee_Extension'] });
    expect(applyDataMethodFixes('x', findings)).toBe('x');
  });

  it('reports a method declared nowhere', async () => {
    expect(await verdictOf('contosoNowhere')).toBe('missing');
  });

  it('accepts Class.method when the class extends the table and declares the method', async () => {
    expect(await verdictOf('ContosoRentTable_Extension.contosoRentName')).toBe('ok');
  });

  it('reports Class.method when the class extends another table, and offers the right one', async () => {
    const findings = await checkFormDataMethods(formExtension(extensionControl('ContosoRentName', 'ContosoCustTable_Extension.contosoRentName')), fake);
    expect(findings[0]).toMatchObject({ verdict: 'wrong-class', suggestion: 'ContosoRentTable_Extension.contosoRentName' });
  });

  it('reports Class.method when the class does not declare the method', async () => {
    expect(await verdictOf('ContosoRentTable_Extension.contosoOther')).toBe('missing');
  });

  it('accepts a method written on the form data source itself, and ignores static and unbound methods', async () => {
    expect(await verdictOf('contosoOnDataSource')).toBe('ok');
    expect(await verdictOf('ContosoRentTable::contosoStatic')).toBe('ok');
    const unbound = formExtension(extensionControl('ContosoFormLevel', 'contosoFormMethod', ''));
    expect(await checkFormDataMethods(unbound.replace('<DataSource></DataSource>', ''), fake)).toEqual([]);
  });

  it('leaves the kernel record methods (titleFields, parentTitleFields) bare', async () => {
    expect(await verdictOf('titleFields')).toBe('ok');
    expect(await verdictOf('parentTitleFields')).toBe('ok');
  });

  it('takes the data source a control inherits from its container', async () => {
    const xml = `<AxForm xmlns:i="x"><Name>ContosoRentForm</Name><Design><Controls>
      <AxFormControl xmlns="" i:type="AxFormGridControl"><Name>Grid</Name><DataSource>${TABLE}</DataSource><Controls>
        <AxFormControl xmlns="" i:type="AxFormStringControl"><Name>ContosoRentName</Name><DataMethod>contosoRentName</DataMethod></AxFormControl>
      </Controls></AxFormControl></Controls></Design></AxForm>`;
    const findings = await checkFormDataMethods(xml, fake);
    expect(findings[0]).toMatchObject({ control: 'ContosoRentName', dataSource: TABLE, verdict: 'qualify' });
  });

  it('gives no verdict for a table the index does not know', async () => {
    const findings = await checkFormDataMethods(formExtension(extensionControl('X', 'contosoRentName', 'ContosoUnknownDs')), fake);
    expect(findings).toEqual([]);
  });
});

// ── The real index, the writers' gate, the validators and the build scan ────

const classXml = (name: string, extensionOf: string, methods: string[]) => `<?xml version="1.0" encoding="utf-8"?>
<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>${name}</Name>
	<SourceCode>
		<Declaration><![CDATA[
[ExtensionOf(${extensionOf})]
final class ${name}
{
}
]]></Declaration>
		<Methods>${methods.map(m => `
			<Method>
				<Name>${m}</Name>
				<Source><![CDATA[
    public display Name ${m}()
    {
        return '';
    }

]]></Source>
			</Method>`).join('')}
		</Methods>
	</SourceCode>
</AxClass>`;

const TABLE_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>${TABLE}</Name>
	<SourceCode>
		<Declaration><![CDATA[
public class ${TABLE} extends common
{
}
]]></Declaration>
		<Methods>
			<Method>
				<Name>contosoTableName</Name>
				<Source><![CDATA[
    public display Name contosoTableName()
    {
        return '';
    }

]]></Source>
			</Method>
		</Methods>
	</SourceCode>
	<Fields>
		<AxTableField xmlns=""
			i:type="AxTableFieldString">
			<Name>RentId</Name>
		</AxTableField>
	</Fields>
</AxTable>`;

const BASE_FORM_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">
	<Name>ContosoRentForm</Name>
	<SourceCode>
		<Methods>
			<Method>
				<Name>contosoFormMethod</Name>
				<Source><![CDATA[edit Name contosoFormMethod(boolean _set, Name _value) { return _value; }]]></Source>
			</Method>
		</Methods>
		<DataSources xmlns="">
			<DataSource>
				<Name>${TABLE}</Name>
				<Methods>
					<Method>
						<Name>contosoFormDsName</Name>
						<Source><![CDATA[display Name contosoFormDsName(${TABLE} _record) { return ''; }]]></Source>
					</Method>
				</Methods>
			</DataSource>
		</DataSources>
	</SourceCode>
	<DataSources>
		<AxFormDataSource xmlns="">
			<Name>${TABLE}</Name>
			<Table>${TABLE}</Table>
			<Fields />
		</AxFormDataSource>
	</DataSources>
	<Design>
		<Controls>
			<AxFormControl xmlns=""
				i:type="AxFormGroupControl">
				<Name>Overview</Name>
				<DataSource>${TABLE}</DataSource>
			</AxFormControl>
		</Controls>
	</Design>
</AxForm>`;

let tmp: string;
let index: XppSymbolIndex;

const write = async (folder: string, name: string, xml: string) => {
  const dir = path.join(tmp, 'ContosoExt', 'ContosoExt', folder);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${name}.xml`);
  await fs.writeFile(file, xml, 'utf-8');
  return file;
};

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'form-datamethod-'));
  index = new XppSymbolIndex(':memory:', ':memory:');
  const ctx = { symbolIndex: index } as any;
  const files = [
    await write('AxTable', TABLE, TABLE_XML),
    await write('AxForm', 'ContosoRentForm', BASE_FORM_XML),
    await write('AxClass', 'ContosoRentTable_Extension', classXml('ContosoRentTable_Extension', `tableStr(${TABLE})`, ['contosoRentName'])),
    await write('AxClass', 'ContosoRentTableAlt_Extension', classXml('ContosoRentTableAlt_Extension', `tableStr(${TABLE})`, ['contosoShared'])),
    await write('AxClass', 'ContosoRentTableFee_Extension', classXml('ContosoRentTableFee_Extension', `tableStr(${TABLE})`, ['contosoShared'])),
    await write('AxClass', 'ContosoCustTable_Extension', classXml('ContosoCustTable_Extension', 'tableStr(CustTable)', ['contosoCustName'])),
    // A FORM extension of a form that shares the table's name: not an extension of the table.
    await write('AxClass', 'ContosoRentTableForm_Extension', classXml('ContosoRentTableForm_Extension', `formStr(${TABLE})`, ['contosoFormOnly'])),
    // An extension class of the base form: shipped forms bind its methods as Class.method.
    await write('AxClass', 'ContosoRentForm_Extension', classXml('ContosoRentForm_Extension', 'formStr(ContosoRentForm)', ['contosoFormExtName'])),
    // A data source extension of the base form: its display method is the data source's.
    await write('AxClass', 'ContosoRentFormDs_Extension', classXml('ContosoRentFormDs_Extension', `formDataSourceStr(ContosoRentForm, ${TABLE})`, ['contosoDsName'])),
  ];
  for (const f of files) {
    const r = await indexOneFile(f, ctx);
    expect(r.isError, r.text).toBe(false);
  }
});

afterAll(async () => {
  index.close();
  await fs.rm(tmp, { recursive: true, force: true });
});

const gate = (xml: string, before?: string) => gateFormDataMethods(xml, 'form-extension', 'ContosoRentForm.ContosoExt', index, before);

describe('the writers, against the real index', () => {
  it('rewrites a bare extension-class method to Class.method, on a data source of the BASE form, and says so', async () => {
    const r = await gate(formExtension(extensionControl('ContosoRentName', 'contosoRentName')));
    expect(r.blocking).toEqual([]);
    expect(r.xml).toContain('<DataMethod>ContosoRentTable_Extension.contosoRentName</DataMethod>');
    expect(r.note).toMatch(/table extension class ContosoRentTable_Extension/);
  });

  it('leaves a method of the table itself, or of a data source extension class, bare', async () => {
    const xml = formExtension(extensionControl('ContosoTableName', 'contosoTableName') + extensionControl('ContosoDsName', 'contosoDsName'));
    const r = await gate(xml);
    expect(r.findings).toEqual([]);
    expect(r.xml).toBe(xml);
  });

  // Shipped forms declare most display methods on the form data source, in <SourceCode><DataSources>:
  // read only from <AxFormDataSource>, all 17 on the SalesTable form were reported as missing.
  it('leaves a method the BASE form declares on its data source (in its source code) bare', async () => {
    const r = await gate(formExtension(extensionControl('ContosoFormDsName', 'contosoFormDsName')));
    expect(r.findings).toEqual([]);
  });

  // xppc resolves a DataMethod against the form's own methods even on a data-source-bound control
  // (ProjUtil's editPeriod), and shipped forms bind a form extension class's method as Class.method
  // (VendEditInvoicePSN_Extension.PSNVendorName): 245 errors on shipped forms before.
  it('leaves a form-level method bare, and accepts Class.method on an extension class of the form', async () => {
    const xml = formExtension(extensionControl('ContosoFormMethod', 'contosoFormMethod')
      + extensionControl('ContosoFormExt', 'ContosoRentForm_Extension.contosoFormExtName'));
    expect((await gate(xml)).findings).toEqual([]);
    const missing = await gate(formExtension(extensionControl('ContosoFormExt', 'ContosoRentForm_Extension.contosoNowhere')));
    expect(missing.blocking.map(f => f.verdict)).toEqual(['missing']);
  });

  it('accepts Class.method whatever the casing of the class name', async () => {
    expect((await gate(formExtension(extensionControl('ContosoOk', 'contosorenttable_extension.contosoRentName')))).findings).toEqual([]);
  });

  it('refuses a method two extension classes declare', async () => {
    const r = await gate(formExtension(extensionControl('ContosoShared', 'contosoShared')));
    expect(r.blocking.map(f => f.verdict)).toEqual(['ambiguous']);
  });

  it('refuses a method nothing declares — a formStr extension of a same-named form does not count', async () => {
    const r = await gate(formExtension(extensionControl('ContosoMissing', 'contosoNowhere') + extensionControl('ContosoFormOnly', 'contosoFormOnly')));
    expect(r.blocking.map(f => f.verdict)).toEqual(['missing', 'missing']);
  });

  it('passes Class.method on the right class, and refuses it on a class extending another table', async () => {
    expect((await gate(formExtension(extensionControl('ContosoOk', 'ContosoRentTable_Extension.contosoRentName')))).findings).toEqual([]);
    const wrong = await gate(formExtension(extensionControl('ContosoWrong', 'ContosoCustTable_Extension.contosoRentName')));
    expect(wrong.blocking[0]).toMatchObject({ verdict: 'wrong-class', suggestion: 'ContosoRentTable_Extension.contosoRentName' });
  });

  it('does not block on an error the file already had, but reports it', async () => {
    const before = formExtension(extensionControl('ContosoMissing', 'contosoNowhere'));
    const after = formExtension(extensionControl('ContosoMissing', 'contosoNowhere') + extensionControl('ContosoTableName', 'contosoTableName'));
    const r = await gate(after, before);
    expect(r.blocking).toEqual([]);
    expect(r.note).toMatch(/Already in the file before this change/);
  });

  it('after a modify: puts the file back on a new error, fixes a bare extension method in place', async () => {
    const before = formExtension('');
    const file = await write('AxFormExtension', 'ContosoRentForm.ContosoExt', formExtension(extensionControl('ContosoMissing', 'contosoNowhere')));
    const refused = await recheckWrittenForm(file, before, 'form-extension', 'ContosoRentForm.ContosoExt', index, 'modify-property');
    expect(refused.error).toMatch(/put back as it was/);
    expect(await fs.readFile(file, 'utf-8')).toBe(before);

    await fs.writeFile(file, formExtension(extensionControl('ContosoRentName', 'contosoRentName')), 'utf-8');
    const fixed = await recheckWrittenForm(file, before, 'form-extension', 'ContosoRentForm.ContosoExt', index, 'modify-property');
    expect(fixed.error).toBeUndefined();
    expect(await fs.readFile(file, 'utf-8')).toContain('<DataMethod>ContosoRentTable_Extension.contosoRentName</DataMethod>');
    await fs.rm(file);
  });
});

describe('the validators and the build, against the real index', () => {
  const bad = formExtension(extensionControl('ContosoRentName', 'contosoRentName'));

  it('validate_code(references, xml-form) reports a bare extension method as an ERROR with Class.method', async () => {
    const r: any = await validateCodeTool({ params: { name: 'validate_code', arguments: { mode: 'references', codeType: 'xml-form', code: bad } } } as any, { symbolIndex: index } as any);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Write 'ContosoRentTable_Extension.contosoRentName'");
  });

  it('object_patterns(validate) reports it as FDM001', async () => {
    const r: any = await validateFormPatternTool({ xml: bad }, { symbolIndex: index });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('FDM001');
  });

  it("the build's package scan finds it in a form extension already in the model", async () => {
    await write('AxFormExtension', 'ContosoRentForm.ContosoExt', bad);
    const r = await scanFormPatternErrors(path.join(tmp), 'ContosoExt', index);
    const hit = r.errors.find(e => e.rule === 'FDM001');
    expect(hit).toMatchObject({ folder: 'AxFormExtension', form: 'ContosoRentForm.ContosoExt' });
    expect(hit?.excerpt).toContain('ContosoRentTable_Extension.contosoRentName');
    // Without the index the scan stays what it was: patterns of AxForm only.
    expect((await scanFormPatternErrors(path.join(tmp), 'ContosoExt')).errors.some(e => e.rule === 'FDM001')).toBe(false);
  });
});

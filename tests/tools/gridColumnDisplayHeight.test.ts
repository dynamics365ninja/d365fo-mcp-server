/**
 * add-control into a grid: a String column on an EDT with DisplayHeight above 1 gets
 * DisplayHeight=1 and DisplayHeightMode=Fixed, so one column does not make every grid row tall.
 * VM-free: the form and the EDTs are temp files reached through a fake index.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fitAddedGridColumn, fieldDisplayHeight, isInsideGrid } from '../../src/utils/gridColumnDisplayHeight';

const FORM = (columnInGrid: boolean) => `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">
	<Name>ContosoList</Name>
	<Design>
		<Controls xmlns="">
			<AxFormControl xmlns="" i:type="AxFormGridControl">
				<Name>Grid</Name>
				<Type>Grid</Type>
				<FormControlExtension i:nil="true" />
				<Controls>
					<AxFormControl xmlns="" i:type="AxFormGroupControl">
						<Name>Overview</Name>
						<Type>Group</Type>
						<FormControlExtension i:nil="true" />
						<Controls>${columnInGrid ? `
							<AxFormControl xmlns="" i:type="AxFormStringControl">
								<Name>Overview_Note</Name>
								<Type>String</Type>
								<FormControlExtension i:nil="true" />
								<DataField>Note</DataField>
								<DataSource>ContosoHeader</DataSource>
							</AxFormControl>` : ''}
						</Controls>
					</AxFormControl>
				</Controls>
			</AxFormControl>
			<AxFormControl xmlns="" i:type="AxFormGroupControl">
				<Name>Details</Name>
				<Type>Group</Type>
				<FormControlExtension i:nil="true" />
				<Controls>
					<AxFormControl xmlns="" i:type="AxFormStringControl">
						<Name>Details_Note</Name>
						<Type>String</Type>
						<FormControlExtension i:nil="true" />
						<DataField>Note</DataField>
						<DataSource>ContosoHeader</DataSource>
					</AxFormControl>
				</Controls>
			</AxFormControl>
		</Controls>
	</Design>
</AxForm>`;

let dir: string;
let formFile: string;
let edtFiles: Record<string, string>;

const index = () => ({
  getReadDb: () => ({
    prepare: (sql: string) => ({
      get: (...params: unknown[]) => {
        if (sql.includes('signature')) return params[1] === 'Note' ? { signature: 'ContosoNote' } : undefined;
        if (sql.includes('FROM symbols WHERE type = ? AND name = ?')) {
          return edtFiles[String(params[1])] ? { file_path: edtFiles[String(params[1])] } : undefined;
        }
        return undefined;
      },
      all: () => [],
    }),
  }),
}) as any;

const spec = (parentControl: string, controlName: string) =>
  ({ controlName, parentControl, controlType: 'String', dataSource: 'ContosoHeader', dataField: 'Note', baseFormName: 'ContosoList' });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridheight-'));
  formFile = path.join(dir, 'ContosoList.xml');
  edtFiles = {
    ContosoNote: path.join(dir, 'ContosoNote.xml'),
    ContosoFreeText: path.join(dir, 'ContosoFreeText.xml'),
  };
  fs.writeFileSync(edtFiles.ContosoNote, '<AxEdt><Name>ContosoNote</Name><Extends>ContosoFreeText</Extends></AxEdt>');
  fs.writeFileSync(edtFiles.ContosoFreeText, '<AxEdt><Name>ContosoFreeText</Name><DisplayHeight>5</DisplayHeight></AxEdt>');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('fieldDisplayHeight', () => {
  it('takes the nearest EDT in the Extends chain that states a DisplayHeight', async () => {
    expect(await fieldDisplayHeight(index(), 'ContosoHeader', 'Note')).toBe(5);
    fs.writeFileSync(edtFiles.ContosoNote, '<AxEdt><Name>ContosoNote</Name><Extends>ContosoFreeText</Extends><DisplayHeight>1</DisplayHeight></AxEdt>');
    expect(await fieldDisplayHeight(index(), 'ContosoHeader', 'Note')).toBe(1);
  });

  it('is undefined for a field with no EDT or no stated height', async () => {
    expect(await fieldDisplayHeight(index(), 'ContosoHeader', 'Other')).toBeUndefined();
  });
});

describe('fitAddedGridColumn', () => {
  it('sets DisplayHeight=1 and DisplayHeightMode=Fixed on a column added inside a grid, and says so', async () => {
    fs.writeFileSync(formFile, FORM(true));
    const note = await fitAddedGridColumn(formFile, spec('Overview', 'Overview_Note'), index());
    expect(note).toContain('DisplayHeightMode=Fixed were set on Overview_Note');
    const xml = fs.readFileSync(formFile, 'utf-8');
    const column = xml.match(/<Name>Overview_Note<\/Name>[\s\S]*?<\/AxFormControl>/)![0];
    expect(column).toContain('<DisplayHeight>1</DisplayHeight>');
    expect(column).toContain('<DisplayHeightMode>Fixed</DisplayHeightMode>');
    // The same field outside the grid is untouched.
    expect(xml.match(/<DisplayHeight>/g)).toHaveLength(1);
  });

  it("follows the extension envelope's <Parent> from the control's group up to a grid", async () => {
    // <Name>, <FormControl>, <Parent>: the parent comes after the control it places.
    const envelope = (name: string, type: string, parent: string, extra = '') =>
      `\t\t<AxFormExtensionControl xmlns="">\n\t\t\t<Name>${name}Extension</Name>\n` +
      `\t\t\t<FormControl xmlns="" i:type="${type}">\n\t\t\t\t<Name>${name}</Name>\n\t\t\t\t<FormControlExtension i:nil="true" />\n${extra}` +
      `\t\t\t</FormControl>\n\t\t\t<Parent>${parent}</Parent>\n\t\t</AxFormExtensionControl>\n`;
    const xml = FORM(false).replace('\t</Design>',
      '\t</Design>\n\t<Controls>\n' +
      envelope('ContosoGrp', 'AxFormGroupControl', 'Grid') +
      envelope('ContosoNote', 'AxFormStringControl', 'ContosoGrp', '\t\t\t\t<DataField>Note</DataField>\n\t\t\t\t<DataSource>ContosoHeader</DataSource>\n') +
      '\t</Controls>');
    fs.writeFileSync(formFile, xml);
    const note = await fitAddedGridColumn(formFile, spec('ContosoGrp', 'ContosoNote'), index());
    expect(note).toContain('were set on ContosoNote');
    expect(fs.readFileSync(formFile, 'utf-8')).toContain('<DisplayHeightMode>Fixed</DisplayHeightMode>');
  });

  it('leaves a control outside any grid alone', async () => {
    fs.writeFileSync(formFile, FORM(true));
    expect(await fitAddedGridColumn(formFile, spec('Details', 'Details_Note'), index())).toBe('');
    expect(fs.readFileSync(formFile, 'utf-8')).not.toContain('<DisplayHeight>');
  });

  it('leaves a non-String control, and an EDT with DisplayHeight 1, alone', async () => {
    fs.writeFileSync(formFile, FORM(true));
    expect(await fitAddedGridColumn(formFile, { ...spec('Overview', 'Overview_Note'), controlType: 'Real' }, index())).toBe('');
    fs.writeFileSync(edtFiles.ContosoFreeText, '<AxEdt><Name>ContosoFreeText</Name><DisplayHeight>1</DisplayHeight></AxEdt>');
    expect(await fitAddedGridColumn(formFile, spec('Overview', 'Overview_Note'), index())).toBe('');
  });

  it('isInsideGrid sees a grid, its group and a column in it, but not a control beside it', () => {
    const xml = FORM(true);
    expect(isInsideGrid(xml, 'Grid')).toBe(true);
    expect(isInsideGrid(xml, 'Overview')).toBe(true);
    expect(isInsideGrid(xml, 'Overview_Note')).toBe(true);
    expect(isInsideGrid(xml, 'Details_Note')).toBe(false);
  });
});

/**
 * remove-method / add-method on the methods of a form's data sources and controls ("LineDs.init"):
 * the bridge only reads the form class, so the XML writer removes them and updates one that exists.
 */
import { describe, it, expect } from 'vitest';
import { removeFormOwnerMethod, replaceFormOwnerMethod } from '../../src/utils/formOwnerMethodXml';
import { parseNodes } from '../../src/utils/xmlNodeTree';

const method = (name: string, body: string, indent: string) =>
  `${indent}<Method>\n${indent}\t<Name>${name}</Name>\n${indent}\t<Source><![CDATA[\n${body}\n\n]]></Source>\n${indent}</Method>`;

const FORM = (lineMethods: string[], okMethods: string[] = []) => `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">
\t<Name>ContosoParentChild</Name>
\t<SourceCode>
\t\t<Methods xmlns="">
\t\t\t<Method>
\t\t\t\t<Name>classDeclaration</Name>
\t\t\t\t<Source><![CDATA[
public class ContosoParentChild extends FormRun
{
}

]]></Source>
\t\t\t</Method>
\t\t</Methods>
\t\t<DataSources xmlns="">
\t\t\t<DataSource>
\t\t\t\t<Name>ContosoHeader</Name>
\t\t\t\t<Methods />
\t\t\t</DataSource>
\t\t\t<DataSource>
\t\t\t\t<Name>ContosoLine</Name>
\t\t\t\t<Methods>
${lineMethods.join('\n')}
\t\t\t\t</Methods>
\t\t\t</DataSource>
\t\t</DataSources>
\t\t<DataControls xmlns="">
${okMethods.length ? `\t\t\t<Control>
\t\t\t\t<Name>OkButton</Name>
\t\t\t\t<Type>CommandButton</Type>
\t\t\t\t<Methods>
${okMethods.join('\n')}
\t\t\t\t</Methods>
\t\t\t</Control>` : ''}
\t\t</DataControls>
\t\t<Members xmlns="" />
\t</SourceCode>
\t<DataSources />
\t<Design />
\t<Parts />
</AxForm>
`;

const m = (n: string) => method(n, `public void ${n}()\n{\n    super();\n}`, '\t\t\t\t\t');

describe('removeFormOwnerMethod', () => {
  it('removes one data-source method and keeps the others, as well-formed XML', () => {
    const r = removeFormOwnerMethod(FORM([m('init'), m('executeQuery')]), 'ContosoLine.init');
    expect(r.kind).toBe('removed');
    if (r.kind !== 'removed') return;
    expect(r.xml).not.toContain('<Name>init</Name>');
    expect(r.xml).toContain('<Name>executeQuery</Name>');
    expect(parseNodes(r.xml)).not.toBeNull();
  });

  it('leaves <Methods /> when the data source had only that method', () => {
    const r = removeFormOwnerMethod(FORM([m('init')]), 'contosoline.INIT');
    expect(r.kind).toBe('removed');
    if (r.kind !== 'removed') return;
    expect(r.xml).not.toContain('<Name>init</Name>');
    expect(r.xml).toMatch(/<Name>ContosoLine<\/Name>\s*<Methods \/>/);
  });

  it('removes the whole holder of a control whose last override goes, and collapses <DataControls>', () => {
    const r = removeFormOwnerMethod(FORM([m('init')], [m('clicked')]), 'OkButton.clicked');
    expect(r.kind).toBe('removed');
    if (r.kind !== 'removed') return;
    expect(r.holderRemoved).toBe(true);
    expect(r.xml).not.toContain('OkButton');
    expect(r.xml).toContain('<DataControls xmlns="" />');
    expect(parseNodes(r.xml)).not.toBeNull();
  });

  it('says what exists when the method is not there, and ignores non-forms and undotted names', () => {
    const r = removeFormOwnerMethod(FORM([m('init')]), 'ContosoLine.nope');
    expect(r).toEqual({ kind: 'not-found', owners: ['ContosoLine'] });
    expect(removeFormOwnerMethod('<AxClass><Name>X</Name></AxClass>', 'A.b').kind).toBe('not-applicable');
    expect(removeFormOwnerMethod(FORM([m('init')]), 'init').kind).toBe('not-applicable');
  });

  it('reports a data-source FIELD method that is not there as not found (no longer refused)', () => {
    expect(removeFormOwnerMethod(FORM([m('init')]), 'ContosoLine.Qty.modified').kind).toBe('not-found');
  });
});

describe('replaceFormOwnerMethod', () => {
  it('replaces the source of an existing data-source method in place', () => {
    const src = 'public void init()\n{\n    super();\n    this.query().clearDynalinks();\n}';
    const r = replaceFormOwnerMethod(FORM([m('init'), m('executeQuery')]), 'ContosoLine.init', src);
    expect(r.kind).toBe('replaced');
    if (r.kind !== 'replaced') return;
    expect(r.xml).toContain('clearDynalinks');
    expect(r.xml.match(/<Name>init<\/Name>/g)).toHaveLength(1);
    expect(r.xml.indexOf('<Name>init</Name>')).toBeLessThan(r.xml.indexOf('<Name>executeQuery</Name>'));
    expect(parseNodes(r.xml)).not.toBeNull();
  });

  it('is not applicable to a method that is not there (a new one goes through the bridge)', () => {
    expect(replaceFormOwnerMethod(FORM([m('init')]), 'ContosoLine.active', 'x').kind).toBe('not-found');
  });
});

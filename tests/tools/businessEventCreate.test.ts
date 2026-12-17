/**
 * d365fo_file(create, business-event): the class the caller sent was dropped for a template,
 * with a success reply (integration eval). The template held two classes in one AxClass and
 * named ModuleAxapta::Other, which does not exist.
 */
import { describe, expect, it } from 'vitest';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';

const create = (source?: string, properties?: Record<string, unknown>) =>
  XmlTemplateGenerator.generate('business-event', 'ContosoRentCreatedEvent', source, properties);
const methods = (xml: string) => [...xml.matchAll(/<Method>\s*<Name>(\w+)</g)].map(m => m[1]);

describe('create business-event', () => {
  it("writes the caller's class", () => {
    const xml = create("[BusinessEvents(classStr(ContosoPayload), 'A:B', 'A:C', ModuleAxapta::Fleet)]\npublic final class ContosoRentCreatedEvent extends BusinessEventsBase\n{\n    RecId rentRecId;\n\n    private void new()\n    {\n    }\n}");
    expect(xml).toContain('ContosoPayload');
    expect(xml).toContain('RecId rentRecId;');
    expect(methods(xml)).toEqual(['new']);
    expect(xml).not.toContain('newFromContract');
  });

  it('without source writes one class, its methods apart, with label ids the attribute can read', () => {
    const xml = create(undefined, { label: '@ContosoExt:RentCreated', helpText: '@ContosoExt:RentCreatedHelp', module: 'Fleet' });
    expect(xml).toContain("[BusinessEvents(classStr(ContosoRentCreatedEventContract), 'ContosoExt:RentCreated', 'ContosoExt:RentCreatedHelp', ModuleAxapta::Fleet)]");
    expect(methods(xml)).toEqual(['new', 'newFromContract', 'buildContract']);
    expect(xml.match(/\bclass \w+/g)).toHaveLength(1);
  });

  it('names a module that exists and escapes a quote', () => {
    const xml = create(undefined, { label: "Rent's created" });
    expect(xml).toContain('ModuleAxapta::General');
    expect(xml).toContain("'Rent\\'s created', 'Rent\\'s created'");
  });
});

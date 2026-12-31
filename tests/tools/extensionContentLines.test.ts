import { describe, expect, it } from 'vitest';
import { extensionContentLines } from '../../src/tools/readers/tableExtensionInfo';

describe('what an extension adds and changes', () => {
  it('enum: added values, not their labels', () => {
    expect(extensionContentLines('<AxEnumExtension>\r\n\t<Name>ContosoRentStatus.ContosoExt</Name>\r\n\t<EnumValues>\r\n\t\t<AxEnumValue>\r\n' +
      '\t\t\t<Name>Returned</Name>\r\n\t\t\t<Label>@ContosoExt:Returned</Label>\r\n\t\t</AxEnumValue>\r\n\t</EnumValues>\r\n\t<PropertyModifications />\r\n</AxEnumExtension>'))
      .toEqual(['Added Values (1): Returned']);
  });

  it('EDT: changed properties with their value', () => {
    expect(extensionContentLines('<AxEdtExtension>\n\t<PropertyModifications>\n\t\t<AxPropertyModification>\n\t\t\t<Name>StringSize</Name>\n' +
      '\t\t\t<Value>40</Value>\n\t\t</AxPropertyModification>\n\t</PropertyModifications>\n</AxEdtExtension>'))
      .toEqual(['Changed Properties (1): StringSize=40']);
  });

  it('form: the control, not its wrapper, and where it is', () => {
    expect(extensionContentLines('<AxFormExtension>\n\t<Controls>\n\t\t<AxFormExtensionControl xmlns="">\n\t\t\t<Name>FormExtensionControl1</Name>\n' +
      '\t\t\t<FormControl xmlns=""\n\t\t\t\ti:type="AxFormStringControl">\n\t\t\t\t<Name>ContosoNote</Name>\n\t\t\t</FormControl>\n\t\t\t<Parent>TabGeneral</Parent>\n' +
      '\t\t</AxFormExtensionControl>\n\t</Controls>\n</AxFormExtension>'))
      .toEqual(['Added Controls (1): ContosoNote (in TabGeneral)']);
  });
});

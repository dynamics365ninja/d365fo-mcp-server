/** The claim check after modify-enum-value: correct writes used to be reported as failed. */
import { describe, expect, it } from 'vitest';
import { claimedMarkerFor, renderClaimCheck } from '../../src/tools/write/preserveMetadataElements';

const member = (name: string, value?: number) =>
  `<AxEnumValue>\n<Name>${name}</Name>\n<Label>@SYS1</Label>\n${value === undefined ? '' : `<Value>${value}</Value>\n`}</AxEnumValue>\n`;
const check = (args: Record<string, unknown>, ...members: string[]) =>
  renderClaimCheck(claimedMarkerFor('modify-enum-value', args),
    `<AxEnum>\n<Name>ContosoRentStatus</Name>\n<EnumValues>\n${members.join('')}</EnumValues>\n</AxEnum>`);

describe('claim check after modify-enum-value', () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    ['a number', { enumValueName: 'Rented', enumValueInt: 4 }, [member('Open'), member('Rented', 4)]],
    ['0, which the file leaves out', { enumValueName: 'Open', enumValueInt: 0 }, [member('Open'), member('Rented', 4)]],
    ['a rename with a number', { enumValueName: 'Rented', enumValueNewName: 'Closed', enumValueInt: 4 }, [member('Open'), member('Closed', 4)]],
    ['a name in another case', { enumValueName: 'rented', enumValueInt: 4 }, [member('Open'), member('Rented', 4)]],
  ])('accepts %s', (_, args, members) => {
    expect(check(args, ...members)).toBe('');
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    ['another number', { enumValueName: 'Rented', enumValueInt: 4 }, [member('Open'), member('Rented', 3)]],
    ['a missing number, with the claimed one on the next member', { enumValueName: 'Open', enumValueInt: 4 }, [member('Open'), member('Rented', 4)]],
    ['a number left where 0 was claimed', { enumValueName: 'Open', enumValueInt: 0 }, [member('Open', 3), member('Rented')]],
    ['a member of the enum\'s own name by its own number, 0', { enumValueName: 'ContosoRentStatus', enumValueInt: 0 }, [member('Open'), member('ContosoRentStatus', 1)]],
    ['a member of the enum\'s own name by its own number, 5', { enumValueName: 'ContosoRentStatus', enumValueInt: 5 }, [member('Open', 5), member('ContosoRentStatus', 1)]],
    ['a rename of the case alone that did not happen', { enumValueName: 'rented', enumValueNewName: 'Rented', enumValueInt: 4 }, [member('rented', 4)]],
    ['a rename that did not happen', { enumValueName: 'Rented', enumValueNewName: 'Closed', enumValueInt: 4 }, [member('Rented', 4)]],
  ])('reports %s', (_, args, members) => {
    expect(check(args, ...members)).toContain('is NOT in the file');
  });
});

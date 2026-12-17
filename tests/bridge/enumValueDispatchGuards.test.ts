/**
 * The bridge's enum value writes: no number is made up, and 255 is refused (#1478).
 * Read from the C# source: CI does not compile the bridge.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(`bridge/D365MetadataBridge/${file}`, 'utf8').replace(/\r\n/g, '\n');
const dispatcher = read('Protocol/RequestDispatcher.cs');
const writer = read('Services/MetadataWriteService.cs');

const between = (text: string, from: string, to: string) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + from.length);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
};

describe('bridge enum value guards', () => {
  it('batch add-enum-value refuses a missing or unreadable value', () => {
    const block = between(dispatcher, 'case "add-enum-value":', 'case "modifyenumvalue":');

    expect(block).toContain('if (!int.TryParse(evText, out var enumVal))');
    expect(block).toContain('Missing: enumValue');
    expect(block).not.toContain('int enumVal = 0');
    expect(block).not.toContain('0-250');
  });

  it('refuses 255 when a value is added', () => {
    const add = between(writer, 'public object AddEnumValue(', 'public object ModifyEnumValue(');

    expect(add).toContain('AssertEnumValueNotReserved(value, "add-enum-value", valueName);');
  });

  it('refuses 255 and a non-integer when a value is modified', () => {
    const apply = between(writer, 'List<string> ApplyEnumValueProperties(', 'public object RemoveEnumValue(');

    expect(apply).toContain('if (!int.TryParse(kv.Value, out var iv))');
    expect(apply).toContain('AssertEnumValueNotReserved(iv, "modify-enum-value", target.Name);');
  });
});

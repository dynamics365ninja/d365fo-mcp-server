/** The base types of an EDT, as `edtType` may name them → the i:type that the platform reads. */
const I_TYPES: Record<string, string> = {
  string: 'AxEdtString', int: 'AxEdtInt', integer: 'AxEdtInt', int64: 'AxEdtInt64', real: 'AxEdtReal', date: 'AxEdtDate',
  time: 'AxEdtTime', timeofday: 'AxEdtTime', datetime: 'AxEdtUtcDateTime', utcdatetime: 'AxEdtUtcDateTime', enum: 'AxEdtEnum',
  guid: 'AxEdtGuid', container: 'AxEdtContainer',
};

/** The i:type `edtType` means; undefined when it is none, and a file with that i:type cannot be read. */
export const edtITypeOf = (edtType: unknown): string | undefined => {
  const name = String(edtType ?? '').trim().toLowerCase().replace(/^axedt/, '');
  return Object.hasOwn(I_TYPES, name) ? I_TYPES[name] : undefined;
};

export const EDT_TYPE_NAMES = 'String, Int, Int64, Real, Date, Time, UtcDateTime, Enum, Guid, Container';

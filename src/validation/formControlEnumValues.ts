/**
 * Value sets of the enum-typed form control properties, so modify-property can refuse a value the
 * metadata deserializer would reject.
 *
 * A value outside the set is written, reported as success, and then fails the build with "Invalid enum
 * value ... cannot be deserialized" and no object location (DisplayHeightMode=Exact was the case that
 * showed it). The sets come from the platform metadata assembly
 * (Microsoft.Dynamics.AX.Metadata.Core.MetaModel, read by reflection): FormAutoMode = Auto, Fixed.
 *
 * Only properties whose set has been read from the assembly are listed. A property that is not here is
 * not validated (as before); add one with its set when it has been verified. Values are case-sensitive,
 * as the deserializer reads them.
 */

/** FormAutoMode: the type of DisplayHeightMode, DisplayLengthMode and the other auto/fixed mode properties. */
const FORM_AUTO_MODE = ['Auto', 'Fixed'] as const;

export const FORM_CONTROL_ENUM_VALUES: Readonly<Record<string, readonly string[]>> = {
  DisplayHeightMode: FORM_AUTO_MODE,
  DisplayLengthMode: FORM_AUTO_MODE,
};

/**
 * A refusal text when `value` is not one of the values `property` accepts, else undefined (also for a
 * property with no known set, and for an empty value, which removes the property).
 */
export function enumValueProblem(property: string, value: string): string | undefined {
  const known = Object.keys(FORM_CONTROL_ENUM_VALUES).find(k => k.toLowerCase() === property.toLowerCase());
  const allowed = known ? FORM_CONTROL_ENUM_VALUES[known] : undefined;
  if (!known || !allowed || value === '' || allowed.includes(value)) return undefined;
  return (
    `"${value}" is not a value of ${known}; it accepts ${allowed.join(', ')}. The metadata deserializer ` +
    `rejects any other value ("Invalid enum value ... cannot be deserialized") only at build time, so ` +
    `nothing was written.`
  );
}

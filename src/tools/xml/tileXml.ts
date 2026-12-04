/**
 * Builder for AxTile XML.
 *
 * Element names, enum members and order come from the platform's own AxTile class
 * (Microsoft.Dynamics.AX.Metadata.dll, 7.0.7858): the root is in the
 * Metadata.V1 namespace, and the DataContract order is Name, then the properties
 * alphabetically. An element out of that order is dropped on deserialization
 * without a word, so TILE_ELEMENTS below is a contract, not a style.
 *
 * Only what the caller states is written. The one derived value is
 * <Type>Count</Type> for a tile given a query: the platform default is Standard,
 * which shows no count (of 48 shipped Application* tiles with a <Query>, 47 are Count).
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

interface TileElement {
  /** XML element name. */
  element: string;
  /** `properties` keys that set it, the canonical one first. */
  keys: readonly string[];
  /** Members of the platform enum; absent for a string property. */
  values?: readonly string[];
}

const NO_YES = ['No', 'Yes'] as const;

/** In serialization order. */
const TILE_ELEMENTS: readonly TileElement[] = [
  { element: 'AllowUserCacheRefresh', keys: ['allowUserCacheRefresh'], values: NO_YES },
  { element: 'ApplyFilter', keys: ['applyFilter'], values: NO_YES },
  { element: 'ConfigurationKey', keys: ['configurationKey'] },
  { element: 'CopyCallerQuery', keys: ['copyCallerQuery'], values: ['No', 'Yes', 'Auto'] },
  { element: 'CountryRegionCodes', keys: ['countryRegionCodes'] },
  { element: 'FormViewOption', keys: ['formViewOption'], values: ['Auto', 'Grid', 'Details', 'Header', 'Hub'] },
  { element: 'HelpText', keys: ['helpText'] },
  { element: 'ImageLocation', keys: ['imageLocation'], values: ['File', 'AOTResource', 'EmbeddedResource', 'Symbol', 'URL'] },
  { element: 'KPI', keys: ['kpi'] },
  { element: 'Label', keys: ['label'] },
  { element: 'MenuItemName', keys: ['menuItemName', 'menuItem'] },
  { element: 'MenuItemType', keys: ['menuItemType'], values: ['Display', 'Output', 'Action'] },
  { element: 'NormalImage', keys: ['normalImage'] },
  { element: 'OpenMode', keys: ['openMode'], values: ['Auto', 'View', 'Edit', 'New'] },
  { element: 'Parameters', keys: ['parameters'] },
  { element: 'Query', keys: ['query'] },
  { element: 'RefreshFrequency', keys: ['refreshFrequency'], values: ['AsFastAsPermissible', 'TenMinutes', 'TwentyFourHours'] },
  { element: 'Size', keys: ['size'], values: ['Medium', 'Wide', 'ShortWide', 'Large'] },
  { element: 'TileDisplay', keys: ['tileDisplay'], values: ['Auto', 'TextAndImage', 'TextOnly', 'ImageOnly', 'BackgroundImage'] },
  { element: 'Type', keys: ['type', 'tileType'], values: ['Standard', 'Count', 'KPI', 'Link'] },
  { element: 'URL', keys: ['url'] },
];

/** `tags` is written after the create, for every object type (write/tagsApply.ts). */
const KNOWN_TILE_PROPERTIES = new Set([...TILE_ELEMENTS.flatMap(e => e.keys), 'tags']);

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredTileProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN_TILE_PROPERTIES.has(k) && properties![k] !== undefined);
}

export function buildAxTileXml(name: string, properties?: Record<string, any>): string {
  const lines: string[] = [];
  for (const { element, keys, values } of TILE_ELEMENTS) {
    const key = keys.find(k => properties?.[k] !== undefined && properties[k] !== '') ?? keys[0];
    let value = String(properties?.[key] ?? '');
    if (values) value = assertKnownEnumValue(`Tile '${name}': ${key}`, value, values, '');
    if (!value && element === 'Type' && properties?.query) value = 'Count';
    if (value) lines.push(`\t<${element}>${escapeXml(value)}</${element}>`);
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<AxTile xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">
\t<Name>${name}</Name>
${lines.map(l => `${l}\n`).join('')}</AxTile>
`;
}

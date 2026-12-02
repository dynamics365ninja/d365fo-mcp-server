/**
 * Builder for AxKPI XML.
 *
 * Shape from the shipped AxKPI files (6 in the platform packages): the root has NO
 * default namespace (unlike AxTile), the scalar elements follow <Name> in alphabetical
 * order (HelpText, Label, Measurement, RefreshFrequency, ScoringPattern, ShowStatus),
 * and the structured ones come last as <Goal>, <Trends>, <Value>. Goal and Value are
 * objects (<Value>/<Measure>/<MeasureGroup>/<Ranges>), not scalars. An element out of
 * order is dropped on deserialization without a word.
 *
 * Only what the caller states is written; the old template wrote scalar <Measure>,
 * <MeasureDimension>, <Goal>0</Goal>, <GoalType> and <Trend>, none of which exist on
 * the shipped shape, so the file could not be loaded.
 */
import { escapeXml } from '../../utils/xmlEscape.js';
import { assertKnownEnumValue } from '../../utils/axEnumProperties.js';

const SCALARS: ReadonlyArray<{ element: string; key: string; values?: readonly string[] }> = [
  { element: 'HelpText', key: 'helpText' },
  { element: 'Label', key: 'label' },
  { element: 'Measurement', key: 'measurement' },
  { element: 'RefreshFrequency', key: 'refreshFrequency', values: ['AsFastAsPermissible', 'TenMinutes', 'TwentyFourHours'] },
  { element: 'ScoringPattern', key: 'scoringPattern', values: ['LessIsBetter', 'MoreIsBetter', 'CloserIsBetter'] },
  { element: 'ShowStatus', key: 'showStatus', values: ['No', 'Yes'] },
];

const KNOWN = new Set([...SCALARS.map(s => s.key), 'configurationKey', 'goalValue', 'measure', 'measureGroup', 'tags']);

/** `properties` keys the generator does not read; the create reply lists them. */
export function findIgnoredKpiProperties(properties?: Record<string, any>): string[] {
  return Object.keys(properties ?? {}).filter(k => !KNOWN.has(k) && properties![k] !== undefined);
}

export function buildAxKpiXml(name: string, properties?: Record<string, any>): string {
  const p = properties ?? {};
  const lines: string[] = [];
  const has = (k: string) => p[k] !== undefined && p[k] !== '';
  if (has('configurationKey')) lines.push(`\t<ConfigurationKey>${escapeXml(String(p.configurationKey))}</ConfigurationKey>`);
  for (const { element, key, values } of SCALARS) {
    if (!has(key)) continue;
    const value = values ? assertKnownEnumValue(`KPI '${name}': ${key}`, String(p[key]), values, '') : String(p[key]);
    lines.push(`\t<${element}>${escapeXml(value)}</${element}>`);
  }
  if (has('goalValue')) {
    lines.push(`\t<Goal>\n\t\t<Value>${escapeXml(String(p.goalValue))}</Value>\n\t\t<Ranges />\n\t</Goal>`);
  }
  if (has('measure') || has('measureGroup')) {
    const inner = [
      has('measure') ? `\t\t<Measure>${escapeXml(String(p.measure))}</Measure>` : '',
      has('measureGroup') ? `\t\t<MeasureGroup>${escapeXml(String(p.measureGroup))}</MeasureGroup>` : '',
    ].filter(Boolean);
    lines.push(`\t<Value>\n${inner.join('\n')}\n\t\t<Ranges />\n\t</Value>`);
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<AxKPI xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
${lines.map(l => `${l}\n`).join('')}</AxKPI>
`;
}

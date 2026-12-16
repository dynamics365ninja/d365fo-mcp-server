/** The constrained tables of an AxSecurityPolicy. */

import { escapeXml } from '../../utils/xmlEscape.js';

export interface ConstrainedTableSpec {
  name: string;
  /** The relation to the table one level up; the name of that table's relation, default `name`. */
  tableRelation?: string;
  /** The tables constrained through this one. */
  constrainedTables?: ConstrainedTableSpec[];
}

/** The entries of a <ConstrainedTables>, each at `indent`; '' for none. */
export function buildConstrainedTablesXml(tables: unknown, indent: string): string {
  if (!Array.isArray(tables)) return '';
  return (tables as ConstrainedTableSpec[]).map(t => {
    const below = buildConstrainedTablesXml(t.constrainedTables, `${indent}\t\t`);
    return `${indent}<AxSecurityPolicyConstrainedEntity xmlns=""
${indent}\ti:type="AxSecurityPolicyConstrainedTable">
${indent}\t<Name>${escapeXml(t.name)}</Name>
${below ? `${indent}\t<ConstrainedTables>\n${below}\n${indent}\t</ConstrainedTables>` : `${indent}\t<ConstrainedTables />`}
${indent}\t<TableRelation>${escapeXml(t.tableRelation ?? t.name)}</TableRelation>
${indent}</AxSecurityPolicyConstrainedEntity>`;
  }).join('\n');
}

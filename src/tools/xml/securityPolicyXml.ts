/** The constrained tables of an AxSecurityPolicy. */

import { escapeXml } from '../../utils/xmlEscape.js';

export interface ConstrainedTableSpec {
  name: string;
  /** The relation to the table one level up; the name of that table's relation, default `name`. */
  tableRelation?: string;
  /** false: the table only leads to the ones below it and is not filtered itself. Default true. */
  constrained?: boolean;
  /** The tables constrained through this one. */
  constrainedTables?: ConstrainedTableSpec[];
}

/**
 * The entries of a <ConstrainedTables>, each at `indent`; '' for none.
 *
 * <Constrained> defaults to No in the metamodel, so without it the policy lists the table and
 * filters nothing. Of 503 such entries in the shipped policies 401 carry Yes.
 */
export function buildConstrainedTablesXml(tables: unknown, indent: string): string {
  if (!Array.isArray(tables)) return '';
  return (tables as ConstrainedTableSpec[]).map(t => {
    const below = buildConstrainedTablesXml(t.constrainedTables, `${indent}\t\t`);
    return `${indent}<AxSecurityPolicyConstrainedEntity xmlns=""
${indent}\ti:type="AxSecurityPolicyConstrainedTable">
${t.constrained === false ? '' : `${indent}\t<Constrained>Yes</Constrained>\n`}${indent}\t<Name>${escapeXml(t.name)}</Name>
${below ? `${indent}\t<ConstrainedTables>\n${below}\n${indent}\t</ConstrainedTables>` : `${indent}\t<ConstrainedTables />`}
${indent}\t<TableRelation>${escapeXml(t.tableRelation ?? t.name)}</TableRelation>
${indent}</AxSecurityPolicyConstrainedEntity>`;
  }).join('\n');
}

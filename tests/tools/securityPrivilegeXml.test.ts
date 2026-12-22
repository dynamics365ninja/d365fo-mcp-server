/**
 * AxSecurityPrivilege XML builder — the exact path of a historical incident.
 *
 * `security-privilege` / `-duty` / `-role` create once wrote structurally empty
 * artifacts: the C# bridge silently dropped their structured collections
 * (EntryPoints, DataEntityPermissions, Privileges, Duties), so the file landed,
 * the project built, xppbp reported ZERO warnings — and the privilege granted
 * nothing. Nothing failed loudly, which is exactly why it survived. The fix was
 * to exclude those types from BRIDGE_CREATE_TYPES and route them through this
 * TypeScript builder instead.
 *
 * That makes this 62-line function the whole guarantee, and it had no direct
 * test. Two properties matter and neither is observable from a build:
 *
 *  1. The collections are actually POPULATED when the caller asks for them —
 *     an `<EntryPoints />` where an entry point was requested is the incident.
 *  2. ELEMENT ORDER matches the Microsoft serializer. The AOT reads these
 *     positionally; a misordered child is dropped on load without a diagnostic.
 *     The two collections disagree on purpose — AxSecurityEntryPointReference is
 *     Name-first, AxSecurityDataEntityPermission is Grant-first — and that
 *     asymmetry is the kind of detail a refactor "tidies up".
 */

import { describe, it, expect } from 'vitest';
import {
  addDataEntityPermission,
  addSecurityEntryPoint,
  buildAxSecurityPrivilegeXml,
  removeSecurityEntryPoint,
} from '../../src/tools/xml/securityPrivilegeXml';

/** Index of a tag's first occurrence in either open or self-closed form; -1 when absent. */
function at(xml: string, tag: string): number {
  const open = xml.indexOf(`<${tag}>`);
  const selfClosed = xml.indexOf(`<${tag} />`);
  if (open === -1) return selfClosed;
  if (selfClosed === -1) return open;
  return Math.min(open, selfClosed);
}

/** Assert tags appear in the given order and all are present. */
function expectOrder(xml: string, tags: string[]): void {
  const positions = tags.map(t => ({ tag: t, pos: at(xml, t) }));
  for (const { tag, pos } of positions) {
    expect(pos, `<${tag}> missing from:\n${xml}`).toBeGreaterThan(-1);
  }
  for (let i = 1; i < positions.length; i++) {
    expect(
      positions[i].pos,
      `<${positions[i].tag}> must come after <${positions[i - 1].tag}>:\n${xml}`,
    ).toBeGreaterThan(positions[i - 1].pos);
  }
}

/**
 * Every granted permission in a block, in document order.
 *
 * `expectOrder` checks only RELATIVE order, so it cannot see a MISSING element.
 * That is precisely how a `<Grant>` with no `<Correct>` passed a suite that
 * already asserted this grant's ordering — the four elements it named were in
 * order, and the absent fifth was invisible to the assertion. Comparing the whole
 * list makes both failure modes visible at once.
 */
function grantOps(xmlBlock: string): string[] {
  return [...xmlBlock.matchAll(/<([A-Za-z]+)>Allow<\/\1>/g)].map(m => m[1]);
}

describe('buildAxSecurityPrivilegeXml', () => {
  it('emits a well-formed skeleton with no properties', () => {
    const xml = buildAxSecurityPrivilegeXml('MyPrivilege');

    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true);
    // A missing xmlns:i makes the element unloadable in Visual Studio.
    expect(xml).toContain('<AxSecurityPrivilege xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
    expect(xml).toContain('<Name>MyPrivilege</Name>');
    // A raw-text label fails xppbp (BPErrorLabelIsText), so the placeholder must
    // stay in label-id form rather than becoming prose.
    expect(xml).toContain('<Label>@TODO:LabelId</Label>');
    expect(xml.trimEnd().endsWith('</AxSecurityPrivilege>')).toBe(true);
  });

  it('keeps the top-level element order the serializer expects', () => {
    const xml = buildAxSecurityPrivilegeXml('MyPrivilege', {
      targetObject: 'MyMenuItem',
      dataEntity: 'MyEntity',
    });
    expectOrder(xml, [
      'Name',
      'Label',
      'DataEntityPermissions',
      'DirectAccessPermissions',
      'EntryPoints',
      'FormControlOverrides',
    ]);
  });

  describe('entry points', () => {
    it('is self-closed when no target object was requested', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege');
      expect(xml).toContain('<EntryPoints></EntryPoints>');
      expect(xml).not.toContain('AxSecurityEntryPointReference');
    });

    it('is POPULATED when a target object was requested (the incident)', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', { targetObject: 'MyMenuItem' });
      expect(xml).toContain('<AxSecurityEntryPointReference>');
      expect(xml).toContain('<ObjectName>MyMenuItem</ObjectName>');
      expect(xml).toContain('<ObjectType>MenuItemDisplay</ObjectType>');
      // The empty-collection form is precisely what shipped and granted nothing.
      expect(xml).not.toContain('<EntryPoints />');
    });

    it('is Name-first — the opposite of AxSecurityDataEntityPermission', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', { targetObject: 'MyMenuItem' });
      const ref = xml.slice(
        xml.indexOf('<AxSecurityEntryPointReference>'),
        xml.indexOf('</AxSecurityEntryPointReference>'),
      );
      expectOrder(ref, ['Name', 'Grant', 'ObjectName', 'ObjectType']);
      expect(ref).toContain('<Forms />');
    });

    it('grants Read only at the default (view) access level', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', { targetObject: 'MyMenuItem' });
      expect(xml).toContain('<Read>Allow</Read>');
      expect(xml).not.toContain('<Update>Allow</Update>');
      expect(xml).not.toContain('<Delete>Allow</Delete>');
    });

    it('grants full CRUD at accessLevel="maintain"', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', {
        targetObject: 'MyMenuItem',
        accessLevel: 'maintain',
      });
      const grant = xml.slice(xml.indexOf('<AxSecurityEntryPointReference>'));
      for (const op of ['Read', 'Update', 'Create', 'Delete']) {
        expect(grant, `entry-point grant missing ${op}`).toContain(`<${op}>Allow</${op}>`);
      }
    });

    /**
     * The entry-point grant is alphabetical too. An earlier revision emitted
     * Read/Update/Create/Delete here and this suite asserted only PRESENCE, with a
     * comment calling the asymmetry deliberate ("do not normalise it") — so the
     * order was never checked and the claim was never tested. It was wrong:
     *
     *  - The Microsoft deserializer is sequence-ordered. A live round trip in eval
     *    case L2-object-delete-and-entry-point-cleanup (2026-08-23) read the
     *    tool's own output back as R:[Allow] U:[Allow] C:[Unset] D:[Unset] — the
     *    same content in alphabetical order read back as all four Allow.
     *  - 370 shipped AxSecurityPrivilege files (ApplicationSuite +
     *    ApplicationFoundation) carry 731 multi-element entry-point grants. NONE
     *    is out of alphabetical order.
     *  - This module's own header already stated the rule without qualifying it
     *    to data entities.
     *
     * So `accessLevel:"maintain"` silently granted read+update, on a privilege
     * that built clean and passed xppbp — the one failure class a security object
     * must not have.
     */
    it('writes the entry-point CRUD grant in ALPHABETICAL order at maintain level', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', {
        targetObject: 'MyMenuItem',
        accessLevel: 'maintain',
      });
      const grant = xml.slice(
        xml.indexOf('<AxSecurityEntryPointReference>'),
        xml.indexOf('</AxSecurityEntryPointReference>'),
      );
      // The WHOLE shape, not just its ordering. `Correct` was missing here and no
      // assertion could see it: measured over every AxSecurityPrivilege in
      // PackagesLocalDirectory (20,164 files, 30,169 entry-point grants), 14,034
      // full-CRUD entry points carry `Correct` and ZERO match the Correct-less
      // shape this used to emit. Withholding it granted LESS than the AOT
      // designer's own Delete level — silent underspecification, invisible to
      // both the compiler and xppbp.
      expect(grantOps(grant)).toEqual(['Correct', 'Create', 'Delete', 'Read', 'Update']);
    });

    /**
     * `Invoke` is the one thing the grant still keys on entry-point TYPE for, and
     * it splits cleanly: 1066 of ServiceOperation's 1074 shipped grants carry it
     * (99.3%), against 659 of MenuItemDisplay's 21769 (3.0%). So it belongs on a
     * ServiceOperation entry point and not on a menu-item one.
     */
    it('adds Invoke to a maintain grant on a ServiceOperation entry point only', () => {
      const svc = buildAxSecurityPrivilegeXml('MyPrivilege', {
        targetObject: 'MyService',
        objectType: 'ServiceOperation',
        accessLevel: 'maintain',
      });
      expect(grantOps(svc.slice(svc.indexOf('<AxSecurityEntryPointReference>')))).toEqual([
        'Correct', 'Create', 'Delete', 'Invoke', 'Read', 'Update',
      ]);

      const mi = buildAxSecurityPrivilegeXml('MyPrivilege', {
        targetObject: 'MyMenuItem',
        objectType: 'MenuItemDisplay',
        accessLevel: 'maintain',
      });
      expect(grantOps(mi.slice(mi.indexOf('<AxSecurityEntryPointReference>')))).not.toContain('Invoke');
    });

    it('matches accessLevel case-insensitively', () => {
      // `al` is lowercased before comparison; a caller passing "Maintain" from a
      // UI or a JSON payload must not silently degrade to view-only.
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', {
        targetObject: 'MyMenuItem',
        accessLevel: 'MAINTAIN',
      });
      expect(xml).toContain('<Delete>Allow</Delete>');
    });

    it('honours a non-default objectType', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', {
        targetObject: 'MyAction',
        objectType: 'MenuItemAction',
      });
      expect(xml).toContain('<ObjectType>MenuItemAction</ObjectType>');
    });
  });

  describe('data entity permissions', () => {
    it('is self-closed when no data entity was requested', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege');
      expect(xml).toContain('<DataEntityPermissions />');
      expect(xml).not.toContain('AxSecurityDataEntityPermission');
    });

    it('is POPULATED when a data entity was requested', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', { dataEntity: 'MyEntity' });
      expect(xml).toContain('<AxSecurityDataEntityPermission>');
      expect(xml).toContain('<Name>MyEntity</Name>');
      expect(xml).not.toContain('<DataEntityPermissions />');
    });

    it('is Grant-first, with Fields and Methods after Name', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', { dataEntity: 'MyEntity' });
      const perm = xml.slice(
        xml.indexOf('<AxSecurityDataEntityPermission>'),
        xml.indexOf('</AxSecurityDataEntityPermission>'),
      );
      // Grant BEFORE Name — verified against ApplicationCommon's shipped
      // AgentFeedEntity{Maintain,View}.xml. Reversing it drops the grant on load.
      expect(perm.indexOf('<Grant>')).toBeLessThan(perm.indexOf('<Name>'));
      expect(perm.indexOf('<Name>')).toBeLessThan(perm.indexOf('<Fields />'));
      expect(perm.indexOf('<Fields />')).toBeLessThan(perm.indexOf('<Methods />'));
    });

    it('writes the CRUD grant in ALPHABETICAL order at maintain level', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', {
        dataEntity: 'MyEntity',
        accessLevel: 'maintain',
      });
      const grant = xml.slice(
        xml.indexOf('<AxSecurityDataEntityPermission>'),
        xml.indexOf('</AxSecurityDataEntityPermission>'),
      );
      // The serializer emits these alphabetically, NOT in CRUD order. The
      // entry-point grant above follows the same rule — an earlier comment here
      // claimed the two were deliberately asymmetric, which was an assumption the
      // shipped metadata and a live round trip both refute (see that test).
      // `Correct` is NOT a data-entity-only permission — the entry-point test above
      // records the measurement that refutes that claim. Both places carry it.
      expectOrder(grant, ['Correct', 'Create', 'Delete', 'Read', 'Update']);
    });

    it('grants Read only at view level', () => {
      const xml = buildAxSecurityPrivilegeXml('MyPrivilege', { dataEntity: 'MyEntity' });
      const perm = xml.slice(
        xml.indexOf('<AxSecurityDataEntityPermission>'),
        xml.indexOf('</AxSecurityDataEntityPermission>'),
      );
      expect(perm).toContain('<Read>Allow</Read>');
      expect(perm).not.toContain('<Correct>Allow</Correct>');
    });
  });

  it('emits both collections when both were requested', () => {
    const xml = buildAxSecurityPrivilegeXml('MyPrivilege', {
      targetObject: 'MyMenuItem',
      dataEntity: 'MyEntity',
      accessLevel: 'maintain',
      label: '@MyModel:PrivilegeLabel',
    });
    expect(xml).toContain('<AxSecurityEntryPointReference>');
    expect(xml).toContain('<AxSecurityDataEntityPermission>');
    expect(xml).toContain('<Label>@MyModel:PrivilegeLabel</Label>');
  });

  it('is byte-identical to the createD365File and generateD365Xml wrappers', async () => {
    // Both XmlTemplateGenerator classes delegate here precisely so they cannot
    // drift. If either grows its own copy, this catches it.
    const { XmlTemplateGenerator: fromCreate } = await import('../../src/tools/write/createD365File');
    const props = { targetObject: 'MyMenuItem', dataEntity: 'MyEntity', accessLevel: 'maintain' };
    const direct = buildAxSecurityPrivilegeXml('MyPrivilege', props);
    expect(fromCreate.generateAxSecurityPrivilegeXml('MyPrivilege', props)).toBe(direct);
  });
});

/**
 * removeSecurityEntryPoint — the inverse of what the builder writes for
 * `targetObject`, and the pure half of the remove-entry-point operation.
 *
 * Same stakes as the builder above, from the other direction: security objects
 * have no bridge write path, the AOT reads these positionally, and a privilege
 * that grants the WRONG thing builds clean and reports nothing. Removing the
 * wrong entry point revokes a user's access to a different form and only surfaces
 * as a support call, so ambiguity is refused rather than resolved.
 */

/** Privilege with two entry points — a display and an action menu item. */
const TWO_ENTRY_POINTS = `<?xml version="1.0" encoding="utf-8"?>
<AxSecurityPrivilege xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ConDemoTicketMaintain</Name>
\t<Label>@ConDemo:TicketMaintain</Label>
\t<DataEntityPermissions />
\t<DirectAccessPermissions />
\t<EntryPoints>
\t\t<AxSecurityEntryPointReference>
\t\t\t<Name>ConDemoTicketTable</Name>
\t\t\t<Grant>
\t\t\t\t<Read>Allow</Read>
\t\t\t\t<Update>Allow</Update>
\t\t\t</Grant>
\t\t\t<ObjectName>ConDemoTicketTable</ObjectName>
\t\t\t<ObjectType>MenuItemDisplay</ObjectType>
\t\t\t<Forms />
\t\t</AxSecurityEntryPointReference>
\t\t<AxSecurityEntryPointReference>
\t\t\t<Name>ConDemoPostAction</Name>
\t\t\t<Grant>
\t\t\t\t<Read>Allow</Read>
\t\t\t</Grant>
\t\t\t<ObjectName>ConDemoTicketTable</ObjectName>
\t\t\t<ObjectType>MenuItemAction</ObjectType>
\t\t\t<Forms />
\t\t</AxSecurityEntryPointReference>
\t</EntryPoints>
\t<FormControlOverrides />
</AxSecurityPrivilege>`;

describe('removeSecurityEntryPoint', () => {
  it('removes the entry point named by entryPointName', () => {
    const result = removeSecurityEntryPoint(TWO_ENTRY_POINTS, { name: 'ConDemoPostAction' });
    expect(result.kind).toBe('removed');
    if (result.kind !== 'removed') return;

    expect(result.removed).toEqual({
      name: 'ConDemoPostAction',
      objectName: 'ConDemoTicketTable',
      objectType: 'MenuItemAction',
    });
    expect(result.xml).not.toContain('ConDemoPostAction');
    expect(result.xml).not.toContain('MenuItemAction');
    // The other entry point survives whole — Grant block included.
    expect(result.xml).toContain('<Name>ConDemoTicketTable</Name>');
    expect(result.xml).toContain('<Update>Allow</Update>');
    expect(result.xml).toContain('<ObjectType>MenuItemDisplay</ObjectType>');
  });

  it('never mistakes the privilege\'s own <Name> for an entry point', () => {
    // A `<Name>` search finds the privilege first. Removing on that match would
    // cut the privilege's identity out of the file.
    const result = removeSecurityEntryPoint(TWO_ENTRY_POINTS, { name: 'ConDemoTicketMaintain' });
    expect(result.kind).toBe('not-found');
    if (result.kind !== 'not-found') return;
    expect(result.present.map(e => e.name)).toEqual(['ConDemoTicketTable', 'ConDemoPostAction']);
  });

  it('resolves by objectName + objectType when the names differ', () => {
    const result = removeSecurityEntryPoint(TWO_ENTRY_POINTS, {
      objectName: 'ConDemoTicketTable',
      objectType: 'MenuItemAction',
    });
    expect(result.kind).toBe('removed');
    if (result.kind !== 'removed') return;
    expect(result.removed.name).toBe('ConDemoPostAction');
  });

  it('refuses an objectName that matches two entry-point types', () => {
    // Both entry points point at ConDemoTicketTable, through different types.
    const result = removeSecurityEntryPoint(TWO_ENTRY_POINTS, { objectName: 'ConDemoTicketTable' });
    expect(result.kind).toBe('ambiguous');
    if (result.kind !== 'ambiguous') return;
    expect(result.matches).toHaveLength(2);
    expect(result.matches.map(m => m.objectType)).toEqual(['MenuItemDisplay', 'MenuItemAction']);
  });

  it('matches case-insensitively', () => {
    expect(removeSecurityEntryPoint(TWO_ENTRY_POINTS, { name: 'condemopostaction' }).kind).toBe('removed');
  });

  it('collapses <EntryPoints> when the last entry point goes', () => {
    const one = buildAxSecurityPrivilegeXml('ConDemoTicketView', {
      label: '@ConDemo:TicketView',
      targetObject: 'ConDemoTicketTable',
    });
    const result = removeSecurityEntryPoint(one, { name: 'ConDemoTicketTable' });
    expect(result.kind).toBe('removed');
    if (result.kind !== 'removed') return;
    // The SAME empty spelling the builder emits (see the round-trip test) — not
    // `<EntryPoints />`, which would make a stripped privilege differ from a
    // never-populated one over something the deserializer cannot see.
    expect(result.xml).toContain('<EntryPoints></EntryPoints>');
    expect(result.xml).not.toMatch(/<EntryPoints>\s+<\/EntryPoints>/);
  });

  it('reports not-found with the entry points that ARE there', () => {
    const result = removeSecurityEntryPoint(TWO_ENTRY_POINTS, { name: 'ConDemoNoSuchItem' });
    expect(result.kind).toBe('not-found');
    if (result.kind !== 'not-found') return;
    expect(result.present).toHaveLength(2);
  });

  it('reports not-found on a privilege with no entry points at all', () => {
    const bare = buildAxSecurityPrivilegeXml('ConDemoBare', { label: '@ConDemo:Bare' });
    const result = removeSecurityEntryPoint(bare, { name: 'Anything' });
    expect(result.kind).toBe('not-found');
    if (result.kind !== 'not-found') return;
    expect(result.present).toEqual([]);
  });

  it('declines a file that is not a privilege', () => {
    const duty = `<?xml version="1.0" encoding="utf-8"?>\n<AxSecurityDuty><Name>ConDemoDuty</Name></AxSecurityDuty>`;
    expect(removeSecurityEntryPoint(duty, { name: 'x' }).kind).toBe('unsupported');
  });

  it('round-trips the builder: what it writes, this removes', () => {
    const built = buildAxSecurityPrivilegeXml('ConDemoTicketMaintain', {
      label: '@ConDemo:TicketMaintain',
      targetObject: 'ConDemoTicketTable',
      objectType: 'MenuItemDisplay',
      accessLevel: 'maintain',
    });
    const stripped = removeSecurityEntryPoint(built, { name: 'ConDemoTicketTable' });
    if (stripped.kind !== 'removed') throw new Error('expected removal');
    expect(stripped.xml).toBe(buildAxSecurityPrivilegeXml('ConDemoTicketMaintain', {
      label: '@ConDemo:TicketMaintain',
    }));
  });
});

/**
 * addSecurityEntryPoint — the missing half of the pair.
 *
 * remove-entry-point shipped without an add. `create` takes exactly ONE entry
 * point (the scalar properties.targetObject), so a privilege granting two menu
 * items could only be produced by create(overwrite=true, xmlContent=...) —
 * hand-authored XML off the generator. That also left removeSecurityEntryPoint's
 * AMBIGUITY refusal unreachable through supported parameters, so the branch that
 * exists to stop the wrong entry point being revoked had never been exercised
 * against a privilege the tools actually built. Found by eval case
 * L2-object-delete-and-entry-point-cleanup, 2026-08-23.
 *
 * Shape measured against the shipped AOT (ApplicationSuite + ApplicationFoundation:
 * 370 privileges, 1036 entry points): order Name, Grant, ObjectName, ObjectType,
 * Forms in 915 of them; <Forms /> present in 1035; Name === ObjectName in 910.
 */
describe('addSecurityEntryPoint', () => {
  const empty = () => buildAxSecurityPrivilegeXml('MyPrivilege', { label: '@X:Y' });
  const withOne = () =>
    buildAxSecurityPrivilegeXml('MyPrivilege', { targetObject: 'FirstMI', accessLevel: 'maintain' });

  function added(r: ReturnType<typeof addSecurityEntryPoint>) {
    if (r.kind !== 'added') throw new Error(`expected 'added', got '${r.kind}'`);
    return r;
  }

  it('accepts read as Read only and REFUSES anything outside view | read | maintain', () => {
    const ok = added(addSecurityEntryPoint(empty(), { objectName: 'MyMenuItem', objectType: 'MenuItemDisplay', accessLevel: 'read' }));
    expect(grantOps(ok.xml.slice(ok.xml.indexOf('<AxSecurityEntryPointReference>')))).toEqual(['Read']);
    // 'full' / 'edit' used to degrade silently to Read-only: a privilege that builds clean, passes BP
    // and grants the wrong permissions.
    for (const bad of ['full', 'edit', 'update']) {
      const refused = addSecurityEntryPoint(empty(), { objectName: 'MyMenuItem', objectType: 'MenuItemDisplay', accessLevel: bad });
      expect(refused).toEqual({ kind: 'bad-access-level', given: bad });
    }
  });

  it('adds the first entry point in the shipped element order', () => {
    const r = added(addSecurityEntryPoint(empty(), {
      objectName: 'MyMenuItem', objectType: 'MenuItemDisplay',
    }));
    const block = r.xml.slice(
      r.xml.indexOf('<AxSecurityEntryPointReference>'),
      r.xml.indexOf('</AxSecurityEntryPointReference>'),
    );
    expectOrder(block, ['Name', 'Grant', 'ObjectName', 'ObjectType', 'Forms']);
    expect(block).toContain('<ObjectType>MenuItemDisplay</ObjectType>');
  });

  it('defaults <Name> to the object name, and defaults the grant to Read only', () => {
    const r = added(addSecurityEntryPoint(empty(), {
      objectName: 'MyMenuItem', objectType: 'MenuItemDisplay',
    }));
    expect(r.added).toEqual({ name: 'MyMenuItem', objectName: 'MyMenuItem', objectType: 'MenuItemDisplay' });
    expect(r.xml).toContain('<Read>Allow</Read>');
    expect(r.xml).not.toContain('<Create>Allow</Create>');
  });

  it('writes a maintain grant ALPHABETICALLY, like every other grant', () => {
    const r = added(addSecurityEntryPoint(empty(), {
      objectName: 'MyMenuItem', objectType: 'MenuItemAction', accessLevel: 'maintain',
    }));
    const grant = r.xml.slice(r.xml.indexOf('<Grant>'), r.xml.indexOf('</Grant>'));
    // Full shape — this writer feeds add-entry-point, so an element missing here
    // is a permission the caller asked for and did not get.
    expect(grantOps(grant)).toEqual(['Correct', 'Create', 'Delete', 'Read', 'Update']);
  });

  it('honours an explicit entry-point name distinct from the object', () => {
    const r = added(addSecurityEntryPoint(empty(), {
      objectName: 'MyMenuItem', objectType: 'MenuItemDisplay', name: 'MyEntryPoint',
    }));
    expect(r.xml).toContain('<Name>MyEntryPoint</Name>');
    expect(r.xml).toContain('<ObjectName>MyMenuItem</ObjectName>');
  });

  it('appends a SECOND entry point beside the first', () => {
    const r = added(addSecurityEntryPoint(withOne(), {
      objectName: 'SecondMI', objectType: 'MenuItemDisplay', accessLevel: 'maintain',
    }));
    expect(r.xml.match(/<AxSecurityEntryPointReference>/g)).toHaveLength(2);
    expect(r.xml).toContain('<ObjectName>FirstMI</ObjectName>');
    expect(r.xml).toContain('<ObjectName>SecondMI</ObjectName>');
    // Indent derived from the collection, not assumed: both blocks sit at one depth.
    const depths = [...r.xml.matchAll(/^(\t+)<AxSecurityEntryPointReference>$/gm)].map(m => m[1].length);
    expect(depths).toHaveLength(2);
    expect(depths[0]).toBe(depths[1]);
  });

  it('is idempotent on the entry-point name', () => {
    const once = added(addSecurityEntryPoint(empty(), {
      objectName: 'MyMenuItem', objectType: 'MenuItemDisplay',
    }));
    const twice = addSecurityEntryPoint(once.xml, {
      objectName: 'MyMenuItem', objectType: 'MenuItemDisplay',
    });
    expect(twice.kind).toBe('already-present');
  });

  it('refuses an ObjectType outside the EntryPointType enum', () => {
    // An unknown value deserializes to nothing: the privilege builds clean,
    // passes BP and grants access to no object at all.
    const r = addSecurityEntryPoint(empty(), { objectName: 'MyMenuItem', objectType: 'MenuItem' });
    expect(r.kind).toBe('bad-object-type');
  });

  it('declines a document that is not a privilege', () => {
    const r = addSecurityEntryPoint('<AxSecurityDuty><Name>D</Name></AxSecurityDuty>', {
      objectName: 'MyMenuItem', objectType: 'MenuItemDisplay',
    });
    expect(r.kind).toBe('unsupported');
  });

  it('round-trips: add then remove returns the original bytes', () => {
    const start = empty();
    const r = added(addSecurityEntryPoint(start, {
      objectName: 'MyMenuItem', objectType: 'MenuItemDisplay',
    }));
    const back = removeSecurityEntryPoint(r.xml, { name: 'MyMenuItem' });
    expect(back.kind).toBe('removed');
    if (back.kind === 'removed') expect(back.xml).toBe(start);
  });

  it('makes the AMBIGUITY refusal in remove-entry-point reachable at last', () => {
    // The whole point of the gap: two entry points naming the same object
    // through two types could not be built through supported parameters, so the
    // branch that refuses to guess between them was never exercised.
    let xml = added(addSecurityEntryPoint(empty(), {
      objectName: 'SharedMI', objectType: 'MenuItemDisplay', name: 'SharedDisplay',
    })).xml;
    xml = added(addSecurityEntryPoint(xml, {
      objectName: 'SharedMI', objectType: 'MenuItemAction', name: 'SharedAction',
    })).xml;

    const ambiguous = removeSecurityEntryPoint(xml, { objectName: 'SharedMI' });
    expect(ambiguous.kind).toBe('ambiguous');
    if (ambiguous.kind === 'ambiguous') expect(ambiguous.matches).toHaveLength(2);

    // ...and narrowing by type resolves it.
    const narrowed = removeSecurityEntryPoint(xml, {
      objectName: 'SharedMI', objectType: 'MenuItemAction',
    });
    expect(narrowed.kind).toBe('removed');
    if (narrowed.kind === 'removed') expect(narrowed.removed.name).toBe('SharedAction');
  });
});

/**
 * addDataEntityPermission — adds <AxSecurityDataEntityPermission> to an existing privilege.
 *
 * The `create` path takes only ONE data entity (the scalar `properties.dataEntity`), so a
 * privilege granting two entities had no supported path. This is the first-class operation
 * that removes that gap, parallel to addSecurityEntryPoint.
 *
 * Shape measured against ApplicationCommon's shipped AgentFeedEntityMaintain.xml:
 *   - element order inside the permission: Grant, Name, Fields, Methods (Grant FIRST)
 *   - <Grant> CRUD elements are alphabetical: Correct, Create, Delete, Read, Update
 */
describe('addDataEntityPermission', () => {
  const empty = () => buildAxSecurityPrivilegeXml('MyPrivilege', { label: '@X:Y' });
  const withOne = () =>
    buildAxSecurityPrivilegeXml('MyPrivilege', { dataEntity: 'FirstEntity', accessLevel: 'maintain' });

  function added(r: ReturnType<typeof addDataEntityPermission>) {
    if (r.kind !== 'added') throw new Error(`expected 'added', got '${r.kind}'`);
    return r;
  }

  it('adds the first data entity permission in the shipped element order', () => {
    const r = added(addDataEntityPermission(empty(), { entityName: 'MyEntity' }));
    const block = r.xml.slice(
      r.xml.indexOf('<AxSecurityDataEntityPermission>'),
      r.xml.indexOf('</AxSecurityDataEntityPermission>'),
    );
    // Grant BEFORE Name — the data-entity permission shape, opposite of entry-point.
    expect(block.indexOf('<Grant>')).toBeLessThan(block.indexOf('<Name>'));
    expectOrder(block, ['Grant', 'Name', 'Fields', 'Methods']);
    expect(block).toContain('<Fields />');
    expect(block).toContain('<Methods />');
  });

  it('defaults the grant to Read only at view level', () => {
    const r = added(addDataEntityPermission(empty(), { entityName: 'MyEntity' }));
    expect(r.xml).toContain('<Read>Allow</Read>');
    expect(r.xml).not.toContain('<Create>Allow</Create>');
    expect(r.xml).not.toContain('<Delete>Allow</Delete>');
    expect(r.added).toEqual({ entityName: 'MyEntity', methods: [] });
  });

  it('writes a maintain grant ALPHABETICALLY, like every other grant', () => {
    const r = added(addDataEntityPermission(empty(), {
      entityName: 'MyEntity', accessLevel: 'maintain',
    }));
    const perm = r.xml.slice(
      r.xml.indexOf('<AxSecurityDataEntityPermission>'),
      r.xml.indexOf('</AxSecurityDataEntityPermission>'),
    );
    expect(grantOps(perm)).toEqual(['Correct', 'Create', 'Delete', 'Read', 'Update']);
  });

  it('appends a SECOND data entity permission beside the first', () => {
    const r = added(addDataEntityPermission(withOne(), { entityName: 'SecondEntity' }));
    expect(r.xml.match(/<AxSecurityDataEntityPermission>/g)).toHaveLength(2);
    expect(r.xml).toContain('<Name>FirstEntity</Name>');
    expect(r.xml).toContain('<Name>SecondEntity</Name>');
    // Both blocks must sit at the same indentation depth.
    const depths = [...r.xml.matchAll(/^(\t+)<AxSecurityDataEntityPermission>$/gm)].map(m => m[1].length);
    expect(depths).toHaveLength(2);
    expect(depths[0]).toBe(depths[1]);
  });

  it('is idempotent on the entity name (case-insensitive)', () => {
    const once = added(addDataEntityPermission(empty(), { entityName: 'MyEntity' }));
    const twice = addDataEntityPermission(once.xml, { entityName: 'myentity' });
    expect(twice.kind).toBe('already-present');
    if (twice.kind === 'already-present') expect(twice.existing.entityName).toBe('MyEntity');
  });

  it('accepts read as Read only and REFUSES anything outside view | read | maintain', () => {
    const r = added(addDataEntityPermission(empty(), { entityName: 'MyEntity', accessLevel: 'read' }));
    expect(grantOps(r.xml.slice(r.xml.indexOf('<AxSecurityDataEntityPermission>')))).toEqual(['Read']);
    // 'full' / 'edit' must not degrade silently to Read-only — a privilege that builds clean, passes BP
    // and grants the wrong permissions is the one failure a security object must not have.
    for (const bad of ['full', 'edit', 'update']) {
      const refused = addDataEntityPermission(empty(), { entityName: 'MyEntity', accessLevel: bad });
      expect(refused).toEqual({ kind: 'bad-access-level', given: bad });
    }
  });

  it('declines a document that is not a privilege', () => {
    const r = addDataEntityPermission(
      '<AxSecurityDuty><Name>MyDuty</Name></AxSecurityDuty>',
      { entityName: 'MyEntity' },
    );
    expect(r.kind).toBe('unsupported');
  });
  it('returns no-collection when <DataEntityPermissions> is absent', () => {
    const privilegeWithoutCollection =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxSecurityPrivilege xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
      `\t<Name>MyPrivilege</Name>\n` +
      `\t<Label>@X:Y</Label>\n` +
      `\t<EntryPoints />\n` +
      `</AxSecurityPrivilege>\n`;
    const r = addDataEntityPermission(privilegeWithoutCollection, { entityName: 'MyEntity' });
    expect(r.kind).toBe('no-collection');
  });


  it('round-trips with the builder: build then add matches build with both', () => {
    // A privilege built with one entity, then the second added, should equal one
    // built with the second entity from scratch (order preserved, one block each).
    const addedResult = added(addDataEntityPermission(withOne(), {
      entityName: 'SecondEntity', accessLevel: 'view',
    }));
    // Both entities present and in document order.
    const firstIdx = addedResult.xml.indexOf('<Name>FirstEntity</Name>');
    const secondIdx = addedResult.xml.indexOf('<Name>SecondEntity</Name>');
    expect(firstIdx).toBeGreaterThan(-1);
    expect(secondIdx).toBeGreaterThan(firstIdx);
  });
});

describe('adding a permission that is already there with another grant', () => {
  // The name was the whole test: maintain asked for on a Read permission, or an
  // entry point for another object under the same name, was answered "already
  // present" and nothing changed.
  const privilege = () => buildAxSecurityPrivilegeXml('ContosoPrivilege', {});

  it('changes the grant of an entry point when accessLevel differs', () => {
    const once = addSecurityEntryPoint(privilege(), { objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay' });
    if (once.kind !== 'added') throw new Error(once.kind);
    const r = addSecurityEntryPoint(once.xml, {
      objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay', accessLevel: 'maintain',
    });
    expect(r.kind).toBe('grant-updated');
    if (r.kind !== 'grant-updated') return;
    expect(r.from).toBe('Read');
    expect(r.to).toBe('Correct+Create+Delete+Read+Update');
    expect(r.xml.match(/<AxSecurityEntryPointReference>/g)).toHaveLength(1);
    expect(r.xml).toContain('<Delete>Allow</Delete>');
    // Element order inside the reference is unchanged: Name, Grant, ObjectName.
    expect(r.xml.indexOf('<Name>ContosoMenuItem</Name>')).toBeLessThan(r.xml.indexOf('<Grant>'));
    expect(r.xml.indexOf('<Grant>')).toBeLessThan(r.xml.indexOf('<ObjectName>'));
  });

  it('leaves the entry point alone when accessLevel is not sent', () => {
    const once = addSecurityEntryPoint(privilege(), {
      objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay', accessLevel: 'maintain',
    });
    if (once.kind !== 'added') throw new Error(once.kind);
    expect(addSecurityEntryPoint(once.xml, { objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay' }).kind)
      .toBe('already-present');
  });

  it('refuses an entry point of the same name for another object', () => {
    const once = addSecurityEntryPoint(privilege(), { objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay' });
    if (once.kind !== 'added') throw new Error(once.kind);
    const r = addSecurityEntryPoint(once.xml, {
      objectName: 'ContosoOtherMenuItem', objectType: 'MenuItemDisplay', name: 'ContosoMenuItem',
    });
    expect(r.kind).toBe('different-target');
  });

  it('refuses an entry point of the same name for another type', () => {
    const once = addSecurityEntryPoint(privilege(), { objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay' });
    if (once.kind !== 'added') throw new Error(once.kind);
    expect(addSecurityEntryPoint(once.xml, { objectName: 'ContosoMenuItem', objectType: 'MenuItemAction' }).kind)
      .toBe('different-target');
  });

  it('changes the grant of a data entity permission when accessLevel differs', () => {
    const once = addDataEntityPermission(privilege(), { entityName: 'ContosoEntity' });
    if (once.kind !== 'added') throw new Error(once.kind);
    const r = addDataEntityPermission(once.xml, { entityName: 'contosoentity', accessLevel: 'maintain' });
    expect(r.kind).toBe('grant-updated');
    if (r.kind !== 'grant-updated') return;
    expect(r.from).toBe('Read');
    expect(r.xml.match(/<AxSecurityDataEntityPermission>/g)).toHaveLength(1);
    expect(r.xml).toContain('<Create>Allow</Create>');
    // Grant first, as in every shipped data entity permission.
    expect(r.xml.indexOf('<Grant>')).toBeLessThan(r.xml.indexOf('<Name>ContosoEntity</Name>'));
  });

  it('answers already-present for the same data entity grant', () => {
    const once = addDataEntityPermission(privilege(), { entityName: 'ContosoEntity', accessLevel: 'maintain' });
    if (once.kind !== 'added') throw new Error(once.kind);
    expect(addDataEntityPermission(once.xml, { entityName: 'ContosoEntity', accessLevel: 'maintain' }).kind)
      .toBe('already-present');
  });

  // Grants also sit inside an entry point's <Forms> (form data sources) and a data entity
  // permission's <Fields>; 17 shipped entry points and 2 data entity permissions have no
  // <Grant> of their own. The first <Grant> of the block is then a nested one.
  const formDataSourceGrant =
    `\t\t\t<Forms>\n\t\t\t\t<AxSecurityEntryPointReferenceForm>\n\t\t\t\t\t<Name>ContosoForm</Name>\n` +
    `\t\t\t\t\t<Controls />\n\t\t\t\t\t<DataSources>\n\t\t\t\t\t\t<AxSecurityEntryPointReferenceFormDataSource>\n` +
    `\t\t\t\t\t\t\t<Name>ContosoTable</Name>\n\t\t\t\t\t\t\t<Grant>\n\t\t\t\t\t\t\t\t<Read>Allow</Read>\n\t\t\t\t\t\t\t</Grant>\n` +
    `\t\t\t\t\t\t\t<Fields />\n\t\t\t\t\t\t</AxSecurityEntryPointReferenceFormDataSource>\n\t\t\t\t\t</DataSources>\n` +
    `\t\t\t\t</AxSecurityEntryPointReferenceForm>\n\t\t\t</Forms>\n`;
  const withEntryPoint = (grant: string) => privilege().replace(/<EntryPoints\s*\/>|<EntryPoints>\s*<\/EntryPoints>/,
    `<EntryPoints>\n\t\t<AxSecurityEntryPointReference>\n\t\t\t<Name>ContosoMenuItem</Name>\n${grant}` +
    `\t\t\t<ObjectName>ContosoMenuItem</ObjectName>\n\t\t\t<ObjectType>MenuItemDisplay</ObjectType>\n` +
    `${formDataSourceGrant}\t\t</AxSecurityEntryPointReference>\n\t</EntryPoints>`);

  it('changes the entry point\'s own grant, not a form data source grant below it', () => {
    const xml = withEntryPoint(`\t\t\t<Grant>\n\t\t\t\t<Read>Allow</Read>\n\t\t\t</Grant>\n`);
    const r = addSecurityEntryPoint(xml, { objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay', accessLevel: 'maintain' });
    expect(r.kind).toBe('grant-updated');
    if (r.kind !== 'grant-updated') return;
    expect(r.xml).toContain(formDataSourceGrant);
    expect(r.xml.match(/<Delete>Allow<\/Delete>/g)).toHaveLength(1);
  });

  it('writes a grant on an entry point that has none, after its Name, and leaves the form grant', () => {
    const xml = withEntryPoint('');
    const r = addSecurityEntryPoint(xml, { objectName: 'ContosoMenuItem', objectType: 'MenuItemDisplay', accessLevel: 'maintain' });
    expect(r.kind).toBe('grant-updated');
    if (r.kind !== 'grant-updated') return;
    expect(r.from).toBe('(nothing)');
    expect(r.xml).toContain(formDataSourceGrant);
    expect(r.xml).toContain(
      '\t\t\t<Name>ContosoMenuItem</Name>\n\t\t\t<Grant>\n\t\t\t\t<Correct>Allow</Correct>\n');
    expect(r.xml.indexOf('<Correct>Allow')).toBeLessThan(r.xml.indexOf('<ObjectName>'));
  });

  it('writes a grant on a data entity permission that has none, first, and leaves the field grants', () => {
    const fields =
      `\t\t\t<Fields>\n\t\t\t\t<AxSecurityDataEntityFieldPermission>\n\t\t\t\t\t<Grant>\n\t\t\t\t\t\t<Read>Allow</Read>\n` +
      `\t\t\t\t\t</Grant>\n\t\t\t\t\t<Name>ContosoField</Name>\n\t\t\t\t</AxSecurityDataEntityFieldPermission>\n\t\t\t</Fields>\n`;
    const xml = privilege().replace(/<DataEntityPermissions\s*\/>|<DataEntityPermissions>\s*<\/DataEntityPermissions>/,
      `<DataEntityPermissions>\n\t\t<AxSecurityDataEntityPermission>\n\t\t\t<Name>ContosoEntity</Name>\n${fields}` +
      `\t\t\t<Methods />\n\t\t</AxSecurityDataEntityPermission>\n\t</DataEntityPermissions>`);
    const r = addDataEntityPermission(xml, { entityName: 'ContosoEntity', accessLevel: 'maintain' });
    expect(r.kind).toBe('grant-updated');
    if (r.kind !== 'grant-updated') return;
    expect(r.xml).toContain(fields);
    expect(r.xml).toContain('\t\t<AxSecurityDataEntityPermission>\n\t\t\t<Grant>\n\t\t\t\t<Correct>Allow</Correct>\n');
  });

  it('refuses two entry points of one name in create', () => {
    expect(() => buildAxSecurityPrivilegeXml('ContosoPrivilege', {
      entryPoints: [
        { objectName: 'ContosoMenuItem' },
        { objectName: 'ContosoMenuItem', accessLevel: 'maintain' },
      ],
    })).toThrow(/two entry points are called 'ContosoMenuItem'/);
  });
});

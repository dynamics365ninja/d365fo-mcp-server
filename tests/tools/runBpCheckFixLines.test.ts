/**
 * The fix line run_bp_check prints under a finding whose moniker has one
 * (src/knowledge/bpMonikers/fixes.ts): once per moniker, with the menu-item kind
 * taken from the finding's path.
 */
import { describe, it, expect } from 'vitest';
import { renderFindingsSection } from '../../src/tools/sdlc/runBpCheck.js';
import { BP_MONIKER_FIXES, bpFixFor } from '../../src/knowledge/bpMonikers/fixes.js';
import { validateMoniker } from '../../src/knowledge/bpMonikers/index.js';
import { PIPELINE_PROPERTY_MONIKERS } from '../../src/tools/sdlc/bpPipelineParity.js';

describe('BP fix lines', () => {
  it('names only monikers the catalog or the pipeline property rules know', () => {
    const pipeline = new Set<string>(PIPELINE_PROPERTY_MONIKERS);
    for (const moniker of Object.keys(BP_MONIKER_FIXES)) {
      if (pipeline.has(moniker)) continue;
      expect(validateMoniker(moniker).found, moniker).toBe(true);
    }
  });

  it('prints a fix under a known moniker', () => {
    const text = renderFindingsSection('BPErrorUnknownLabel: dynamics://Table/ContosoRentEquipmentTable\n');
    expect(text).toContain('fix: Create the label with labels(action="create")');
  });

  it('prints the fix once for many findings of one moniker', () => {
    const text = renderFindingsSection(
      'BPErrorUnknownLabel: dynamics://Table/ContosoRentEquipmentTable\n' +
      'BPErrorUnknownLabel: dynamics://Table/ContosoRentEquipmentLine\n');
    expect(text.match(/fix:/g)).toHaveLength(1);
  });

  it('prints no fix for a moniker without one', () => {
    const text = renderFindingsSection('BPErrorPrivilegeNotCoveredByDuty: dynamics://SecurityPrivilege/ContosoRentMaintain\n');
    expect(text).not.toContain('fix:');
  });

  it('takes the menu-item kind from the path', () => {
    expect(bpFixFor('BPCheckMenuItemSubscriberAccessLevelPropertyNotSpecified', 'dynamics://MenuItemAction/ContosoRentPost'))
      .toContain('objectType="menu-item-action"');
    expect(bpFixFor('BPCheckMenuItemOperationalDomainPropertyUnexpected', 'dynamics://MenuItemDisplay/ContosoRent'))
      .toContain('objectType="menu-item-display"');
    expect(bpFixFor('bperrorunknownlabel')).toBeDefined();
    expect(bpFixFor(null)).toBeUndefined();
  });
});

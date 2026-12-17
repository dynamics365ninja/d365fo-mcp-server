/**
 * The data-entity-staging pattern puts copyCustomStagingToTarget where DMF looks for it.
 *
 * DMFEntityBase::copyCustomStagingToTarget asks tableHasStaticMethod(<the entity>) and calls the
 * method with callStatic; the writer reads the container as [inserted, updated]. All 25 shipped
 * entities that have the method follow that. The pattern generated an instance method returning
 * boolean on a class of its own, which an import never calls (H-066).
 */
import { describe, it, expect } from 'vitest';
import { codeGenTool } from '../../src/tools/smart/codeGen';

const run = async () => {
  const r: any = await codeGenTool({ method: 'tools/call', params: { name: 'generate_code', arguments: { pattern: 'data-entity-staging', name: 'ContosoRent' } } } as any);
  return r.content[0].text as string;
};

describe('generate_object pattern data-entity-staging', () => {
  it('makes the custom copy a static method returning a container, with no class around it', async () => {
    const text = await run();
    expect(text).toMatch(/^public static container copyCustomStagingToTarget\(DMFDefinitionGroupExecution \w+\)$/m);
    expect(text).not.toMatch(/extends DMFEntityBase|^public class/m);
    expect(text).toContain('objectType="data-entity", objectName="ContosoRentEntity", operation="add-method"');
  });

  it('returns both counts and updates only buffers it selected for update', async () => {
    const text = await run();
    expect(text).toContain('return [insertedCount, updatedCount];');
    expect(text).toContain('while select forupdate staging');
    expect(text).toContain('select firstonly forupdate target');
  });

  it('keeps a second run honest: validated rows, the other entities of the package, the counts', async () => {
    const text = await run();
    expect(text).toContain('staging.TransferStatus != DMFTransferStatus::Completed;');
    expect(text).toContain('validationLog.EntityName == _dmfDefinitionGroupExecution.Entity');
    expect(text).toContain('_dmfDefinitionGroupExecution.NoOfRecords - insertedCount - updatedCount - failedCount');
    expect(text).toContain('DMFStagingValidationLog::logText(infolog.copy(firstMessage, infologLine()))');
    expect(text).not.toContain('@TODO:LabelId');
  });

  it('validates each mapped field, because validateWrite lets an unknown foreign key through', async () => {
    expect(await run()).toContain('target.validateField(fieldNum(ContosoRent, Description))');
  });

  it('says when DMF calls it', async () => {
    expect(await run()).toContain('only while the entity has set-based processing on');
  });
});

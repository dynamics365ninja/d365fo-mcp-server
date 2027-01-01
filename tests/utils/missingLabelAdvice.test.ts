import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { missingLabelAdvice } from '../../src/utils/labelDiskCheck';
import { clearAutoDetectedModels, registerCustomModel } from '../../src/utils/modelClassifier';

const label = (model: string) => ({ labelId: 'RentTitle', labelFileId: model, model });
beforeEach(() => {
  for (const name of ['D365FO_MODEL_NAME', 'CUSTOM_MODELS', 'EXTENSION_PREFIX']) vi.stubEnv(name, '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  clearAutoDetectedModels();
});

it('gives the create call for a custom model', () => {
  registerCustomModel('ContosoExt');
  expect(missingLabelAdvice(label('ContosoExt'))).toMatch(/^Create it: labels\(action="create".*model="ContosoExt"/);
});

it('does not call an unknown model a standard one, and keeps the create call for it', () => {
  const advice = missingLabelAdvice(label('ContosoCore'));
  expect(advice).toContain('use another label');
  expect(advice).not.toContain('standard model');
  expect(advice).toContain('model="ContosoCore"');
});

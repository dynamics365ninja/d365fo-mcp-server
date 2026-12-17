/**
 * Service operations of d365fo_file modify: add-service-operation and
 * remove-service-operation.
 *
 * Both are XML-only (AxService has no bridge write path for <ServiceOperations>)
 * and go through viaXmlFallback so the reply does not credit IMetadataProvider.
 */

import { directXmlAddServiceOperation, directXmlRemoveServiceOperation, viaXmlFallback } from '../../directXmlWriters.js';
import type { ModifyOperation } from '../operation.js';
import { SERVICE_OP_SPECS } from './specs.js';

export const addServiceOperation: ModifyOperation = {
  name: 'add-service-operation',
  spec: SERVICE_OP_SPECS['add-service-operation'],
  async run({ actualFilePath, args }) {
    const operationName = (args as any).operationName;
    const bridgeResult = operationName
      ? viaXmlFallback(await directXmlAddServiceOperation(actualFilePath, {
          operationName,
          methodName: (args as any).methodName,
        }))
      : null;
    return { bridgeResult };
  },
};

export const removeServiceOperation: ModifyOperation = {
  name: 'remove-service-operation',
  spec: SERVICE_OP_SPECS['remove-service-operation'],
  async run({ actualFilePath, args }) {
    const operationName = (args as any).operationName;
    const bridgeResult = operationName
      ? viaXmlFallback(await directXmlRemoveServiceOperation(actualFilePath, { operationName }))
      : null;
    return { bridgeResult };
  },
};

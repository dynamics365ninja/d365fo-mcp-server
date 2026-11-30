export const tfvcTool = {
  name: 'tfvc',
  description: 'TFVC on the dev VM: pending changes, check-in with work items, file history and old versions. Fetch contract first.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['contract', 'status', 'add', 'delete', 'undo', 'diff', 'history', 'view', 'checkin', 'workitem', 'tfignore'] },
    },
    required: ['action'], // additional properties allowed; strict parameters come from contract
  },
};

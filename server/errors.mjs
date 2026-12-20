// Keep the human-readable error for existing clients and add machine-readable
// recovery information for clients that consume MCP structuredContent.
export function problem(error, message, action, fields = {}) {
  return Object.assign(new Error(message), { details: { error, message, action, ...fields } });
}

export function conflict(boardId, expectedRevision, currentRevision) {
  return problem('REVISION_CONFLICT', 'Revision conflict. Read the latest board before saving.',
    'Read affected shapes and reconcile changes before retrying.', { boardId, expectedRevision, currentRevision });
}

export function failure(cause, boardId) {
  const message = cause.message || 'Whiteboard operation failed.';
  const details = cause.details ?? {
    error: 'INVALID_REQUEST', message, action: 'Check the arguments and current board state.',
  };
  return { isError: true, content: [{ type: 'text', text: message }],
    structuredContent: { boardId, ...details } };
}

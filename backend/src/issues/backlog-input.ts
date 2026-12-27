import { UnprocessableEntityException } from '@nestjs/common';

export interface BacklogMove {
  issueKey: string;
  // The field that named the other issue, and its value.
  position: 'beforeKey' | 'afterKey';
  targetKey: string;
}

// Checks the body of POST /projects/{key}/backlog/rank:
// { issueKey, beforeKey } or { issueKey, afterKey }. null counts as not sent.
export function parseBacklogMove(body: Record<string, unknown>): BacklogMove {
  const sent = (field: string) =>
    body[field] !== undefined && body[field] !== null;
  const text = (field: string): string => {
    const v = body[field];
    if (typeof v !== 'string' || v.trim().length === 0) {
      throw invalidMove(field, `${field} must be an issue key`);
    }
    return v.trim();
  };

  const issueKey = text('issueKey');
  if (sent('beforeKey') === sent('afterKey')) {
    throw invalidMove('beforeKey', 'send exactly one of beforeKey or afterKey');
  }
  const position = sent('beforeKey') ? 'beforeKey' : 'afterKey';
  const targetKey = text(position);
  if (targetKey.toUpperCase() === issueKey.toUpperCase()) {
    throw invalidMove(position, `${position} must be a different issue`);
  }
  return { issueKey, position, targetKey };
}

export function invalidMove(
  field: string,
  message: string,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    statusCode: 422,
    code: 'VALIDATION_FAILED',
    field,
    fields: [field],
    message: [message],
  });
}

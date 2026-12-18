import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  428: 'Precondition Required',
  500: 'Internal Server Error',
};

// SRS 5.3 / RFC 9457: errors of the projects routes are Problem Details with a
// `code` and a `requestId`. statusCode and message stay in the body, so a client
// that reads the older error shape keeps working.
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const requestId = requestIdOf(req);

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message: string | string[] = 'Something went wrong.';
    // Every other field of the error (for example field: "key") is kept.
    let extra: Record<string, unknown> = {};

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const raw = exception.getResponse();
      const body: Record<string, unknown> =
        typeof raw === 'string' ? { message: raw } : { ...raw };
      // "error" is Nest's old status name; the Problem Details "title" replaces it.
      const { error: _error, ...rest } = body;
      extra = rest;
      if (body.message !== undefined) {
        message = body.message as string | string[];
      }
      if (typeof body.code === 'string') {
        code = body.code;
      } else if (status === 400 && Array.isArray(body.message)) {
        code = 'VALIDATION_FAILED';
      } else {
        code = (TITLES[status] ?? 'ERROR').toUpperCase().replace(/ /g, '_');
      }
    } else {
      // Details of an unexpected error stay in the log, not in the response.
      this.logger.error(
        `requestId=${requestId}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    res
      .status(status)
      .type('application/problem+json')
      .set('X-Request-Id', requestId)
      .json({
        ...extra,
        type: 'about:blank',
        title: TITLES[status] ?? 'Error',
        status,
        detail: Array.isArray(message) ? message.join('; ') : message,
        instance: req.originalUrl,
        code,
        requestId,
        statusCode: status,
        message,
      });
  }
}

function requestIdOf(req: Request): string {
  const sent = req.headers['x-request-id'];
  const value = Array.isArray(sent) ? sent[0] : sent;
  // A sent id is reused only if it is short and plain, so it cannot carry junk into logs.
  return value && /^[\w.-]{1,64}$/.test(value) ? value : randomUUID();
}

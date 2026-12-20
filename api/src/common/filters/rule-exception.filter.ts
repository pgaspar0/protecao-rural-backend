import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { EngineRuleError } from '@shared/engine';
import { Response } from 'express';
import { RuleErrorPayload, RuleException } from './rule-exception';

interface HttpExceptionObjectResponse {
  code?: unknown;
  message?: unknown;
  rule?: unknown;
  error?: unknown;
}

function defaultCodeForStatus(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'VALIDATION_ERROR';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMIT_EXCEEDED';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'BUSINESS_RULE_VIOLATION';
    default:
      return 'HTTP_ERROR';
  }
}

function defaultRuleForStatus(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'RN-VALIDATION';
    case HttpStatus.UNAUTHORIZED:
    case HttpStatus.FORBIDDEN:
      return 'RN-AUTH';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RN-SECURITY';
    default:
      return 'RN-SYSTEM';
  }
}

function normalizeMessage(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw;
  }
  if (Array.isArray(raw)) {
    const joined = raw.map((item) => String(item)).filter(Boolean).join('; ');
    if (joined.length > 0) {
      return joined;
    }
  }
  return fallback;
}

@Catch()
export class RuleExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(RuleExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (exception instanceof RuleException) {
      const status = exception.getStatus();
      const body: RuleErrorPayload = {
        code: exception.code,
        message: exception.ruleMessage,
        rule: exception.rule,
      };
      response.status(status).json(body);
      return;
    }

    if (
      exception instanceof EngineRuleError ||
      (typeof exception === 'object' &&
        exception !== null &&
        (exception as { name?: unknown }).name === 'EngineRuleError' &&
        typeof (exception as { code?: unknown }).code === 'string' &&
        typeof (exception as { rule?: unknown }).rule === 'string')
    ) {
      const engineErr = exception as EngineRuleError;
      const body: RuleErrorPayload = {
        code: engineErr.code,
        message: engineErr.message,
        rule: engineErr.rule,
      };
      response.status(HttpStatus.UNPROCESSABLE_ENTITY).json(body);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (typeof rawResponse === 'object' && rawResponse !== null) {
        const obj = rawResponse as HttpExceptionObjectResponse;
        const body: RuleErrorPayload = {
          code:
            typeof obj.code === 'string' && obj.code.length > 0
              ? obj.code
              : defaultCodeForStatus(status),
          message: normalizeMessage(obj.message, exception.message),
          rule:
            typeof obj.rule === 'string' && obj.rule.length > 0
              ? obj.rule
              : defaultRuleForStatus(status),
        };
        response.status(status).json(body);
        return;
      }

      const body: RuleErrorPayload = {
        code: defaultCodeForStatus(status),
        message:
          typeof rawResponse === 'string' && rawResponse.length > 0
            ? rawResponse
            : exception.message,
        rule: defaultRuleForStatus(status),
      };
      response.status(status).json(body);
      return;
    }

    // Erros do body-parser do Express (corpo grande demais, JSON inválido) trazem o status e não são falhas nossas.
    const bodyErr = exception as { type?: unknown; status?: unknown } | null;
    if (bodyErr && typeof bodyErr.type === 'string' && typeof bodyErr.status === 'number') {
      const tooLarge = bodyErr.type === 'entity.too.large';
      const status = tooLarge ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST;
      const body: RuleErrorPayload = tooLarge
        ? { code: 'PAYLOAD_TOO_LARGE', message: 'O pedido é grande demais. Envie só os dados de identificação, sem fotos.', rule: 'RN-SYSTEM' }
        : { code: 'VALIDATION_ERROR', message: 'O corpo do pedido não é JSON válido.', rule: 'RN-SYSTEM' };
      response.status(status).json(body);
      return;
    }

    const errMessage =
      exception instanceof Error ? exception.stack ?? exception.message : String(exception);
    this.logger.error(`Unhandled exception: ${errMessage}`);

    const body: RuleErrorPayload = {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Erro interno do servidor.',
      rule: 'RN-SYSTEM',
    };
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body);
  }
}

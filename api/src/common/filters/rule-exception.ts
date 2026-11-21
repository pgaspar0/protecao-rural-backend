import { HttpException, HttpStatus } from '@nestjs/common';

export interface RuleErrorPayload {
  code: string;
  message: string;
  rule: string;
}

export class RuleException extends HttpException {
  public readonly code: string;
  public readonly rule: string;
  public readonly ruleMessage: string;

  constructor(
    code: string,
    message: string,
    rule: string,
    status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
  ) {
    const payload: RuleErrorPayload = { code, message, rule };
    super(payload, status);
    this.code = code;
    this.rule = rule;
    this.ruleMessage = message;
  }
}

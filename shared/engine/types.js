"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EngineRuleError = void 0;
class EngineRuleError extends Error {
    code;
    rule;
    constructor(code, message, rule) {
        super(message);
        this.name = 'EngineRuleError';
        this.code = code;
        this.rule = rule;
        Object.setPrototypeOf(this, new.target.prototype);
    }
}
exports.EngineRuleError = EngineRuleError;
//# sourceMappingURL=types.js.map
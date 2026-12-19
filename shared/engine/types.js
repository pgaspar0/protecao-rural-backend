"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PCT_OF_NORMAL_PLACEHOLDER = exports.EngineRuleError = void 0;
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
exports.PCT_OF_NORMAL_PLACEHOLDER = 'POR_LOCALIZACAO';
//# sourceMappingURL=types.js.map
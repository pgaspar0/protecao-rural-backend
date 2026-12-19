import { ReceiptPayloadInput, ReceiptVerificationResult, VerificationReceipt } from './types';
export declare function canonicalJson(value: unknown): string;
export declare function createVerificationReceipt(input: ReceiptPayloadInput): VerificationReceipt;
export declare function verifyVerificationReceipt(receipt: VerificationReceipt): ReceiptVerificationResult;

import { ProductSchemaConfig, ProductWindowConfig } from './types';
export declare function indexPctOfNormal(rainfallMm: string, normalMm: string): string;
export declare function resolveWindowForNormal(windowCfg: ProductWindowConfig, normalMm: string): ProductWindowConfig;
export declare function isUnresolvedPctWindow(windowCfg: ProductWindowConfig): boolean;
export declare function resolveConfigForNormals(config: ProductSchemaConfig, normalsByWindowId: Record<string, string>): ProductSchemaConfig;

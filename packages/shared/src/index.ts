// `@sb/shared`: safe for every app, including the phone bundle (no zod, no Node APIs).
// Validation lives in `@sb/shared/data` and `@sb/shared/validate`, file loading in `@sb/shared/node`.
export * from './protocol';
export * from './client';
export * from './glyph';
export * from './attackGeometry';
export type * from './data/schema';
export * from './recognizer';

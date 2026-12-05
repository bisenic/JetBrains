// `@sb/shared/data`: zod schemas and validation for data/*.json. Pulls in zod, so the phone
// controller should import only the types (from `@sb/shared`) unless it really validates.
export * from './schema';
export * from './parse';
export * from './templates';

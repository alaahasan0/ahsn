// Minimal resolver so Node's native TypeScript support can load extensionless imports
// and the '@/…' path alias used across src/ (see tsconfig.json).
import { pathToFileURL } from 'node:url';
import { resolve as resolvePath } from 'node:path';

const SRC = resolvePath(new URL('.', import.meta.url).pathname, '../src');

export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) specifier = pathToFileURL(resolvePath(SRC, specifier.slice(2))).href;
  try {
    return await next(specifier, context);
  } catch (err) {
    if (specifier.startsWith('.') || specifier.startsWith('file:')) {
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        try {
          return await next(specifier + ext, context);
        } catch {}
      }
    }
    throw err;
  }
}

import { resolve } from 'path';

// TypeScript compiles this import to require() in the CommonJS build.
export default function importFile(filePath: string) {
  return import(resolve(filePath));
}

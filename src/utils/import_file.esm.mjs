import { pathToFileURL } from 'node:url';

export default function importFile(filePath) {
  return import(pathToFileURL(filePath).href);
}

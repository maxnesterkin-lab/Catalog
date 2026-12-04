'use strict';

const fs = require('node:fs');
const path = require('node:path');

function within(root,file) {
  const relative = path.relative(root,file);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..'+path.sep));
}

function readImportSnapshot(filename,source) {
  if (!filename || !path.isAbsolute(filename)) throw Error('Set CATALOG_IMPORT_PATH to an absolute path to a private JSON snapshot');
  const file = fs.realpathSync(filename);
  const roots = [fs.realpathSync(path.join(__dirname,'..')),fs.realpathSync(source)];
  if (roots.some(root=>within(root,file))) throw Error('The import snapshot must be outside the application and HTTP source directories');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077))) {
    throw Error('The import snapshot must be a private regular file (0600 on Linux)');
  }
  try {
    return JSON.parse(fs.readFileSync(file,'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw Error('Invalid catalog snapshot JSON');
    throw error;
  }
}

module.exports = { readImportSnapshot };

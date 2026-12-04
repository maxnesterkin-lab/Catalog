'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readImportSnapshot } = require('../src/catalog-import.cjs');

const supplied = process.env.CATALOG_TEST_SNAPSHOT;
if (!supplied || !path.isAbsolute(supplied)) {
  throw Error('Set CATALOG_TEST_SNAPSHOT to the absolute path of the authorized private reference fixture. Use npm run test:private for a synthetic standalone check.');
}
const file = fs.realpathSync(supplied);
const data = readImportSnapshot(file,path.join(__dirname,'../source'));
module.exports = { file,data };

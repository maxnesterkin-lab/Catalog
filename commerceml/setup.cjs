'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const dir = path.join(os.homedir(),'.sever-cml-test');
const config = path.join(dir,'config.json');
fs.mkdirSync(dir,{recursive:true,mode:0o700});
const stat = fs.lstatSync(dir);
if (!stat.isDirectory() || process.platform !== 'win32' && (stat.uid !== process.getuid() || stat.mode & 0o077)) throw Error('Private directory required');
fs.writeFileSync(config,JSON.stringify({user:'cml-' + crypto.randomBytes(8).toString('hex'),
  password:crypto.randomBytes(32).toString('base64url'),storage:path.join(dir,'sessions')},null,2),{flag:'wx',mode:0o600});
console.log('Private configuration created at',config);

'use strict';

const { stdin, stdout } = require('node:process');
const { Writable } = require('node:stream');
const { createInterface } = require('node:readline/promises');
const { manageLocalAdministrator, minimumPasswordLength } = require('./admin-auth.cjs');

async function promptAdministrator(db, mode) {
  if (!stdin.isTTY || !stdout.isTTY) throw Error('Запустите команду в интерактивном терминале.');
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (muted) done();
      else stdout.write(chunk, encoding, done);
    },
  });
  const reader = createInterface({ input: stdin, output, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  reader.on('SIGINT', () => cancel.abort());
  reader.on('close', () => cancel.abort());
  const ask = prompt => reader.question(prompt, { signal: cancel.signal });
  function hidden(prompt) {
    stdout.write(prompt);
    muted = true;
    return ask('').finally(() => { muted = false; stdout.write('\n'); });
  }
  try {
    if (mode === 'recover') {
      const confirmed = await ask('Введите RECOVER для восстановления доступа: ');
      if (confirmed !== 'RECOVER') throw Error('Восстановление отменено.');
    }
    const login = await ask('Логин: ');
    const displayName = await ask('Отображаемое имя: ');
    const password = await hidden('Новый пароль (от ' + minimumPasswordLength + ' символов): ');
    if (password !== await hidden('Повторите пароль: ')) throw Error('Пароли не совпадают.');
    const id = await manageLocalAdministrator(db, mode, { login, displayName, password });
    console.log('Доступ администратора готов · ID ' + id);
  } finally { reader.close(); }
}

module.exports = { promptAdministrator };

'use strict';

const { transaction } = require('./db.cjs');
const { recordOperation, AdminWriteError } = require('./admin-overrides.cjs');
const { permission } = require('./admin-access.cjs');
const { minimumPasswordLength } = require('./admin-auth.cjs');

const config = {
  schedule: {
    permission: permission.scheduleManage,
    fallback: { stockMinutes: 15, fullTime: '' },
    parse(input) {
      if (!Number.isInteger(input?.stockMinutes) || input.stockMinutes < 5 || input.stockMinutes > 1440 ||
        typeof input.fullTime !== 'string' || (input.fullTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.fullTime))) {
        throw new AdminWriteError(400, 'Укажите интервал от 5 до 1440 минут и время полного обновления в формате ЧЧ:ММ.');
      }
      return { stockMinutes: input.stockMinutes, fullTime: input.fullTime };
    },
  },
  system: {
    permission: permission.systemManage,
    fallback: { productPageSize: 25 },
    parse(input) {
      if (![10, 25, 50, 100].includes(input?.productPageSize)) throw new AdminWriteError(400, 'Выберите допустимый размер страницы.');
      return { productPageSize: input.productPageSize };
    },
  },
};

function createAuthRoutes(db, auth, runSync) {
  const preference = key => JSON.parse(db.prepare('SELECT value FROM admin_preference WHERE key=?').get(key)?.value
    ?? JSON.stringify(config[key].fallback));
  let running = false;

  async function handle({ route, method, req, json, readJson }) {
    const headers = req.headers;
    const get = method === 'GET' || method === 'HEAD';
    if (route === '/auth/login' && method === 'POST') {
      const sessionCookie = await auth.login(await readJson(req, 2048), req);
      return json(200, { ok: true }, { 'Set-Cookie': sessionCookie });
    }
    const actor = auth.required(headers);
    if (route === '/auth/session' && get) return json(200, { ...auth.identity(actor),
      credentialMinLength: minimumPasswordLength, syncAvailable: Boolean(runSync), productPageSize: preference('system').productPageSize });
    if (route === '/auth/logout' && method === 'POST') return json(200, { ok: true }, { 'Set-Cookie': auth.logout(req) });
    if (route === '/auth/profile' && method === 'PATCH') {
      return json(200, auth.renameSelf(await readJson(req, 2048), headers));
    }
    if (route === '/auth/password' && method === 'POST') {
      await auth.changePassword(await readJson(req, 4096), headers);
      return json(200, { ok: true }, { 'Set-Cookie': auth.logout(req) });
    }
    if (route === '/accounts') {
      auth.required(headers, permission.accountsManage);
      if (get) return json(200, auth.list());
      if (method === 'POST') return json(201, await auth.create(await readJson(req, 4096), headers));
    }
    const unlockId = /^\/accounts\/(\d{1,15})\/unlock$/.exec(route)?.[1];
    if (unlockId && method === 'POST') return json(200, auth.unlock(Number(unlockId), headers));
    const accountId = /^\/accounts\/(\d{1,15})$/.exec(route)?.[1];
    if (accountId && method === 'PATCH') {
      auth.required(headers, permission.accountsManage);
      return json(200, await auth.update(Number(accountId), await readJson(req, 4096), headers));
    }
    const key = /^\/settings\/(schedule|system)$/.exec(route)?.[1];
    if (key) {
      auth.required(headers, config[key].permission);
      if (get) return json(200, preference(key));
      if (method === 'PUT') {
        const after = config[key].parse(await readJson(req, 2048));
        transaction(db, () => {
          const user = auth.required(headers, config[key].permission);
          const before = preference(key);
          if (JSON.stringify(before) === JSON.stringify(after)) return;
          db.prepare(`INSERT INTO admin_preference(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
            .run(key, JSON.stringify(after));
          const label = key === 'schedule' ? 'Расписание' : 'Размер страницы товаров';
          const summary = setting => key === 'schedule'
            ? setting.stockMinutes + ' мин. · ' + (setting.fullTime || 'Полное обновление без времени')
            : String(setting.productPageSize);
          recordOperation(db, 'settings', [{ action: 'Настройка изменена', field: label, before: summary(before), after: summary(after) }], user);
        });
        return json(200, after);
      }
    }
    if (route === '/sync/start' && method === 'POST') {
      auth.required(headers, permission.syncRun);
      if (!runSync) throw new AdminWriteError(503, 'Ручной запуск выключен в этом экземпляре.');
      const { mode } = (await readJson(req, 2048)) ?? {};
      if (!['stock', 'full'].includes(mode)) throw new AdminWriteError(400, 'Выберите тип синхронизации.');
      const user = auth.required(headers, permission.syncRun);
      if (running) throw new AdminWriteError(409, 'Синхронизация уже выполняется.');
      transaction(db, () => recordOperation(db, 'sync', [
        { action: 'Запрос на синхронизацию', field: 'Режим', after: mode === 'stock' ? 'Остатки' : 'Полное обновление' },
      ], user));
      running = true;
      // The core writes its own sync journal. Keep internal failures and credentials out of HTTP responses.
      Promise.resolve().then(() => runSync(mode)).catch(() => {}).finally(() => { running = false; });
      return json(202, { accepted: true });
    }
    throw new AdminWriteError(405, 'Действие недоступно.');
  }
  return handle;
}

module.exports = { createAuthRoutes };

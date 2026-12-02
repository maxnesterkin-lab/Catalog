'use strict';

const { paged, PaginationError } = require('./update-script');
const { PRICE_LOOKUP_LIMIT } = require('./price-recovery');

const FOLDER_LIMIT = 4;
const PAGE_LIMIT = 2;
const REQUEST_LIMIT = FOLDER_LIMIT * PAGE_LIMIT + PRICE_LOOKUP_LIMIT * 2;

function localFailure(error) {
  if (error instanceof PaginationError) return 'incomplete_folder';
  if (error.code === 'SABY_NETWORK') return 'network';
  if (error.code === 'SABY_RESPONSE') return 'invalid_response';
  if ([400, 404, 422].includes(error.status) || error.status >= 500) return 'http_' + error.status;
  return null;
}

function requestErrors(metrics) {
  return Object.entries(metrics.statuses ?? {}).reduce((sum, [status, count]) =>
    sum + (status === 'network' || Number(status) >= 400 ? count : 0), 0);
}

function startRecovery(api, report) {
  const started = Date.now();
  const first = api.count();
  const initialErrors = requestErrors(api.metrics());
  Object.assign(report, { limit: REQUEST_LIMIT, folders: [], recoveredIds: [], requests: 0 });
  let stopped = false;
  const scoped = {
    async get(endpoint, params) {
      if (stopped || api.count() - first >= REQUEST_LIMIT) throw Error('Recovery request budget exceeded');
      try {
        return await api.get(endpoint, params, { singleAttempt: true });
      } catch (error) {
        if (error.status === 429 || error.status === 401) {
          stopped = true;
          report.stopped = error.status === 429 ? 'rate_limited' : 'token_expired';
        }
        throw error;
      }
    },
  };
  return {
    api: scoped,
    available: () => !stopped && api.count() - first < REQUEST_LIMIT,
    async folders(pending, accept) {
      for (const [folder, ids] of pending) {
        if (report.folders.length >= FOLDER_LIMIT || stopped) break;
        const entry = { folder, ids: [...ids] };
        report.folders.push(entry);
        let rows;
        try {
          rows = await paged(scoped, { folder, withBalance: false }, 30, PAGE_LIMIT);
        } catch (error) {
          entry.status = localFailure(error) || report.stopped;
          if (!entry.status) throw error;
          continue;
        }
        entry.status = 'complete';
        accept(folder, rows, ids);
      }
    },
    finish() {
      report.requests = api.count() - first;
      report.errors = requestErrors(api.metrics()) - initialErrors;
      report.elapsedMs = Date.now() - started;
    },
  };
}

module.exports = { localFailure, requestErrors, startRecovery };

import api from './api';
import { buildScopedQueryString } from '../utils/shopScope';

const withQuery = (path, params) => {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '')).toString();
  return query ? `${path}?${query}` : path;
};
/** Costs recorded here become expenses, which belong to the branch being viewed. */
const withBranch = (path) => {
  const query = buildScopedQueryString({});
  return query ? `${path}?${query}` : path;
};

/** Bank and mobile money accounts, their statements, and reconciliations. Covers the whole business. */
const bankingService = {
  getAccounts: () => api.get('/banking/accounts'),
  addAccount: (payload) => api.post('/banking/accounts', payload),
  updateAccount: (id, payload) => api.put(`/banking/accounts/${id}`, payload),
  setMethods: (methods) => api.put('/banking/methods', { methods }),
  getCategories: () => api.get('/banking/categories'),
  getRecorded: () => api.get('/banking/entries'),
  recordMoney: (payload) => api.post(withBranch('/banking/entries'), payload),
  undoMoney: (id) => api.post(`/banking/entries/${id}/undo`),

  getBookLines: (accountId, params = {}) => api.get(withQuery(`/banking/accounts/${accountId}/book-lines`, params)),
  getStatementLines: (accountId, params = {}) => api.get(withQuery(`/banking/accounts/${accountId}/statement`, params)),
  /** Without `commit` this only shows what is in the file. */
  readStatement: (accountId, file, { mapping = null, commit = false } = {}) => {
    const form = new FormData();
    form.append('file', file);
    if (mapping) form.append('mapping', JSON.stringify(mapping));
    if (commit) form.append('commit', 'true');
    return api.post(`/banking/accounts/${accountId}/statement`, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 });
  },
  undoImport: (importId) => api.post(`/banking/imports/${importId}/undo`),
  match: (matches) => api.post('/banking/statement-lines/match', { matches }),
  addFromLine: (lineId, payload) => api.post(withBranch(`/banking/statement-lines/${lineId}/add`), payload),
  undoLine: (lineId) => api.post(`/banking/statement-lines/${lineId}/undo`),
  ignoreLine: (lineId) => api.post(`/banking/statement-lines/${lineId}/exclude`),

  getReconciliations: (accountId) => api.get(`/banking/accounts/${accountId}/reconciliations`),
  startReconciliation: (accountId, payload) => api.post(`/banking/accounts/${accountId}/reconciliations`, payload),
  getReconciliation: (id) => api.get(`/banking/reconciliations/${id}`),
  updateReconciliation: (id, payload) => api.put(`/banking/reconciliations/${id}`, payload),
  setCleared: (id, lineIds, isCleared) => api.post(`/banking/reconciliations/${id}/clear`, { lineIds, isCleared }),
  finishReconciliation: (id) => api.post(`/banking/reconciliations/${id}/finish`),
  undoReconciliation: (id) => api.post(`/banking/reconciliations/${id}/undo`),
};

export default bankingService;

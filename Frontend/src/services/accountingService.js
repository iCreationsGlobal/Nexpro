import api from './api';

const getAccounts = async (params = {}) => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '' && value !== 'all') {
      query.append(key, value);
    }
  });
  const queryString = query.toString();
  return api.get(queryString ? `/accounting/accounts?${queryString}` : '/accounting/accounts');
};

const createAccount = async (payload) => api.post('/accounting/accounts', payload);

const updateAccount = async (id, payload) => api.put(`/accounting/accounts/${id}`, payload);

const deleteAccount = async (id) => api.delete(`/accounting/accounts/${id}`);

const getJournalEntries = async (params = {}) => {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '' && value !== 'all') {
      query.append(key, value);
    }
  });
  const queryString = query.toString();
  return api.get(queryString ? `/accounting/journal?${queryString}` : '/accounting/journal');
};

const getJournalEntry = async (id) => api.get(`/accounting/journal/${id}`);

const createJournalEntry = async (payload) => api.post('/accounting/journal', payload);

const postJournalEntry = async (id) => api.patch(`/accounting/journal/${id}/post`);

const deleteJournalEntry = async (id) => api.delete(`/accounting/journal/${id}`);

const getTrialBalance = async (params = {}) => {
  const query = new URLSearchParams(params);
  const queryString = query.toString();
  return api.get(queryString ? `/accounting/trial-balance?${queryString}` : '/accounting/trial-balance');
};

const getAccountSummary = async () => api.get('/accounting/accounts/summary');

const getRecurringJournals = async () => api.get('/accounting/recurring-journals');
const createRecurringJournal = async (payload) => api.post('/accounting/recurring-journals', payload);
const updateRecurringJournal = async (id, payload) => api.put(`/accounting/recurring-journals/${id}`, payload);
const deleteRecurringJournal = async (id) => api.delete(`/accounting/recurring-journals/${id}`);
const runRecurringJournalNow = async (id) => api.post(`/accounting/recurring-journals/${id}/run-now`);
const runDueRecurringJournals = async (payload = {}) => api.post('/accounting/recurring-journals/run-due', payload);
const getRecurringJournalRuns = async (params = {}) => {
  const query = new URLSearchParams(params);
  const queryString = query.toString();
  return api.get(queryString ? `/accounting/recurring-journals-runs?${queryString}` : '/accounting/recurring-journals-runs');
};

const getBooksCheck = async () => api.get('/accounting/books-check');
const postMissingEntries = async () => api.post('/accounting/books-check/post-missing');
const previewPastCorrections = async () => api.get('/accounting/books-check/past-corrections', { timeout: 180000 });
const getOpeningBalances = async () => api.get('/accounting/opening-balances');
const saveOpeningBalances = async (payload) => api.put('/accounting/opening-balances', payload);

const getLedgerReport = async (report, params) => api.get(`/accounting/reports/${report}?${new URLSearchParams(params)}`);
const getLedgerTransactions = async (params) => api.get(`/accounting/reports/transactions?${new URLSearchParams(params)}`);

const getMonthClosing = async (month) => api.get(month ? `/accounting/closing?month=${month}` : '/accounting/closing');
const closeMonth = async (month) => api.post('/accounting/closing', { month }, { timeout: 180000 });
const reopenMonth = async (payload) => api.post('/accounting/closing/reopen', payload);

const getAuditTrail = async (params) => api.get(`/accounting/audit?${new URLSearchParams(params)}`);

const getFixedAssets = async () => api.get('/accounting/assets');
const getFixedAssetOptions = async () => api.get('/accounting/assets/options');
const getFixedAsset = async (id) => api.get(`/accounting/assets/${id}`);
const addFixedAsset = async (payload) => api.post('/accounting/assets', payload, { timeout: 60000 });
const updateFixedAsset = async (id, payload) => api.put(`/accounting/assets/${id}`, payload);
const deleteFixedAsset = async (id) => api.delete(`/accounting/assets/${id}`);
const disposeFixedAsset = async (id, payload) => api.post(`/accounting/assets/${id}/dispose`, payload);
const undoFixedAssetDisposal = async (id) => api.post(`/accounting/assets/${id}/undo-disposal`);

const getBudget = async (year) => api.get(`/accounting/budget?year=${year}`);
const saveBudget = async (payload) => api.put('/accounting/budget', payload);

export default {
  getBudget,
  saveBudget,
  getFixedAssets,
  getFixedAssetOptions,
  getFixedAsset,
  addFixedAsset,
  updateFixedAsset,
  deleteFixedAsset,
  disposeFixedAsset,
  undoFixedAssetDisposal,
  getAuditTrail,
  getMonthClosing,
  closeMonth,
  reopenMonth,
  getLedgerReport,
  getLedgerTransactions,
  getBooksCheck,
  postMissingEntries,
  previewPastCorrections,
  getOpeningBalances,
  saveOpeningBalances,
  getAccounts,
  createAccount,
  updateAccount,
  deleteAccount,
  getJournalEntries,
  getJournalEntry,
  createJournalEntry,
  postJournalEntry,
  deleteJournalEntry,
  getTrialBalance,
  getAccountSummary,
  getRecurringJournals,
  createRecurringJournal,
  updateRecurringJournal,
  deleteRecurringJournal,
  runRecurringJournalNow,
  runDueRecurringJournals,
  getRecurringJournalRuns
};






const express = require('express');
const {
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
  getRecurringJournalRuns,
  getBooksCheck,
  postMissingEntries,
  getOpeningBalances,
  saveOpeningBalances,
  previewPastCorrections,
  getAuditTrail,
  getMonthClosing,
  closeMonth,
  reopenMonth,
  getLedgerReport,
  getLedgerTransactions,
  getFixedAssets,
  getFixedAssetOptions,
  getFixedAsset,
  addFixedAsset,
  updateFixedAsset,
  deleteFixedAsset,
  disposeFixedAsset,
  undoFixedAssetDisposal,
  getBudget,
  saveBudget
} = require('../controllers/accountingController');
const { protect, authorize } = require('../middleware/auth');
const { tenantContext } = require('../middleware/tenant');

const router = express.Router();

router.use(protect);
router.use(tenantContext);

router
  .route('/accounts')
  .get(getAccounts)
  .post(authorize('admin', 'manager'), createAccount);

router
  .route('/accounts/:id')
  .put(authorize('admin', 'manager'), updateAccount)
  .delete(authorize('admin', 'manager'), deleteAccount);

router
  .route('/journal')
  .get(getJournalEntries)
  .post(authorize('admin', 'manager'), createJournalEntry);

router
  .route('/journal/:id')
  .get(getJournalEntry)
  .delete(authorize('admin', 'manager'), deleteJournalEntry);

router.patch('/journal/:id/post', authorize('admin', 'manager'), postJournalEntry);

router.get('/trial-balance', getTrialBalance);
router.get('/accounts/summary', getAccountSummary);

router
  .route('/recurring-journals')
  .get(getRecurringJournals)
  .post(authorize('admin', 'manager'), createRecurringJournal);

router
  .route('/recurring-journals/:id')
  .put(authorize('admin', 'manager'), updateRecurringJournal)
  .delete(authorize('admin', 'manager'), deleteRecurringJournal);

router.post('/recurring-journals/:id/run-now', authorize('admin', 'manager'), runRecurringJournalNow);
router.post('/recurring-journals/run-due', authorize('admin', 'manager'), runDueRecurringJournals);
router.get('/recurring-journals-runs', getRecurringJournalRuns);

router.get('/books-check', authorize('admin', 'manager'), getBooksCheck);
router.post('/books-check/post-missing', authorize('admin', 'manager'), postMissingEntries);
router.get('/books-check/past-corrections', authorize('admin', 'manager'), previewPastCorrections);
router
  .route('/opening-balances')
  .get(authorize('admin', 'manager'), getOpeningBalances)
  .put(authorize('admin', 'manager'), saveOpeningBalances);

// Managers are on it too, so only admins see it.
router.get('/audit', authorize('admin'), getAuditTrail);

router
  .route('/closing')
  .get(authorize('admin', 'manager'), getMonthClosing)
  .post(authorize('admin', 'manager'), closeMonth);
router.post('/closing/reopen', authorize('admin'), reopenMonth);

router
  .route('/assets')
  .get(authorize('admin', 'manager'), getFixedAssets)
  .post(authorize('admin', 'manager'), addFixedAsset);
router.get('/assets/options', authorize('admin', 'manager'), getFixedAssetOptions);
router
  .route('/assets/:id')
  .get(authorize('admin', 'manager'), getFixedAsset)
  .put(authorize('admin', 'manager'), updateFixedAsset)
  .delete(authorize('admin', 'manager'), deleteFixedAsset);
router.post('/assets/:id/dispose', authorize('admin', 'manager'), disposeFixedAsset);
router.post('/assets/:id/undo-disposal', authorize('admin', 'manager'), undoFixedAssetDisposal);

router
  .route('/budget')
  .get(authorize('admin', 'manager'), getBudget)
  .put(authorize('admin', 'manager'), saveBudget);

router.get('/reports/transactions', authorize('admin', 'manager'), getLedgerTransactions);
router.get('/reports/:report', authorize('admin', 'manager'), getLedgerReport);

module.exports = router;




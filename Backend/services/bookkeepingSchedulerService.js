const cron = require('node-cron');
const { Setting } = require('../models');
const { registerBookkeepingHooks } = require('./bookkeepingHooks');
const bookkeepingService = require('./bookkeepingService');
const { postMissing, resyncChanged } = require('./bookkeepingCheckService');
const fixedAssetService = require('./fixedAssetService');

const HOUR_MS = 60 * 60 * 1000;

/** Retries anything that did not reach the books, so a failed posting never stays hidden. */
class BookkeepingSchedulerService {
  constructor() {
    this.isRunning = false;
  }

  async run(lookbackMs) {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const settings = await Setting.findAll({ where: { key: bookkeepingService.SETTING_KEY }, attributes: ['tenantId'], raw: true });
      for (const { tenantId } of settings) {
        if (!tenantId) continue;
        try {
          // eslint-disable-next-line no-await-in-loop
          await resyncChanged(tenantId, new Date(Date.now() - lookbackMs));
          // eslint-disable-next-line no-await-in-loop
          const { failed } = await postMissing(tenantId);
          if (failed.length) console.error('[Bookkeeping] Could not post', { tenantId, failed: failed.slice(0, 5), count: failed.length });
        } catch (error) {
          console.error('[Bookkeeping] Sweep failed for a workspace:', { tenantId, error: error?.message || error });
        }
      }
      await fixedAssetService.postAllDepreciation();
    } catch (error) {
      console.error('[Bookkeeping] Sweep failed:', error?.message || error);
    } finally {
      this.isRunning = false;
    }
  }

  start() {
    registerBookkeepingHooks();
    // Every 20 minutes for recent changes, and once a night for the last week.
    cron.schedule('7,27,47 * * * *', () => this.run(HOUR_MS));
    cron.schedule('40 1 * * *', () => this.run(7 * 24 * HOUR_MS));
  }
}

module.exports = new BookkeepingSchedulerService();

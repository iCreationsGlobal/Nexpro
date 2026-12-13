/**
 * ABS POS (offline Windows POS) licences.
 * - publicRouter, at /api/public/pos: installer download and online purchase for the website
 * - adminRouter, at /api/admin/pos-licences: the control panel (billing.view / billing.manage)
 */
const express = require('express');
const { protect, requirePlatformAdmin } = require('../middleware/auth');
const { loadPlatformAdminPermissions, requirePlatformAdminPermission } = require('../middleware/platformAdminPermissions');
const { posLicenceCheckoutLimiter, posLicenceLookupLimiter } = require('../middleware/rateLimiter');
const controller = require('../controllers/posLicenceController');

const publicRouter = express.Router();
publicRouter.get('/info', controller.getInfo);
publicRouter.get('/download', controller.download);
publicRouter.get('/machine/:machineCode', posLicenceLookupLimiter, controller.getMachine);
publicRouter.post('/checkout', posLicenceCheckoutLimiter, controller.startCheckout);
publicRouter.get('/checkout/:reference', posLicenceLookupLimiter, controller.getCheckout);

const adminRouter = express.Router();
adminRouter.use(protect);
adminRouter.use(requirePlatformAdmin);
adminRouter.use(loadPlatformAdminPermissions);
const canView = requirePlatformAdminPermission('billing.view');
const canManage = requirePlatformAdminPermission('billing.manage');
adminRouter.get('/', canView, controller.listLicences);
adminRouter.get('/payments', canView, controller.listPayments);
adminRouter.post('/issue', canManage, controller.issueLicence);
adminRouter.post('/support-code', canManage, controller.makeSupportCode);
adminRouter.get('/:id', canView, controller.getLicence);
adminRouter.post('/:id/send', canManage, controller.resendCode);
adminRouter.patch('/:id', canManage, controller.updateLicence);

module.exports = { publicRouter, adminRouter };

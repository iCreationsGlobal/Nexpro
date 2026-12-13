/**
 * ABS POS licences: the website's download and checkout (public) and the control panel's
 * licence admin (platform admins). The work is in services/posLicenceService.js.
 */
const service = require('../services/posLicenceService');

/** Wraps a handler: user-facing errors go back with their status, anything else to the error handler. */
const handle = (fn) => async (req, res, next) => {
  try {
    const result = await fn(req, res);
    if (result !== undefined) res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error instanceof service.PosLicenceError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    return next(error);
  }
  return undefined;
};

// Website (public)
exports.getInfo = handle(async () => ({ data: service.publicInfo() }));

exports.download = (req, res, next) => {
  const file = service.installerFile(req.query.arch);
  if (!file) {
    return res.status(404).json({ success: false, message: 'The ABS POS download is not ready yet. Please try again later.' });
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.download(file.path, file.file, (error) => {
    if (error && !res.headersSent) next(error);
  });
};

exports.getMachine = handle(async (req) => ({ data: await service.machineInfo(req.params.machineCode) }));
exports.startCheckout = handle(async (req) => ({ data: await service.startCheckout(req.body) }));
exports.getCheckout = handle(async (req) => ({ data: await service.checkoutResult(req.params.reference) }));

// Control panel (platform admin)
exports.listLicences = handle(async (req) => service.listLicences(req.query));
exports.listPayments = handle(async (req) => service.listPayments(req.query));
exports.getLicence = handle(async (req) => ({ data: await service.licenceDetail(req.params.id) }));
exports.issueLicence = handle(async (req) => ({ data: await service.issueByAdmin(req.body, req.user) }));
exports.makeSupportCode = handle(async (req) => ({ data: await service.supportCode(req.body, req.user) }));
exports.resendCode = handle(async (req) => ({ data: await service.resend(req.params.id, req.body?.channel) }));
exports.updateLicence = handle(async (req) => ({ data: await service.updateDetails(req.params.id, req.body) }));

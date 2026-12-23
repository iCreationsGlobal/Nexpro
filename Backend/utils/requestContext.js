/** Lets code far from a request, such as model hooks, see who made it. */
const { AsyncLocalStorage } = require('async_hooks');

const storage = new AsyncLocalStorage();

/** The user is read when asked for, since signing in is checked later than this runs. */
const requestContext = (req, res, next) => storage.run({ req }, next);

/** @returns {{ userId: string|null, userName: string|null, isSupport: boolean }} */
const getActor = () => {
  const req = storage.getStore()?.req;
  return { userId: req?.user?.id || null, userName: req?.user?.name || null, isSupport: !!req?.isSupportAccess };
};

module.exports = { requestContext, getActor };

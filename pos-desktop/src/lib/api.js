/** Talks to the database through the app (see electron/api.js). */
export class ApiError extends Error {
  constructor(message, { details, code } = {}) {
    super(message);
    this.details = details;
    this.code = code;
  }
}

const listeners = new Set();
/** Called when the app says nobody is signed in (it was restarted, or the session ended). */
export const onSignedOut = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export async function call(method, args) {
  if (!window.absPos) throw new ApiError('ABS POS must be opened as the desktop app.');
  const result = await window.absPos.call(method, args);
  if (result?.ok) return result.data;
  if (result?.code === 'signed_out') listeners.forEach((fn) => fn());
  throw new ApiError(result?.error || 'Something went wrong.', result || {});
}

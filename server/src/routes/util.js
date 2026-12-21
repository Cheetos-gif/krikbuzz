// Express 4 does not catch rejected promises from async handlers; this forwards them to the error handler.
export const asyncRoute = (fn) => (req, res, next) => fn(req, res).catch(next);

// Throw from inside a handler to answer with a specific status.
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * The request is valid but clashes with the current state (HTTP 409): e.g. an
 * intro for a startup that doesn't match the thesis, or a second active deal.
 * The message says what is in the way.
 */
export class ConflictError extends Error {}

/** Something the request names doesn't exist (HTTP 404). */
export class NotFoundError extends Error {}

import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

// PostgreSQL error codes that are a client-visible outcome rather than a server fault.
const PG_ERRORS = {
  23505: ['CONFLICT', 'This record already exists.'],
  23514: ['CONFLICT', 'The change is not allowed for this record.'],
  '40P01': ['CONFLICT', 'The record was busy. Try again.'],
};

function translate(error) {
  if (error instanceof AppError) return error;
  if (error.type && error.status >= 400 && error.status < 500) {
    // body-parser errors (malformed JSON, too large, unsupported charset)
    return new AppError('VALIDATION_ERROR', 'The request body could not be read.', { status: error.status });
  }
  const known = PG_ERRORS[error.code];
  return known ? new AppError(...known) : new AppError('INTERNAL', 'Something went wrong.');
}

export function errorHandler(error, req, res, next) {
  const safe = translate(error);
  if (safe.code === 'INTERNAL') {
    logger.error('unhandled error', { requestId: req.id, error: error.message, stack: error.stack });
  }
  if (res.headersSent) return next(error);
  res.status(safe.status).json({
    success: false,
    error: { code: safe.code, message: safe.message, details: safe.details },
    requestId: req.id,
  });
}

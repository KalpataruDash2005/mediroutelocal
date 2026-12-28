import { ERROR_STATUS } from '../constants/index.js';

export class AppError extends Error {
  constructor(code, message, { details, status } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status ?? ERROR_STATUS[code] ?? 500;
    this.details = details;
  }
}

export const notFound = (what = 'Resource') => new AppError('NOT_FOUND', `${what} not found.`);
export const conflict = (message) => new AppError('CONFLICT', message);
export const forbidden = (message = 'You are not allowed to do this.') => new AppError('FORBIDDEN', message);
export const invalid = (message, details) => new AppError('VALIDATION_ERROR', message, { details });
export const unauthenticated = (message = 'Authentication is required.') =>
  new AppError('UNAUTHENTICATED', message);
export const versionConflict = () =>
  new AppError('VERSION_CONFLICT', 'The incident changed since you loaded it. Reload and try again.');

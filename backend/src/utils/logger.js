import { env } from '../config/env.js';

// One JSON object per line. Never pass request bodies, headers, tokens or passwords.
function write(level, message, fields) {
  if (env.NODE_ENV === 'test' && !process.env.LOG_IN_TEST) return;
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...fields });
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
}

export const logger = {
  info: (message, fields) => write('info', message, fields),
  warn: (message, fields) => write('warn', message, fields),
  error: (message, fields) => write('error', message, fields),
};

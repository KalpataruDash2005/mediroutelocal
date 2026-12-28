import { z } from 'zod';
import { invalid } from '../utils/errors.js';

const nothing = z.strictObject({});

/** Validates params, query and body with strict zod schemas; output lands in `req.validated`. */
export function validateRequest({ params, query, body, headers } = {}) {
  return (req, _res, next) => {
    const parts = {
      params: [params ?? z.object({}), req.params],
      query: [query ?? nothing, req.query ?? {}],
      body: [body ?? nothing, req.body ?? {}],
      // Headers are never strict: clients and proxies add their own.
      headers: [headers ?? z.object({}), req.headers],
    };
    const validated = {};
    const details = [];
    for (const [part, [schema, value]] of Object.entries(parts)) {
      const result = schema.safeParse(value);
      if (result.success) validated[part] = result.data;
      else {
        for (const issue of result.error.issues) {
          details.push({ field: [part, ...issue.path].join('.'), message: issue.message });
        }
      }
    }
    if (details.length) return next(invalid('The request is not valid.', details));
    req.validated = validated;
    next();
  };
}

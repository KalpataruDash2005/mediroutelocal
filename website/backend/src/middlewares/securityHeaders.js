import helmet from 'helmet';

const headers = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  },
  referrerPolicy: { policy: 'no-referrer' },
});

/** Helmet headers plus no-store: API responses carry operational and account data. */
export function securityHeaders(req, res, next) {
  res.set('Cache-Control', 'no-store');
  headers(req, res, next);
}

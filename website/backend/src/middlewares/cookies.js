/** Lightweight Cookie header parser (avoids external cookie-parser dependency). */
export function parseCookies(req, _res, next) {
  const header = req.headers?.cookie;
  const cookies = Object.create(null);
  if (typeof header === 'string' && header.length > 0) {
    for (const part of header.split(';')) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const key = part.slice(0, eq).trim();
      const rawVal = part.slice(eq + 1).trim();
      if (!key) continue;
      try {
        cookies[key] = decodeURIComponent(rawVal);
      } catch {
        cookies[key] = rawVal;
      }
    }
  }
  req.cookies = cookies;
  next();
}

import { Request, Response, NextFunction } from 'express';

// Security headers on every answer (security pass, 2026-12-08).
//
// The API speaks JSON; the only HTML is the two static pages in public/
// (privacy redirect, delete-account). So the default policy forbids loading
// anything at all; the HTML pages get just their inline <style>.
//
// 🧩 Server concept: these headers tell the BROWSER what it may do with the
// answer — never frame it (clickjacking), never guess its type (nosniff),
// never send our URL to another site (Referrer-Policy), always use HTTPS
// (HSTS). They cost nothing and close whole classes of attack.

const JSON_CSP = "default-src 'none'; frame-ancestors 'none'";
const HTML_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'none'";

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', req.path.endsWith('.html') ? HTML_CSP : JSON_CSP);
  next();
}

'use strict';

const path = require('node:path');
const dotenv = require('dotenv');

// Load variables from .env when present. In production (Render) the variables are
// injected by the platform, so a missing .env file is not an error.
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

function requireEnv(name) {
  const value = process.env[name];

  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        'Copy .env.example to .env and fill it in (see README).',
    );
  }

  return value;
}

function boolEnv(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

// A weak signing key defeats the whole token scheme, so a short one is refused
// outright in production rather than quietly accepted.
function requireSecret(name, minLength) {
  const value = requireEnv(name);

  if (isProduction && value.length < minLength) {
    throw new Error(
      `${name} must be at least ${minLength} characters in production. ` +
        'Generate one with: openssl rand -hex 48',
    );
  }

  return value;
}

/**
 * The CORS allow-list.
 *
 * The application's own public address is always on it, whichever platform is
 * hosting it, so the deployment does not depend on someone remembering to
 * copy the URL into a second variable after the first deploy - a
 * configuration step that is invisible until a cross-origin call fails.
 *
 * Render publishes that address as RENDER_EXTERNAL_URL, already a full URL.
 * Vercel publishes VERCEL_URL, which is the host alone with no scheme, and a
 * per-deployment host at that; VERCEL_PROJECT_PRODUCTION_URL is the stable
 * production host and is preferred when present. Both are read, so the same
 * build runs unchanged on either platform.
 */
function platformUrls() {
  const render = (process.env.RENDER_EXTERNAL_URL || '').trim();

  // Vercel gives a bare host, so the scheme has to be added; its deployments
  // are always served over HTTPS.
  const vercelHost = (
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL ||
    ''
  ).trim();
  const vercel = vercelHost ? `https://${vercelHost.replace(/^https?:\/\//, '')}` : '';

  return [render, vercel].map((url) => url.replace(/\/$/, '')).filter(Boolean);
}

function corsOrigins() {
  const configured = (process.env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  for (const url of platformUrls()) {
    if (!configured.includes(url)) configured.push(url);
  }

  return configured;
}

const config = {
  nodeEnv,
  isProduction,
  port: Number.parseInt(process.env.PORT, 10) || 3000,

  databaseUrl: requireEnv('DATABASE_URL'),
  // Every statement is logged while developing, which is how the N+1 in the
  // member register was spotted. It is off in production and in tests, and
  // DB_LOG turns it off anywhere: `npm run start:here` uses that, because a
  // wall of SQL is not what someone seeing the application for the first
  // time should be reading.
  logQueries: boolEnv('DB_LOG', nodeEnv === 'development'),
  // Managed PostgreSQL requires TLS; a local instance normally does not.
  databaseSsl: boolEnv('PGSSL', isProduction),
  // The server certificate is verified against the system CA store by default.
  // Only disable this for a platform that presents a self-signed certificate.
  databaseSslVerify: !boolEnv('PGSSL_NO_VERIFY', false),
  databasePoolMax: Number.parseInt(process.env.PGPOOL_MAX, 10) || 10,

  // Browser origins allowed to call the API with credentials. The frontend is
  // served by this same process, so same-origin requests need no entry here;
  // the list exists for a separately hosted or locally served frontend.
  corsOrigins: corsOrigins(),

  // Rate limiting windows, in minutes and requests per window per IP.
  rateLimitWindowMinutes: Number.parseInt(process.env.RATE_LIMIT_WINDOW_MINUTES, 10) || 15,
  rateLimitApiMax: Number.parseInt(process.env.RATE_LIMIT_API_MAX, 10) || 300,
  rateLimitAuthMax: Number.parseInt(process.env.RATE_LIMIT_AUTH_MAX, 10) || 10,

  jwtSecret: requireSecret('JWT_SECRET', 32),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '2h',
  jwtIssuer: 'library-management-system',
  jwtAudience: 'library-management-system/api',

  // Name of the httpOnly cookie carrying the token.
  authCookieName: 'lms_token',

  // Borrowing rules. Kept in configuration rather than scattered through the
  // code, because they are library policy and a different library would set
  // them differently.
  loanPeriodDays: Number.parseInt(process.env.LOAN_PERIOD_DAYS, 10) || 14,
  maxActiveLoans: Number.parseInt(process.env.MAX_ACTIVE_LOANS, 10) || 5,
  finePerDayCents: Number.parseInt(process.env.FINE_PER_DAY_CENTS, 10) || 25,
  fineCapCents: Number.parseInt(process.env.FINE_CAP_CENTS, 10) || 2000,

  // bcrypt cost factor. 12 means 2^12 key-expansion rounds, roughly a quarter
  // of a second per hash, which is cheap for a login and expensive for anyone
  // attempting an offline brute-force against a stolen database.
  bcryptRounds: Number.parseInt(process.env.BCRYPT_ROUNDS, 10) || 12,
};

module.exports = config;

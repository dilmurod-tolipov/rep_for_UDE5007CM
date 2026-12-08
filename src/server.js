'use strict';

const config = require('./config/env');
const db = require('./db');
const app = require('./app');

// Bind to every interface. The platform routes traffic to the container from
// outside it, so listening only on localhost would make the service
// unreachable even though the process started cleanly.
const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`[server] listening on port ${config.port} (${config.nodeEnv})`);
  // Logged once at start-up, so the deployment's effective configuration can
  // be read from the platform's log without guessing. No secret is included:
  // the database host and name, never the credentials in the URL.
  console.log(
    `[server] database ${describeDatabase()}, TLS ${config.databaseSsl ? 'on' : 'off'}` +
      `${config.databaseSsl && !config.databaseSslVerify ? ' (certificate NOT verified)' : ''}`,
  );
  console.log(`[server] CORS allow-list: ${config.corsOrigins.join(', ')}`);
});

/** host/name from the connection string, with the credentials left out. */
function describeDatabase() {
  try {
    const url = new URL(config.databaseUrl);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return 'unparseable DATABASE_URL';
  }
}

/**
 * Graceful shutdown.
 *
 * The platform sends SIGTERM on every redeploy and then waits a short while
 * before killing the process. Closing the HTTP server first stops new requests
 * while letting those in flight finish; draining the connection pool
 * afterwards means PostgreSQL is not left holding sessions that nothing is
 * using, which matters on a managed database with a connection limit.
 *
 * The timer is the backstop: if a request never finishes, the process still
 * exits rather than being killed, and the exit code says so.
 */
const SHUTDOWN_GRACE_MS = 10_000;
let shuttingDown = false;

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`[server] ${signal} received, shutting down`);

    const giveUp = setTimeout(() => {
      console.error('[server] shutdown timed out, exiting anyway');
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    giveUp.unref();

    server.close(async () => {
      try {
        await db.close();
        console.log('[server] connection pool drained');
      } catch (error) {
        console.error(`[server] pool did not drain cleanly: ${db.describeError(error)}`);
      }
      process.exit(0);
    });
  });
}

// An unhandled rejection leaves the process in an unknown state. Logging it and
// exiting lets the platform restart a clean one, which is safer than carrying
// on with a half-finished operation behind us.
process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandled promise rejection:', reason);
  process.exit(1);
});

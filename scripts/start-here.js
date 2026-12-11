'use strict';

/**
 * One command, nothing installed.
 *
 * `npm run start:here` is for a machine that has Node and nothing else: no
 * PostgreSQL, no configuration, no administrator rights. It runs a private
 * copy of PostgreSQL out of the project folder, fills it with the
 * demonstration library the first time, and starts the application.
 *
 * Everything it creates lives in `.localdb/` and `.env.local` inside this
 * folder. Deleting the project folder removes every trace of it; deleting
 * `.localdb/` is enough to start the data over.
 *
 * This is deliberately NOT how the application is deployed, and not how it is
 * developed. It exists so that someone can see the thing running without
 * first being asked to install and configure a database server. The ordinary
 * route, pointing DATABASE_URL at a PostgreSQL you installed yourself, is in
 * docs/installation.md and is what `npm start` uses.
 */

const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, '.localdb');
const ENV_FILE = path.join(ROOT, '.env.local');
const DB_USER = 'lms';
const DB_PASSWORD = 'lms';
const DB_NAME = 'library';

const say = (message) => console.log(`\n  ${message}`);
// Numbering the steps would mean renumbering them when the download is
// skipped, so they are plain lines with a marker instead.
const step = (message) => console.log(`\n  -> ${message}`);

/** Free TCP port, so a PostgreSQL already on 5432 is never disturbed. */
function freePort(preferred) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(freePort(0)));
    server.once('listening', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.listen(preferred, '127.0.0.1');
  });
}

/**
 * The embedded PostgreSQL is a 113 MB download, so it is not in the
 * dependency list: someone running the application against their own
 * database should not pay for it. It is fetched on first use instead.
 *
 * Returns true if it is already here. If it had to be downloaded, the answer
 * is false and the caller starts the script again from the beginning: Node
 * remembers that the module was missing when it first looked, so a fresh
 * process is the reliable way to pick it up.
 */
function haveEmbeddedPostgres() {
  try {
    require.resolve('embedded-postgres');
    return true;
  } catch {
    return false;
  }
}

function npmRun(args) {
  const command = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  // A single string with shell: true, rather than an argument array, because
  // Node warns that it cannot escape array arguments passed through a shell.
  return spawnSync([command, ...args].join(' '), {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true,
  });
}

function downloadEmbeddedPostgres() {
  step('Fetching a private copy of PostgreSQL (about 113 MB, once only)…');
  console.log('        Nothing is installed on this computer, and no');
  console.log('        administrator rights are needed. It goes into');
  console.log('        node_modules inside this folder.\n');

  const installed = npmRun(['install', 'embedded-postgres', '--no-save', '--no-audit', '--no-fund']);

  if (installed.status !== 0) {
    throw new Error(
      'The download failed. Check the internet connection and try again, or ' +
        'follow docs/installation.md to use a PostgreSQL you install yourself.',
    );
  }

  // Some npm versions hold back a package's install scripts until they are
  // approved, and this package unpacks its binaries in one of them. Without
  // this the copy is half-installed and fails later with something cryptic.
  npmRun(['approve-scripts', '--allow-scripts-pending']);
}

/** A signing key, generated once and kept, so sessions survive a restart. */
function signingKey() {
  if (fs.existsSync(ENV_FILE)) {
    const existing = fs.readFileSync(ENV_FILE, 'utf8').match(/^JWT_SECRET=(.+)$/m);
    if (existing) return existing[1].trim();
  }

  const key = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(
    ENV_FILE,
    '# Written by `npm run start:here`. Not in version control, not used by\n' +
      '# any other command, and safe to delete: a new key is generated next time.\n' +
      `JWT_SECRET=${key}\n`,
    'utf8',
  );
  return key;
}

function run(script, env) {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script)], {
    cwd: ROOT,
    env,
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    throw new Error(`scripts/${script} failed. The output above says why.`);
  }
}

async function main() {
  console.log('\n  City Library — starting with nothing installed');
  console.log('  ' + '-'.repeat(52));

  if (!haveEmbeddedPostgres()) {
    downloadEmbeddedPostgres();

    // Start again in a new process, which will find it this time.
    const again = spawnSync(process.execPath, [__filename], { cwd: ROOT, stdio: 'inherit' });
    process.exit(again.status === null ? 1 : again.status);
  }

  const EmbeddedPostgres = require('embedded-postgres').default;
  const firstRun = !fs.existsSync(DATA_DIR);
  const port = await freePort(5433);

  const postgres = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: DB_USER,
    password: DB_PASSWORD,
    port,
    persistent: true,
    onLog: () => {},
    onError: () => {},
  });

  if (firstRun) {
    step('Creating a database inside this folder…');
    await postgres.initialise();
  } else {
    step('Using the database already in .localdb…');
  }

  step('Starting the database…');
  await postgres.start();

  if (firstRun) {
    await postgres.createDatabase(DB_NAME);
  }

  const env = {
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_URL: `postgresql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:${port}/${DB_NAME}`,
    PGSSL: 'false',
    JWT_SECRET: signingKey(),
    DB_LOG: 'false',
  };

  const shutdown = async (code) => {
    say('Stopping the database…');
    try {
      await postgres.stop();
    } catch {
      /* already gone */
    }
    process.exit(code);
  };

  try {
    if (firstRun) {
      step('Filling the library with books, members and loans…\n');
      run('migrate.js', env);
      run('seed.js', env);
      run('seed-users.js', env);
      run('seed-demo.js', env);
    } else {
      step('The library is already set up, leaving it as it is.');
    }
  } catch (error) {
    console.error(`\n  ${error.message}`);
    return shutdown(1);
  }

  step('Starting the application…');
  console.log('\n  ' + '-'.repeat(52));
  console.log('  Open  http://localhost:' + (process.env.PORT || 3000));
  console.log('  Sign in with the accounts listed on the sign-in page.');
  console.log('  Press Ctrl+C to stop.');
  console.log('  ' + '-'.repeat(52) + '\n');

  const server = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], {
    cwd: ROOT,
    env,
    stdio: 'inherit',
  });

  server.on('exit', (code) => shutdown(code === null ? 0 : code));
  const stop = () => server.kill('SIGINT');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error) => {
  console.error(`\n  Could not start: ${error.message}\n`);
  process.exit(1);
});

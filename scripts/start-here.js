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
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env.local');

/**
 * Where the database cluster lives.
 *
 * Normally inside the project, which keeps everything in one place. But a
 * folder that a sync client is watching is the wrong home for a running
 * database: OneDrive, Dropbox and Google Drive upload files while PostgreSQL
 * has them open, and on Windows that shows up as a database that starts one
 * time and not the next. Desktop and Documents are inside OneDrive on a
 * default Windows installation, so this is the common case, not the odd one.
 *
 * When the project is in a synced folder the cluster goes to local
 * application data instead, in a directory named after this project's path so
 * two checkouts never share one.
 */
const SYNCED = /[\\/](OneDrive|Dropbox|Google Drive|iCloudDrive)([\\/]|$)/i;

function chooseDataDir() {
  if (!SYNCED.test(ROOT)) {
    return { dir: path.join(ROOT, '.localdb'), synced: false };
  }

  const base =
    process.env.LOCALAPPDATA ||
    process.env.XDG_STATE_HOME ||
    path.join(os.homedir(), '.local', 'state');
  const key = crypto.createHash('sha1').update(ROOT).digest('hex').slice(0, 12);

  return { dir: path.join(base, 'library-management-system', key), synced: true };
}

const { dir: DATA_DIR, synced: DATA_DIR_MOVED } = chooseDataDir();

// Written only once the database has been built AND filled. Its absence is
// what marks a run as unfinished: the cluster directory exists from the
// moment PostgreSQL is initialised, several steps before there is anything
// in it, so the directory alone is not evidence of a usable library.
const READY_FILE = path.join(DATA_DIR, 'lms-seeded.txt');
const DB_USER = 'lms';
const DB_PASSWORD = 'lms';
const DB_NAME = 'library';

/** Turns anything that was thrown into something worth reading. */
function describe(error) {
  if (error instanceof StartupError) return error.message;
  if (error && error.message) return error.message;
  if (error === undefined || error === null) return 'the database exited without saying why';
  return String(error);
}

/** Carries the database's own output alongside whatever was thrown. */
class StartupError extends Error {
  constructor(message, cause, log) {
    const detail = cause && cause.message ? `${message}: ${cause.message}` : message;
    super(detail);
    this.name = 'StartupError';
    this.cause = cause;
    this.log = log || [];
  }
}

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
  const clusterExists = fs.existsSync(path.join(DATA_DIR, 'PG_VERSION'));
  const seeded = fs.existsSync(READY_FILE);
  const port = await freePort(5433);

  if (DATA_DIR_MOVED) {
    say(`Database directory: ${DATA_DIR}`);
    console.log('        (kept out of the synced folder this project is in,');
    console.log('        because a sync client and a running database fight)');
  }

  // A cluster killed rather than stopped leaves its lock file behind, and
  // PostgreSQL then refuses to start on the grounds that it is already
  // running. Nothing is: no process holds this directory at this point.
  const lock = path.join(DATA_DIR, 'postmaster.pid');
  if (clusterExists && fs.existsSync(lock)) {
    try {
      fs.rmSync(lock);
      say('Cleared a lock file left by a previous run.');
    } catch {
      /* if it cannot be removed, start() will say so with the log attached */
    }
  }

    // PostgreSQL's own output is kept rather than discarded: it is quiet on a
  // good run and is the only thing that explains a bad one. It is held back
  // and printed if something fails, so a normal start stays readable.
  const log = [];
  const remember = (line) => {
    const text = String(line).trimEnd();
    if (text) log.push(text);
    if (log.length > 200) log.shift();
  };

  const postgres = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: DB_USER,
    password: DB_PASSWORD,
    port,
    persistent: true,
    onLog: remember,
    onError: remember,
  });

  // Any of these three can fail, and the reason is almost always in the
  // database's own output rather than in the thrown value.
  try {
    if (!clusterExists) {
      step('Creating the database…');
      await postgres.initialise();
    } else {
      step('Using the database from last time…');
    }

    step('Starting the database…');
    await postgres.start();

    if (!clusterExists) {
      await postgres.createDatabase(DB_NAME);
    }
  } catch (error) {
    throw new StartupError('the database would not start', error, log);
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
    if (!seeded) {
      // Reached on a first run, and on a retry after one that failed partway:
      // every step below is safe to repeat, so an unfinished attempt simply
      // finishes here rather than leaving an empty library behind.
      step('Filling the library with books, members and loans…\n');
      run('migrate.js', env);
      run('seed.js', env);
      run('seed-users.js', env);
      run('seed-demo.js', env);
      fs.writeFileSync(
        READY_FILE,
        'Written once the library was built and filled. Delete this file to ' +
          'have it filled again on the next start.\n',
        'utf8',
      );
    } else {
      step('The library is already set up, leaving it as it is.');
    }
  } catch (error) {
    console.error(`\n  ${describe(error)}`);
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
  // A rejection is not always an Error — embedded-postgres can reject with
  // nothing at all — and reading .message off that hid the real failure
  // behind a TypeError from this very handler.
  const reason = describe(error);

  console.error(`\n  Could not start: ${reason}\n`);

  if (error instanceof StartupError && error.log.length) {
    console.error('  The database said:\n');
    for (const line of error.log.slice(-25)) console.error(`    ${line}`);
    console.error('');
  }

  console.error('  If that is not clear, delete this folder and try again:\n');
  console.error(`    ${DATA_DIR}\n`);
  console.error('  or follow docs/installation.md to use a PostgreSQL you');
  console.error('  install yourself.\n');
  process.exit(1);
});

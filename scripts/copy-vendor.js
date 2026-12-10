'use strict';

/**
 * Copies Bootstrap's built files into public/vendor/bootstrap.
 *
 * The application serves Bootstrap from the installed package rather than
 * from a CDN, which keeps the Content-Security-Policy at 'self'. On a host
 * that runs a persistent process, src/app.js can serve those files straight
 * out of node_modules. On a serverless host it cannot be relied on: only the
 * files the bundler can see are deployed with the function, and a directory
 * read at runtime is invisible to it. Copying the files into public/ puts
 * them where the platform serves static assets from, so the stylesheet is
 * delivered from the edge and the page is never unstyled.
 *
 * The copy is a build artefact, not source: public/vendor is in .gitignore.
 */

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const from = path.join(root, 'node_modules', 'bootstrap', 'dist');
const to = path.join(root, 'public', 'vendor', 'bootstrap');

if (!fs.existsSync(from)) {
  console.error('[vendor] bootstrap is not installed; run npm install first');
  process.exit(1);
}

fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });

for (const folder of ['css', 'js']) {
  fs.cpSync(path.join(from, folder), path.join(to, folder), { recursive: true });
}

const copied = fs
  .readdirSync(path.join(to, 'css'))
  .concat(fs.readdirSync(path.join(to, 'js'))).length;

console.log(`[vendor] copied ${copied} Bootstrap files into public/vendor/bootstrap`);

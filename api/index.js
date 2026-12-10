'use strict';

/**
 * Vercel entry point.
 *
 * Vercel runs the application as a serverless function rather than as a
 * long-lived process, so there is nothing here to listen on a port: the
 * platform hands each request to the exported handler, and an Express
 * application is already a function of (req, res). src/server.js stays as it
 * is for local development and for any host that runs a persistent process.
 *
 * vercel.json rewrites every path to this function, so the Express router
 * sees the original URL and the routing behaves exactly as it does locally.
 * Static files under public/ are matched by the platform's filesystem check
 * before the rewrite applies, so they are served from the edge and never
 * reach this function.
 */

const app = require('../src/app');

module.exports = app;

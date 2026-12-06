#!/usr/bin/env node
// A child that says `ready` and then dies the way omp does when it refuses a
// resume: a stack trace on stderr, no protocol frames. The page must report the
// reason and offer a fresh chat instead of stranding the tab.
'use strict';

process.stdout.write(`${JSON.stringify({ type: 'ready', protocolVersion: 1 })}\n`);
process.stderr.write('error: Cannot resume session "/x.jsonl": the session header is missing or malformed. The file was not modified.\n');
process.stderr.write('    at #st (cli.js:1914:22)\n');
setTimeout(() => process.exit(1), 80);

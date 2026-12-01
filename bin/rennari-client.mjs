#!/usr/bin/env node
import {
  mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync,
} from 'node:fs';
import { join, resolve, dirname, basename, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const TEMPLATES = fileURLToPath(new URL('../templates/', import.meta.url));
const RENAMES = { _gitignore: '.gitignore' }; // npm strips real .gitignore files

function usage() {
  return [
    'Usage: rennari-client new <name> [--lite | --app] [--client-path <dir>]',
    '',
    '  --lite         single-file client (default)',
    '  --app          larger app with one file per event handler',
    '  --client-path  use a local copy of the client package (file: dependency)',
    '  --help         show this help',
    '',
    'Tokens are never accepted here. Put the token in config.js after generating.',
  ].join('\n');
}

function fail(message) {
  console.error(`rennari-client: ${message}\n\n${usage()}`);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { kind: 'lite', clientPath: null, name: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--lite') opts.kind = 'lite';
    else if (a === '--app') opts.kind = 'app';
    else if (a === '--client-path') {
      opts.clientPath = argv[++i];
      if (!opts.clientPath) fail('--client-path needs a value');
    } else if (a.startsWith('-')) fail(`unknown option ${a}`);
    else if (opts.name === null) opts.name = a;
    else fail('too many arguments');
  }
  return opts;
}

function* walk(dir, rel = '') {
  for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = join(rel, entry.name);
    if (entry.isDirectory()) yield* walk(dir, r);
    else yield r;
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    console.log(usage());
    return;
  }
  if (argv[0] !== 'new') fail(`unknown command '${argv[0]}'`);

  const opts = parseArgs(argv.slice(1));
  if (opts.help) { console.log(usage()); return; }
  if (!opts.name) fail('project name is required');
  if (!NAME_RE.test(opts.name)) {
    fail('name must be lowercase letters, numbers, dot, dash or underscore (max 64)');
  }

  const source = join(TEMPLATES, opts.kind);
  if (!existsSync(source)) fail(`the '${opts.kind}' template is not available yet`);

  const target = resolve(opts.name);
  if (existsSync(target) && readdirSync(target).length > 0) {
    fail(`'${opts.name}' already exists and is not empty`);
  }

  let clientDep = '^0.1.0';
  if (opts.clientPath) {
    const clientDir = resolve(opts.clientPath);
    if (!existsSync(join(clientDir, 'package.json'))) {
      fail(`no package.json in ${clientDir}`);
    }
    const rel = relative(target, clientDir).split(sep).join('/');
    clientDep = `file:${rel}`;
  }

  mkdirSync(target, { recursive: true });

  for (const rel of walk(source)) {
    const text = readFileSync(join(source, rel), 'utf8')
      .replace(/\{\{name\}\}/g, opts.name)
      .replace(/\{\{clientDep\}\}/g, clientDep);
    const base = basename(rel);
    const destRel = join(dirname(rel), RENAMES[base] ?? base);
    const dest = join(target, destRel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text, { flag: 'wx' });
  }

  // Private config with a placeholder token that fails validation until edited.
  const example = readFileSync(join(target, 'config.example.js'), 'utf8');
  writeFileSync(join(target, 'config.js'), example, { flag: 'wx', mode: 0o600 });

  console.log([
    `Created ${opts.kind} client in ${target}`,
    '',
    'Next steps:',
    `  cd ${opts.name}`,
    '  npm install',
    '  edit config.js (url and token)',
    '  npm start',
  ].join('\n'));
}

main();

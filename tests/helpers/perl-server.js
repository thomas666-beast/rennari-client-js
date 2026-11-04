import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function startPerlServer() {
  const perlDir = process.env.RENNARI_PERL_DIR;
  if (!perlDir) return null;

  const script = join(__dirname, '..', 'fixtures', 'server.pl');
  const proc = spawn('carton', ['exec', '--', 'perl', script], {
    cwd: perlDir,
    env: { ...process.env, RENNARI_PERL_DIR: perlDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  return new Promise((resolve, reject) => {
    let buffer = '';
    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      const line = buffer.split('\n')[0];
      if (/^\d+$/.test(line)) {
        resolve({
          port: parseInt(line, 10),
          stop: () => { try { proc.kill('SIGTERM'); } catch (_e) {} },
          proc,
        });
      }
    });
    proc.stderr.on('data', (chunk) => process.stderr.write(chunk));
    proc.on('error', reject);
    proc.on('exit', (code, signal) => {
      if (code !== null && code !== 0) {
        reject(new Error(`server exited ${code} (signal=${signal})`));
      }
    });
  });
}

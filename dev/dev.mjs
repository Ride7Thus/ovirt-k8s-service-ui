// `make dev`: mock backend + BFF + Vite (HMR) + fake WebAdmin, in one container.
//   http://localhost:5173/                         UI (standalone, log in with any password but "wrong")
//   http://localhost:8080/ovirt-engine/webadmin/   fake WebAdmin -> Compute -> Kubernetes (token "dev")
import { spawn } from 'node:child_process';

const MOCK = 'http://127.0.0.1:9000';
const procs = [
  ['mock', 'npx', ['tsx', 'watch', 'packages/mock-backend/src/main.ts'], { MOCK_PORT: '9000', MOCK_STATIC_TOKEN: 'dev', MOCK_TICK_MS: '4000' }],
  [
    'bff',
    'npx',
    ['tsx', 'watch', 'packages/bff/src/main.ts'],
    {
      BFF_PORT: '8095',
      OVKS_URL: `${MOCK}/ovks`,
      ENGINE_URL: `${MOCK}/engine/ovirt-engine`,
      PROVIDER_KEYSTONE_URL: `${MOCK}/provider/keystone/v2.0`,
      ENGINE_CACHE_SECONDS: '0',
      APP_VERSION: 'dev',
      LOG_LEVEL: 'warn',
    },
  ],
  ['vite', 'npm', ['-w', '@k8s-ui/ui', 'run', 'dev'], {}],
  ['webadmin', 'npx', ['tsx', 'tests/e2e/harness/server.ts'], { HARNESS_PORT: '8080', BFF_URL: 'http://127.0.0.1:5173' }],
];

const colors = [36, 33, 35, 32];
const children = procs.map(([name, cmd, args, env], i) => {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = `\x1b[${colors[i]}m[${name}]\x1b[0m `;
  const out = (d) => process.stdout.write(d.toString().replace(/^(?=.)/gm, prefix));
  p.stdout.on('data', out);
  p.stderr.on('data', out);
  p.on('exit', (code) => {
    console.log(`${prefix}exited with ${code}`);
    shutdown(code ?? 1);
  });
  return p;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
console.log('UI:       http://localhost:5173/');
console.log('WebAdmin: http://localhost:8080/ovirt-engine/webadmin/  (Compute -> Kubernetes)');

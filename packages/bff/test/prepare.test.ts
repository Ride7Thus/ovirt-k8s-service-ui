import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

// packaging/libexec/prepare: from the files of the engine host to the environment of the BFF
const PREPARE = resolve(__dirname, '../../../packaging/libexec/prepare');
let root: string;

const put = (name: string, text: string) => {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
};

function prepare() {
  const { status, stderr } = spawnSync('python3', ['-I', PREPARE], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      K8S_UI_BACKEND_AUTO_CONF: join(root, 'run/auto.conf'),
      K8S_UI_BACKEND_DIR: join(root, 'etc'),
      K8S_UI_ENGINE_CONF_D: join(root, 'engine.conf.d'),
      K8S_UI_ENGINE_PKI: join(root, 'pki'),
      K8S_UI_RUN_DIR: join(root, 'out'),
    },
  });
  expect(status, stderr).toBe(0);
  const lines = readFileSync(join(root, 'out/auto.env'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
  const env = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) as Record<string, string>;
  return { env, stderr, ca: readFileSync(join(root, 'out/ca.pem'), 'utf8') };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'prepare-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('prepare', () => {
  it('takes what the service found on the engine host', () => {
    put('run/auto.conf', '[ENGINE]\nurl = https://engine.example.com/ovirt-engine\nca-file = /run/ovirt-k8s-service/ca.pem\n[PROVIDER_OVN]\nkeystone-url = https://engine.example.com:35357/v2.0\n');
    put('pki/ca.pem', 'ENGINE CA\n');
    put('pki/apache-ca.pem', 'ANOTHER CA\n');
    const { env, ca, stderr } = prepare();
    expect(env).toEqual({
      BFF_HOST: '127.0.0.1',
      BFF_PORT: '8095',
      OVKS_URL: 'http://127.0.0.1:8096',
      ENGINE_URL: 'https://engine.example.com/ovirt-engine',
      PROVIDER_KEYSTONE_URL: 'https://engine.example.com:35357/v2.0',
    });
    expect(ca).toBe('ENGINE CA\nANOTHER CA\n');
    expect(stderr).toBe('');
    expect(statSync(join(root, 'out/auto.env')).mode & 0o777).toBe(0o644);
    expect(loadConfig(env)).toMatchObject({ host: '127.0.0.1', port: 8095, ovksUrl: 'http://127.0.0.1:8096' });
  });

  it('reads the files in the order of the service', () => {
    put('run/auto.conf', '[ENGINE]\nurl = https://a.example.com/ovirt-engine\n');
    put('etc/ovirt-k8s-service.conf', '[API]\nhost = 0.0.0.0\nport = 9000\n');
    put('etc/conf.d/10-a.conf', '[API]\nport = 9001\n[ENGINE]\nurl = https://b.example.com/ovirt-engine\n');
    put('etc/conf.d/20-b.conf', '[api]\nport: 1\n[API]\nport = 9002\n');
    expect(prepare().env).toMatchObject({ OVKS_URL: 'http://127.0.0.1:9002', ENGINE_URL: 'https://b.example.com/ovirt-engine' });
  });

  it('asks the engine configuration when the service has not started yet', () => {
    put('engine.conf.d/10-setup.conf', 'ENGINE_FQDN="engine.example.com"\nENGINE_HTTPS_PORT=8443\nENGINE_PROXY_ENABLED=true\nENGINE_PROXY_HTTPS_PORT=443\n');
    const { env } = prepare();
    expect(env.ENGINE_URL).toBe('https://engine.example.com/ovirt-engine');
    expect(env).not.toHaveProperty('PROVIDER_KEYSTONE_URL');
    expect(loadConfig(env).providerKeystoneUrl).toBe('https://engine.example.com:35357/v2.0');
  });

  it('never shows a line of a broken file: it may hold a password', () => {
    put('run/auto.conf', '[ENGINE]\nurl = https://engine.example.com/ovirt-engine\n');
    put('etc/conf.d/30-account.conf', '[ENGINE]\npassword s3cr3t-value\n');
    const { env, stderr } = prepare();
    expect(env.ENGINE_URL).toBe('https://engine.example.com/ovirt-engine');
    expect(stderr).toContain('30-account.conf is skipped');
    expect(stderr).not.toContain('s3cr3t');
  });

  it('starts without the engine: the dialogs then take IDs', () => {
    const { env, stderr, ca } = prepare();
    expect(env.ENGINE_URL).toBe('');
    expect(ca).toBe('');
    expect(stderr).toContain('no ENGINE_FQDN');
  });
});

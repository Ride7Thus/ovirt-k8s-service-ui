import { describe, expect, it } from 'vitest';
import {
  ApiError,
  checkCidr,
  checkLabels,
  checkName,
  checkOs,
  checkOverlap,
  checkPatch,
  checkScaling,
  checkTags,
  checkTaints,
  checkUuid,
  checkVersion,
  compareVersions,
  errorMessage,
  POD_PREFIX,
  SERVICE_PREFIX,
  sshKeys,
} from '../src';

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f';
const pair = (key: string, value = '') => ({ key, value });

describe('ApiError', () => {
  it('takes the message of the service and the fields of a 422', () => {
    const e = ApiError.fromBody(422, { detail: 'network.subnet_id: has no router', errors: [{ field: 'network.subnet_id', message: 'has no router' }] });
    expect(e.message).toBe('network.subnet_id: has no router');
    expect(e.title).toBe('Unprocessable Content');
    expect(e.fields).toEqual([{ field: 'network.subnet_id', message: 'has no router' }]);
  });
  it('falls back to the text or the status', () => {
    expect(ApiError.fromBody(502, 'bad gateway').message).toBe('bad gateway');
    expect(ApiError.fromBody(500, null).message).toBe('HTTP 500');
    expect(ApiError.fromBody(500, { errors: 'none' }).fields).toEqual([]);
    expect(errorMessage(new Error('x'))).toBe('x');
  });
});

describe('names, ids and versions', () => {
  it('checks names', () => {
    for (const ok of ['a', 'prod', 'k8s-1', 'a'.repeat(40)]) expect(checkName(ok), ok).toBeUndefined();
    for (const bad of ['', 'Prod', '-a', 'a-', 'a_b', 'a.b', 'a'.repeat(41)]) expect(checkName(bad)?.code, bad).toBe('name');
  });
  it('checks ids', () => {
    expect(checkUuid('00000001-0000-4000-8000-000000000001')).toBeUndefined();
    expect(checkUuid('subnet-1')?.code).toBe('uuid');
  });
  it('checks a version and its release', () => {
    expect(checkVersion('1.37')).toBeUndefined();
    for (const bad of ['1', '1.037', '1.37.4', '2.1', 'v1.37']) expect(checkVersion(bad)?.code, bad).toBe('version');
    expect(checkPatch('1.37', '1.37.4')).toBeUndefined();
    expect(checkPatch('1.37', '1.37')?.code).toBe('patch');
    // 1.3 is not the start of 1.37.4
    expect(checkPatch('1.3', '1.37.4')).toMatchObject({ code: 'patchOf', vars: { version: '1.3' } });
  });
  it('checks an operating system', () => {
    for (const good of ['rocky-9', 'debian-13', 'ubuntu-24.04']) expect(checkOs(good), good).toBeUndefined();
    for (const bad of ['', 'Debian 13', 'debian-', '-9', 'debian-13.', 'a'.repeat(41)]) expect(checkOs(bad)?.code, bad).toBe('os');
  });
  it('sorts versions by number, the newest first', () => {
    expect(['1.9', '1.37', '1.10'].sort(compareVersions)).toEqual(['1.37', '1.10', '1.9']);
  });
});

describe('networks', () => {
  it('checks the form and the prefix', () => {
    expect(checkCidr('10.244.0.0/16', POD_PREFIX)).toBeUndefined();
    expect(checkCidr(' 10.244.0.0/16 ', POD_PREFIX)).toBeUndefined();
    for (const bad of ['', '10.244.0.0', '10.244.0/16', '10.256.0.0/16', '10.0.0.0/33', 'fd00::/64']) expect(checkCidr(bad, POD_PREFIX)?.code, bad).toBe('cidr');
    expect(checkCidr('10.244.1.0/16', POD_PREFIX)).toMatchObject({ code: 'cidrHostBits', vars: { cidr: '10.244.0.0/16' } });
    expect(checkCidr('10.244.0.0/25', POD_PREFIX)?.code).toBe('cidrPrefix');
    expect(checkCidr('10.0.0.0/8', SERVICE_PREFIX)?.code).toBe('cidrPrefix');
  });
  it('finds what a network overlaps', () => {
    const others = [{ name: 'nodes', cidr: '10.0.0.0/24' }, { name: 'none', cidr: undefined }];
    expect(checkOverlap('10.244.0.0/16', others)).toBeUndefined();
    expect(checkOverlap('10.0.0.0/16', others)).toMatchObject({ code: 'cidrOverlap', vars: { name: 'nodes', cidr: '10.0.0.0/24' } });
    // the top bit of an address must not make it negative
    expect(checkOverlap('200.0.0.0/8', [{ name: 'x', cidr: '200.1.0.0/16' }])?.code).toBe('cidrOverlap');
    expect(checkOverlap('nonsense', others)).toBeUndefined();
  });
});

describe('SSH keys', () => {
  it('takes public keys, one per line', () => {
    expect(sshKeys(`${KEY} me@here\n\n  ${KEY}\n`)).toEqual({ keys: [`${KEY} me@here`, KEY] });
    expect(sshKeys(`from="10.0.0.0/8" ${KEY}`).problem).toBeUndefined();
    expect(sshKeys('')).toEqual({ keys: [] });
  });
  it('gives nothing of a private key', () => {
    expect(sshKeys('-----BEGIN OPENSSH PRIVATE KEY-----\nabc')).toMatchObject({ keys: [], problem: { code: 'sshPrivate' } });
  });
  it('names the line that is not a key', () => {
    expect(sshKeys(`${KEY}\nhello`).problem).toMatchObject({ code: 'sshKey', vars: { line: 2 } });
    // the type before the data and the one in it differ
    expect(sshKeys(KEY.replace('ssh-ed25519', 'ssh-rsa')).problem?.code).toBe('sshKey');
  });
});

describe('tags, labels and taints', () => {
  it('tags', () => {
    expect(checkTags([pair('env', 'prod'), pair('', '')])).toEqual({ values: { env: 'prod' } });
    expect(checkTags([pair('a'), pair('', 'x')])).toMatchObject({ row: 1, problem: { code: 'tagKey' } });
    expect(checkTags([pair('ovks:cluster', 'x')]).problem?.code).toBe('tagReserved');
    expect(checkTags([pair('a', '1'), pair('a', '2')])).toMatchObject({ row: 1, problem: { code: 'keyDuplicate' } });
    // a key that every object has is no duplicate
    expect(checkTags([pair('constructor', 'x')]).problem).toBeUndefined();
  });
  it('labels', () => {
    for (const ok of ['pool', 'example.com/pool', 'topology.kubernetes.io/zone', 'node.kubernetes.io/pool']) expect(checkLabels([pair(ok, 'x')]).problem, ok).toBeUndefined();
    for (const bad of ['-a', 'a b', '/a', 'UPPER.com/a', 'a/b/c']) expect(checkLabels([pair(bad)]).problem?.code, bad).toBe('labelKey');
    for (const bad of ['kubernetes.io/role', 'node-role.kubernetes.io/worker', 'x.k8s.io/y']) expect(checkLabels([pair(bad)]).problem?.code, bad).toBe('labelReserved');
    expect(checkLabels([pair('a', 'x y')]).problem?.code).toBe('labelValue');
  });
  it('a key of a taint may have several effects', () => {
    const t = (effect: 'NoSchedule' | 'NoExecute') => ({ key: 'dedicated', value: 'db', effect });
    expect(checkTaints([t('NoSchedule'), t('NoExecute')]).taints).toHaveLength(2);
    expect(checkTaints([t('NoSchedule'), t('NoSchedule')])).toMatchObject({ row: 1, problem: { code: 'taintDuplicate' } });
  });
});

describe('scaling', () => {
  const s = (min_size: number, desired_size: number, max_size: number) => checkScaling({ min_size, desired_size, max_size });
  it('min ≤ desired ≤ max', () => {
    expect(s(0, 0, 1)).toBeUndefined();
    expect(s(3, 3, 2)).toMatchObject({ field: 'max_size', problem: { code: 'minMax' } });
    expect(s(1, 0, 2)).toMatchObject({ field: 'desired_size', problem: { code: 'minDesired' } });
    expect(s(1, 3, 2)).toMatchObject({ field: 'desired_size', problem: { code: 'desiredMax' } });
  });
});

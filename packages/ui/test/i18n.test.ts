import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { ru } from '../src/i18n/ru';

const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();

describe('texts', () => {
  it('both languages have the same keys', () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
  });
  it('and the same placeholders', () => {
    for (const [key, text] of Object.entries(en)) expect(vars(ru[key as keyof typeof en]), key).toEqual(vars(text));
  });
});

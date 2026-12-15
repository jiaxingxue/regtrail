import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256 } from './hash.js';

describe('canonicalJson', () => {
  it('sorts keys recursively and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: undefined }], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,{"z":1}]},"b":1}',
    );
  });
  it('orders integer-like keys lexicographically (unlike JSON.stringify)', () => {
    expect(canonicalJson({ '2': 'b', '10': 'a', x: 1 })).toBe('{"10":"a","2":"b","x":1}');
  });
  it('maps undefined in arrays and non-finite numbers to null', () => {
    expect(canonicalJson([undefined, NaN, Infinity, 1.5])).toBe('[null,null,null,1.5]');
  });
  it('is independent of key insertion order', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
  it('escapes strings like JSON', () => {
    expect(canonicalJson({ s: 'a"b\n' })).toBe('{"s":"a\\"b\\n"}');
  });
});

describe('sha256', () => {
  it('hashes UTF-8 text to hex', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

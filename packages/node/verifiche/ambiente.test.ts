import { describe, expect, it } from 'vitest';
import { verificaCrittografia, verificaHttp, verificaRuntime, verificaSqlite } from './ambiente.js';

describe("verifiche d'ambiente", () => {
  it('runtime Node 24', async () => {
    expect(await verificaRuntime()).toMatchObject({ superata: true });
  });
  it('SQLite: commit, rollback e riapertura', async () => {
    expect(await verificaSqlite()).toMatchObject({ superata: true });
  });
  it('HTTP in-process', async () => {
    expect(await verificaHttp()).toMatchObject({ superata: true });
  });
  it('crittografia sui vettori pubblici', async () => {
    expect(await verificaCrittografia()).toMatchObject({ superata: true });
  });
});

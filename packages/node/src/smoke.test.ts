import assert from 'node:assert/strict';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import Fastify from 'fastify';
import { nodeCrypto } from './crypto/node_crypto_adapter.ts';

test('better-sqlite3 commits and rolls back an in-memory transaction', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE smoke (id INTEGER PRIMARY KEY)');
  const insert = db.prepare('INSERT INTO smoke (id) VALUES (?)');
  const read = db.prepare('SELECT id FROM smoke ORDER BY id');

  db.transaction(() => insert.run(1))();
  assert.deepEqual(read.all(), [{ id: 1 }]);

  const duplicate = db.transaction(() => {
    insert.run(2);
    insert.run(1);
  });
  assert.throws(duplicate, { code: 'SQLITE_CONSTRAINT_PRIMARYKEY' });
  assert.deepEqual(read.all(), [{ id: 1 }]);
});

test('Fastify handles an in-process HTTP request', async (t) => {
  const server = Fastify();
  t.after(() => server.close());
  server.get('/health', async () => ({ status: 'ok' }));

  const response = await server.inject({ method: 'GET', url: '/health' });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
});

test('the existing adapter signs and verifies Ed25519', () => {
  // Public vector from RFC 8032, test 1.
  const seed = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
  const publicKey = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
  const message = Buffer.alloc(0);
  const signature = nodeCrypto.sign(message, seed);

  assert.equal(signature,
    'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
    '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
  assert.equal(nodeCrypto.verify(message, signature, publicKey), true);
  assert.equal(nodeCrypto.verify(Buffer.from('changed'), signature, publicKey), false);
});

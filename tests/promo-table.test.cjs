const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('initializing an empty promo table does not recreate deleted sample coupons', async () => {
  const source = fs.readFileSync('cloudflare/src/index.js', 'utf8');
  const start = source.indexOf('async function ensurePromoTableOnce(');
  const end = source.indexOf('\n}', start) + 2;
  const statements = [];
  const db = { prepare(sql) { statements.push(sql); return { run: async () => ({ success: true }) }; } };
  const ctx = vm.createContext({ _promoTableReady: false });
  vm.runInContext(source.slice(start, end), ctx);
  await ctx.ensurePromoTableOnce(db);
  assert.ok(statements.some(sql => sql.includes('CREATE TABLE IF NOT EXISTS promo_codes')));
  assert.ok(statements.every(sql => !/INSERT|REPLACE/i.test(sql)));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DemoRupiahLedger } from '../src/ledger.js';

function setup() {
  const l = new DemoRupiahLedger();
  l.addUser('u1', 'Siti Rahmawati');
  const dep = l.createDeposit({ userId: 'u1', method: 'va', amount: 2_000_000, now: 0, expiresAt: 60_000 });
  const paid = { verified: true, status: 'demo_paid', depositRef: dep.depositRef,
    providerRef: 'P-1', amount: 2_000_000, payerName: 'SITI  RAHMAWATI', paidAt: 1_000 };
  return { l, dep, paid };
}

test('1. the same paid callback three times credits once', () => {
  const { l, paid } = setup();
  assert.equal(l.creditDeposit(paid).status, 'credited');
  assert.equal(l.creditDeposit(paid).status, 'duplicate');
  assert.equal(l.creditDeposit(paid).status, 'duplicate');
  assert.equal(l.balance('u1'), 2_000_000);
});

test('2. callback and reconciliation finding the same payment credit once', () => {
  const { l, paid } = setup();
  const fromCallback = l.creditDeposit(paid);
  const fromReconciliation = l.creditDeposit({ ...paid });
  assert.deepEqual([fromCallback.status, fromReconciliation.status], ['credited', 'duplicate']);
  assert.equal(l.balance('u1'), 2_000_000);
});

test('3. a VA paid IDR 1 short is held, not credited', () => {
  const { l, paid } = setup();
  const r = l.creditDeposit({ ...paid, amount: 1_999_999 });
  assert.deepEqual(r, { status: 'needs_review', reason: 'amount_mismatch' });
  assert.equal(l.balance('u1'), 0);
});

test('4. a payment from a different name is held', () => {
  const { l, paid } = setup();
  const r = l.creditDeposit({ ...paid, payerName: 'Budi Santoso' });
  assert.equal(r.reason, 'payer_name_mismatch');
  assert.equal(l.balance('u1'), 0);
});

test('payment after expiry is held for review', () => {
  const { l, paid } = setup();
  assert.equal(l.creditDeposit({ ...paid, paidAt: 60_000 }).reason, 'paid_after_expiry');
});

test('5. a timed-out withdrawal is queried, not sent twice', async () => {
  const { l, paid } = setup();
  l.creditDeposit(paid);
  const w = l.requestWithdrawal({ userId: 'u1', amount: 500_000,
    destination: { type: 'ewallet', wallet: 'DANA', id: 'demo-phone', holderName: 'Siti Rahmawati' } });
  let creates = 0;
  const provider = {
    createPayout: async () => { creates += 1; const e = new Error('timeout'); e.code = 'TIMEOUT'; throw e; },
    getPayout: async () => ({ status: 'PROCESSING', providerRef: 'PO-1' }),
  };
  assert.equal((await l.sendWithdrawal(w.withdrawalRef, provider)).status, 'sent');
  assert.equal((await l.sendWithdrawal(w.withdrawalRef, provider)).status, 'sent');
  assert.equal(creates, 1);
});

test('6. two parallel full-balance withdrawals: the second is rejected', () => {
  const { l, paid } = setup();
  l.creditDeposit(paid);
  const dest = { type: 'bank', bank: 'DEMO', account: 'demo-acct', holderName: 'Siti Rahmawati' };
  const a = l.requestWithdrawal({ userId: 'u1', amount: 2_000_000, destination: dest });
  const b = l.requestWithdrawal({ userId: 'u1', amount: 2_000_000, destination: dest });
  assert.equal(a.status, 'reserved');
  assert.deepEqual(b, { status: 'rejected', reason: 'insufficient_balance' });
});

test('a withdrawal to someone else\'s account goes to review', () => {
  const { l, paid } = setup();
  l.creditDeposit(paid);
  const r = l.requestWithdrawal({ userId: 'u1', amount: 100_000,
    destination: { type: 'bank', bank: 'DEMO', account: 'x', holderName: 'Another Person' } });
  assert.equal(r.reason, 'destination_name_mismatch');
  assert.equal(l.balance('u1'), 2_000_000);
});

test('confirmed failure releases the reserved balance; success does not', async () => {
  const { l, paid } = setup();
  l.creditDeposit(paid);
  const dest = { type: 'bank', bank: 'DEMO', account: 'a', holderName: 'Siti Rahmawati' };
  const ok = { createPayout: async () => ({ providerRef: 'PO-2' }), getPayout: async () => ({}) };
  const w1 = l.requestWithdrawal({ userId: 'u1', amount: 300_000, destination: dest });
  await l.sendWithdrawal(w1.withdrawalRef, ok);
  l.finalizeWithdrawal({ verified: true, withdrawalRef: w1.withdrawalRef, status: 'demo_failed' });
  assert.equal(l.balance('u1'), 2_000_000);
  const w2 = l.requestWithdrawal({ userId: 'u1', amount: 300_000, destination: dest });
  await l.sendWithdrawal(w2.withdrawalRef, ok);
  l.finalizeWithdrawal({ verified: true, withdrawalRef: w2.withdrawalRef, status: 'demo_success' });
  assert.equal(l.balance('u1'), 1_700_000);
});

function reserved() {
  const { l, paid } = setup();
  l.creditDeposit(paid);
  const { withdrawalRef } = l.requestWithdrawal({ userId: 'u1', amount: 500_000,
    destination: { type: 'bank', bank: 'DEMO', account: 'demo-acct', holderName: 'Siti Rahmawati' } });
  return { l, withdrawalRef };
}

test('two send calls at the same moment create one payout', async () => {
  const { l, withdrawalRef } = reserved();
  let creates = 0;
  const provider = { createPayout: async () => {
    creates += 1;
    await new Promise((resolve) => setImmediate(resolve));
    return { providerRef: 'DEMO-P-1' };
  } };
  await Promise.all([l.sendWithdrawal(withdrawalRef, provider), l.sendWithdrawal(withdrawalRef, provider)]);
  assert.equal(creates, 1);
});

test('a dropped connection never sends again and keeps the balance reserved', async () => {
  const { l, withdrawalRef } = reserved();
  let creates = 0;
  const provider = { createPayout: async () => {
    creates += 1;
    throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
  } };
  await assert.rejects(l.sendWithdrawal(withdrawalRef, provider));
  assert.deepEqual(await l.sendWithdrawal(withdrawalRef, provider), { status: 'unknown_outcome' });
  assert.equal(creates, 1);
  assert.equal(l.balance('u1'), 1_500_000);
});

test('a failed status query after a timeout never sends again', async () => {
  const { l, withdrawalRef } = reserved();
  let creates = 0;
  const provider = {
    createPayout: async () => { creates += 1; throw Object.assign(new Error('timeout'), { code: 'TIMEOUT' }); },
    getPayout: async () => { throw new Error('query failed'); },
  };
  await assert.rejects(l.sendWithdrawal(withdrawalRef, provider));
  assert.deepEqual(await l.sendWithdrawal(withdrawalRef, provider), { status: 'unknown_outcome' });
  assert.equal(creates, 1);
});

test('an unverified final status never releases the balance, and a final status applies once', async () => {
  const { l, withdrawalRef } = reserved();
  await l.sendWithdrawal(withdrawalRef, { createPayout: async () => ({ providerRef: 'DEMO-P-1' }) });
  const failed = { withdrawalRef, status: 'demo_failed' };
  assert.throws(() => l.finalizeWithdrawal(failed), /Unverified/);
  assert.equal(l.balance('u1'), 1_500_000);
  l.finalizeWithdrawal({ ...failed, verified: true });
  assert.throws(() => l.finalizeWithdrawal({ ...failed, verified: true }), /not in flight/);
  assert.equal(l.balance('u1'), 2_000_000);
});

test('a final status that arrives before the send response is kept and applies once', async () => {
  for (const code of [undefined, 'ECONNRESET', 'TIMEOUT']) {
    const { l, withdrawalRef } = reserved();
    const failed = { verified: true, withdrawalRef, status: 'demo_failed' };
    const provider = {
      createPayout: async () => {
        l.finalizeWithdrawal(failed);
        if (code) throw Object.assign(new Error(code), { code });
        return { providerRef: 'DEMO-P-1' };
      },
      getPayout: async () => ({ status: 'PROCESSING', providerRef: 'DEMO-P-1' }),
    };
    await l.sendWithdrawal(withdrawalRef, provider).catch(() => {});
    assert.throws(() => l.finalizeWithdrawal(failed), /not in flight/);
    assert.equal(l.balance('u1'), 2_000_000);
  }
});

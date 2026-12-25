import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoRupiahLedger } from '../src/ledger.js';
import { nextStepForStuckDeposit as next } from '../src/stuck.js';

const pending = { depositRef: 'DEMO-DEP-1', status: 'pending' };

test('no matching order: find it before doing anything else', () => {
  assert.equal(next({ deposit: undefined, routeResult: { status: 'demo_paid' } }), 'find_original_order');
});

test('already credited or under review: never credit from the support ticket', () => {
  const paid = { status: 'demo_paid' };
  assert.equal(next({ deposit: { ...pending, status: 'credited' }, routeResult: paid }), 'show_balance_history');
  assert.equal(next({ deposit: pending, inReview: true, routeResult: paid }), 'finish_review');
});

test('unpaid, unknown and unanswered are three different cases', () => {
  assert.equal(next({ deposit: pending, routeResult: { status: 'demo_pending' } }), 'keep_order_open');
  assert.equal(next({ deposit: pending, routeResult: { status: 'NOT_FOUND' } }), 'check_receipt_with_provider');
  assert.equal(next({ deposit: pending, routeResult: undefined }), 'query_same_route_again');
});

test('failed, expired or unfamiliar results go to a person, not into a query loop', () => {
  for (const status of ['demo_failed', 'demo_expired', 'something_new']) {
    assert.equal(next({ deposit: pending, routeResult: { status } }), 'check_receipt_with_provider');
  }
});

test('missed callback: a status query credits once, and the late callback is a duplicate', () => {
  const ledger = new DemoRupiahLedger();
  ledger.addUser('u1', 'Demo User');
  const deposit = ledger.createDeposit({ userId: 'u1', method: 'qris', amount: 500000, now: 0, expiresAt: 1000 });
  const event = { verified: true, status: 'demo_paid', depositRef: deposit.depositRef,
    providerRef: 'DEMO-P-1', amount: 500000, paidAt: 10, payerName: 'Demo User' };
  assert.equal(next({ deposit, routeResult: event }), 'credit_through_normal_path');
  assert.equal(ledger.creditDeposit(event).status, 'credited');
  assert.equal(ledger.creditDeposit(event).status, 'duplicate');
  assert.equal(ledger.balance('u1'), 500000);
});

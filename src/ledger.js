import { namesMatch } from './names.js';

const METHODS = new Set(['va', 'qris', 'ewallet']);
// Sent, or possibly sent: only these can receive a final status.
const IN_FLIGHT = new Set(['sending', 'sent', 'unknown_outcome', 'retry_needs_approval']);
const isAmount = (n) => Number.isSafeInteger(n) && n > 0;

// Volatile single-process ledger for illustration only. Production systems
// must persist every state change in a database with the same unique
// constraints (deposit reference, provider reference, withdrawal reference)
// and run balance changes inside transactions.
export class DemoRupiahLedger {
  constructor() {
    this.users = new Map();        // userId -> { verifiedName, balance }
    this.deposits = new Map();     // depositRef -> deposit
    this.providerRefs = new Set(); // provider payment references already credited
    this.reviews = [];
    this.withdrawals = new Map();  // withdrawalRef -> withdrawal
    this.seq = 0;
  }

  addUser(userId, verifiedName) {
    if (this.users.has(userId)) throw new Error('Duplicate user');
    this.users.set(userId, { verifiedName, balance: 0 });
  }

  balance(userId) {
    return this.users.get(userId).balance;
  }

  // 1. Create and store the deposit BEFORE showing payment instructions.
  createDeposit({ userId, method, amount, now, expiresAt }) {
    if (!this.users.has(userId)) throw new Error('Unknown user');
    if (!METHODS.has(method) || !isAmount(amount)) throw new Error('Invalid deposit');
    const depositRef = `DEMO-DEP-${++this.seq}`;
    const dep = { depositRef, userId, method, expectedAmount: amount,
      status: 'pending', createdAt: now, expiresAt, providerRef: null };
    this.deposits.set(depositRef, dep);
    return { ...dep };
  }

  // 2. Credit only from a verified callback or a status query result.
  //    `event.verified === true` is a fictional boundary: real handlers must
  //    authenticate the exact notification bytes per approved documentation.
  creditDeposit(event) {
    if (!event || event.verified !== true) throw new Error('Unverified event');
    const dep = this.deposits.get(event.depositRef);
    if (!dep) return this.hold(event, 'unknown_reference');
    if (dep.status === 'credited') return { status: 'duplicate' };
    if (event.status !== 'demo_paid') return { status: 'ignored' };
    if (this.providerRefs.has(event.providerRef)) return this.hold(event, 'provider_ref_reused');
    if (event.paidAt >= dep.expiresAt) return this.hold(event, 'paid_after_expiry');
    if (event.amount !== dep.expectedAmount) return this.hold(event, 'amount_mismatch');
    const user = this.users.get(dep.userId);
    if (!namesMatch(event.payerName, user.verifiedName)) return this.hold(event, 'payer_name_mismatch');
    // In production: one transaction, UPDATE ... WHERE status = 'pending'.
    dep.status = 'credited';
    dep.providerRef = event.providerRef;
    this.providerRefs.add(event.providerRef);
    user.balance += dep.expectedAmount;
    return { status: 'credited' };
  }

  // Hold, don't reject: the money is real; deciding is a compliance step.
  hold(event, reason) {
    this.reviews.push({ depositRef: event.depositRef, providerRef: event.providerRef, reason });
    return { status: 'needs_review', reason };
  }

  // 3. Debit the balance when the withdrawal is created.
  requestWithdrawal({ userId, amount, destination }) {
    const user = this.users.get(userId);
    if (!user || !isAmount(amount)) throw new Error('Invalid withdrawal');
    if (!destination || !namesMatch(destination.holderName, user.verifiedName)) {
      return { status: 'needs_review', reason: 'destination_name_mismatch' };
    }
    if (user.balance < amount) return { status: 'rejected', reason: 'insufficient_balance' };
    user.balance -= amount;
    const withdrawalRef = `DEMO-WD-${++this.seq}`;
    const wd = { withdrawalRef, userId, amount, destination, status: 'reserved', sends: 0 };
    this.withdrawals.set(withdrawalRef, wd);
    return { status: 'reserved', withdrawalRef };
  }

  // 4. Send once; on timeout, query the SAME reference before anything else.
  async sendWithdrawal(withdrawalRef, provider) {
    const wd = this.withdrawals.get(withdrawalRef);
    if (!wd) throw new Error('Unknown withdrawal');
    if (wd.status !== 'reserved') return { status: wd.status };
    // Claim before the first await, so two calls at the same moment send once.
    // In production: UPDATE ... WHERE status = 'reserved', then check the row count.
    wd.status = 'sending';
    wd.sends += 1;
    try {
      const r = await provider.createPayout({ merchantRef: wd.withdrawalRef,
        amount: wd.amount, destination: wd.destination });
      wd.providerRef = r.providerRef;
      // A final status can arrive before this response: never overwrite it.
      if (wd.status === 'sending') wd.status = 'sent';
      return { status: wd.status };
    } catch (err) {
      // Any error can hide an accepted payout. Keep the balance reserved and
      // never return to 'reserved', or the next call would send it again.
      if (wd.status === 'sending') wd.status = 'unknown_outcome';
      if (err?.code !== 'TIMEOUT') throw err;
      const s = await provider.getPayout(wd.withdrawalRef);
      if (wd.status !== 'unknown_outcome') return { status: wd.status };
      if (s.status === 'NOT_FOUND') {
        wd.status = 'retry_needs_approval';
        return { status: wd.status };
      }
      wd.status = 'sent';
      wd.providerRef = s.providerRef;
      return { status: 'sent' };
    }
  }

  // 5. Close on a final status from a verified callback or status query.
  //    Release the balance only on confirmed failure: a forged or guessed
  //    "failed" would return money that has already been paid out.
  finalizeWithdrawal(event) {
    if (!event || event.verified !== true) throw new Error('Unverified event');
    const wd = this.withdrawals.get(event.withdrawalRef);
    if (!wd || !IN_FLIGHT.has(wd.status)) throw new Error('Withdrawal not in flight');
    if (event.status === 'demo_success') wd.status = 'paid';
    else if (event.status === 'demo_failed') {
      wd.status = 'failed';
      this.users.get(wd.userId).balance += wd.amount;
    } else throw new Error('Not a final status');
    return { status: wd.status };
  }
}

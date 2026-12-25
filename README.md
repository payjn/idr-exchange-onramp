Illustrative only - not the PAYJN API specification; use your approved integration documentation

Rupiah deposits and withdrawals for a crypto exchange in Indonesia: credit IDR deposits from QRIS, virtual accounts and e-wallets exactly once, hold mismatches for review, and pay withdrawals to banks and e-wallets without paying twice.

# Illustrative IDR on-ramp and off-ramp for a crypto exchange

Educational examples published by PAYJN, accompanying the article linked below.
Every field name, status, endpoint and provider identifier in this repository is
fictional. No real credentials, network requests, user records or bank
partnership information are included. No crypto is handled here: buying,
selling and holding crypto assets stay with the exchange.

## Problem background

A user deposits IDR by bank virtual account, QRIS or e-wallet, and later
withdraws IDR to a bank account or to a wallet such as DANA, OVO or GoPay.
Neither step involves crypto, yet this is where many exchange incidents start:

- a deposit credited twice because a callback was retried or reconciliation found it again;
- a withdrawal sent twice after a timeout;
- a payment from a stranger credited to a verified user's balance;
- the same rupiah withdrawn twice while the first payout is still processing.

```mermaid
sequenceDiagram
    participant U as User
    participant E as Exchange backend
    participant P as Payment provider (fictional)
    U->>E: Deposit IDR 2,000,000 by VA
    E->>E: createDeposit (store reference first)
    E-->>U: VA number, amount, expiry
    U->>P: Pay from banking app
    P->>E: Verified callback (may repeat)
    E->>E: creditDeposit: once per reference, hold mismatches
    U->>E: Withdraw IDR 500,000 to DANA
    E->>E: requestWithdrawal: same-name check, debit balance
    E->>P: createPayout (merchantRef = withdrawal reference)
    P--xE: Timeout
    E->>P: getPayout (same reference)
    P-->>E: PROCESSING -> do not resend
```

## How to run

Requires Node.js 18+; no third-party dependencies and no installation step.

```sh
node --test
```

## Decision table

| Situation | Decision |
| --- | --- |
| Verified paid callback matches a pending deposit | Credit once and record the provider reference. |
| Same callback again, or reconciliation finds the same payment | `duplicate`; never credit again. |
| Unknown deposit reference | `needs_review`: `unknown_reference`. |
| Provider reference already used for another deposit | `needs_review`: `provider_ref_reused`. |
| Paid amount differs from the expected amount | `needs_review`: `amount_mismatch`. |
| Payer name differs from the verified user | `needs_review`: `payer_name_mismatch`. |
| Payment at or after expiry | `needs_review`: `paid_after_expiry`. |
| Withdrawal destination not in the user's own name | `needs_review`: `destination_name_mismatch`. |
| Withdrawal larger than the available balance | `rejected`: `insufficient_balance`. |
| Payout request times out | Query the same reference; if it exists, wait for the final status. |
| Query says the payout does not exist | `retry_needs_approval`; a person approves any replacement. |
| Payout request fails in any other way, such as a dropped connection | `unknown_outcome`: keep the balance reserved, never send again, check the reference. |
| Final status is failure, from a verified callback or status query | Release the reserved balance. |

Name comparison is a conservative review signal, not identity verification.

## Launch tests

The tests in `test/onramp.test.js` follow the six launch tests in the article:

1. The same paid callback three times: one credit.
2. Callback and reconciliation at the same moment: one credit.
3. A VA paid IDR 1 short: hold, not credit.
4. A payment from a different name: hold.
5. A dropped payout response, then retry: a status query and no second payout.
6. Two parallel full-balance withdrawals: the second is rejected.

## Persistence

**The Maps are volatile and safe only within one process lifetime.** In
production, persist deposits before showing payment instructions, enforce
unique deposit, provider and withdrawal references in the database, and change
balances inside transactions (`UPDATE ... WHERE status = 'pending'`). Reconcile
deposits, withdrawals, fees and returned transfers against the provider's daily
report.

## Compliance note

Since 10 January 2025, crypto asset trading in Indonesia is supervised by OJK
(POJK 27/2024, as amended by POJK 23/2025). International exchanges should
confirm the basis on which they serve Indonesian users. This code does not
replace licensing, user verification or merchant onboarding requirements.

## Further reading

These links provide context; they do not define this fictional protocol.

- [Rupiah deposits and withdrawals for crypto exchanges in Indonesia](https://www.payjn.com/markets/indonesia/crypto-exchanges/)
- [Indonesia payment gateways compared](https://www.payjn.com/guides/indonesia-payment-gateway-comparison/)
- [Companion article: a rupiah on-ramp for a crypto exchange](https://dev.to/jaysononlyone/a-rupiah-on-ramp-for-a-crypto-exchange-idr-deposits-and-withdrawals-without-crediting-twice-4bf5)

## License

MIT - copyright PAYJN. See [LICENSE](LICENSE).

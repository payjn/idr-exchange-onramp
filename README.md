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

## A user paid, but the balance did not change

This is a common support ticket for rupiah deposits. Work
through it in this order:

1. **Find the original deposit** by your own reference. If the user only sends a
   receipt, match it by user, amount, method and time. If more than one deposit
   matches, or it belongs to another user, send it to review.
2. **Look at your own records first.** If the deposit is already credited, show
   the user the balance history. If it is waiting in the review queue, finish
   the review.
3. **Query the route that issued the VA number or QRIS code**, using the same
   reference. Another provider cannot see this payment.
4. **If the payment is confirmed**, credit it through the same function your
   callback uses, so a late callback becomes a duplicate and not a second credit.
5. **If it is not confirmed but the user has a receipt**, keep the order open and
   ask the provider to check the receipt. A receipt alone never credits a
   balance. Credit only from a verified callback or a status query your own
   server sends to the provider.
6. **Do not ask the user to pay again** until the first payment is resolved.

`src/stuck.js` turns these steps into one decision, tested in
`test/stuck.test.js`:

| What you find | Next step |
| --- | --- |
| No matching deposit | `find_original_order` |
| Already credited | `show_balance_history` |
| In the review queue | `finish_review` |
| Route says paid | `credit_through_normal_path` (amount, payer name and expiry are still checked) |
| Route says still pending | `keep_order_open` |
| Route has no such order, or says failed, expired or anything unexpected | `check_receipt_with_provider` |
| Query failed or timed out | `query_same_route_again` |

The last row matters: no answer does not mean the user did not pay. Wait before
querying again, and contact the provider if there is still no result.

### When one method or bank is down

- Hide the affected method for **new** deposits and show the ones that still
  work, such as another VA bank, QRIS, an e-wallet or a second provider.
- Keep existing orders on the route that issued them. Do not move an open
  deposit to another provider.
- Store the route with every deposit, so support knows where to query.
- Tell users on the deposit page which method is affected.

More on running two providers:
[a second IDR route for forex brokers and crypto exchanges](https://www.payjn.com/guides/indonesia-forex-crypto-exchange-second-idr-route/).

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

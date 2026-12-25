// "I paid, but my balance did not change." Decide the next step for one deposit.
// This function never credits anything: a confirmed payment must still go
// through creditDeposit in ledger.js, which can hold it for review.
export function nextStepForStuckDeposit({ deposit, inReview = false, routeResult }) {
  if (!deposit) return 'find_original_order';
  if (deposit.status === 'credited') return 'show_balance_history';
  if (inReview) return 'finish_review';
  // No answer is not the same as "not paid".
  if (!routeResult?.status) return 'query_same_route_again';
  switch (routeResult.status) {
    case 'demo_paid': return 'credit_through_normal_path';
    case 'demo_pending': return 'keep_order_open';
    // Not found, failed, expired or unfamiliar: a person checks with the provider.
    default: return 'check_receipt_with_provider';
  }
}

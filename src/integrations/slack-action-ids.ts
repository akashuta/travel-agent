export const SLACK_ACTIONS = Object.freeze({
  confirmBooking: 'booking:confirm',
  changeDetails: 'booking:change_details',
  notAttending: 'booking:not_attending',
  pickOption: (idx: number) => `flight:option_${idx + 1}`,
  selfPurchase: 'flight:self_purchase',
  noneOfThese: 'flight:none',
  priceApprove: 'coord:price_approve',
  priceDecline: 'coord:price_decline',
  visaApprove: 'coord:visa_approve',
  visaDecline: 'coord:visa_decline',
  markPurchased: 'coord:mark_purchased',
  markReimbursed: 'coord:mark_reimbursed',
});

// Bank / UPI SMS -> spend entry (pure: unit-tested in test/). Data never leaves the phone.
export const DEBIT_RE = /\b(debited|debit|spent|paid|sent|withdrawn|purchase|txn of|transferred to|deducted|dr\.?)\b/i;
export const CREDIT_RE = /\b(credited|received|refund|cashback|deposited|cr\.?)\b/i;
export const OTP_RE = /\b(otp|one time password|will be debited|due|bill of|statement|minimum amount|is due|request|requested|collect request|failed|declined|reversed)\b/i;
export const CATS = [['Food', /swiggy|zomato|restaurant|cafe|dhaba|food|pizza|domino|kfc|mcdonald|blinkit|zepto|instamart|bigbasket|grocer|kirana|dmart|citymall|jiomart/i], ['Travel', /uber|ola|rapido|irctc|petrol|fuel|hpcl|bpcl|indian ?oil|fastag|metro|redbus|makemytrip|airline|indigo/i], ['Shopping', /amazon|flipkart|myntra|meesho|ajio|nykaa|store|mart|mall/i], ['Bills', /electric|bijli|recharge|jio|airtel|vi |vodafone|broadband|gas|water|dth|tata ?play|insurance|emi|loan/i], ['Health', /pharma|medic|hospital|clinic|apollo|1mg|netmeds|doctor/i], ['Entertainment', /netflix|prime|hotstar|spotify|bookmyshow|movie|youtube/i]];
export function parseDebit(t) {
  if (OTP_RE.test(t) || !DEBIT_RE.test(t) || (CREDIT_RE.test(t) && !/debited/i.test(t))) return null;
  const m = t.match(/(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/i); if (!m) return null;
  const amt = parseFloat(m[1].replace(/,/g, '')); if (!(amt > 0) || amt > 5e6) return null;
  const to = (t.match(/(?:to|at|towards|info:?|vpa)\s+([A-Za-z0-9@._ &-]{3,40})/i) || [])[1] || '';
  const cat = (CATS.find(([, re]) => re.test(t)) || ['Other'])[0];
  return { amt, to: to.trim().slice(0, 30), cat };
}

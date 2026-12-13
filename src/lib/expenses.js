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
  const ref = (t.match(/(?:\bref(?:erence)?\.?\s*(?:no\.?|number|#)?|\bupi\s*(?:ref|txn)?\s*(?:no\.?|id)?|\btxn\s*(?:id|no\.?)?|\butr|\brrn)\s*[:#-]?\s*([A-Z0-9]{6,})/i) || [])[1] || '';
  return { amt, to: to.trim().slice(0, 30), cat, ref };
}
// The bank SMS and the UPI app SMS for ONE payment: same reference number, or (when a message has none)
// same amount within 2 minutes and the same or an unknown payee. Two different ₹20 chais stay two payments.
const samePay = (a, b) => a.amt === b.amt && Math.abs(a.time - b.time) <= 120000 &&
  (a.ref && b.ref ? a.ref === b.ref : !a.to || !b.to || a.to.toLowerCase() === b.to.toLowerCase());
/** Totals only: what goes to the AI never holds payees, references or message text. */
export function summarize(sms, toMs = Infinity) {
  const kept = [];
  for (const s of sms) {
    if (!(s.time < toMs)) continue;
    const d = parseDebit(s.text || ''); if (!d) continue;
    const p = { ...d, time: s.time };
    if (kept.some(k => samePay(k, p))) continue;
    kept.push(p);
  }
  const r = x => Math.round(x), byCat = {};
  let total = 0; for (const p of kept) { total += p.amt; byCat[p.cat] = (byCat[p.cat] || 0) + p.amt; }
  return { total_spent_rupees: r(total), payments: kept.length,
    by_category: Object.fromEntries(Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r(v)])),
    biggest: kept.slice().sort((a, b) => b.amt - a.amt).slice(0, 5).map(p => ({ amt: r(p.amt), cat: p.cat, when: new Date(p.time).toLocaleDateString() })) };
}

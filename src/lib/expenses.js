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
  // A generic phrase like "UPI payment" is not a transaction ID. Prefer labelled references.
  const labelled = /\b(?:ref(?:erence)?\.?|utr|rrn|txn|transaction)(?:\s*(?:no\.?|number|id))?[\s:#-]+([A-Z0-9]{6,})\b/gi;
  let ref = '';
  for (const m of t.matchAll(labelled)) {
    if (/\d/.test(m[1])) { ref = m[1].toUpperCase(); break; }
  }
  if (!ref) ref = t.match(/\bUPI[\s:/#-]+(\d{6,})\b/i)?.[1] || '';
  return { amt, to: to.trim().slice(0, 30), cat, ref };
}
// Use a shared reference when possible. Without one, only merge duplicate alerts.
const samePay = (a, b) => a.amt === b.amt && Math.abs(a.time - b.time) <= 120000 &&
  (a.ref && b.ref ? a.ref === b.ref : a.alert === b.alert);
/** Totals only: what goes to the AI never holds payees, references or message text. */
export function summarize(sms, toMs = Infinity) {
  const kept = [];
  for (const s of sms) {
    if (!(s.time < toMs)) continue;
    const d = parseDebit(s.text || ''); if (!d) continue;
    const p = { ...d, time: s.time, alert: s.text.trim().replace(/\s+/g, ' ').toLowerCase() };
    if (kept.some(k => samePay(k, p))) continue;
    kept.push(p);
  }
  const r = x => Math.round(x), byCat = {};
  let total = 0; for (const p of kept) { total += p.amt; byCat[p.cat] = (byCat[p.cat] || 0) + p.amt; }
  return { total_spent_rupees: r(total), payments: kept.length,
    by_category: Object.fromEntries(Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r(v)])),
  };
}

// Older versions stored both expense tool payloads and the assistant's spoken summary.
// Keep tool IDs paired and preserve the surrounding conversation during migration.
export function scrubExpenses(messages) {
  const ids = new Set();
  const removed = 'Earlier expense details removed. Recalculate locally if needed.';
  let expenseTurn = false;
  for (const m of messages) {
    if (m.role === 'user' && (typeof m.content === 'string' || m.parts?.some(p => p.text))) {
      ids.clear();
      expenseTurn = false;
    }
    for (const call of m.tool_calls || []) if (call.function?.name === 'expenses') ids.add(call.id);
    if (m.role === 'tool' && (ids.has(m.tool_call_id) || /"biggest"\s*:/.test(m.content))) {
      m.content = removed;
      expenseTurn = true;
    }
    if (Array.isArray(m.content)) for (const block of m.content) {
      if (block.type === 'tool_use' && block.name === 'expenses') ids.add(block.id);
      if (block.type === 'tool_result' && (ids.has(block.tool_use_id) || /"biggest"\s*:/.test(block.content))) {
        block.content = removed;
        expenseTurn = true;
      }
      if (expenseTurn && block.type === 'text' && m.role === 'assistant') block.text = removed;
    }
    for (const part of m.parts || []) {
      if (part.functionResponse?.name === 'expenses') {
        part.functionResponse.response = { note: removed };
        expenseTurn = true;
      }
      if (expenseTurn && m.role === 'model' && part.text) part.text = removed;
    }
    if (expenseTurn && m.role === 'assistant' && typeof m.content === 'string' && m.content) m.content = removed;
  }
  return messages;
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDebit } from '../src/lib/expenses.js';

test('UPI debit is counted with a category', () => {
  const d = parseDebit('Rs.450.00 debited from A/c XX1234 to VPA swiggy@icici on 12-12-26');
  assert.equal(d.amt, 450); assert.equal(d.cat, 'Food');
});
test('credits, OTPs and bill reminders are ignored', () => {
  assert.equal(parseDebit('Rs 500 credited to your account'), null);
  assert.equal(parseDebit('OTP for txn of Rs 999 is 123456'), null);
  assert.equal(parseDebit('Your electricity bill of Rs 1200 is due on 15th'), null);
});

// Bug report 07 + 12: only totals leave the phone; distinct payments are not merged.
import { summarize } from '../src/lib/expenses.js';
test('bank SMS and UPI app SMS for one payment count once', () => {
  const t = Date.parse('2026-12-10T10:00:00Z');
  const s = summarize([
    { time: t, text: 'Rs.450.00 debited from A/c XX1234 to VPA swiggy@icici UPI Ref No 634512345678' },
    { time: t + 30000, text: 'You paid Rs 450 to swiggy@icici. UPI Ref No 634512345678' },
  ]);
  assert.equal(s.payments, 1); assert.equal(s.total_spent_rupees, 450);
});
test('two different payments of the same amount stay two', () => {
  const t = Date.parse('2026-12-10T10:00:00Z');
  const s = summarize([
    { time: t, text: 'Rs 20 debited to VPA chaiwala@ybl UPI Ref No 111111111111' },
    { time: t + 60000, text: 'Rs 20 debited to VPA chaiwala@ybl UPI Ref No 222222222222' },
    { time: t + 90000, text: 'Rs 20 debited to VPA samosa@ybl' },
  ]);
  assert.equal(s.payments, 3); assert.equal(s.total_spent_rupees, 60);
});
test('the AI only gets totals: no payee, reference or SMS text', () => {
  const s = summarize([{ time: Date.now() - 1000, text: 'Rs.999 debited to VPA secretshop@okaxis UPI Ref No 987654321012' }]);
  const out = JSON.stringify(s);
  assert.ok(!/secretshop|987654321012|okaxis/i.test(out), out);
  assert.equal(s.total_spent_rupees, 999);
});

test('UPI payment is a label, and separate purchases stay separate', () => {
  const first = 'Rs.450 debited to Swiggy UPI payment Ref 111111111111';
  const second = 'Rs.450 debited to Uber UPI payment Ref 222222222222';
  assert.equal(parseDebit(first).ref, '111111111111');
  assert.equal(parseDebit('Paid Rs 450 UPI payment').ref, '');
  const s = summarize([{ time: 0, text: first }, { time: 30000, text: second },
    { time: 31000, text: 'Paid Rs 450 UTR 222222222222' }]);
  assert.equal(s.payments, 2);
  assert.equal(s.total_spent_rupees, 900);
  assert.deepEqual(s.by_category, { Food: 450, Travel: 450 });
  assert.ok(!('biggest' in s));
});

test('expense migration redacts old tool results and spoken summaries in all three formats', async () => {
  const { scrubExpenses } = await import('../src/lib/expenses.js');
  const old = 'TestCafe ref 12345678';
  const examples = [
    [{ role: 'assistant', tool_calls: [{ id: 'i', function: { name: 'expenses' } }] },
      { role: 'tool', tool_call_id: 'i', content: old }, { role: 'assistant', content: old }],
    [{ role: 'assistant', content: [{ type: 'tool_use', name: 'expenses', id: 'i' }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'i', content: old }] },
      { role: 'assistant', content: [{ type: 'text', text: old }] }],
    [{ role: 'user', parts: [{ functionResponse: { name: 'expenses', response: { old } } }] },
      { role: 'model', parts: [{ text: old }] }],
  ];
  for (const history of examples) {
    history.push({ role: 'user', content: 'hello' }, { role: 'assistant', content: 'unrelated' });
    const after = JSON.stringify(scrubExpenses(history));
    assert.doesNotMatch(after, /TestCafe|12345678/);
    assert.match(after, /unrelated/);
    assert.equal(JSON.stringify(scrubExpenses(history)), after);
  }
});

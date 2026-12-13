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

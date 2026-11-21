import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server.mjs';

const expenseData = { title: 'สถานที่และอาหาร', category: 'venue', vendor: 'สวนริมน้ำ', amountCents: 100050, due: '2027-12-01', notes: 'ยอดรวมตามสัญญา', depositCents: 30025, serviceStatus: 'pending' };
const entryData = (extra = {}) => ({ id: randomUUID(), amountCents: 30025, date: '2026-01-15', payer: 'bride', notes: 'เลขอ้างอิงการโอน', ...extra });

async function fixture(t) {
  const server = createApp({ dbPath: ':memory:', scheduleNotifications: false, backupOptions: { enabled: false } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie = '';
    return async (path, method = 'GET', body) => {
      const response = await fetch(`${origin}/api/${path}`, {
        method, headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return { status: response.status, data: await response.json() };
    };
  };
  const owner = client();
  assert.equal((await owner('start', 'POST', { bride: 'ฟ้า', groom: 'เมฆ', weddingDate: '2027-12-20' })).status, 201);
  const state = async () => (await owner('state')).data;
  const createExpense = async (extra = {}) => {
    const result = await owner('finance/expenses', 'POST', { ...expenseData, ...extra });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data.id;
  };
  return { owner, client, state, createExpense };
}

test('budget can be set, changed and cleared without changing expense or cash records', async t => {
  const f = await fixture(t);
  assert.equal((await f.state()).room.budget, 0);
  await f.createExpense();
  await f.owner('finance/contributions', 'POST', entryData());
  const finance = (await f.state()).finance;
  for (const budget of [350000, 1250.75, 1e10, 0]) {
    assert.equal((await f.owner('room', 'PATCH', { budget })).status, 200);
    const state = await f.state();
    assert.equal(state.room.budget, budget);
    assert.deepEqual(state.finance, finance);
  }
  for (const budget of [-1, 1e10 + 1, '100', null, true, {}, []]) {
    assert.equal((await f.owner('room', 'PATCH', { budget })).status, 400, JSON.stringify(budget));
    assert.equal((await f.state()).room.budget, 0);
  }
});

test('every expense category supports create, edit, versioning, zero and maximum amounts', async t => {
  const f = await fixture(t);
  const categories = (await f.state()).finance.categories;
  for (const { id: category } of categories) {
    const id = await f.createExpense({ category, title: `  ${category}  `, amountCents: 0, depositCents: 0, due: '' });
    let e = (await f.state()).finance.expenses.find(e => e.id === id);
    assert.equal(e.title, category);
    assert.equal(e.paidCents, 0);
    assert.equal(e.paymentStatus, 'unpaid');
    assert.equal(e.version, 1);
    assert.equal((await f.owner(`finance/expenses/${id}`, 'PATCH', { ...e, amountCents: 1e12, depositCents: 1e12, serviceStatus: 'complete' })).status, 200);
    e = (await f.state()).finance.expenses.find(e => e.id === id);
    assert.equal(e.amountCents, 1e12);
    assert.equal(e.depositCents, 1e12);
    assert.equal(e.serviceStatus, 'complete');
    assert.equal(e.version, 2);
    assert.equal((await f.owner(`finance/expenses/${id}`, 'DELETE', {})).status, 200);
  }
  assert.deepEqual((await f.state()).finance.expenses, []);
});

test('invalid expenses and deposit terms leave no records, version changes or audit entries', async t => {
  const f = await fixture(t);
  const id = await f.createExpense();
  const invalid = [
    { title: '' }, { title: ' ' }, { title: 'x'.repeat(201) }, { title: null },
    { category: 'unknown' }, { vendor: 123 }, { vendor: 'x'.repeat(201) },
    ...[-1, 1.1, 1e12 + 1, '100', null, true].map(amountCents => ({ amountCents })),
    { due: '2027-02-29' }, { due: '2027-04-31' }, { due: 'invalid' },
    { notes: 'x'.repeat(2001) }, { notes: [] },
    { depositCents: -1 }, { depositCents: 0.1 }, { depositCents: '100' },
    { depositCents: 100051 }, { serviceStatus: 'paid' }, { serviceStatus: true },
  ];
  const before = (await f.state()).finance;
  for (const patch of invalid) {
    assert.equal((await f.owner('finance/expenses', 'POST', { ...expenseData, ...patch })).status, 400, JSON.stringify(patch));
    assert.equal((await f.owner(`finance/expenses/${id}`, 'PATCH', { ...expenseData, version: 1, ...patch })).status, 400, JSON.stringify(patch));
    assert.deepEqual((await f.state()).finance, before, JSON.stringify(patch));
  }
  // Omitting terms on an older client preserves the agreed deposit and service state.
  const { depositCents, serviceStatus, ...legacy } = expenseData;
  assert.equal((await f.owner(`finance/expenses/${id}`, 'PATCH', { ...legacy, version: 1 })).status, 200);
  const e = (await f.state()).finance.expenses[0];
  assert.equal(e.depositCents, depositCents);
  assert.equal(e.serviceStatus, serviceStatus);
});

test('deposit, installment and final payments update exact balances independently of service completion', async t => {
  const f = await fixture(t), id = await f.createExpense();
  const entries = [];
  for (const [kind, amountCents, status, paid] of [
    ['payment', 1, 'partial', 1], ['deposit', 30025, 'deposit_paid', 30026],
    ['installment', 20000, 'deposit_paid', 50026], ['final', 50024, 'paid', 100050],
  ]) {
    const entry = entryData({ expense: id, kind, amountCents }); entries.push(entry);
    assert.equal((await f.owner('finance/payments', 'POST', entry)).status, 201);
    const e = (await f.state()).finance.expenses[0];
    assert.equal(e.paidCents, paid);
    assert.equal(e.paymentStatus, status);
    assert.equal(e.serviceStatus, 'pending');
  }
  const e = (await f.state()).finance.expenses[0];
  assert.equal((await f.owner(`finance/expenses/${id}`, 'PATCH', { ...e, serviceStatus: 'complete' })).status, 200);
  assert.equal((await f.owner(`finance/payments/${entries.at(-1).id}`, 'DELETE', {})).status, 200);
  const after = (await f.state()).finance.expenses[0];
  assert.equal(after.paidCents, 50026);
  assert.equal(after.paymentStatus, 'deposit_paid');
  assert.equal(after.serviceStatus, 'complete');
  assert.equal((await f.owner(`finance/expenses/${id}`, 'DELETE', {})).status, 409);
});

test('payment reclassification changes the status without changing money and invalid changes are atomic', async t => {
  const f = await fixture(t), expense = await f.createExpense();
  const entry = entryData({ expense, kind: 'deposit' });
  await f.owner('finance/payments', 'POST', entry);
  for (const kind of ['installment', 'final', 'payment', 'deposit']) {
    assert.equal((await f.owner(`finance/payments/${entry.id}`, 'PATCH', { kind })).status, 200);
    const finance = (await f.state()).finance;
    assert.equal(finance.expenses[0].paymentStatus, kind === 'deposit' ? 'deposit_paid' : 'partial');
    assert.equal(finance.expenses[0].paidCents, entry.amountCents);
    assert.equal(finance.payments[0].kind, kind);
  }
  const before = (await f.state()).finance;
  assert.equal((await f.owner(`finance/payments/${entry.id}`, 'PATCH', { kind: 'refund' })).status, 400);
  assert.deepEqual((await f.state()).finance, before);
});

for (const collection of ['payments', 'contributions']) {
  test(`${collection}: validation, retry protection, cancellation and replay cannot change money twice`, async t => {
    const f = await fixture(t), expense = await f.createExpense();
    const entry = entryData(collection === 'payments' ? { expense, kind: 'deposit' } : {});
    const path = `finance/${collection}`;
    const invalid = [
      ...[-1, 0, 0.5, 1e12 + 1, '100', null, true].map(amountCents => ({ amountCents })),
      { id: 'bad' }, { id: null }, { date: '2026-02-30' }, { date: '2099-01-01' },
      { date: null }, { payer: 'unknown' }, { payer: null }, { notes: 'x'.repeat(2001) },
      ...(collection === 'payments' ? [{ kind: 'refund' }, { expense: '' }, { expense: null }] : []),
    ];
    const before = (await f.state()).finance;
    for (const patch of invalid) {
      assert.equal((await f.owner(path, 'POST', { ...entry, ...patch })).status, 400, JSON.stringify(patch));
      assert.deepEqual((await f.state()).finance, before);
    }
    const replies = await Promise.all(Array.from({ length: 3 }, () => f.owner(path, 'POST', entry)));
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 200, 201]);
    assert.equal((await f.state()).finance[collection].length, 1);
    assert.equal((await f.state()).finance.audit.filter(a => a.entity === entry.id).length, 1);
    for (const patch of [{ amountCents: 1 }, { payer: 'groom' }, { notes: 'changed' }, { date: '2026-01-14' }]) {
      assert.equal((await f.owner(path, 'POST', { ...entry, ...patch })).status, 409);
    }
    assert.equal((await f.owner(`${path}/${entry.id}`, 'DELETE', {})).status, 200);
    assert.equal((await f.owner(`${path}/${entry.id}`, 'DELETE', {})).status, 404);
    assert.equal((await f.owner(path, 'POST', entry)).status, 409);
    const after = (await f.state()).finance;
    assert.deepEqual(after[collection], []);
    assert.equal(after.expenses[0].paidCents, 0);
    assert.equal(after.expenses[0].paymentStatus, 'unpaid');
    assert.equal(after.audit.filter(a => a.entity === entry.id).length, 2);
  });
}

test('every source of received funds stays separate from planned expense and paid totals', async t => {
  const f = await fixture(t), expense = await f.createExpense();
  let total = 0;
  for (const { id: payer } of (await f.state()).finance.contributors) {
    const entry = entryData({ payer, amountCents: 12345 });
    assert.equal((await f.owner('finance/contributions', 'POST', entry)).status, 201);
    total += entry.amountCents;
  }
  const payment = entryData({ expense, amountCents: 54321 });
  assert.equal((await f.owner('finance/payments', 'POST', payment)).status, 201);
  const { finance, room } = await f.state();
  assert.equal(finance.contributions.reduce((sum, c) => sum + c.amountCents, 0), total);
  assert.equal(finance.expenses[0].amountCents, 100050);
  assert.equal(finance.expenses[0].paidCents, 54321);
  assert.equal(room.budget, 0);
  assert.deepEqual((await f.owner('export')).data.finance, finance);
});

test('simultaneous edits, full payment and additional payments cannot lose updates or overpay', async t => {
  const f = await fixture(t), expense = await f.createExpense();
  const edits = await Promise.all(['A', 'B'].map(title => f.owner(`finance/expenses/${expense}`, 'PATCH', { ...expenseData, version: 1, title })));
  assert.deepEqual(edits.map(r => r.status).sort(), [200, 409]);
  const payments = await Promise.all([1, 2].map(() => f.owner('finance/payments', 'POST', entryData({ expense, amountCents: 100050 }))));
  assert.deepEqual(payments.map(r => r.status).sort(), [201, 409]);
  const before = (await f.state()).finance;
  assert.equal(before.expenses[0].paidCents, 100050);
  assert.equal((await f.owner(`finance/expenses/${expense}`, 'PATCH', { ...before.expenses[0], amountCents: 100049 })).status, 409);
  assert.equal((await f.owner('finance/payments', 'POST', entryData({ expense, amountCents: 1 }))).status, 409);
  assert.deepEqual((await f.state()).finance, before);
});

test('unrelated rooms and unauthenticated users cannot read, edit, delete or attach financial entries', async t => {
  const f = await fixture(t), expense = await f.createExpense();
  const payment = entryData({ expense }), contribution = entryData();
  await f.owner('finance/payments', 'POST', payment);
  await f.owner('finance/contributions', 'POST', contribution);
  const other = f.client(), anonymous = f.client();
  await other('start', 'POST', { bride: 'คนอื่น', groom: 'คนอื่น', weddingDate: '2027-12-20' });
  const before = (await f.state()).finance;
  for (const [path, method, data] of [
    [`finance/expenses/${expense}`, 'PATCH', { ...expenseData, version: 1 }],
    [`finance/expenses/${expense}`, 'DELETE', {}],
    ['finance/payments', 'POST', entryData({ expense })],
    [`finance/payments/${payment.id}`, 'PATCH', { kind: 'deposit' }],
    [`finance/payments/${payment.id}`, 'DELETE', {}],
    [`finance/contributions/${contribution.id}`, 'DELETE', {}],
  ]) {
    assert.equal((await other(path, method, data)).status, 404);
    assert.equal((await anonymous(path, method, data)).status, 401);
  }
  for (const collection of ['expenses', 'payments', 'contributions', 'audit']) assert.deepEqual((await other('state')).data.finance[collection], []);
  assert.deepEqual((await f.state()).finance, before);
});

for (const access of ['guest_manager', 'coordinator', 'checkin']) {
  test(`${access} cannot see private budget or mutate any finance collection`, async t => {
    const f = await fixture(t), expense = await f.createExpense();
    await f.owner('room', 'PATCH', { budget: 350000 });
    const payment = entryData({ expense }), contribution = entryData();
    await f.owner('finance/payments', 'POST', payment);
    await f.owner('finance/contributions', 'POST', contribution);
    const invited = await f.owner('members/invite', 'POST', { access });
    assert.equal(invited.status, 201);
    const member = f.client();
    assert.equal((await member('members/join', 'POST', { token: invited.data.token })).status, 200);
    const state = (await member('state')).data;
    assert.equal(state.room.budget, 0);
    for (const collection of ['expenses', 'payments', 'contributions', 'audit']) assert.deepEqual(state.finance[collection], []);
    const before = await f.state();
    for (const [path, method, body] of [
      ['room', 'PATCH', { budget: 1 }], ['finance/expenses', 'POST', expenseData],
      [`finance/expenses/${expense}`, 'PATCH', { ...expenseData, version: 1 }],
      [`finance/expenses/${expense}`, 'DELETE', {}],
      ['finance/payments', 'POST', entryData({ expense })],
      [`finance/payments/${payment.id}`, 'PATCH', { kind: 'deposit' }],
      [`finance/payments/${payment.id}`, 'DELETE', {}],
      ['finance/contributions', 'POST', entryData()],
      [`finance/contributions/${contribution.id}`, 'DELETE', {}], ['export', 'GET'],
    ]) assert.equal((await member(path, method, body)).status, 403, `${method} ${path}`);
    assert.deepEqual(await f.state(), before);
  });
}

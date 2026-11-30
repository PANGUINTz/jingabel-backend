import { randomUUID } from 'node:crypto';
import { shopDay } from './../src/common/utils/shop-time.js';
import { createBranchFixture, type BranchFixture } from './branch-fixture.js';

describe('Orders (e2e)', () => {
  let f: BranchFixture;
  let customer: string;
  let category: string;

  interface Made {
    product: string;
    variant: string;
  }
  async function makeProduct(price: string, quantity: number): Promise<Made> {
    const res = await f
      .call('owner', 'post', `${f.base}/products`, {
        name: `สินค้า ${price}`,
        categorySlug: category,
        variants: [{ name: 'มาตรฐาน', price, quantity }],
      })
      .expect(201);
    return { product: res.body.slug, variant: res.body.variants[0].slug };
  }
  const left = async (made: Made): Promise<number> =>
    (await f.call('owner', 'get', `${f.base}/products/${made.product}`)).body
      .quantity;
  const line = (made: Made, quantity: number) => ({
    variantSlug: made.variant,
    quantity,
  });
  const buy = (items: object[], expectedTotal: string, over: object = {}) =>
    f.call('employee', 'post', `${f.base}/customers/${customer}/orders`, {
      requestId: randomUUID(),
      items,
      paymentType: 'installment',
      expectedTotal,
      ...over,
    });
  const pay = (order: string, amount: string, requestId = randomUUID()) =>
    f.call('employee', 'post', `${f.base}/orders/${order}/payments`, {
      requestId,
      amount,
    });
  const cancel = (who: string, order: string) =>
    f.call(who, 'patch', `${f.base}/orders/${order}/cancel`, {
      reason: 'ทดสอบ',
    });
  const countOrders = async () =>
    (await f.db.query(`SELECT COUNT(*)::int AS n FROM orders`))[0].n;

  beforeAll(async () => {
    f = await createBranchFixture('order');
    category = (
      await f.call('owner', 'post', `${f.base}/product-categories`, {
        name: 'ทั่วไป',
      })
    ).body.slug;
    customer = (
      await f.call('owner', 'post', `${f.base}/customers`, {
        name: 'สมชาย',
        phone: '0812345678',
        address: 'กรุงเทพ',
      })
    ).body.slug;
  });
  afterAll(() => f.app.close());

  it('sells several products on installment until fully paid', async () => {
    const a = await makeProduct('1999.99', 5);
    const b = await makeProduct('0.10', 10);
    const res = await buy([line(a, 2), line(b, 3)], '4000.28', {
      initialPayment: '1000',
      note: 'ส่งบ้าน',
    }).expect(201);
    expect(res.body).toMatchObject({
      total: '4000.28',
      paid: '1000.00',
      outstanding: '3000.28',
      status: 'unpaid',
      paymentType: 'installment',
      createdByName: 'ทดสอบ ระบบ',
    });
    expect(res.body.items).toHaveLength(2);
    expect([await left(a), await left(b)]).toEqual([3, 7]);

    await pay(res.body.slug, '3000.29').expect(409);
    await pay(res.body.slug, '0').expect(400);
    await pay(res.body.slug, '2000').expect(201);
    const done = await pay(res.body.slug, '1000.28').expect(201);
    expect(done.body).toMatchObject({ status: 'paid', outstanding: '0.00' });
    expect(done.body.payments).toHaveLength(3);
    await pay(res.body.slug, '0.01').expect(409);
  });

  it('full payment is all at once, now or later', async () => {
    const a = await makeProduct('100', 5);
    const full = { paymentType: 'full' };
    const now = await buy([line(a, 1)], '100', {
      ...full,
      initialPayment: '100',
    }).expect(201);
    expect(now.body.status).toBe('paid');
    await buy([line(a, 1)], '100', { ...full, initialPayment: '50' }).expect(
      409,
    );
    const later = await buy([line(a, 1)], '100', full).expect(201);
    expect(later.body.status).toBe('unpaid');
    await pay(later.body.slug, '50').expect(409);
    await pay(later.body.slug, '100').expect(201);
    expect(await left(a)).toBe(3);
  });

  it('discounts each line in baht', async () => {
    const a = await makeProduct('5000', 5);
    const b = await makeProduct('1000.50', 5);
    const off = (made: Made, quantity: number, discount: string) => ({
      ...line(made, quantity),
      discount,
    });
    const requestId = randomUUID();
    const items = [off(a, 2, '500.25'), line(b, 2)];
    const res = await buy(items, '11500.75', {
      requestId,
      note: 'บรรทัด 1\nบรรทัด 2',
    }).expect(201);
    expect(res.body).toMatchObject({
      subtotal: '12001.00',
      discount: '500.25',
      total: '11500.75',
      outstanding: '11500.75',
      note: 'บรรทัด 1\nบรรทัด 2',
    });
    expect(
      res.body.items.map((i: { discount: string; amount: string }) => [
        i.discount,
        i.amount,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['500.25', '9499.75'],
        ['0.00', '2001.00'],
      ]),
    );
    // A retry returns the same order; moving the discount is a different form.
    const again = await buy(items, '11500.75', {
      requestId,
      note: 'บรรทัด 1\nบรรทัด 2',
    }).expect(201);
    expect(again.body.slug).toBe(res.body.slug);
    await buy([line(a, 2), off(b, 2, '500.25')], '11500.75', {
      requestId,
      note: 'บรรทัด 1\nบรรทัด 2',
    }).expect(409);

    const [log] = await f.db.query(
      `SELECT details FROM audit_logs WHERE action = 'order.create' AND target_id = $1`,
      [res.body.slug],
    );
    expect(log.details.items[0].discount).toBe('500.25');

    // The total alone would hide an oversized discount behind the other line.
    await buy([off(a, 1, '5000.01'), line(b, 1)], '1000.49').expect(409);
    await buy([off(a, 1, '-1')], '5001').expect(400);
    await buy([off(a, 1, '0.001')], '5000').expect(400);
    await buy([off(a, 1, '10')], '5000').expect(409);
    const free = await buy([off(a, 1, '5000')], '0', {
      paymentType: 'full',
    }).expect(201);
    expect(free.body).toMatchObject({ total: '0.00', status: 'paid' });
    expect([await left(a), await left(b)]).toEqual([2, 3]);
  });

  it('can be dated up to 30 days back, like every payment', async () => {
    const day = (ago: number) =>
      shopDay(new Date(Date.now() - ago * 24 * 60 * 60 * 1000));
    const a = await makeProduct('100', 20);
    const items = [line(a, 1)];
    const payOn = (order: string, paidOn: string, requestId = randomUUID()) =>
      f.call('employee', 'post', `${f.base}/orders/${order}/payments`, {
        requestId,
        amount: '10',
        paidOn,
      });

    const requestId = randomUUID();
    const body = { requestId, soldOn: day(10), initialPayment: '20' };
    const res = await buy(items, '100', body).expect(201);
    expect(shopDay(new Date(res.body.soldAt))).toBe(day(10));
    expect(shopDay(new Date(res.body.createdAt))).toBe(day(0));
    // Received on the day of sale unless it says otherwise.
    expect(shopDay(new Date(res.body.payments[0].receivedAt))).toBe(day(10));

    // A retry is the same form; another date is not.
    const again = await buy(items, '100', body).expect(201);
    expect(again.body.slug).toBe(res.body.slug);
    await buy(items, '100', { ...body, soldOn: day(9) }).expect(409);
    await buy(items, '100', { ...body, paidOn: day(9) }).expect(409);

    const later = await buy(items, '100', {
      soldOn: day(10),
      paidOn: day(7),
      initialPayment: '20',
    }).expect(201);
    expect(shopDay(new Date(later.body.payments[0].receivedAt))).toBe(day(7));

    const { slug } = res.body;
    const payId = randomUUID();
    const paid = await payOn(slug, day(5), payId).expect(201);
    expect(shopDay(new Date(paid.body.payments[1].receivedAt))).toBe(day(5));
    await payOn(slug, day(5), payId).expect(201);
    await payOn(slug, day(4), payId).expect(409);
    // The day of sale is fine, the day before isn't.
    await payOn(slug, day(10)).expect(201);
    await payOn(slug, day(11)).expect(400);
    await payOn(slug, day(-1)).expect(400);
    await payOn(slug, '2026-02-30').expect(400);

    const today = await buy(items, '100', { soldOn: day(0) }).expect(201);
    expect(Math.abs(Date.parse(today.body.soldAt) - Date.now())).toBeLessThan(
      10_000,
    );
    await buy(items, '100', { soldOn: day(30) }).expect(201);
    const before = [await countOrders(), await left(a)];
    const tooOld = await buy(items, '100', { soldOn: day(31) }).expect(400);
    expect(tooOld.body.message).toContain('30 วัน');
    await buy(items, '100', { soldOn: day(-1) }).expect(400);
    await buy(items, '100', { soldOn: '2026-02-30' }).expect(400);
    await buy(items, '100', { soldOn: day(5), paidOn: day(6) }).expect(400);
    await buy(items, '100', { soldOn: day(5), paidOn: day(-1) }).expect(400);
    expect([await countOrders(), await left(a)]).toEqual(before);

    // An order older than the limit can still be paid, on a recent day.
    await f.db.query(
      `UPDATE orders SET sold_at = now() - interval '90 days' WHERE slug = $1`,
      [slug],
    );
    await payOn(slug, day(31)).expect(400);
    await payOn(slug, day(30)).expect(201);

    const list = await f
      .call('owner', 'get', `${f.base}/orders`)
      .query({ from: day(10), to: day(10) });
    expect(list.body.data.map((o: { slug: string }) => o.slug)).toEqual([
      later.body.slug,
    ]);
    const [log] = await f.db.query(
      `SELECT details FROM audit_logs WHERE action = 'order.create' AND target_id = $1`,
      [later.body.slug],
    );
    expect(log.details).toMatchObject({ soldOn: day(10), paidOn: day(7) });
  });

  it('saves nothing when any item is short or the price changed', async () => {
    const a = await makeProduct('10', 5);
    const b = await makeProduct('10', 1);
    const before = await countOrders();
    const res = await buy([line(a, 1), line(b, 2)], '30').expect(409);
    expect(res.body.message).toContain('จำนวนคงเหลือไม่พอ');
    await buy([line(a, 1)], '9').expect(409);
    await buy([line(a, 1)], '10', { initialPayment: '11' }).expect(409);
    expect(await countOrders()).toBe(before);
    expect([await left(a), await left(b)]).toEqual([5, 1]);
  });

  it('validates input', async () => {
    const a = await makeProduct('10', 5);
    await buy([], '0').expect(400);
    await buy([line(a, 1), line(a, 1)], '20').expect(400);
    await buy([line(a, 0)], '0').expect(400);
    await buy([line(a, 1.5)], '15').expect(400);
    await buy([null as unknown as object], '0').expect(400);
    await buy([line(a, 1)], '10', { paymentType: 'x' }).expect(400);
    await buy([line(a, 1)], '10', { requestId: 'x' }).expect(400);
    await buy([line(a, 1)], '10', { initialPayment: '-1' }).expect(400);
    await buy([{ variantSlug: 'nope', quantity: 1 }], '10').expect(404);
  });

  it('sells the last piece once', async () => {
    const a = await makeProduct('10', 1);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => buy([line(a, 1)], '10')),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await left(a)).toBe(0);
  });

  it('does not deadlock when orders share products in opposite order', async () => {
    const a = await makeProduct('1', 100);
    const b = await makeProduct('1', 100);
    const customers: string[] = [customer];
    for (let i = 0; i < 5; i++) {
      const res = await f.call('owner', 'post', `${f.base}/customers`, {
        name: `c${i}`,
        phone: `090000000${i}`,
        address: 'x',
      });
      customers.push(res.body.slug);
    }
    // Different customers, so only the product locks order them.
    const results = await Promise.all(
      customers.flatMap((c, i) =>
        [0, 1].map(() =>
          f.call('owner', 'post', `${f.base}/customers/${c}/orders`, {
            requestId: randomUUID(),
            items: i % 2 ? [line(a, 1), line(b, 1)] : [line(b, 1), line(a, 1)],
            paymentType: 'full',
            expectedTotal: '2',
          }),
        ),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(results.map(() => 201));
    expect([await left(a), await left(b)]).toEqual([88, 88]);
  });

  it('treats a repeated request as the same one', async () => {
    const a = await makeProduct('10', 5);
    const requestId = randomUUID();
    const over = { requestId, initialPayment: '4' };
    const both = await Promise.all([
      buy([line(a, 1)], '10', over),
      buy([line(a, 1)], '10', over),
    ]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(both[0].body.slug).toBe(both[1].body.slug);
    expect(both[1].body.paid).toBe('4.00');
    expect(await left(a)).toBe(4);
    // Same id, different form.
    await buy([line(a, 2)], '20', over).expect(409);
    await buy([line(a, 1)], '10', { ...over, initialPayment: '5' }).expect(409);

    const payId = randomUUID();
    const paid = await Promise.all([
      pay(both[0].body.slug, '2', payId),
      pay(both[0].body.slug, '2', payId),
    ]);
    expect(paid.map((r) => r.body.paid)).toEqual(['6.00', '6.00']);
    await pay(both[0].body.slug, '3', payId).expect(409);
  });

  it('never takes more than is owed under concurrent payments', async () => {
    const a = await makeProduct('100', 1);
    const order = (await buy([line(a, 1)], '100')).body.slug;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => pay(order, '40')),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    const res = await f.call('owner', 'get', `${f.base}/orders/${order}`);
    expect(res.body.outstanding).toBe('20.00');
  });

  it('cancels once and puts the stock back, even if archived', async () => {
    const a = await makeProduct('10', 5);
    const order = (await buy([line(a, 2)], '20', { initialPayment: '5' })).body
      .slug;
    await cancel('employee', order).expect(403);
    await f
      .call('owner', 'patch', `${f.base}/products/${a.product}/archived`, {
        archived: true,
      })
      .expect(200);
    await buy([line(a, 1)], '10').expect(409);
    const results = await Promise.all([
      cancel('manager', order),
      cancel('owner', order),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await left(a)).toBe(5);
    await pay(order, '1').expect(409);
    const res = await f.call('owner', 'get', `${f.base}/orders/${order}`);
    expect(res.body).toMatchObject({
      status: 'cancelled',
      paid: '5.00',
      outstanding: '0.00',
      cancelReason: 'ทดสอบ',
    });
  });

  it('voids a payment', async () => {
    const a = await makeProduct('10', 5);
    const order = (await buy([line(a, 1)], '10', { initialPayment: '10' }))
      .body;
    const url = `${f.base}/orders/${order.slug}/payments/${order.payments[0].slug}/void`;
    const reason = { reason: 'กดผิด' };
    await f.call('employee', 'patch', url, reason).expect(403);
    const res = await f.call('manager', 'patch', url, reason).expect(200);
    expect(res.body).toMatchObject({ status: 'unpaid', paid: '0.00' });
    expect(res.body.payments[0].voided).toBe(true);
    await f.call('manager', 'patch', url, reason).expect(409);
  });

  it('keeps names and prices as they were sold', async () => {
    const a = await makeProduct('10', 5);
    const order = (await buy([line(a, 1)], '10')).body.slug;
    await f
      .call(
        'owner',
        'patch',
        `${f.base}/products/${a.product}/variants/${a.variant}`,
        { name: 'ใหม่', price: '99' },
      )
      .expect(200);
    const res = await f.call('owner', 'get', `${f.base}/orders/${order}`);
    expect(res.body.items[0]).toMatchObject({
      variantName: 'มาตรฐาน',
      unitPrice: '10.00',
    });
  });

  it('totals customers and their history, ignoring cancelled orders', async () => {
    const made = await f.call('owner', 'post', `${f.base}/customers`, {
      name: 'สรุปยอด',
      phone: '0877777777',
      address: 'x',
    });
    const url = `${f.base}/customers/${made.body.slug}`;
    const a = await makeProduct('50', 10);
    const order = (quantity: number, total: string, initialPayment: string) =>
      f.call('owner', 'post', `${url}/orders`, {
        requestId: randomUUID(),
        items: [line(a, quantity)],
        paymentType: 'installment',
        expectedTotal: total,
        initialPayment,
      });
    await order(1, '50', '50').expect(201);
    await order(2, '100', '30').expect(201);
    const dropped = await order(3, '150', '10').expect(201);
    await cancel('owner', dropped.body.slug).expect(200);
    const res = await f.call('owner', 'get', url).expect(200);
    expect(res.body).toMatchObject({
      orderCount: 2,
      total: '150.00',
      outstanding: '70.00',
    });
    const history = await f
      .call('employee', 'get', `${url}/orders?limit=2`)
      .expect(200);
    expect(history.body.meta.total).toBe(3);
    expect(history.body.data.map((o: { status: string }) => o.status)).toEqual([
      'cancelled',
      'unpaid',
    ]);
    const debtors = await f
      .call('owner', 'get', `${f.base}/customers`)
      .query({ search: 'สรุปยอด', payment: 'outstanding' });
    expect(debtors.body.meta.total).toBe(1);
  });

  it('lists only variants that can be sold', async () => {
    const a = await makeProduct('77.77', 1);
    const search = async () =>
      (
        await f
          .call('employee', 'get', `${f.base}/sellable-variants`)
          .query({ search: '77.77' })
          .expect(200)
      ).body.data;
    expect(await search()).toMatchObject([
      { slug: a.variant, price: '77.77', quantity: 1 },
    ]);
    await buy([line(a, 1)], '77.77').expect(201);
    expect(await search()).toEqual([]);
  });

  it('refuses archived customers', async () => {
    const a = await makeProduct('10', 5);
    const set = (archived: boolean) =>
      f
        .call('owner', 'patch', `${f.base}/customers/${customer}/archived`, {
          archived,
        })
        .expect(200);
    await set(true);
    await buy([line(a, 1)], '10').expect(409);
    await set(false);
  });

  it('enforces permissions and branch scope', async () => {
    const a = await makeProduct('10', 5);
    const order = (await buy([line(a, 1)], '10')).body.slug;
    const body = {
      requestId: randomUUID(),
      items: [line(a, 1)],
      paymentType: 'full',
      expectedTotal: '10',
    };
    const orders = `${f.base}/customers/${customer}/orders`;
    await f.call('admin', 'get', orders).expect(200);
    await f.call('admin', 'post', orders, body).expect(403);
    await cancel('admin', order).expect(403);
    await f.call('outsider', 'get', orders).expect(404);
    await f
      .call('employee', 'get', `${f.otherBase}/orders/${order}`)
      .expect(404);
    await f.call('owner', 'get', `${f.otherBase}/orders/${order}`).expect(404);
    // Another branch's customer can't buy this branch's products.
    const made = await f.call('owner', 'post', `${f.otherBase}/customers`, {
      name: 'x',
      phone: '0812345678',
      address: 'x',
    });
    await f
      .call(
        'owner',
        'post',
        `${f.otherBase}/customers/${made.body.slug}/orders`,
        body,
      )
      .expect(404);
  });

  it('cascades when the shop is deleted', async () => {
    await f.db.query(`DELETE FROM shops WHERE slug = $1`, [f.shop]);
    expect(await countOrders()).toBe(0);
  });
});

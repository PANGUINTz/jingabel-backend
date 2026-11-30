import { randomUUID } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import { ReportsService } from './../src/reports/reports.service.js';
import type { SalesPeriod } from './../src/reports/dto/report.dto.js';
import { createBranchFixture, type BranchFixture } from './branch-fixture.js';

// Monday 2 March 2026, 10:00 in Thailand.
const NOW = new Date('2026-03-02T03:00:00Z');

describe('Orders list, sales report and export (e2e)', () => {
  let f: BranchFixture;
  let variant: string;
  let branchId: string;
  const customers: string[] = [];

  async function sell(
    amount: number,
    at: string,
    { paid = '0', customer = 0, note = '' } = {},
  ): Promise<string> {
    const res = await f
      .call(
        'employee',
        'post',
        `${f.base}/customers/${customers[customer]}/orders`,
        {
          requestId: randomUUID(),
          items: [{ variantSlug: variant, quantity: amount }],
          paymentType: 'installment',
          expectedTotal: String(amount),
          initialPayment: paid,
          note,
        },
      )
      .expect(201);
    const { slug } = res.body;
    await f.db.query(`UPDATE orders SET sold_at = $2 WHERE slug = $1`, [
      slug,
      at,
    ]);
    await f.db.query(
      `UPDATE order_payments SET received_at = $2
       WHERE order_id = (SELECT id FROM orders WHERE slug = $1)`,
      [slug, at],
    );
    return slug;
  }
  const report = (period: SalesPeriod, now = NOW) =>
    f.app
      .get(ReportsService)
      .sales({ branchId, shopId: '', actorUserId: '' }, period, now);
  const list = (query: object, who = 'owner') =>
    f.call(who, 'get', `${f.base}/orders`).query(query);
  const download = (query: object, who = 'owner') =>
    f
      .call(who, 'get', `${f.base}/orders/export`)
      .query(query)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  const slugs: Record<string, string> = {};

  beforeAll(async () => {
    f = await createBranchFixture('rep');
    const category = await f.call(
      'owner',
      'post',
      `${f.base}/product-categories`,
      { name: 'ทั่วไป' },
    );
    const product = await f.call('owner', 'post', `${f.base}/products`, {
      name: 'สินค้า',
      categorySlug: category.body.slug,
      variants: [{ name: 'มาตรฐาน', price: '1', quantity: 1_000_000 }],
    });
    variant = product.body.variants[0].slug;
    for (const [name, phone] of [
      ['สมชาย', '0812345678'],
      ['=1+1', '0898765432'],
    ]) {
      const res = await f.call('owner', 'post', `${f.base}/customers`, {
        name,
        phone,
        address: 'กรุงเทพ',
      });
      customers.push(res.body.slug);
    }
    const branchSlug = f.base.split('/').at(-1);
    [{ id: branchId }] = await f.db.query(
      `SELECT id FROM shop_branches WHERE slug = $1`,
      [branchSlug],
    );

    // Thai midnight between 1 and 2 March is 17:00Z on the 1st.
    slugs.today = await sell(10, '2026-03-01T17:00:00Z', { paid: '10' });
    slugs.yesterday = await sell(20, '2026-03-01T16:59:59Z', { paid: '5' });
    slugs.yesterdayEarly = await sell(40, '2026-03-01T02:00:00Z');
    slugs.february = await sell(100, '2026-02-01T05:00:00Z', { customer: 1 });
    slugs.newYear = await sell(200, '2025-12-31T17:00:00Z');
    slugs.lastYear = await sell(400, '2025-12-31T16:59:59Z');
    slugs.cancelled = await sell(1000, '2026-03-02T01:00:00Z', {
      paid: '1000',
      note: '=HYPERLINK("http://x")\u0007',
    });
    await f
      .call('owner', 'patch', `${f.base}/orders/${slugs.cancelled}/cancel`, {
        reason: 'ทดสอบ',
      })
      .expect(200);
    // An installment received today for a sale made last year, and a voided one.
    for (const amount of ['7', '3']) {
      const res = await f
        .call('owner', 'post', `${f.base}/orders/${slugs.lastYear}/payments`, {
          requestId: randomUUID(),
          amount,
        })
        .expect(201);
      if (amount === '3') {
        const payment = res.body.payments.find(
          (p: { amount: string }) => p.amount === '3.00',
        );
        await f
          .call(
            'owner',
            'patch',
            `${f.base}/orders/${slugs.lastYear}/payments/${payment.slug}/void`,
            { reason: 'ผิด' },
          )
          .expect(200);
      }
    }
    await f.db.query(
      `UPDATE order_payments SET received_at = '2026-03-02T02:00:00Z'
       WHERE order_id = (SELECT id FROM orders WHERE slug = $1)`,
      [slugs.lastYear],
    );
  });
  afterAll(() => f.app.close());

  it('totals each period by Thai time, up to the same moment before', async () => {
    const { today, totals } = await report('day');
    expect(today).toBe('2026-03-02');
    const base = { received: '17.00' };
    expect(totals).toEqual([
      // Yesterday until 10:00 holds only the early sale.
      {
        ...base,
        period: 'day',
        sales: '10.00',
        orders: 1,
        previousSales: '40.00',
      },
      // Monday: the week has only just begun.
      {
        ...base,
        period: 'week',
        sales: '10.00',
        orders: 1,
        previousSales: '0.00',
      },
      // 1 and 2 March; the month before counts until 2 February 10:00.
      {
        period: 'month',
        sales: '70.00',
        orders: 3,
        received: '22.00',
        previousSales: '100.00',
      },
      {
        period: 'year',
        sales: '370.00',
        orders: 5,
        received: '22.00',
        previousSales: '0.00',
      },
    ]);
  });

  it('fills every bucket of the series', async () => {
    const day = (await report('day')).series;
    expect(day).toHaveLength(30);
    expect(day.at(-1)).toEqual({
      start: '2026-03-02',
      sales: '10.00',
      orders: 1,
      received: '17.00',
    });
    expect(day.at(-2)).toMatchObject({ start: '2026-03-01', sales: '60.00' });
    expect(day.at(-3)).toMatchObject({
      start: '2026-02-28',
      sales: '0.00',
      orders: 0,
    });
    const week = (await report('week')).series;
    expect(week).toHaveLength(12);
    expect(week.at(-1)).toMatchObject({ start: '2026-03-02', sales: '10.00' });
    expect(week.at(-2)).toMatchObject({ start: '2026-02-23', sales: '60.00' });
    const month = (await report('month')).series;
    expect(month.map((b) => b.start).slice(-4)).toEqual([
      '2025-12-01',
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
    ]);
    expect(month.map((b) => b.sales).slice(-4)).toEqual([
      '400.00',
      '200.00',
      '100.00',
      '70.00',
    ]);
    const year = (await report('year')).series;
    expect(year.map((b) => [b.start, b.sales])).toEqual([
      ['2022-01-01', '0.00'],
      ['2023-01-01', '0.00'],
      ['2024-01-01', '0.00'],
      ['2025-01-01', '400.00'],
      ['2026-01-01', '370.00'],
    ]);
  });

  it('compares a long month with a shorter one', async () => {
    const { totals } = await report('day', new Date('2026-03-31T03:00:00Z'));
    expect(totals[2]).toMatchObject({
      sales: '70.00',
      previousSales: '100.00',
    });
  });

  it('lists the latest orders with their customer and status', async () => {
    const res = await list({}, 'employee').expect(200);
    expect(res.body.data.map((o: { slug: string }) => o.slug)).toEqual([
      slugs.cancelled,
      slugs.today,
      slugs.yesterday,
      slugs.yesterdayEarly,
      slugs.february,
      slugs.newYear,
      slugs.lastYear,
    ]);
    expect(res.body.data[1]).toMatchObject({
      status: 'paid',
      customer: { slug: customers[0], name: 'สมชาย', phone: '0812345678' },
    });
    expect(res.body.summary).toEqual({
      orders: 6,
      total: '770.00',
      paid: '22.00',
      outstanding: '748.00',
    });
    const oldest = await list({ sort: 'oldest', limit: 1, page: 2 });
    expect(oldest.body.data[0].slug).toBe(slugs.newYear);
    expect(oldest.body.meta.totalPages).toBe(7);
  });

  it('filters by status, dates, payment and search', async () => {
    const total = async (query: object) =>
      (await list(query).expect(200)).body.meta.total;
    expect(await total({ status: 'paid' })).toBe(1);
    expect(await total({ status: 'unpaid' })).toBe(5);
    expect(await total({ status: 'cancelled' })).toBe(1);
    expect(await total({ paymentType: 'full' })).toBe(0);
    expect(await total({ from: '2026-03-02', to: '2026-03-02' })).toBe(2);
    expect(await total({ to: '2025-12-31' })).toBe(1);
    expect(await total({ search: '089-876' })).toBe(1);
    expect(await total({ search: `#${slugs.today}` })).toBe(1);
    expect(await total({ search: 'สมชาย' })).toBe(6);
    expect(await total({ search: '%' })).toBe(0);
    expect(await total({ search: '_' })).toBe(0);
  });

  it('rejects bad input', async () => {
    for (const query of [
      { from: '2026-02-30' },
      { from: '2026-13-01' },
      { from: '01/02/2026' },
      { to: "2026-01-01'; --" },
      { from: ['2026-01-01', '2026-01-02'] },
      { from: '2026-02-02', to: '2026-02-01' },
      { status: 'x' },
      { sort: 'x' },
      { limit: 500 },
    ]) {
      await list(query).expect(400);
    }
    await f
      .call('owner', 'get', `${f.base}/reports/sales?period=hour`)
      .expect(400);
  });

  it('exports a readable workbook', async () => {
    const res = await download({ search: '08' }, 'manager').expect(200);
    expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toContain('orders.xlsx');
    const files = unzipSync(new Uint8Array(res.body));
    const xml = (name: string) => strFromU8(files[name]);
    const workbook = xml('xl/workbook.xml');
    for (const sheet of ['สรุป', 'ออเดอร์', 'รายการสินค้า']) {
      expect(workbook).toContain(sheet);
    }
    const strings = [
      ...xml('xl/sharedStrings.xml').matchAll(/<t[^>]*>([^<]*)<\/t>/g),
    ].map((m) => m[1]);
    // Text stays text: the leading 0 survives and nothing becomes a formula.
    expect(strings).toContain('0812345678');
    expect(strings).toContain('=1+1');
    expect(strings.join()).not.toContain('\u0007');
    const sheets = [1, 2, 3].map((n) => xml(`xl/worksheets/sheet${n}.xml`));
    expect(sheets.join()).not.toContain('<f>');
    // A header and one row per order / item, cancelled ones included.
    expect(sheets[1].match(/<row /g)).toHaveLength(8);
    expect(sheets[2].match(/<row /g)).toHaveLength(8);
    // The summary leaves the cancelled 1000 out.
    expect(sheets[0]).toContain('<v>770</v>');
    expect(sheets[0]).toContain('<v>748</v>');
    expect(sheets[0]).not.toContain('<v>1770</v>');
    // 2 March 2026 00:00 Thai time is Excel day 46083, whole.
    expect(sheets[1]).toContain('<v>46083</v>');
  });

  it('audits exports without the search text', async () => {
    const rows = await f.db.query(
      `SELECT details FROM audit_logs WHERE action = 'report.export'`,
    );
    expect(rows).toEqual([{ details: { rows: 7 } }]);
  });

  it('exports an empty result', async () => {
    const res = await download({ from: '2020-01-01', to: '2020-01-01' });
    expect(res.status).toBe(200);
  });

  it('enforces permissions and branch scope', async () => {
    await download({}, 'employee').expect(403);
    await download({}, 'admin').expect(403);
    for (const path of ['orders', 'reports/sales']) {
      await f.call('employee', 'get', `${f.base}/${path}`).expect(200);
      await f.call('admin', 'get', `${f.base}/${path}`).expect(200);
      await f.call('outsider', 'get', `${f.base}/${path}`).expect(404);
      for (const who of ['manager', 'employee']) {
        await f.call(who, 'get', `${f.otherBase}/${path}`).expect(404);
      }
    }
    await f.call('manager', 'get', `${f.otherBase}/orders/export`).expect(404);
    const other = await f.call('owner', 'get', `${f.otherBase}/orders`);
    expect(other.body.meta.total).toBe(0);
    const sales = await f.call('owner', 'get', `${f.otherBase}/reports/sales`);
    expect(sales.body.totals.map((t: { sales: string }) => t.sales)).toEqual([
      '0.00',
      '0.00',
      '0.00',
      '0.00',
    ]);
  });
});

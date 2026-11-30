import { createBranchFixture, type BranchFixture } from './branch-fixture.js';

describe('Customers (e2e)', () => {
  let f: BranchFixture;
  let url: string;
  let slug: string;
  const body = (over: object = {}) => ({
    name: 'สมชาย ใจดี',
    phone: '081-234-5678',
    address: '99 ถนนสุขุมวิท',
    note: 'ลูกค้าประจำ',
    ...over,
  });

  beforeAll(async () => {
    f = await createBranchFixture('cust');
    url = `${f.base}/customers`;
  });
  afterAll(() => f.app.close());

  it('lets an employee create a customer, storing a canonical phone', async () => {
    const res = await f.call('employee', 'post', url, body()).expect(201);
    slug = res.body.slug;
    expect(res.body).toMatchObject({
      phone: '0812345678',
      note: 'ลูกค้าประจำ',
      orderCount: 0,
      total: '0.00',
      outstanding: '0.00',
    });
    expect(res.body).not.toHaveProperty('id');
  });

  it('keeps phones unique per branch, however they are written', async () => {
    for (const phone of ['0812345678', '081 234 5678', '+66812345678']) {
      await f.call('owner', 'post', url, body({ phone })).expect(409);
    }
    await f
      .call('owner', 'post', `${f.otherBase}/customers`, body())
      .expect(201);
    const same = await Promise.all(
      [1, 2].map(() =>
        f.call('owner', 'post', url, body({ phone: '0899999999' })),
      ),
    );
    expect(same.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('validates input', async () => {
    for (const over of [
      { phone: '12345' },
      { phone: '08123456789' },
      { phone: 'abc' },
      { name: ' ' },
      { address: '' },
      { note: 'x'.repeat(1001) },
    ]) {
      await f.call('owner', 'post', url, body(over)).expect(400);
    }
  });

  it('edits without tripping over its own phone', async () => {
    await f
      .call('employee', 'patch', `${url}/${slug}`, body({ name: 'ชื่อใหม่' }))
      .expect(200);
    await f
      .call('owner', 'patch', `${url}/${slug}`, body({ phone: '0899999999' }))
      .expect(409);
  });

  it('searches by name and phone, matching wildcards literally', async () => {
    const total = async (query: object) =>
      (await f.call('owner', 'get', url).query(query).expect(200)).body.meta
        .total;
    expect(await total({ search: 'ชื่อใหม่' })).toBe(1);
    expect(await total({ search: '081-234' })).toBe(1);
    expect(await total({ search: '%' })).toBe(0);
    expect(await total({ search: '-' })).toBe(0);
    expect(await total({ payment: 'paid' })).toBe(0);
    expect(await total({})).toBe(2);
  });

  it('archives and restores, keeping the phone reserved', async () => {
    const archive = (archived: boolean) =>
      f.call('employee', 'patch', `${url}/${slug}/archived`, { archived });
    await archive(true).expect(200);
    const res = await f.call('owner', 'post', url, body()).expect(409);
    expect(res.body.message).toContain('กู้คืน');
    await f.call('owner', 'patch', `${url}/${slug}`, body()).expect(409);
    await archive(false).expect(200);
  });

  it('enforces permissions and branch scope', async () => {
    await f.call('admin', 'get', url).expect(200);
    await f
      .call('admin', 'post', url, body({ phone: '0800000000' }))
      .expect(403);
    await f.call('outsider', 'get', url).expect(404);
    for (const who of ['manager', 'employee']) {
      await f.call(who, 'get', `${f.otherBase}/customers`).expect(404);
    }
    await f
      .call('owner', 'get', `${f.otherBase}/customers/${slug}`)
      .expect(404);
  });

  it('audits without personal data', async () => {
    const rows = await f.db.query(
      `SELECT action, details FROM audit_logs WHERE action LIKE 'customer.%'`,
    );
    expect(rows.length).toBeGreaterThan(3);
    expect(JSON.stringify(rows)).not.toMatch(
      /08\d|สมชาย|ชื่อใหม่|สุขุมวิท|ประจำ/,
    );
  });
});

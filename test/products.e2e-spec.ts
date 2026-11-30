import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';

const API = '/v1/api';
type Method = 'get' | 'post' | 'patch' | 'delete';

describe('Products (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  const cookies: Record<string, string> = {};
  const slugs: Record<string, string> = {};
  let shop: string;
  let base: string;
  let otherBase: string;
  let category: string;
  let product: string;
  let variants: { slug: string; name: string; sku: string }[];

  const call = (who: string, method: Method, url: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Cookie', cookies[who]);
    return body ? req.send(body) : req;
  };

  async function register(who: string) {
    const res = await request(app.getHttpServer())
      .post(`${API}/auth/register`)
      .send({
        email: `prod-${who}@shop.com`,
        password: 'passw0rd123',
        shopName: `ร้าน ${who}`,
        fullName: 'ทดสอบ ระบบ',
      })
      .expect(201);
    const set = res.headers['set-cookie'] as unknown as string[];
    cookies[who] = set
      .find((c) => c.startsWith('access_token='))!
      .split(';')[0];
    slugs[who] = res.body.user.slug;
  }

  async function join(who: string, role: string) {
    await db.query(
      `DELETE FROM shops WHERE id IN (SELECT m.shop_id FROM shop_members m
         JOIN users u ON u.id = m.user_id WHERE u.slug = $1)`,
      [slugs[who]],
    );
    await db.query(`UPDATE users SET role = $2 WHERE slug = $1`, [
      slugs[who],
      role,
    ]);
    if (role === 'admin') return;
    await db.query(
      `INSERT INTO shop_members (shop_id, user_id, branch_id)
       SELECT s.id, u.id, b.id FROM shops s
       JOIN shop_branches b ON b.shop_id = s.id AND b.name = 'สาขาหลัก', users u
       WHERE s.slug = $1 AND u.slug = $2`,
      [shop, slugs[who]],
    );
  }

  const variantUrl = (index: number) =>
    `${base}/products/${product}/variants/${variants[index].slug}`;
  const move = (index: number, delta: number) =>
    call('owner', 'post', `${variantUrl(index)}/stock-movements`, {
      delta,
      reason: 'ทดสอบ',
    });
  const newProduct = (over: object = {}) => ({
    name: 'ชิ้นงาน',
    categorySlug: category,
    variants: [{ name: 'มาตรฐาน', price: '1', quantity: 0 }],
    ...over,
  });

  beforeAll(async () => {
    const fixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = fixture.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get(DataSource);
    // Sequential: register is rate-limited per IP.
    for (const who of ['owner', 'manager', 'employee', 'admin', 'outsider']) {
      await register(who);
    }
    const mine = await call('owner', 'get', `${API}/shops/mine`).expect(200);
    shop = mine.body[0].slug;
    const branches = `${API}/shops/${shop}/branches`;
    base = `${branches}/${mine.body[0].branch.slug}`;
    const other = await call('owner', 'post', branches, {
      name: 'สาขาสอง',
    }).expect(201);
    otherBase = `${branches}/${other.body.slug}`;
    await join('manager', 'branch_manager');
    await join('employee', 'employee');
    await join('admin', 'admin');
  });

  afterAll(() => app.close());

  it('creates categories, with names unique per branch', async () => {
    const url = '/product-categories';
    const res = await call('owner', 'post', base + url, {
      name: ' เสื้อผ้า ',
    }).expect(201);
    category = res.body.slug;
    expect(res.body).toMatchObject({ name: 'เสื้อผ้า', quantity: 0 });
    const body = { name: 'เสื้อผ้า' };
    await call('owner', 'post', base + url, body).expect(409);
    await call('owner', 'post', otherBase + url, body).expect(201);
    await call('owner', 'post', base + url, { name: '  ' }).expect(400);
  });

  it('creates a product and totals its variants', async () => {
    const res = await call(
      'manager',
      'post',
      `${base}/products`,
      newProduct({
        name: 'เสื้อยืด 100%',
        variants: [
          { name: 'ขาว / S', sku: 'sku-001', price: '199', quantity: 10 },
          { name: 'ขาว / M', price: '199.50', quantity: 8 },
          { name: 'ดำ / M', sku: 'SKU-003', price: '249', quantity: 6 },
        ],
      }),
    ).expect(201);
    product = res.body.slug;
    variants = res.body.variants;
    expect(res.body).toMatchObject({
      quantity: 24,
      variantCount: 3,
      stock: 'in',
      minPrice: '199.00',
      maxPrice: '249.00',
      category: { slug: category },
    });
    expect(variants.map((v) => v.name)).toEqual([
      'ขาว / S',
      'ขาว / M',
      'ดำ / M',
    ]);
    expect(variants[0].sku).toBe('SKU-001');
    expect(variants[1].sku).toMatch(/^SKU-/);
    expect(res.body).not.toHaveProperty('id');
  });

  it('rejects duplicate SKUs and invalid input, keeping nothing', async () => {
    const url = `${base}/products`;
    const v = { name: 'a', price: '1', quantity: 1 };
    const post = (over: object) => call('owner', 'post', url, newProduct(over));
    await post({ variants: [{ ...v, sku: 'SKU-001' }] }).expect(409);
    await post({ variants: [] }).expect(400);
    await post({ variants: [{ ...v, price: '-1' }] }).expect(400);
    await post({ variants: [{ ...v, price: '1.001' }] }).expect(400);
    await post({ variants: [{ ...v, quantity: -1 }] }).expect(400);
    await post({ variants: [null] }).expect(400);
    const list = await call('owner', 'get', url).expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.summary).toEqual({
      products: 1,
      quantity: 24,
      low: 0,
      out: 0,
    });
  });

  it("refuses another branch's category", async () => {
    const list = await call('owner', 'get', `${otherBase}/product-categories`);
    await call(
      'owner',
      'post',
      `${base}/products`,
      newProduct({ categorySlug: list.body[0].slug }),
    ).expect(404);
  });

  it('searches and filters, matching wildcards literally', async () => {
    const total = async (query: object) => {
      const res = await call('owner', 'get', `${base}/products`)
        .query(query)
        .expect(200);
      return res.body.meta.total;
    };
    expect(await total({ search: 'sku-003' })).toBe(1);
    expect(await total({ search: '100%' })).toBe(1);
    expect(await total({ search: 'เ_ื้อ' })).toBe(0);
    expect(await total({ category })).toBe(1);
    expect(await total({ stock: 'low' })).toBe(0);
    expect(await total({ archived: 'true' })).toBe(0);
    await call('owner', 'get', `${base}/products?limit=500`).expect(400);
  });

  it('moves stock and keeps the history', async () => {
    const res = await move(0, -4).expect(201);
    expect(res.body.quantity).toBe(20);
    await move(0, -7).expect(409);
    await move(0, 1_000_000).expect(409);
    await move(0, 0).expect(400);
    const history = await call(
      'employee',
      'get',
      `${variantUrl(0)}/stock-movements`,
    ).expect(200);
    expect(
      history.body.data.map((m: { delta: number; quantityAfter: number }) => [
        m.delta,
        m.quantityAfter,
      ]),
    ).toEqual([
      [-4, 6],
      [10, 10],
    ]);
    expect(history.body.data[0].actorName).toBe('ทดสอบ ระบบ');
  });

  it('never goes below zero under concurrent requests', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => move(2, -1)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(6);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    const res = await call('owner', 'get', `${base}/products/${product}`);
    expect(res.body.variants[2].quantity).toBe(0);
    await move(2, 6).expect(201);
  });

  it('edits a product and its variants', async () => {
    const res = await call('manager', 'patch', `${base}/products/${product}`, {
      name: 'เสื้อยืดใหม่',
      categorySlug: category,
    }).expect(200);
    expect(res.body.name).toBe('เสื้อยืดใหม่');
    const edit = { name: 'ขาว / L', price: '300', quantity: 999 };
    const edited = await call('owner', 'patch', variantUrl(0), edit).expect(
      200,
    );
    // Quantity isn't editable here, and an omitted SKU is kept.
    expect(edited.body.variants[0]).toMatchObject({
      name: 'ขาว / L',
      price: '300.00',
      quantity: 6,
      sku: 'SKU-001',
    });
    await call('owner', 'patch', variantUrl(0), {
      ...edit,
      sku: 'SKU-003',
    }).expect(409);
  });

  it('archives variants but always keeps one', async () => {
    const archive = (i: number, archived: boolean) =>
      call('owner', 'patch', `${variantUrl(i)}/archived`, { archived });
    expect((await archive(0, true).expect(200)).body.quantity).toBe(14);
    await move(0, 1).expect(409);
    // Both at once: exactly one may succeed.
    const both = await Promise.all([archive(1, true), archive(2, true)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    for (const i of [0, 1, 2]) await archive(i, false).expect(200);
  });

  it('archives and restores a product', async () => {
    const url = `${base}/products/${product}/archived`;
    await call('owner', 'patch', url, { archived: true }).expect(200);
    await move(0, 1).expect(409);
    const list = await call('owner', 'get', `${base}/products`);
    expect(list.body.meta.total).toBe(0);
    expect(list.body.summary.quantity).toBe(0);
    const cats = await call('owner', 'get', `${base}/product-categories`);
    expect(cats.body[0]).toMatchObject({
      productCount: 0,
      archivedCount: 1,
      quantity: 0,
    });
    const del = `${base}/product-categories/${category}`;
    await call('owner', 'delete', del).expect(409);
    await call('owner', 'patch', url, { archived: false }).expect(200);
  });

  it('renames and deletes an unused category', async () => {
    const made = await call('owner', 'post', `${base}/product-categories`, {
      name: 'ชั่วคราว',
    });
    const url = `${base}/product-categories/${made.body.slug}`;
    await call('owner', 'patch', url, { name: 'เสื้อผ้า' }).expect(409);
    await call('owner', 'patch', url, { name: 'ใหม่' }).expect(200);
    await call('owner', 'delete', url).expect(204);
    await call('owner', 'delete', url).expect(404);
  });

  it('lets employees and admins read only', async () => {
    for (const who of ['employee', 'admin']) {
      await call(who, 'get', `${base}/products`).expect(200);
      await call(who, 'post', `${base}/products`, newProduct()).expect(403);
      await call(who, 'post', `${base}/product-categories`, {
        name: 'x',
      }).expect(403);
      await call(who, 'post', `${variantUrl(0)}/stock-movements`, {
        delta: 1,
        reason: 'x',
      }).expect(403);
    }
  });

  it('hides other branches and shops', async () => {
    for (const who of ['manager', 'employee']) {
      await call(who, 'get', `${otherBase}/products`).expect(404);
    }
    const body = { name: 'x' };
    const url = `${otherBase}/product-categories`;
    await call('manager', 'post', url, body).expect(404);
    await call('outsider', 'get', `${base}/products`).expect(404);
    // Right shop and role, but the product lives in the first branch.
    await call('owner', 'get', `${otherBase}/products/${product}`).expect(404);
  });

  it('audits writes', async () => {
    const rows = await db.query(
      `SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'product%'`,
    );
    expect(rows.map((r: { action: string }) => r.action)).toEqual(
      expect.arrayContaining([
        'product.create',
        'product.archive',
        'product_category.delete',
        'product_stock.move',
        'product_variant.update',
      ]),
    );
  });

  it('cascades when the shop is deleted', async () => {
    await db.query(`DELETE FROM shops WHERE slug = $1`, [shop]);
    const [row] = await db.query(`SELECT COUNT(*)::int AS n FROM products`);
    expect(row.n).toBe(0);
  });
});

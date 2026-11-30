import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';

export const API = '/v1/api';
type Method = 'get' | 'post' | 'patch' | 'delete';

// A shop with two branches and one user per role; the manager and employee
// work at the first branch.
export async function createBranchFixture(prefix: string) {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app: INestApplication = module.createNestApplication();
  setupApp(app);
  // A real port, so parallel requests don't each open a server.
  await app.listen(0);
  const db = app.get(DataSource);
  const cookies: Record<string, string> = {};
  const slugs: Record<string, string> = {};

  const call = (who: string, method: Method, url: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Cookie', cookies[who]);
    return body ? req.send(body) : req;
  };

  for (const who of ['owner', 'manager', 'employee', 'admin', 'outsider']) {
    const res = await request(app.getHttpServer())
      .post(`${API}/auth/register`)
      .send({
        email: `${prefix}-${who}@shop.com`,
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

  const mine = await call('owner', 'get', `${API}/shops/mine`).expect(200);
  const shop: string = mine.body[0].slug;
  const branches = `${API}/shops/${shop}/branches`;
  const base = `${branches}/${mine.body[0].branch.slug}`;
  const other = await call('owner', 'post', branches, {
    name: 'สาขาสอง',
  }).expect(201);
  const otherBase = `${branches}/${other.body.slug}`;

  for (const [who, role] of [
    ['manager', 'branch_manager'],
    ['employee', 'employee'],
    ['admin', 'admin'],
  ]) {
    await db.query(
      `DELETE FROM shops WHERE id IN (SELECT m.shop_id FROM shop_members m
         JOIN users u ON u.id = m.user_id WHERE u.slug = $1)`,
      [slugs[who]],
    );
    await db.query(`UPDATE users SET role = $2 WHERE slug = $1`, [
      slugs[who],
      role,
    ]);
    if (role === 'admin') continue;
    await db.query(
      `INSERT INTO shop_members (shop_id, user_id, branch_id)
       SELECT s.id, u.id, b.id FROM shops s
       JOIN shop_branches b ON b.shop_id = s.id AND b.name = 'สาขาหลัก', users u
       WHERE s.slug = $1 AND u.slug = $2`,
      [shop, slugs[who]],
    );
  }
  return { app, db, call, shop, base, otherBase };
}

export type BranchFixture = Awaited<ReturnType<typeof createBranchFixture>>;

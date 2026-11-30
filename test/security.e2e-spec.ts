import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { createBranchFixture, type BranchFixture } from './branch-fixture.js';

async function createApp(env: Record<string, unknown>) {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app: INestApplication = module.createNestApplication();
  const config = app.get(ConfigService);
  const get = config.get.bind(config);
  const spy = vi
    .spyOn(config, 'get')
    .mockImplementation(((key: string, ...rest: unknown[]) =>
      key in env ? env[key] : (get as any)(key, ...rest)) as never);
  setupApp(app);
  spy.mockRestore();
  app.use('/probe-ip', (req: any, res: any) => res.json({ ip: req.ip }));
  // The exact address supertest calls, so no other listener can answer.
  await app.listen(0, '127.0.0.1');
  return app;
}

describe('HTTP hardening (e2e)', () => {
  const ipOf = async (app: INestApplication, forwarded: string) =>
    (
      await request(app.getHttpServer())
        .get('/probe-ip')
        .set('X-Forwarded-For', forwarded)
    ).body.ip as string;

  it('sends strict headers from the API and keeps Swagger usable', async () => {
    const app = await createApp({});
    const api = await request(app.getHttpServer()).get('/v1/api/auth/me');
    expect(api.status).toBe(401);
    expect(api.headers['content-security-policy']).toContain(
      "default-src 'none'",
    );
    expect(api.headers['x-content-type-options']).toBe('nosniff');
    expect(api.headers['x-frame-options']).toBe('DENY');
    expect(api.headers).not.toHaveProperty('x-powered-by');
    expect(api.headers).not.toHaveProperty('strict-transport-security');
    const docs = await request(app.getHttpServer()).get('/v1/api/docs');
    expect(docs.status).toBe(200);
    expect(docs.headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
    await app.close();
  });

  it('sends HSTS in production only', async () => {
    const app = await createApp({ NODE_ENV: 'production' });
    const res = await request(app.getHttpServer()).get('/v1/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000');
    await app.close();
  });

  it('ignores X-Forwarded-For unless a proxy is declared', async () => {
    const app = await createApp({ TRUST_PROXY_HOPS: 0 });
    expect(await ipOf(app, '203.0.113.9')).not.toContain('203.0.113.9');
    await app.close();
  });

  it('reads the address the proxy added, not one the client forged', async () => {
    const app = await createApp({ TRUST_PROXY_HOPS: 1 });
    expect(await ipOf(app, '1.2.3.4, 203.0.113.9')).toBe('203.0.113.9');
    await app.close();
  });

  it('rate-limits each client behind the proxy separately', async () => {
    const app = await createApp({ TRUST_PROXY_HOPS: 1 });
    const login = (ip: string) =>
      request(app.getHttpServer())
        .post('/v1/api/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email: 'nobody@shop.com', password: 'wrongpass1' });
    let limited = false;
    for (let i = 0; i < 60 && !limited; i++) {
      limited = (await login('203.0.113.1')).status === 429;
    }
    expect(limited).toBe(true);
    expect((await login('203.0.113.2')).status).toBe(401);
    await app.close();
  });
});

describe('Members are limited to the branch (e2e)', () => {
  let f: BranchFixture;
  let members: string;
  const slugs: Record<string, string> = {};

  beforeAll(async () => {
    f = await createBranchFixture('limit');
    members = `${f.base.split('/branches/')[0]}/members`;
    for (const [who, base] of [
      ['near', f.base],
      ['far', f.otherBase],
      ['farPending', f.otherBase],
    ]) {
      const res = await f
        .call('owner', 'post', members, {
          email: `limit-${who}@shop.com`.toLowerCase(),
          fullName: `คน ${who}`,
          role: 'employee',
          branchSlug: base.split('/').at(-1),
        })
        .expect(201);
      slugs[who] = res.body.user.slug;
      if (who !== 'farPending') {
        await f.db.query(`UPDATE users SET status = 'active' WHERE slug = $1`, [
          slugs[who],
        ]);
      }
    }
  });
  afterAll(() => f.app.close());

  const listed = async (who: string, query = '') =>
    (await f.call(who, 'get', `${members}${query}`).expect(200)).body.data.map(
      (m: { user: { slug: string } }) => m.user.slug,
    );

  it('lists only the manager own branch, whatever the filters', async () => {
    const own = await listed('manager');
    expect(own).toContain(slugs.near);
    expect(own).not.toContain(slugs.far);
    const other = f.otherBase.split('/').at(-1);
    expect(await listed('manager', `?branch=${other}`)).toEqual([]);
    expect(await listed('manager', '?search=limit-far')).toEqual([]);
    const page = await f.call('manager', 'get', members);
    expect(page.body.meta.total).toBe(own.length);
  });

  it('refuses every action on another branch, changing nothing', async () => {
    const far = `${members}/${slugs.far}`;
    await f
      .call('manager', 'patch', `${far}/status`, { status: 'suspended' })
      .expect(404);
    await f.call('manager', 'delete', far).expect(404);
    await f
      .call('manager', 'post', `${members}/${slugs.farPending}/invitation`)
      .expect(404);
    await f
      .call('manager', 'delete', `${members}/${slugs.farPending}`)
      .expect(404);
    const rows = await f.db.query(
      `SELECT u.status FROM users u JOIN shop_members m ON m.user_id = u.id
       WHERE u.slug = ANY($1) ORDER BY u.status`,
      [[slugs.far, slugs.farPending]],
    );
    expect(rows).toEqual([{ status: 'active' }, { status: 'pending' }]);
  });

  it('still lets the manager run their own branch', async () => {
    const near = `${members}/${slugs.near}`;
    await f
      .call('manager', 'patch', `${near}/status`, { status: 'suspended' })
      .expect(200);
    await f.call('manager', 'delete', near).expect(204);
  });

  it('shows the manager only their own branch', async () => {
    const url = members.replace('/members', '/branches');
    const mine = await f.call('manager', 'get', url).expect(200);
    expect(mine.body.map((b: { slug: string }) => b.slug)).toEqual([
      f.base.split('/').at(-1),
    ]);
    for (const who of ['owner', 'admin']) {
      const all = await f.call(who, 'get', url).expect(200);
      expect(all.body).toHaveLength(2);
    }
  });

  it('leaves inviting to owners and managers', async () => {
    const invite = (who: string, email: string, role = 'employee') =>
      f.call(who, 'post', members, {
        email: `${email}@shop.com`,
        fullName: 'คน ใหม่',
        role,
        branchSlug: f.base.split('/').at(-1),
      });
    await invite('admin', 'limit-by-admin').expect(403);
    await invite('employee', 'limit-by-employee').expect(403);
    await invite('manager', 'limit-by-manager').expect(201);
    await invite('owner', 'limit-by-owner', 'branch_manager').expect(201);
    await invite('manager', 'limit-peer', 'branch_manager').expect(403);
    await invite('owner', 'limit-co-owner', 'shop_owner').expect(403);
    await f
      .call('admin', 'post', `${members}/${slugs.farPending}/invitation`)
      .expect(403);
    const rows = await f.db.query(
      `SELECT email FROM users WHERE email LIKE 'limit-by-%' ORDER BY email`,
    );
    expect(rows.map((r: { email: string }) => r.email)).toEqual([
      'limit-by-manager@shop.com',
      'limit-by-owner@shop.com',
    ]);
  });

  it('leaves owners and admins shop-wide', async () => {
    for (const who of ['owner', 'admin']) {
      expect(await listed(who)).toContain(slugs.far);
      await f
        .call(who, 'patch', `${members}/${slugs.far}/status`, {
          status: who === 'owner' ? 'suspended' : 'active',
        })
        .expect(200);
    }
  });
});

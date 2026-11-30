import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { escapeLike } from '../common/utils/escape-like.js';
import { generateString } from '../common/utils/generate-string.js';
import type { BranchScope } from '../shops/branch-scope.service.js';
import {
  normalizePhone,
  type CustomerDto,
  type CustomerResponse,
  type CustomersPageResponse,
  type CustomersQueryDto,
  type CustomerSummary,
} from './dto/customer.dto.js';
import { CUSTOMER_SLUG_LENGTH, Customer } from './entities/customer.entity.js';

const PHONE_TAKEN = 'มีลูกค้าที่ใช้เบอร์นี้ในสาขาแล้ว';
const PHONE_TAKEN_ARCHIVED =
  'เบอร์นี้เป็นของลูกค้าที่เก็บถาวรไว้ กรุณากู้คืนลูกค้ารายนั้น';

// Every customer of branch $1 with the totals of their orders still standing.
const CUSTOMER_ROWS = `
  SELECT c.id, c.slug, c.name, c.phone, c.address, c.note,
         c.archived_at IS NOT NULL AS archived, c.created_at AS "createdAt",
         o.count AS "orderCount", o.total, o.outstanding
  FROM customers c
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS count,
           COALESCE(SUM(x.total), 0)::numeric(20,2) AS total,
           COALESCE(SUM(x.total - COALESCE(p.paid, 0)), 0)::numeric(20,2) AS outstanding
    FROM orders x
    LEFT JOIN LATERAL (
      SELECT SUM(amount) AS paid FROM order_payments
      WHERE order_id = x.id AND voided_at IS NULL
    ) p ON true
    WHERE x.customer_id = c.id AND x.cancelled_at IS NULL
  ) o
  WHERE c.branch_id = $1`;

const COLUMNS = `r.slug, r.name, r.phone, r.address, r.note, r.archived, r."createdAt",
  r."orderCount", r.total, r.outstanding`;

@Injectable()
export class CustomersService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async list(
    scope: BranchScope,
    query: CustomersQueryDto,
  ): Promise<CustomersPageResponse> {
    const { page, limit } = query;
    const like = (value: string) => `%${escapeLike(value)}%`;
    // A name has no digits to match as a phone: null skips that condition.
    const phone = normalizePhone(query.search ?? '');
    const filters = [
      scope.branchId,
      query.archived === 'true',
      query.payment ?? null,
      query.search ? like(query.search) : null,
      /^\d+$/.test(phone) ? like(phone) : null,
    ];
    const filtered = `FROM (${CUSTOMER_ROWS}) r
      WHERE r.archived = $2
        AND ($3::text IS NULL
          OR ($3 = 'outstanding' AND r.outstanding > 0)
          OR ($3 = 'paid' AND r."orderCount" > 0 AND r.outstanding = 0))
        AND ($4::text IS NULL OR r.name ILIKE $4 OR r.phone LIKE $5::text)`;

    const [data, [{ total }], [summary]] = await Promise.all([
      this.dataSource.query<CustomerResponse[]>(
        `SELECT ${COLUMNS} ${filtered} ORDER BY r."createdAt" DESC, r.id LIMIT $6 OFFSET $7`,
        [...filters, limit, (page - 1) * limit],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT COUNT(*)::int AS total ${filtered}`,
        filters,
      ),
      this.dataSource.query<CustomerSummary[]>(
        `SELECT (COUNT(*) FILTER (WHERE NOT r.archived))::int AS customers,
                COALESCE(SUM(r.total), 0)::numeric(20,2) AS total,
                COALESCE(SUM(r.outstanding), 0)::numeric(20,2) AS outstanding,
                (COUNT(*) FILTER (WHERE r.outstanding > 0))::int AS debtors
         FROM (${CUSTOMER_ROWS}) r`,
        [scope.branchId],
      ),
    ]);
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      summary,
    };
  }

  async get(
    scope: BranchScope,
    slug: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<CustomerResponse> {
    const [row] = await manager.query<CustomerResponse[]>(
      `SELECT ${COLUMNS} FROM (${CUSTOMER_ROWS}) r WHERE r.slug = $2`,
      [scope.branchId, slug],
    );
    if (!row) throw new NotFoundException('ไม่พบลูกค้านี้');
    return row;
  }

  create(scope: BranchScope, dto: CustomerDto): Promise<CustomerResponse> {
    return this.dataSource.transaction(async (manager) => {
      await this.assertPhoneFree(manager, scope, dto.phone);
      const slug = generateString(CUSTOMER_SLUG_LENGTH);
      await manager
        .getRepository(Customer)
        .insert({ ...this.fields(dto), slug, branchId: scope.branchId })
        .catch(rethrowPhoneTaken);
      await this.record(manager, scope, 'create', slug);
      return this.get(scope, slug, manager);
    });
  }

  update(
    scope: BranchScope,
    slug: string,
    dto: CustomerDto,
  ): Promise<CustomerResponse> {
    return this.dataSource.transaction(async (manager) => {
      const customer = await this.lock(manager, scope, slug);
      this.assertActive(customer);
      await this.assertPhoneFree(manager, scope, dto.phone, customer.id);
      const fields = this.fields(dto);
      await manager
        .getRepository(Customer)
        .update(customer.id, fields)
        .catch(rethrowPhoneTaken);
      // Which fields changed, never their values: the log holds no personal data.
      const changed = Object.entries(fields)
        .filter(([key, value]) => customer[key as keyof Customer] !== value)
        .map(([key]) => key);
      await this.record(manager, scope, 'update', slug, { changed });
      return this.get(scope, slug, manager);
    });
  }

  setArchived(
    scope: BranchScope,
    slug: string,
    archived: boolean,
  ): Promise<CustomerResponse> {
    return this.dataSource.transaction(async (manager) => {
      const customer = await this.lock(manager, scope, slug);
      if ((customer.archivedAt !== null) !== archived) {
        await manager
          .getRepository(Customer)
          .update(customer.id, { archivedAt: archived ? new Date() : null });
        await this.record(
          manager,
          scope,
          archived ? 'archive' : 'restore',
          slug,
        );
      }
      return this.get(scope, slug, manager);
    });
  }

  async lock(
    manager: EntityManager,
    scope: BranchScope,
    slug: string,
  ): Promise<Customer> {
    const customer = await manager.getRepository(Customer).findOne({
      where: { branchId: scope.branchId, slug },
      lock: { mode: 'pessimistic_write' },
    });
    if (!customer) throw new NotFoundException('ไม่พบลูกค้านี้');
    return customer;
  }

  assertActive(customer: Customer): void {
    if (customer.archivedAt) {
      throw new ConflictException('ลูกค้านี้ถูกเก็บถาวร กรุณากู้คืนก่อน');
    }
  }

  private fields(dto: CustomerDto) {
    return {
      name: dto.name,
      phone: dto.phone,
      address: dto.address,
      note: dto.note || null,
    };
  }

  // Only for a better message; the unique constraint is what guarantees it.
  private async assertPhoneFree(
    manager: EntityManager,
    scope: BranchScope,
    phone: string,
    exceptId?: string,
  ): Promise<void> {
    const other = await manager
      .getRepository(Customer)
      .findOneBy({ branchId: scope.branchId, phone });
    if (other && other.id !== exceptId) {
      throw new ConflictException(
        other.archivedAt ? PHONE_TAKEN_ARCHIVED : PHONE_TAKEN,
      );
    }
  }

  private record(
    manager: EntityManager,
    scope: BranchScope,
    action: string,
    targetId: string,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    return this.audit.record(
      {
        actorUserId: scope.actorUserId,
        shopId: scope.shopId,
        action: `customer.${action}`,
        targetId,
        details,
      },
      manager,
    );
  }
}

function rethrowPhoneTaken(error: unknown): never {
  if (
    error instanceof QueryFailedError &&
    (error.driverError as { constraint?: string }).constraint ===
      'UQ_customers_branch_phone'
  ) {
    throw new ConflictException(PHONE_TAKEN);
  }
  throw error;
}

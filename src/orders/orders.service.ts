import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, QueryFailedError, type EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { escapeLike } from '../common/utils/escape-like.js';
import { generateString } from '../common/utils/generate-string.js';
import { fromSatang, MONEY_PATTERN, toSatang } from '../common/utils/money.js';
import {
  MAX_BACKDATE_DAYS,
  SHOP_TIME_ZONE,
  earliestBackdate,
  onShopDay,
  shopDay,
} from '../common/utils/shop-time.js';
import { CustomersService } from '../customers/customers.service.js';
import { normalizePhone } from '../customers/dto/customer.dto.js';
import { Customer } from '../customers/entities/customer.entity.js';
import type { PageQueryDto } from '../products/dto/product.dto.js';
import { ProductVariant } from '../products/entities/product-variant.entity.js';
import { ProductStockService } from '../products/product-stock.service.js';
import type { BranchScope } from '../shops/branch-scope.service.js';
import type {
  BranchOrdersPageResponse,
  CreateOrderDto,
  CreatePaymentDto,
  OrderFiltersDto,
  OrderItemResponse,
  OrderPaymentResponse,
  OrderResponse,
  OrdersPageResponse,
  OrdersQueryDto,
  OrdersSummary,
  SellableVariantResponse,
  SellableVariantsPageResponse,
  SellableVariantsQueryDto,
} from './dto/order.dto.js';
import { OrderItem } from './entities/order-item.entity.js';
import { OrderPayment } from './entities/order-payment.entity.js';
import { Order } from './entities/order.entity.js';

const SLUG_LENGTH = 10;
const REQUEST_REUSED =
  'รายการนี้ถูกบันทึกไปแล้วด้วยข้อมูลอื่น กรุณาตรวจสอบประวัติการซื้อ';

// Beyond this an export would be too slow and too big to be useful.
export const MAX_EXPORT_ORDERS = 10_000;

type OrderRow = Omit<OrderResponse, 'items' | 'payments'> & { id: string };

// An order (o), its customer (c), what was paid (p) and its items' sums (i).
const ORDER_SOURCE = `FROM orders o
  JOIN customers c ON c.id = o.customer_id
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(amount), 0)::numeric(14,2) AS paid
    FROM order_payments WHERE order_id = o.id AND voided_at IS NULL
  ) p
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(unit_price * quantity), 0)::numeric(20,2) AS subtotal,
           COALESCE(SUM(discount), 0)::numeric(20,2) AS discount
    FROM order_items WHERE order_id = o.id
  ) i`;

const ORDER_STATUS = `CASE WHEN o.cancelled_at IS NOT NULL THEN 'cancelled'
  WHEN p.paid >= o.total THEN 'paid' ELSE 'unpaid' END`;

// Placeholders $2..$7, in the order filterParams() returns them.
const ORDER_FILTERS = `($2::text IS NULL OR o.slug ILIKE $2 OR c.name ILIKE $2 OR c.phone LIKE $3::text)
  AND ($4::text IS NULL OR ${ORDER_STATUS} = $4)
  AND ($5::text IS NULL OR o.payment_type = $5)
  AND ($6::date IS NULL OR o.sold_at >= $6::date::timestamp AT TIME ZONE '${SHOP_TIME_ZONE}')
  AND ($7::date IS NULL OR o.sold_at < ($7::date + 1)::timestamp AT TIME ZONE '${SHOP_TIME_ZONE}')`;

function filterParams(scope: BranchScope, filters: OrderFiltersDto): unknown[] {
  const { search, status, paymentType, from, to } = filters;
  if (from && to && from > to) {
    throw new BadRequestException('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด');
  }
  // "#AbC" is how a bill number is shown on screen.
  const term = search?.replace(/^#/, '');
  const phone = normalizePhone(term ?? '');
  return [
    scope.branchId,
    term ? `%${escapeLike(term)}%` : null,
    /^\d+$/.test(phone) ? `%${phone}%` : null,
    status ?? null,
    paymentType ?? null,
    from ?? null,
    to ?? null,
  ];
}

@Injectable()
export class OrdersService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly customers: CustomersService,
    private readonly stock: ProductStockService,
  ) {}

  // --- Reading ---------------------------------------------------------------

  async list(
    scope: BranchScope,
    customerSlug: string,
    { page, limit }: PageQueryDto,
  ): Promise<OrdersPageResponse> {
    const { manager } = this.dataSource;
    const customer = await manager
      .getRepository(Customer)
      .findOneBy({ branchId: scope.branchId, slug: customerSlug });
    if (!customer) throw new NotFoundException('ไม่พบลูกค้านี้');
    const [data, total] = await Promise.all([
      this.load(
        manager,
        `o.customer_id = $2 ORDER BY o.sold_at DESC, o.id LIMIT $3 OFFSET $4`,
        [scope.branchId, customer.id, limit, (page - 1) * limit],
      ),
      manager.getRepository(Order).countBy({ customerId: customer.id }),
    ]);
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // Every order of the branch that matches the filters.
  async search(
    scope: BranchScope,
    query: OrdersQueryDto,
  ): Promise<BranchOrdersPageResponse> {
    const { page, limit } = query;
    const params = filterParams(scope, query);
    const direction = query.sort === 'oldest' ? 'ASC' : 'DESC';
    const { manager } = this.dataSource;
    const [data, [{ matched, ...summary }]] = await Promise.all([
      this.load(
        manager,
        `${ORDER_FILTERS} ORDER BY o.sold_at ${direction}, o.id LIMIT $8 OFFSET $9`,
        [...params, limit, (page - 1) * limit],
      ),
      manager.query<(OrdersSummary & { matched: number })[]>(
        `SELECT COUNT(*)::int AS matched,
                (COUNT(*) FILTER (WHERE o.cancelled_at IS NULL))::int AS orders,
                COALESCE(SUM(o.total) FILTER (WHERE o.cancelled_at IS NULL), 0)::numeric(20,2) AS total,
                COALESCE(SUM(p.paid) FILTER (WHERE o.cancelled_at IS NULL), 0)::numeric(20,2) AS paid,
                COALESCE(SUM(o.total - p.paid) FILTER (WHERE o.cancelled_at IS NULL), 0)::numeric(20,2) AS outstanding
         ${ORDER_SOURCE} WHERE o.branch_id = $1 AND ${ORDER_FILTERS}`,
        params,
      ),
    ]);
    return {
      data,
      meta: {
        total: matched,
        page,
        limit,
        totalPages: Math.ceil(matched / limit),
      },
      summary,
    };
  }

  // For exports: everything that matches, newest first.
  async all(
    scope: BranchScope,
    filters: OrderFiltersDto,
    manager: EntityManager,
  ): Promise<OrderResponse[]> {
    const orders = await this.load(
      manager,
      `${ORDER_FILTERS} ORDER BY o.sold_at DESC, o.id LIMIT $8`,
      [...filterParams(scope, filters), MAX_EXPORT_ORDERS + 1],
    );
    if (orders.length > MAX_EXPORT_ORDERS) {
      throw new BadRequestException(
        `ส่งออกได้ไม่เกิน ${MAX_EXPORT_ORDERS.toLocaleString('en-US')} บิลต่อไฟล์ กรุณาย่อช่วงวันที่`,
      );
    }
    return orders;
  }

  async get(
    scope: BranchScope,
    slug: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<OrderResponse> {
    const [order] = await this.load(manager, 'o.slug = $2', [
      scope.branchId,
      slug,
    ]);
    if (!order) throw new NotFoundException('ไม่พบรายการซื้อนี้');
    return order;
  }

  // Active variants that have something left to sell.
  async sellable(
    scope: BranchScope,
    { page, limit, search }: SellableVariantsQueryDto,
  ): Promise<SellableVariantsPageResponse> {
    const from = `FROM product_variants v JOIN products p ON p.id = v.product_id
      WHERE v.branch_id = $1 AND v.archived_at IS NULL AND p.archived_at IS NULL
        AND v.quantity > 0
        AND ($2::text IS NULL OR p.name ILIKE $2 OR v.name ILIKE $2 OR v.sku ILIKE $2)`;
    const params = [scope.branchId, search ? `%${escapeLike(search)}%` : null];
    const [data, [{ total }]] = await Promise.all([
      this.dataSource.query<SellableVariantResponse[]>(
        `SELECT v.slug, p.name AS "productName", v.name, v.sku, v.price, v.quantity
         ${from} ORDER BY p.name, p.id, v.created_at, v.id LIMIT $3 OFFSET $4`,
        [...params, limit, (page - 1) * limit],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT COUNT(*)::int AS total ${from}`,
        params,
      ),
    ]);
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // --- Writing ---------------------------------------------------------------

  // All or nothing: stock, items and the first payment share one transaction.
  create(
    scope: BranchScope,
    customerSlug: string,
    dto: CreateOrderDto,
  ): Promise<OrderResponse> {
    return this.dataSource.transaction(async (manager) => {
      // Also serializes retries of the same request.
      const customer = await this.customers.lock(manager, scope, customerSlug);
      const existing = await manager.getRepository(Order).findOneBy({
        branchId: scope.branchId,
        requestId: dto.requestId,
      });
      if (existing) {
        await this.assertSameRequest(manager, existing, customer, dto);
        return this.get(scope, existing.slug, manager);
      }
      this.customers.assertActive(customer);

      const now = new Date();
      const soldOn = dto.soldOn ?? shopDay(now);
      const paidOn = dto.paidOn ?? soldOn;
      assertBackdate(soldOn, now, 'วันที่ซื้อ');
      assertPaidOn(paidOn, now, soldOn);

      const variants = await this.lockVariants(manager, scope, dto);
      let total = 0n;
      for (const item of dto.items) {
        const variant = variants.get(item.variantSlug)!;
        const gross = toSatang(variant.price) * BigInt(item.quantity);
        const discount = toSatang(item.discount ?? '0');
        if (discount > gross) {
          throw new ConflictException(
            `ส่วนลดของ ${variant.product!.name} (${variant.name}) เกินราคาสินค้า`,
          );
        }
        total += gross - discount;
      }
      if (!MONEY_PATTERN.test(fromSatang(total))) {
        throw new BadRequestException('ยอดรวมสูงเกินกว่าที่ระบบรองรับ');
      }
      if (total !== toSatang(dto.expectedTotal)) {
        throw new ConflictException(
          'ราคาสินค้ามีการเปลี่ยนแปลง กรุณาตรวจสอบยอดรวมใหม่',
        );
      }

      const orders = manager.getRepository(Order);
      const order = await orders
        .save(
          orders.create({
            slug: generateString(SLUG_LENGTH),
            branchId: scope.branchId,
            customerId: customer.id,
            paymentType: dto.paymentType,
            total: fromSatang(total),
            note: dto.note || null,
            requestId: dto.requestId,
            createdBy: scope.actorUserId,
            soldAt: onShopDay(soldOn, now),
          }),
        )
        .catch(rethrowRequestReused);

      const items = manager.getRepository(OrderItem);
      for (const { variantSlug, quantity, discount } of dto.items) {
        const variant = variants.get(variantSlug)!;
        await this.applyStock(
          manager,
          scope,
          variant,
          -quantity,
          `ขาย #${order.slug}`,
        );
        await items.insert({
          branchId: scope.branchId,
          orderId: order.id,
          variantId: variant.id,
          productName: variant.product!.name,
          variantName: variant.name,
          sku: variant.sku,
          unitPrice: variant.price,
          quantity,
          discount: discount ?? '0',
        });
      }

      const initial = toSatang(dto.initialPayment ?? '0');
      if (initial > 0n) {
        await this.insertPayment(manager, scope, order, 0n, initial, {
          requestId: dto.requestId,
          note: null,
          receivedAt: onShopDay(paidOn, now),
        });
      }
      await this.record(manager, scope, 'order.create', order.slug, {
        customer: customer.slug,
        total: order.total,
        paymentType: order.paymentType,
        initialPayment: fromSatang(initial),
        soldOn,
        ...(initial > 0n && { paidOn }),
        items: dto.items,
      });
      return this.get(scope, order.slug, manager);
    });
  }

  addPayment(
    scope: BranchScope,
    slug: string,
    dto: CreatePaymentDto,
  ): Promise<OrderResponse> {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, scope, slug);
      const amount = toSatang(dto.amount);
      const repo = manager.getRepository(OrderPayment);
      const existing = await repo.findOneBy({
        orderId: order.id,
        requestId: dto.requestId,
      });
      if (existing) {
        if (
          toSatang(existing.amount) !== amount ||
          (dto.paidOn && dto.paidOn !== shopDay(existing.receivedAt))
        ) {
          throw new ConflictException(REQUEST_REUSED);
        }
        return this.get(scope, slug, manager);
      }
      if (order.cancelledAt) {
        throw new ConflictException('รายการซื้อนี้ถูกยกเลิกแล้ว');
      }
      if (amount === 0n) {
        throw new BadRequestException('จำนวนเงินต้องมากกว่า 0');
      }
      const now = new Date();
      const paidOn = dto.paidOn ?? shopDay(now);
      assertPaidOn(paidOn, now, shopDay(order.soldAt));
      const [{ paid }] = await manager.query<{ paid: string }[]>(
        `SELECT COALESCE(SUM(amount), 0)::numeric(14,2) AS paid
         FROM order_payments WHERE order_id = $1 AND voided_at IS NULL`,
        [order.id],
      );
      const payment = await this.insertPayment(
        manager,
        scope,
        order,
        toSatang(paid),
        amount,
        {
          requestId: dto.requestId,
          note: dto.note || null,
          receivedAt: onShopDay(paidOn, now),
        },
      );
      await this.record(manager, scope, 'order_payment.create', payment.slug, {
        order: slug,
        amount: payment.amount,
        paidOn,
      });
      return this.get(scope, slug, manager);
    });
  }

  voidPayment(
    scope: BranchScope,
    slug: string,
    paymentSlug: string,
    reason: string,
  ): Promise<OrderResponse> {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, scope, slug);
      const repo = manager.getRepository(OrderPayment);
      const payment = await repo.findOneBy({
        orderId: order.id,
        slug: paymentSlug,
      });
      if (!payment) throw new NotFoundException('ไม่พบรายการรับเงินนี้');
      if (order.cancelledAt || payment.voidedAt) {
        throw new ConflictException('รายการนี้ถูกยกเลิกแล้ว');
      }
      await repo.update(payment.id, {
        voidedAt: new Date(),
        voidedBy: scope.actorUserId,
        voidReason: reason,
      });
      await this.record(manager, scope, 'order_payment.void', paymentSlug, {
        order: slug,
        amount: payment.amount,
      });
      return this.get(scope, slug, manager);
    });
  }

  // Puts the stock back. Payments stay as a record of what was received.
  cancel(
    scope: BranchScope,
    slug: string,
    reason: string,
  ): Promise<OrderResponse> {
    return this.dataSource.transaction(async (manager) => {
      const order = await this.lockOrder(manager, scope, slug);
      if (order.cancelledAt) {
        throw new ConflictException('รายการซื้อนี้ถูกยกเลิกแล้ว');
      }
      const items = await manager.getRepository(OrderItem).find({
        where: { orderId: order.id },
        relations: { variant: true },
      });
      await this.stock.lockProductsOfVariants(
        manager,
        scope,
        items.map((item) => item.variantId),
      );
      for (const item of items) {
        await this.applyStock(
          manager,
          scope,
          item.variant!,
          item.quantity,
          `ยกเลิกการซื้อ #${slug}`,
        );
      }
      await manager.getRepository(Order).update(order.id, {
        cancelledAt: new Date(),
        cancelledBy: scope.actorUserId,
        cancelReason: reason,
      });
      await this.record(manager, scope, 'order.cancel', slug, {
        total: order.total,
      });
      return this.get(scope, slug, manager);
    });
  }

  // --- Helpers ---------------------------------------------------------------

  private async lockOrder(
    manager: EntityManager,
    scope: BranchScope,
    slug: string,
  ): Promise<Order> {
    const order = await manager.getRepository(Order).findOne({
      where: { branchId: scope.branchId, slug },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) throw new NotFoundException('ไม่พบรายการซื้อนี้');
    return order;
  }

  // The order's variants by slug, read after their products are locked so the
  // prices and archived flags can't change until the transaction ends.
  private async lockVariants(
    manager: EntityManager,
    scope: BranchScope,
    dto: CreateOrderDto,
  ): Promise<Map<string, ProductVariant>> {
    const repo = manager.getRepository(ProductVariant);
    const where = {
      branchId: scope.branchId,
      slug: In(dto.items.map((item) => item.variantSlug)),
    };
    const ids = (await repo.findBy(where)).map((variant) => variant.id);
    await this.stock.lockProductsOfVariants(manager, scope, ids);
    const variants = await repo.find({ where, relations: { product: true } });
    if (variants.length !== dto.items.length) {
      throw new NotFoundException('ไม่พบสินค้าบางรายการ');
    }
    for (const variant of variants) {
      if (variant.archivedAt || variant.product!.archivedAt) {
        throw new ConflictException(
          `${variant.product!.name} (${variant.name}) ถูกเก็บถาวรแล้ว`,
        );
      }
    }
    return new Map(variants.map((variant) => [variant.slug, variant]));
  }

  // Names the item in the error: an order has several.
  private async applyStock(
    manager: EntityManager,
    scope: BranchScope,
    variant: ProductVariant,
    delta: number,
    reason: string,
  ): Promise<void> {
    try {
      await this.stock.apply(manager, scope, variant, delta, reason);
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      throw new ConflictException(
        `${variant.name} (${variant.sku}): ${error.message}`,
      );
    }
  }

  private async insertPayment(
    manager: EntityManager,
    scope: BranchScope,
    order: Order,
    paid: bigint,
    amount: bigint,
    extra: { requestId: string; note: string | null; receivedAt: Date },
  ): Promise<OrderPayment> {
    const outstanding = toSatang(order.total) - paid;
    if (amount > outstanding) {
      throw new ConflictException(
        `จำนวนเงินเกินยอดคงค้าง (${fromSatang(outstanding)} บาท)`,
      );
    }
    if (order.paymentType === 'full' && amount !== outstanding) {
      throw new ConflictException(
        `แบบชำระเต็มจำนวนต้องรับเงินครบ ${fromSatang(outstanding)} บาท`,
      );
    }
    const repo = manager.getRepository(OrderPayment);
    return repo.save(
      repo.create({
        ...extra,
        slug: generateString(SLUG_LENGTH),
        branchId: scope.branchId,
        orderId: order.id,
        amount: fromSatang(amount),
        receivedBy: scope.actorUserId,
      }),
    );
  }

  // A retry must be the same form; anything else is shown, not swallowed.
  private async assertSameRequest(
    manager: EntityManager,
    order: Order,
    customer: Customer,
    dto: CreateOrderDto,
  ): Promise<void> {
    const [items, payment] = await Promise.all([
      manager.getRepository(OrderItem).find({
        where: { orderId: order.id },
        relations: { variant: true },
      }),
      manager
        .getRepository(OrderPayment)
        .findOneBy({ orderId: order.id, requestId: dto.requestId }),
    ]);
    const key = (
      rows: { slug: string; quantity: number; discount?: string }[],
    ) =>
      rows
        .map((r) => `${r.slug}:${r.quantity}:${toSatang(r.discount ?? '0')}`)
        .sort()
        .join();
    const same =
      order.customerId === customer.id &&
      order.paymentType === dto.paymentType &&
      order.note === (dto.note || null) &&
      (!dto.soldOn || dto.soldOn === shopDay(order.soldAt)) &&
      (!dto.paidOn || !payment || dto.paidOn === shopDay(payment.receivedAt)) &&
      toSatang(order.total) === toSatang(dto.expectedTotal) &&
      toSatang(payment?.amount ?? '0') ===
        toSatang(dto.initialPayment ?? '0') &&
      key(items.map((i) => ({ ...i, slug: i.variant!.slug }))) ===
        key(dto.items.map((i) => ({ ...i, slug: i.variantSlug })));
    if (!same) throw new ConflictException(REQUEST_REUSED);
  }

  // `where` is fixed SQL from this file; $1 is always the branch. Items and
  // payments are fetched for all orders at once.
  private async load(
    manager: EntityManager,
    where: string,
    params: unknown[],
  ): Promise<OrderResponse[]> {
    const rows = await manager.query<OrderRow[]>(
      `SELECT o.id, o.slug, o.payment_type AS "paymentType", i.subtotal, i.discount, o.total, o.note,
              p.paid,
              CASE WHEN o.cancelled_at IS NULL THEN o.total - p.paid
                   ELSE 0::numeric(14,2) END AS outstanding,
              ${ORDER_STATUS} AS status,
              json_build_object('slug', c.slug, 'name', c.name, 'phone', c.phone) AS customer,
              u.full_name AS "createdByName", o.sold_at AS "soldAt", o.created_at AS "createdAt",
              o.cancel_reason AS "cancelReason", o.cancelled_at AS "cancelledAt"
       ${ORDER_SOURCE}
       LEFT JOIN users u ON u.id = o.created_by
       WHERE o.branch_id = $1 AND ${where}`,
      params,
    );
    const ids = rows.map((row) => row.id);
    const items = await manager.query<
      (OrderItemResponse & { orderId: string })[]
    >(
      `SELECT order_id AS "orderId", product_name AS "productName",
              variant_name AS "variantName", sku, unit_price AS "unitPrice",
              quantity, discount, unit_price * quantity - discount AS amount
       FROM order_items WHERE order_id = ANY($1::uuid[])
       ORDER BY product_name, variant_name, id`,
      [ids],
    );
    const payments = await manager.query<
      (OrderPaymentResponse & { orderId: string })[]
    >(
      `SELECT m.order_id AS "orderId", m.slug, m.amount, m.note,
              u.full_name AS "receivedByName", m.received_at AS "receivedAt",
              m.voided_at IS NOT NULL AS voided, m.void_reason AS "voidReason"
       FROM order_payments m LEFT JOIN users u ON u.id = m.received_by
       WHERE m.order_id = ANY($1::uuid[])
       ORDER BY m.received_at, m.id`,
      [ids],
    );
    const itemsOf = groupByOrder(items);
    const paymentsOf = groupByOrder(payments);
    return rows.map(({ id, ...row }) => ({
      ...row,
      items: itemsOf.get(id) ?? [],
      payments: paymentsOf.get(id) ?? [],
    }));
  }

  private record(
    manager: EntityManager,
    scope: BranchScope,
    action: string,
    targetId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(
      {
        actorUserId: scope.actorUserId,
        shopId: scope.shopId,
        action,
        targetId,
        details,
      },
      manager,
    );
  }
}

function assertBackdate(day: string, now: Date, label: string): void {
  if (day > shopDay(now)) {
    throw new BadRequestException(`${label}ต้องไม่เป็นวันในอนาคต`);
  }
  if (day < earliestBackdate(now)) {
    throw new BadRequestException(
      `${label}ย้อนหลังได้ไม่เกิน ${MAX_BACKDATE_DAYS} วัน`,
    );
  }
}

function assertPaidOn(paidOn: string, now: Date, soldOn: string): void {
  assertBackdate(paidOn, now, 'วันที่รับเงิน');
  if (paidOn < soldOn) {
    throw new BadRequestException('วันที่รับเงินต้องไม่ก่อนวันที่ซื้อ');
  }
}

function groupByOrder<T extends { orderId: string }>(
  list: T[],
): Map<string, Omit<T, 'orderId'>[]> {
  const groups = new Map<string, Omit<T, 'orderId'>[]>();
  for (const { orderId, ...rest } of list) {
    const group = groups.get(orderId);
    if (group) group.push(rest);
    else groups.set(orderId, [rest]);
  }
  return groups;
}

function rethrowRequestReused(error: unknown): never {
  if (
    error instanceof QueryFailedError &&
    (error.driverError as { constraint?: string }).constraint ===
      'UQ_orders_branch_request'
  ) {
    throw new ConflictException(REQUEST_REUSED);
  }
  throw error;
}

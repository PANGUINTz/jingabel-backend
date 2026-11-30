import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import {
  MAX_QUANTITY,
  type PageQueryDto,
  type StockMovementDto,
  type StockMovementResponse,
  type StockMovementsPageResponse,
} from './dto/product.dto.js';
import { ProductStockMovement } from './entities/product-stock-movement.entity.js';
import { ProductVariant } from './entities/product-variant.entity.js';
import { Product } from './entities/product.entity.js';
import type { BranchScope } from '../shops/branch-scope.service.js';

@Injectable()
export class ProductStockService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async list(
    scope: BranchScope,
    productSlug: string,
    variantSlug: string,
    { page, limit }: PageQueryDto,
  ): Promise<StockMovementsPageResponse> {
    const { manager } = this.dataSource;
    const product = await manager
      .getRepository(Product)
      .findOneBy({ branchId: scope.branchId, slug: productSlug });
    if (!product) throw new NotFoundException('ไม่พบสินค้านี้');
    const variant = await this.findVariant(manager, product, variantSlug);

    const total = await manager
      .getRepository(ProductStockMovement)
      .countBy({ variantId: variant.id });
    const data = await manager.query<StockMovementResponse[]>(
      `SELECT m.id, m.delta, m.quantity_after AS "quantityAfter", m.reason,
              u.full_name AS "actorName", m.created_at AS "createdAt"
       FROM product_stock_movements m
       LEFT JOIN users u ON u.id = m.actor_user_id
       WHERE m.variant_id = $1 AND m.branch_id = $2
       ORDER BY m.id DESC LIMIT $3 OFFSET $4`,
      [variant.id, scope.branchId, limit, (page - 1) * limit],
    );
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  move(
    scope: BranchScope,
    productSlug: string,
    variantSlug: string,
    { delta, reason }: StockMovementDto,
  ): Promise<{ quantity: number }> {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, scope, productSlug);
      this.assertActive(product);
      const variant = await this.findVariant(manager, product, variantSlug);
      if (variant.archivedAt) {
        throw new ConflictException('ตัวเลือกนี้ถูกเก็บถาวร กรุณากู้คืนก่อน');
      }
      const quantity = await this.apply(manager, scope, variant, delta, reason);
      await this.audit.record(
        {
          actorUserId: scope.actorUserId,
          shopId: scope.shopId,
          action: 'product_stock.move',
          targetId: variantSlug,
          details: { delta, quantityAfter: quantity, reason },
        },
        manager,
      );
      return { quantity };
    });
  }

  // The only place a quantity changes. The bounds are part of the UPDATE, so
  // concurrent requests can never take it below zero.
  async apply(
    manager: EntityManager,
    scope: BranchScope,
    variant: ProductVariant,
    delta: number,
    reason: string,
  ): Promise<number> {
    const result = await manager
      .createQueryBuilder()
      .update(ProductVariant)
      .set({ quantity: () => 'quantity + :delta' })
      .where('id = :id AND quantity + :delta BETWEEN 0 AND :max', {
        id: variant.id,
        delta,
        max: MAX_QUANTITY,
      })
      .returning('quantity')
      .execute();
    const row = (result.raw as { quantity: number }[])[0];
    if (!row) {
      throw new ConflictException(
        delta < 0
          ? 'จำนวนคงเหลือไม่พอ'
          : `จำนวนต่อตัวเลือกต้องไม่เกิน ${MAX_QUANTITY.toLocaleString('en-US')} ชิ้น`,
      );
    }
    await manager.getRepository(ProductStockMovement).insert({
      branchId: scope.branchId,
      variantId: variant.id,
      actorUserId: scope.actorUserId,
      delta,
      quantityAfter: row.quantity,
      reason,
    });
    return row.quantity;
  }

  // Serializes every change to one product and its variants.
  async lockProduct(
    manager: EntityManager,
    scope: BranchScope,
    slug: string,
  ): Promise<Product> {
    const product = await manager.getRepository(Product).findOne({
      where: { branchId: scope.branchId, slug },
      lock: { mode: 'pessimistic_write' },
    });
    if (!product) throw new NotFoundException('ไม่พบสินค้านี้');
    return product;
  }

  // Several products at once, always in the same order so that two orders
  // sharing products can't deadlock.
  async lockProductsOfVariants(
    manager: EntityManager,
    scope: BranchScope,
    variantIds: string[],
  ): Promise<void> {
    await manager.query(
      `SELECT p.id FROM products p
       WHERE p.branch_id = $1 AND p.id IN (
         SELECT product_id FROM product_variants
         WHERE id = ANY($2::uuid[]) AND branch_id = $1)
       ORDER BY p.slug FOR UPDATE`,
      [scope.branchId, variantIds],
    );
  }

  assertActive(product: Product): void {
    if (product.archivedAt) {
      throw new ConflictException('สินค้านี้ถูกเก็บถาวร กรุณากู้คืนก่อน');
    }
  }

  async findVariant(
    manager: EntityManager,
    product: Product,
    slug: string,
  ): Promise<ProductVariant> {
    const variant = await manager
      .getRepository(ProductVariant)
      .findOneBy({ productId: product.id, branchId: product.branchId, slug });
    if (!variant) throw new NotFoundException('ไม่พบตัวเลือกสินค้านี้');
    return variant;
  }
}

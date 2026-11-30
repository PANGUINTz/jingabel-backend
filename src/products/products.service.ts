import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, Not, type EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { escapeLike } from '../common/utils/escape-like.js';
import { generateString } from '../common/utils/generate-string.js';
import {
  LOW_STOCK_MAX,
  MAX_VARIANTS,
  type CreateProductDto,
  type CreateVariantDto,
  type ProductDetailResponse,
  type ProductResponse,
  type ProductsPageResponse,
  type ProductsQueryDto,
  type ProductSummary,
  type ProductVariantResponse,
  type StockLevel,
  type UpdateProductDto,
  type UpdateVariantDto,
} from './dto/product.dto.js';
import { PRODUCT_SLUG_LENGTH } from './entities/product-category.entity.js';
import { ProductVariant } from './entities/product-variant.entity.js';
import { Product } from './entities/product.entity.js';
import type { BranchScope } from '../shops/branch-scope.service.js';
import { ProductCategoriesService } from './product-categories.service.js';
import { rethrowConflict } from './product-errors.js';
import { ProductStockService } from './product-stock.service.js';

// Every product of branch $1 with the totals of its active variants.
const PRODUCT_ROWS = `
  SELECT p.slug, p.name, p.description,
         c.slug AS "categorySlug", c.name AS "categoryName",
         v.count AS "variantCount", v.quantity,
         CASE WHEN v.quantity = 0 THEN 'out'
              WHEN v.quantity <= ${LOW_STOCK_MAX} THEN 'low'
              ELSE 'in' END AS stock,
         v.min_price AS "minPrice", v.max_price AS "maxPrice",
         p.archived_at IS NOT NULL AS archived,
         p.created_at AS "createdAt", p.id
  FROM products p
  JOIN product_categories c ON c.id = p.category_id
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS count,
           COALESCE(SUM(quantity), 0)::float8 AS quantity,
           COALESCE(MIN(price), 0)::numeric(12,2)::text AS min_price,
           COALESCE(MAX(price), 0)::numeric(12,2)::text AS max_price
    FROM product_variants
    WHERE product_id = p.id AND archived_at IS NULL
  ) v
  WHERE p.branch_id = $1`;

interface ProductRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  categorySlug: string;
  categoryName: string;
  variantCount: number;
  quantity: number;
  stock: StockLevel;
  minPrice: string;
  maxPrice: string;
  archived: boolean;
  createdAt: Date;
}

function toProductResponse(row: ProductRow): ProductResponse {
  const { id: _id, categorySlug, categoryName, ...rest } = row;
  return { ...rest, category: { slug: categorySlug, name: categoryName } };
}

function toVariantResponse(variant: ProductVariant): ProductVariantResponse {
  return {
    slug: variant.slug,
    name: variant.name,
    sku: variant.sku,
    price: variant.price,
    quantity: variant.quantity,
    archived: variant.archivedAt !== null,
  };
}

@Injectable()
export class ProductsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly categories: ProductCategoriesService,
    private readonly stock: ProductStockService,
  ) {}

  async list(
    scope: BranchScope,
    query: ProductsQueryDto,
  ): Promise<ProductsPageResponse> {
    const { page, limit } = query;
    const filters = [
      scope.branchId,
      query.archived === 'true',
      query.category || null,
      query.stock ?? null,
      query.search ? `%${escapeLike(query.search)}%` : null,
    ];
    const filtered = `FROM (${PRODUCT_ROWS}) r
      WHERE r.archived = $2
        AND ($3::text IS NULL OR r."categorySlug" = $3)
        AND ($4::text IS NULL OR r.stock = $4)
        AND ($5::text IS NULL OR r.name ILIKE $5 OR EXISTS (
          SELECT 1 FROM product_variants s
          WHERE s.product_id = r.id AND s.sku ILIKE $5 AND s.archived_at IS NULL))`;

    const [rows, [{ total }], [summary]] = await Promise.all([
      this.dataSource.query<ProductRow[]>(
        `SELECT r.* ${filtered} ORDER BY r."createdAt" DESC, r.id LIMIT $6 OFFSET $7`,
        [...filters, limit, (page - 1) * limit],
      ),
      this.dataSource.query<{ total: number }[]>(
        `SELECT COUNT(*)::int AS total ${filtered}`,
        filters,
      ),
      this.dataSource.query<ProductSummary[]>(
        `SELECT COUNT(*)::int AS products,
                COALESCE(SUM(r.quantity), 0)::float8 AS quantity,
                (COUNT(*) FILTER (WHERE r.stock = 'low'))::int AS low,
                (COUNT(*) FILTER (WHERE r.stock = 'out'))::int AS "out"
         FROM (${PRODUCT_ROWS}) r WHERE NOT r.archived`,
        [scope.branchId],
      ),
    ]);

    return {
      data: rows.map(toProductResponse),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      summary,
    };
  }

  async get(
    scope: BranchScope,
    slug: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<ProductDetailResponse> {
    const [row] = await manager.query<ProductRow[]>(
      `SELECT r.* FROM (${PRODUCT_ROWS}) r WHERE r.slug = $2`,
      [scope.branchId, slug],
    );
    if (!row) throw new NotFoundException('ไม่พบสินค้านี้');
    const variants = await manager.getRepository(ProductVariant).find({
      where: { productId: row.id, branchId: scope.branchId },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return {
      ...toProductResponse(row),
      variants: variants.map(toVariantResponse),
    };
  }

  create(
    scope: BranchScope,
    dto: CreateProductDto,
  ): Promise<ProductDetailResponse> {
    return this.dataSource.transaction(async (manager) => {
      const category = await this.categories.find(
        manager,
        scope,
        dto.categorySlug,
      );
      const repo = manager.getRepository(Product);
      const product = await repo
        .save(
          repo.create({
            slug: generateString(PRODUCT_SLUG_LENGTH),
            branchId: scope.branchId,
            categoryId: category.id,
            name: dto.name,
            description: dto.description || null,
          }),
        )
        .catch(rethrowConflict);
      for (const [index, variant] of dto.variants.entries()) {
        await this.insertVariant(manager, scope, product, variant, index);
      }
      await this.record(manager, scope, 'product.create', product.slug, {
        name: dto.name,
        variants: dto.variants.length,
      });
      return this.get(scope, product.slug, manager);
    });
  }

  update(
    scope: BranchScope,
    slug: string,
    dto: UpdateProductDto,
  ): Promise<ProductDetailResponse> {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockActive(manager, scope, slug);
      const category = await this.categories.find(
        manager,
        scope,
        dto.categorySlug,
      );
      await manager
        .getRepository(Product)
        .update(product.id, {
          name: dto.name,
          categoryId: category.id,
          description: dto.description || null,
        })
        .catch(rethrowConflict);
      await this.record(manager, scope, 'product.update', slug, {
        name: dto.name,
        category: category.slug,
      });
      return this.get(scope, slug, manager);
    });
  }

  setArchived(
    scope: BranchScope,
    slug: string,
    archived: boolean,
  ): Promise<ProductDetailResponse> {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.stock.lockProduct(manager, scope, slug);
      if ((product.archivedAt !== null) !== archived) {
        await manager
          .getRepository(Product)
          .update(product.id, { archivedAt: archived ? new Date() : null });
        await this.record(
          manager,
          scope,
          archived ? 'product.archive' : 'product.restore',
          slug,
          { name: product.name },
        );
      }
      return this.get(scope, slug, manager);
    });
  }

  addVariant(
    scope: BranchScope,
    slug: string,
    dto: CreateVariantDto,
  ): Promise<ProductDetailResponse> {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockActive(manager, scope, slug);
      await this.assertRoomForVariant(manager, product);
      const variant = await this.insertVariant(manager, scope, product, dto);
      await this.record(
        manager,
        scope,
        'product_variant.create',
        variant.slug,
        { product: slug, name: dto.name, sku: variant.sku },
      );
      return this.get(scope, slug, manager);
    });
  }

  updateVariant(
    scope: BranchScope,
    slug: string,
    variantSlug: string,
    dto: UpdateVariantDto,
  ): Promise<ProductDetailResponse> {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockActive(manager, scope, slug);
      const variant = await this.stock.findVariant(
        manager,
        product,
        variantSlug,
      );
      const changes = {
        name: dto.name,
        sku: dto.sku || variant.sku,
        price: dto.price,
      };
      await manager
        .getRepository(ProductVariant)
        .update(variant.id, changes)
        .catch(rethrowConflict);
      await this.record(manager, scope, 'product_variant.update', variantSlug, {
        from: { name: variant.name, sku: variant.sku, price: variant.price },
        to: changes,
      });
      return this.get(scope, slug, manager);
    });
  }

  setVariantArchived(
    scope: BranchScope,
    slug: string,
    variantSlug: string,
    archived: boolean,
  ): Promise<ProductDetailResponse> {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockActive(manager, scope, slug);
      const variant = await this.stock.findVariant(
        manager,
        product,
        variantSlug,
      );
      if ((variant.archivedAt !== null) === archived) {
        return this.get(scope, slug, manager);
      }
      const repo = manager.getRepository(ProductVariant);
      if (archived) {
        // The product row is locked, so two requests can't both pass this.
        const others = await repo.countBy({
          productId: product.id,
          id: Not(variant.id),
          archivedAt: IsNull(),
        });
        if (others === 0) {
          throw new ConflictException('สินค้าต้องมีตัวเลือกอย่างน้อย 1 รายการ');
        }
      } else {
        await this.assertRoomForVariant(manager, product);
      }
      await repo.update(variant.id, {
        archivedAt: archived ? new Date() : null,
      });
      await this.record(
        manager,
        scope,
        archived ? 'product_variant.archive' : 'product_variant.restore',
        variantSlug,
        { product: slug, name: variant.name },
      );
      return this.get(scope, slug, manager);
    });
  }

  private async assertRoomForVariant(
    manager: EntityManager,
    product: Product,
  ): Promise<void> {
    const active = await manager
      .getRepository(ProductVariant)
      .countBy({ productId: product.id, archivedAt: IsNull() });
    if (active >= MAX_VARIANTS) {
      throw new ConflictException(
        `สินค้ามีตัวเลือกได้ไม่เกิน ${MAX_VARIANTS} รายการ`,
      );
    }
  }

  private async lockActive(
    manager: EntityManager,
    scope: BranchScope,
    slug: string,
  ): Promise<Product> {
    const product = await this.stock.lockProduct(manager, scope, slug);
    this.stock.assertActive(product);
    return product;
  }

  // `index` spaces out created_at inside one transaction (where now() is
  // constant), so variants keep the order they were entered in.
  private async insertVariant(
    manager: EntityManager,
    scope: BranchScope,
    product: Product,
    dto: CreateVariantDto,
    index = 0,
  ): Promise<ProductVariant> {
    const repo = manager.getRepository(ProductVariant);
    const variant = await repo
      .save(
        repo.create({
          slug: generateString(PRODUCT_SLUG_LENGTH),
          branchId: scope.branchId,
          productId: product.id,
          name: dto.name,
          sku: dto.sku || `SKU-${generateString(8).toUpperCase()}`,
          price: dto.price,
          quantity: 0,
          createdAt: new Date(Date.now() + index),
        }),
      )
      .catch(rethrowConflict);
    if (dto.quantity > 0) {
      await this.stock.apply(
        manager,
        scope,
        variant,
        dto.quantity,
        'จำนวนตั้งต้น',
      );
    }
    return variant;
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

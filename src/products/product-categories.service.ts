import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { generateString } from '../common/utils/generate-string.js';
import type { ProductCategoryResponse } from './dto/product.dto.js';
import {
  PRODUCT_SLUG_LENGTH,
  ProductCategory,
} from './entities/product-category.entity.js';
import type { BranchScope } from '../shops/branch-scope.service.js';
import { rethrowConflict } from './product-errors.js';

@Injectable()
export class ProductCategoriesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  list(
    scope: BranchScope,
    manager: EntityManager = this.dataSource.manager,
    slug: string | null = null,
  ): Promise<ProductCategoryResponse[]> {
    return manager.query(
      `SELECT c.slug, c.name, c.created_at AS "createdAt",
              (COUNT(DISTINCT p.id) FILTER (WHERE p.archived_at IS NULL))::int AS "productCount",
              (COUNT(DISTINCT p.id) FILTER (WHERE p.archived_at IS NOT NULL))::int AS "archivedCount",
              COALESCE(SUM(v.quantity) FILTER (WHERE p.archived_at IS NULL), 0)::float8 AS quantity
       FROM product_categories c
       LEFT JOIN products p ON p.category_id = c.id
       LEFT JOIN product_variants v ON v.product_id = p.id AND v.archived_at IS NULL
       WHERE c.branch_id = $1 AND ($2::text IS NULL OR c.slug = $2)
       GROUP BY c.id
       ORDER BY c.name, c.id`,
      [scope.branchId, slug],
    );
  }

  create(scope: BranchScope, name: string): Promise<ProductCategoryResponse> {
    return this.dataSource.transaction(async (manager) => {
      const slug = generateString(PRODUCT_SLUG_LENGTH);
      await manager
        .getRepository(ProductCategory)
        .insert({ branchId: scope.branchId, name, slug })
        .catch(rethrowConflict);
      await this.record(manager, scope, 'create', slug, { name });
      return (await this.list(scope, manager, slug))[0];
    });
  }

  rename(
    scope: BranchScope,
    slug: string,
    name: string,
  ): Promise<ProductCategoryResponse> {
    return this.dataSource.transaction(async (manager) => {
      const category = await this.find(manager, scope, slug);
      if (category.name !== name) {
        await manager
          .getRepository(ProductCategory)
          .update(category.id, { name })
          .catch(rethrowConflict);
        await this.record(manager, scope, 'rename', slug, {
          from: category.name,
          to: name,
        });
      }
      return (await this.list(scope, manager, slug))[0];
    });
  }

  // The foreign key refuses it while any product, archived or not, uses it.
  remove(scope: BranchScope, slug: string): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      const category = await this.find(manager, scope, slug);
      await manager
        .getRepository(ProductCategory)
        .delete(category.id)
        .catch(rethrowConflict);
      await this.record(manager, scope, 'delete', slug, {
        name: category.name,
      });
    });
  }

  async find(
    manager: EntityManager,
    scope: BranchScope,
    slug: string,
  ): Promise<ProductCategory> {
    const category = await manager
      .getRepository(ProductCategory)
      .findOneBy({ branchId: scope.branchId, slug });
    if (!category) throw new NotFoundException('ไม่พบประเภทสินค้านี้');
    return category;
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
        action: `product_category.${action}`,
        targetId,
        details,
      },
      manager,
    );
  }
}

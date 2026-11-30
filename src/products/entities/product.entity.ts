import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ShopBranch } from '../../shops/entities/shop-branch.entity.js';
import {
  PRODUCT_SLUG_LENGTH,
  ProductCategory,
} from './product-category.entity.js';

// Holds no quantity of its own: a product's stock is the sum of its variants.
@Entity('products')
@Index('IDX_products_branch', ['branchId'])
@Index('IDX_products_category', ['categoryId'])
@Check('CHK_products_slug', `"slug" ~ '^[A-Za-z0-9]{${PRODUCT_SLUG_LENGTH}}$'`)
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: PRODUCT_SLUG_LENGTH, unique: true })
  slug: string;

  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_products_branch',
  })
  branch?: ShopBranch;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId: string;

  // NO ACTION rather than RESTRICT: it still blocks deleting a category in use,
  // but is checked after a branch's cascade has removed both sides.
  @ManyToOne(() => ProductCategory, { onDelete: 'NO ACTION' })
  @JoinColumn({
    name: 'category_id',
    foreignKeyConstraintName: 'FK_products_category',
  })
  category?: ProductCategory;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  description: string | null;

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

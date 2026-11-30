import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { ShopBranch } from '../../shops/entities/shop-branch.entity.js';
import { PRODUCT_SLUG_LENGTH } from './product-category.entity.js';
import { Product } from './product.entity.js';

@Entity('product_variants')
@Unique('UQ_product_variants_branch_sku', ['branchId', 'sku'])
@Index('IDX_product_variants_product', ['productId'])
@Check(
  'CHK_product_variants_slug',
  `"slug" ~ '^[A-Za-z0-9]{${PRODUCT_SLUG_LENGTH}}$'`,
)
@Check('CHK_product_variants_price', `"price" >= 0`)
@Check('CHK_product_variants_quantity', `"quantity" >= 0`)
export class ProductVariant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: PRODUCT_SLUG_LENGTH, unique: true })
  slug: string;

  // Same branch as the product; repeated here so SKUs can be unique per branch.
  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_product_variants_branch',
  })
  branch?: ShopBranch;

  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'product_id',
    foreignKeyConstraintName: 'FK_product_variants_product',
  })
  product?: Product;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  @Column({ type: 'varchar', length: 40 })
  sku: string;

  // A string on purpose: numeric doesn't fit a float without rounding.
  @Column({ type: 'numeric', precision: 12, scale: 2 })
  price: string;

  // Changed only together with a ProductStockMovement row.
  @Column({ type: 'int', default: 0 })
  quantity: number;

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

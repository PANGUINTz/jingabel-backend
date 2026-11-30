import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { ShopBranch } from '../../shops/entities/shop-branch.entity.js';

export const PRODUCT_SLUG_LENGTH = 10;

@Entity('product_categories')
@Unique('UQ_product_categories_branch_name', ['branchId', 'name'])
@Check(
  'CHK_product_categories_slug',
  `"slug" ~ '^[A-Za-z0-9]{${PRODUCT_SLUG_LENGTH}}$'`,
)
export class ProductCategory {
  // Internal only — refer to a category from outside by `slug`.
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: PRODUCT_SLUG_LENGTH, unique: true })
  slug: string;

  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_product_categories_branch',
  })
  branch?: ShopBranch;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

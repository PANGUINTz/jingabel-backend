import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ShopBranch } from '../../shops/entities/shop-branch.entity.js';
import { ProductVariant } from './product-variant.entity.js';

// Append-only: one row per change of a variant's quantity.
@Entity('product_stock_movements')
@Index('IDX_product_stock_movements_variant_created', [
  'variantId',
  'createdAt',
])
@Index('IDX_product_stock_movements_branch', ['branchId'])
export class ProductStockMovement {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: string;

  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_product_stock_movements_branch',
  })
  branch?: ShopBranch;

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId: string;

  @ManyToOne(() => ProductVariant, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'variant_id',
    foreignKeyConstraintName: 'FK_product_stock_movements_variant',
  })
  variant?: ProductVariant;

  // No foreign key, like audit_logs: the history survives account deletion.
  @Column({ name: 'actor_user_id', type: 'uuid' })
  actorUserId: string;

  @Column({ type: 'int' })
  delta: number;

  @Column({ name: 'quantity_after', type: 'int' })
  quantityAfter: number;

  @Column({ type: 'varchar', length: 200 })
  reason: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

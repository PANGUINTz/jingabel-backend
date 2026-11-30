import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { ShopBranch } from '../../shops/entities/shop-branch.entity.js';
import { ProductVariant } from '../../products/entities/product-variant.entity.js';
import { Order } from './order.entity.js';

// Names and price are copied, so later product edits don't rewrite history.
@Entity('order_items')
@Unique('UQ_order_items_order_variant', ['orderId', 'variantId'])
@Index('IDX_order_items_variant', ['variantId'])
@Index('IDX_order_items_branch', ['branchId'])
@Check('CHK_order_items_quantity', `"quantity" > 0`)
@Check(
  'CHK_order_items_discount',
  `"discount" >= 0 AND "discount" <= "unit_price" * "quantity"`,
)
export class OrderItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_order_items_branch',
  })
  branch?: ShopBranch;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @ManyToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'order_id',
    foreignKeyConstraintName: 'FK_order_items_order',
  })
  order?: Order;

  @Column({ name: 'variant_id', type: 'uuid' })
  variantId: string;

  @ManyToOne(() => ProductVariant, { onDelete: 'NO ACTION' })
  @JoinColumn({
    name: 'variant_id',
    foreignKeyConstraintName: 'FK_order_items_variant',
  })
  variant?: ProductVariant;

  @Column({ name: 'product_name', type: 'varchar', length: 120 })
  productName: string;

  @Column({ name: 'variant_name', type: 'varchar', length: 60 })
  variantName: string;

  @Column({ type: 'varchar', length: 40 })
  sku: string;

  @Column({ name: 'unit_price', type: 'numeric', precision: 12, scale: 2 })
  unitPrice: string;

  @Column({ type: 'int' })
  quantity: number;

  // Baht off the whole line, not per piece. orders.total is already net of it.
  @Column({ type: 'numeric', precision: 14, scale: 2, default: 0 })
  discount: string;
}

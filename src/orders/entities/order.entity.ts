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
import { Customer } from '../../customers/entities/customer.entity.js';
import type { PaymentType } from '../dto/order.dto.js';

// What has been paid is never stored here: it is the sum of order_payments.
@Entity('orders')
@Unique('UQ_orders_branch_request', ['branchId', 'requestId'])
@Index('IDX_orders_customer_sold', ['customerId', 'soldAt'])
@Index('IDX_orders_branch_sold', ['branchId', 'soldAt'])
@Check('CHK_orders_slug', `"slug" ~ '^[A-Za-z0-9]{10}$'`)
@Check('CHK_orders_total', `"total" >= 0`)
@Check('CHK_orders_payment_type', `"payment_type" IN ('full', 'installment')`)
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_orders_branch',
  })
  branch?: ShopBranch;

  @Column({ type: 'varchar', length: 10, unique: true })
  slug: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @ManyToOne(() => Customer, { onDelete: 'NO ACTION' })
  @JoinColumn({
    name: 'customer_id',
    foreignKeyConstraintName: 'FK_orders_customer',
  })
  customer?: Customer;

  @Column({ name: 'payment_type', type: 'varchar', length: 12 })
  paymentType: PaymentType;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  total: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  // Chosen by the client per form: a retry returns the order it already made.
  @Column({ name: 'request_id', type: 'uuid' })
  requestId: string;

  // User ids carry no foreign key: the history survives account deletion.
  @Column({ name: 'created_by', type: 'uuid' })
  createdBy: string;

  // When the customer bought, which can be before it was recorded. Sales
  // reports go by this one.
  @Column({ name: 'sold_at', type: 'timestamptz' })
  soldAt: Date;

  // When it was recorded.
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ name: 'cancelled_by', type: 'uuid', nullable: true })
  cancelledBy: string | null;

  @Column({
    name: 'cancel_reason',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  cancelReason: string | null;
}

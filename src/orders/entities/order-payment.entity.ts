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
import { Order } from './order.entity.js';

// Money received. Never edited or deleted: a mistake is voided.
@Entity('order_payments')
@Unique('UQ_order_payments_order_request', ['orderId', 'requestId'])
@Index('IDX_order_payments_branch', ['branchId'])
@Index('IDX_order_payments_branch_received', ['branchId', 'receivedAt'])
@Check('CHK_order_payments_slug', `"slug" ~ '^[A-Za-z0-9]{10}$'`)
@Check('CHK_order_payments_amount', `"amount" > 0`)
export class OrderPayment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_order_payments_branch',
  })
  branch?: ShopBranch;

  @Column({ type: 'varchar', length: 10, unique: true })
  slug: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @ManyToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'order_id',
    foreignKeyConstraintName: 'FK_order_payments_order',
  })
  order?: Order;

  @Column({ type: 'numeric', precision: 14, scale: 2 })
  amount: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  note: string | null;

  @Column({ name: 'request_id', type: 'uuid' })
  requestId: string;

  @Column({ name: 'received_by', type: 'uuid' })
  receivedBy: string;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;

  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true })
  voidedAt: Date | null;

  @Column({ name: 'voided_by', type: 'uuid', nullable: true })
  voidedBy: string | null;

  @Column({ name: 'void_reason', type: 'varchar', length: 200, nullable: true })
  voidReason: string | null;
}

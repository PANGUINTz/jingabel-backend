import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { ShopBranch } from '../../shops/entities/shop-branch.entity.js';

export const CUSTOMER_SLUG_LENGTH = 10;

@Entity('customers')
@Unique('UQ_customers_branch_phone', ['branchId', 'phone'])
@Check(
  'CHK_customers_slug',
  `"slug" ~ '^[A-Za-z0-9]{${CUSTOMER_SLUG_LENGTH}}$'`,
)
export class Customer {
  // Internal only — refer to a customer from outside by `slug`.
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: CUSTOMER_SLUG_LENGTH, unique: true })
  slug: string;

  @Column({ name: 'branch_id', type: 'uuid' })
  branchId: string;

  @ManyToOne(() => ShopBranch, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'branch_id',
    foreignKeyConstraintName: 'FK_customers_branch',
  })
  branch?: ShopBranch;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  // Digits only, always in the 0xxxxxxxxx form, so uniqueness can't be dodged
  // by writing the same number differently.
  @Column({ type: 'varchar', length: 10 })
  phone: string;

  @Column({ type: 'varchar', length: 500 })
  address: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  note: string | null;

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

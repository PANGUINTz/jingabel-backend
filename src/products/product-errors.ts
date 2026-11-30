import { ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

// Constraint name → the 409 message users see.
const CONFLICTS: Record<string, string> = {
  UQ_product_categories_branch_name: 'มีประเภทสินค้าชื่อนี้ในสาขาแล้ว',
  UQ_product_variants_branch_sku: 'มี SKU นี้ในสาขาแล้ว',
  FK_products_category: 'ลบไม่ได้ เพราะยังมีสินค้าในประเภทนี้',
};

export function rethrowConflict(error: unknown): never {
  if (error instanceof QueryFailedError) {
    const { constraint } = error.driverError as { constraint?: string };
    const message = constraint && CONFLICTS[constraint];
    if (message) throw new ConflictException(message);
  }
  throw error;
}

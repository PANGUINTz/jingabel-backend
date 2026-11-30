import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { ShopsModule } from '../shops/shops.module.js';
import { ProductCategoriesService } from './product-categories.service.js';
import { ProductStockService } from './product-stock.service.js';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';

@Module({
  imports: [AuditModule, ShopsModule],
  controllers: [ProductsController],
  providers: [ProductCategoriesService, ProductsService, ProductStockService],
  exports: [ProductStockService],
})
export class ProductsModule {}

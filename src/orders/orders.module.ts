import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { ProductsModule } from '../products/products.module.js';
import { ShopsModule } from '../shops/shops.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersExportService } from './orders-export.service.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [AuditModule, ShopsModule, ProductsModule, CustomersModule],
  controllers: [OrdersController],
  providers: [OrdersService, OrdersExportService],
})
export class OrdersModule {}

import { Module } from '@nestjs/common';
import { ShopsModule } from '../shops/shops.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [ShopsModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}

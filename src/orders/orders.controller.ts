import {
  Body,
  Controller,
  Get,
  Header,
  Patch,
  Post,
  Param,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { ApiErrorResponse } from '../common/swagger/api-error.response.js';
import { PageQueryDto } from '../products/dto/product.dto.js';
import { BranchScopeService } from '../shops/branch-scope.service.js';
import { CurrentShop } from '../shops/decorators/current-shop.decorator.js';
import { RequireShopPermissions } from '../shops/decorators/require-shop-permissions.decorator.js';
import type { ShopAccess } from '../shops/shop-access.service.js';
import {
  CancelDto,
  CreateOrderDto,
  CreatePaymentDto,
  BranchOrdersPageResponse,
  OrderFiltersDto,
  OrderResponse,
  OrdersPageResponse,
  OrdersQueryDto,
  SellableVariantsPageResponse,
  SellableVariantsQueryDto,
} from './dto/order.dto.js';
import { OrdersExportService } from './orders-export.service.js';
import { OrdersService } from './orders.service.js';

const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@ApiTags('orders')
@ApiCookieAuth()
@Controller('shops/:shopSlug/branches/:branchSlug')
export class OrdersController {
  constructor(
    private readonly branches: BranchScopeService,
    private readonly service: OrdersService,
    private readonly exporter: OrdersExportService,
  ) {}

  @ApiOperation({ summary: 'ออเดอร์ของสาขา (ใหม่สุดก่อน)' })
  @ApiOkResponse({ type: BranchOrdersPageResponse })
  @RequireShopPermissions('orders.view')
  @Get('orders')
  async search(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Query() query: OrdersQueryDto,
  ): Promise<BranchOrdersPageResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.search(scope, query);
  }

  // Must stay above orders/:orderSlug, which would match it too.
  @ApiOperation({
    summary: 'ส่งออกออเดอร์เป็น Excel',
    description: 'ตัวกรองเดียวกับรายการออเดอร์ — มีข้อมูลส่วนตัวของลูกค้า',
  })
  @ApiProduces(XLSX_TYPE)
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @RequireShopPermissions('reports.export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get('orders/export')
  async export(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Query() filters: OrderFiltersDto,
  ): Promise<StreamableFile> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return new StreamableFile(await this.exporter.excel(scope, filters), {
      type: XLSX_TYPE,
      disposition: 'attachment; filename="orders.xlsx"',
    });
  }

  @ApiOperation({ summary: 'ตัวเลือกสินค้าที่ขายได้ (ใช้งานอยู่และมีของ)' })
  @ApiOkResponse({ type: SellableVariantsPageResponse })
  @RequireShopPermissions('products.view')
  @Get('sellable-variants')
  async sellable(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Query() query: SellableVariantsQueryDto,
  ): Promise<SellableVariantsPageResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.sellable(scope, query);
  }

  @ApiOperation({ summary: 'ประวัติการซื้อของลูกค้า (ใหม่สุดก่อน)' })
  @ApiOkResponse({ type: OrdersPageResponse })
  @RequireShopPermissions('orders.view')
  @Get('customers/:customerSlug/orders')
  async list(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('customerSlug') customerSlug: string,
    @Query() query: PageQueryDto,
  ): Promise<OrdersPageResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.list(scope, customerSlug, query);
  }

  @ApiOperation({ summary: 'บันทึกการซื้อและตัดสต็อกทันที' })
  @ApiCreatedResponse({ type: OrderResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('orders.manage')
  @Post('customers/:customerSlug/orders')
  async create(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('customerSlug') customerSlug: string,
    @Body() dto: CreateOrderDto,
  ): Promise<OrderResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.create(scope, customerSlug, dto);
  }

  @ApiOperation({ summary: 'รายละเอียดการซื้อ' })
  @ApiOkResponse({ type: OrderResponse })
  @RequireShopPermissions('orders.view')
  @Get('orders/:orderSlug')
  async get(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('orderSlug') orderSlug: string,
  ): Promise<OrderResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.get(scope, orderSlug);
  }

  @ApiOperation({ summary: 'ยกเลิกการซื้อและคืนสต็อก' })
  @ApiOkResponse({ type: OrderResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('orders.cancel')
  @Patch('orders/:orderSlug/cancel')
  async cancel(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('orderSlug') orderSlug: string,
    @Body() dto: CancelDto,
  ): Promise<OrderResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.cancel(scope, orderSlug, dto.reason);
  }

  @ApiOperation({ summary: 'บันทึกการรับเงิน' })
  @ApiCreatedResponse({ type: OrderResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('orders.manage')
  @Post('orders/:orderSlug/payments')
  async addPayment(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('orderSlug') orderSlug: string,
    @Body() dto: CreatePaymentDto,
  ): Promise<OrderResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.addPayment(scope, orderSlug, dto);
  }

  @ApiOperation({ summary: 'ยกเลิกรายการรับเงิน' })
  @ApiOkResponse({ type: OrderResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('orders.cancel')
  @Patch('orders/:orderSlug/payments/:paymentSlug/void')
  async voidPayment(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('orderSlug') orderSlug: string,
    @Param('paymentSlug') paymentSlug: string,
    @Body() dto: CancelDto,
  ): Promise<OrderResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.voidPayment(scope, orderSlug, paymentSlug, dto.reason);
  }
}

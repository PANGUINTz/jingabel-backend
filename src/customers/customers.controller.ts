import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Param,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { ApiErrorResponse } from '../common/swagger/api-error.response.js';
import { BranchScopeService } from '../shops/branch-scope.service.js';
import { CurrentShop } from '../shops/decorators/current-shop.decorator.js';
import { RequireShopPermissions } from '../shops/decorators/require-shop-permissions.decorator.js';
import type { ShopAccess } from '../shops/shop-access.service.js';
import {
  ArchiveCustomerDto,
  CustomerDto,
  CustomerResponse,
  CustomersPageResponse,
  CustomersQueryDto,
} from './dto/customer.dto.js';
import { CustomersService } from './customers.service.js';

@ApiTags('customers')
@ApiCookieAuth()
@Controller('shops/:shopSlug/branches/:branchSlug')
export class CustomersController {
  constructor(
    private readonly branches: BranchScopeService,
    private readonly service: CustomersService,
  ) {}

  @ApiOperation({ summary: 'ลูกค้าของสาขา พร้อมยอดซื้อและยอดค้าง' })
  @ApiOkResponse({ type: CustomersPageResponse })
  @RequireShopPermissions('customers.view')
  @Get('customers')
  async list(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Query() query: CustomersQueryDto,
  ): Promise<CustomersPageResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.list(scope, query);
  }

  @ApiOperation({ summary: 'เพิ่มลูกค้า' })
  @ApiCreatedResponse({ type: CustomerResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('customers.manage')
  @Post('customers')
  async create(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Body() dto: CustomerDto,
  ): Promise<CustomerResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.create(scope, dto);
  }

  @ApiOperation({ summary: 'ข้อมูลลูกค้า' })
  @ApiOkResponse({ type: CustomerResponse })
  @RequireShopPermissions('customers.view')
  @Get('customers/:customerSlug')
  async get(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('customerSlug') customerSlug: string,
  ): Promise<CustomerResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.get(scope, customerSlug);
  }

  @ApiOperation({ summary: 'แก้ไขข้อมูลลูกค้า' })
  @ApiOkResponse({ type: CustomerResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('customers.manage')
  @Patch('customers/:customerSlug')
  async update(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('customerSlug') customerSlug: string,
    @Body() dto: CustomerDto,
  ): Promise<CustomerResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.update(scope, customerSlug, dto);
  }

  @ApiOperation({ summary: 'เก็บถาวร / กู้คืนลูกค้า' })
  @ApiOkResponse({ type: CustomerResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('customers.manage')
  @Patch('customers/:customerSlug/archived')
  async archive(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('customerSlug') customerSlug: string,
    @Body() dto: ArchiveCustomerDto,
  ): Promise<CustomerResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.setArchived(scope, customerSlug, dto.archived);
  }
}

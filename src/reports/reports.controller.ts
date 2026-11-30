import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { BranchScopeService } from '../shops/branch-scope.service.js';
import { CurrentShop } from '../shops/decorators/current-shop.decorator.js';
import { RequireShopPermissions } from '../shops/decorators/require-shop-permissions.decorator.js';
import type { ShopAccess } from '../shops/shop-access.service.js';
import { SalesQueryDto, SalesReportResponse } from './dto/report.dto.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@ApiCookieAuth()
@Controller('shops/:shopSlug/branches/:branchSlug/reports')
export class ReportsController {
  constructor(
    private readonly branches: BranchScopeService,
    private readonly service: ReportsService,
  ) {}

  @ApiOperation({
    summary: 'ยอดขายรายวัน / สัปดาห์ / เดือน / ปี ของสาขา (เวลาไทย)',
  })
  @ApiOkResponse({ type: SalesReportResponse })
  @RequireShopPermissions('reports.branch')
  @Get('sales')
  async sales(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Query() query: SalesQueryDto,
  ): Promise<SalesReportResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.service.sales(scope, query.period);
  }
}

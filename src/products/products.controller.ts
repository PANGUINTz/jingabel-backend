import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { ApiErrorResponse } from '../common/swagger/api-error.response.js';
import { CurrentShop } from '../shops/decorators/current-shop.decorator.js';
import { RequireShopPermissions } from '../shops/decorators/require-shop-permissions.decorator.js';
import type { ShopAccess } from '../shops/shop-access.service.js';
import {
  ArchiveDto,
  CreateProductDto,
  CreateVariantDto,
  PageQueryDto,
  ProductCategoryDto,
  ProductCategoryResponse,
  ProductDetailResponse,
  ProductsPageResponse,
  ProductsQueryDto,
  StockMovementDto,
  StockMovementsPageResponse,
  UpdateProductDto,
  UpdateVariantDto,
} from './dto/product.dto.js';
import { BranchScopeService } from '../shops/branch-scope.service.js';
import { ProductCategoriesService } from './product-categories.service.js';
import { ProductStockService } from './product-stock.service.js';
import { ProductsService } from './products.service.js';

@ApiTags('products')
@ApiCookieAuth()
@Controller('shops/:shopSlug/branches/:branchSlug')
export class ProductsController {
  constructor(
    private readonly branches: BranchScopeService,
    private readonly categories: ProductCategoriesService,
    private readonly products: ProductsService,
    private readonly stock: ProductStockService,
  ) {}

  @ApiOperation({ summary: 'ประเภทสินค้าของสาขา พร้อมจำนวนสินค้าและชิ้น' })
  @ApiOkResponse({ type: ProductCategoryResponse, isArray: true })
  @RequireShopPermissions('products.view')
  @Get('product-categories')
  async listCategories(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
  ): Promise<ProductCategoryResponse[]> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.categories.list(scope);
  }

  @ApiOperation({ summary: 'สร้างประเภทสินค้า' })
  @ApiCreatedResponse({ type: ProductCategoryResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Post('product-categories')
  async createCategory(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Body() dto: ProductCategoryDto,
  ): Promise<ProductCategoryResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.categories.create(scope, dto.name);
  }

  @ApiOperation({ summary: 'แก้ไขชื่อประเภทสินค้า' })
  @ApiOkResponse({ type: ProductCategoryResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Patch('product-categories/:categorySlug')
  async renameCategory(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('categorySlug') categorySlug: string,
    @Body() dto: ProductCategoryDto,
  ): Promise<ProductCategoryResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.categories.rename(scope, categorySlug, dto.name);
  }

  @ApiOperation({ summary: 'ลบประเภทสินค้าที่ไม่มีสินค้าใช้อยู่' })
  @ApiNoContentResponse()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Delete('product-categories/:categorySlug')
  async removeCategory(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('categorySlug') categorySlug: string,
  ): Promise<void> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.categories.remove(scope, categorySlug);
  }

  @ApiOperation({ summary: 'สินค้าของสาขา พร้อมจำนวนคงเหลือรวม' })
  @ApiOkResponse({ type: ProductsPageResponse })
  @RequireShopPermissions('products.view')
  @Get('products')
  async listProducts(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Query() query: ProductsQueryDto,
  ): Promise<ProductsPageResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.list(scope, query);
  }

  @ApiOperation({ summary: 'สร้างสินค้าพร้อมตัวเลือก' })
  @ApiCreatedResponse({ type: ProductDetailResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Post('products')
  async createProduct(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Body() dto: CreateProductDto,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.create(scope, dto);
  }

  @ApiOperation({ summary: 'รายละเอียดสินค้าและตัวเลือกทั้งหมด' })
  @ApiOkResponse({ type: ProductDetailResponse })
  @RequireShopPermissions('products.view')
  @Get('products/:productSlug')
  async getProduct(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.get(scope, productSlug);
  }

  @ApiOperation({ summary: 'แก้ไขข้อมูลสินค้า' })
  @ApiOkResponse({ type: ProductDetailResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Patch('products/:productSlug')
  async updateProduct(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
    @Body() dto: UpdateProductDto,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.update(scope, productSlug, dto);
  }

  @ApiOperation({ summary: 'เก็บถาวร / กู้คืนสินค้า' })
  @ApiOkResponse({ type: ProductDetailResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Patch('products/:productSlug/archived')
  async archiveProduct(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
    @Body() dto: ArchiveDto,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.setArchived(scope, productSlug, dto.archived);
  }

  @ApiOperation({ summary: 'เพิ่มตัวเลือกสินค้า' })
  @ApiCreatedResponse({ type: ProductDetailResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Post('products/:productSlug/variants')
  async addVariant(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
    @Body() dto: CreateVariantDto,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.addVariant(scope, productSlug, dto);
  }

  @ApiOperation({ summary: 'แก้ไขตัวเลือกสินค้า (ไม่รวมจำนวน)' })
  @ApiOkResponse({ type: ProductDetailResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Patch('products/:productSlug/variants/:variantSlug')
  async updateVariant(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
    @Param('variantSlug') variantSlug: string,
    @Body() dto: UpdateVariantDto,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.updateVariant(scope, productSlug, variantSlug, dto);
  }

  @ApiOperation({ summary: 'เก็บถาวร / กู้คืนตัวเลือกสินค้า' })
  @ApiOkResponse({ type: ProductDetailResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Patch('products/:productSlug/variants/:variantSlug/archived')
  async archiveVariant(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
    @Param('variantSlug') variantSlug: string,
    @Body() dto: ArchiveDto,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.products.setVariantArchived(
      scope,
      productSlug,
      variantSlug,
      dto.archived,
    );
  }

  @ApiOperation({ summary: 'ประวัติจำนวนของตัวเลือก (ใหม่สุดก่อน)' })
  @ApiOkResponse({ type: StockMovementsPageResponse })
  @RequireShopPermissions('products.view')
  @Get('products/:productSlug/variants/:variantSlug/stock-movements')
  async listMovements(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
    @Param('variantSlug') variantSlug: string,
    @Query() query: PageQueryDto,
  ): Promise<StockMovementsPageResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    return this.stock.list(scope, productSlug, variantSlug, query);
  }

  @ApiOperation({ summary: 'รับเข้า / ตัดออก' })
  @ApiCreatedResponse({ type: ProductDetailResponse })
  @ApiConflictResponse({ type: ApiErrorResponse })
  @RequireShopPermissions('products.manage')
  @Post('products/:productSlug/variants/:variantSlug/stock-movements')
  async moveStock(
    @CurrentShop() access: ShopAccess,
    @CurrentUser() user: AuthUser,
    @Param('branchSlug') branchSlug: string,
    @Param('productSlug') productSlug: string,
    @Param('variantSlug') variantSlug: string,
    @Body() dto: StockMovementDto,
  ): Promise<ProductDetailResponse> {
    const scope = await this.branches.resolve(access, user.id, branchSlug);
    await this.stock.move(scope, productSlug, variantSlug, dto);
    return this.products.get(scope, productSlug);
  }
}

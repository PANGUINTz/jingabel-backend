import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotEquals,
  ValidateNested,
} from 'class-validator';

export const MAX_QUANTITY = 1_000_000;
export const MAX_VARIANTS = 50;
// A product with 1..LOW_STOCK_MAX pieces left counts as running low.
export const LOW_STOCK_MAX = 5;
export const STOCK_LEVELS = ['in', 'low', 'out'] as const;
export type StockLevel = (typeof STOCK_LEVELS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const trimUpper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

// --- Requests ----------------------------------------------------------------

export class ProductCategoryDto {
  @ApiProperty({ example: 'เสื้อผ้า', minLength: 1, maxLength: 60 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

export class UpdateProductDto {
  @ApiProperty({ example: 'เสื้อยืด', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: 'Cq7kP2qL0a' })
  @IsString()
  @MinLength(1)
  @MaxLength(10)
  categorySlug: string;

  @ApiPropertyOptional({ maxLength: 1000, description: 'ไม่ส่ง = ล้างค่า' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;
}

export class UpdateVariantDto {
  @ApiProperty({ example: 'ขาว / M', maxLength: 60 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;

  @ApiPropertyOptional({
    example: 'SKU-001',
    maxLength: 40,
    description:
      'ไม่ซ้ำในสาขา — ไม่ส่งหรือว่าง: สร้างให้ (หรือคงค่าเดิมเมื่อแก้ไข)',
  })
  @IsOptional()
  @Transform(trimUpper)
  @IsString()
  @MaxLength(40)
  @Matches(/^[A-Z0-9._/-]*$/)
  sku?: string;

  @ApiProperty({ example: '199.00', description: 'ทศนิยมไม่เกิน 2 ตำแหน่ง' })
  @IsString()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  price: string;
}

export class CreateVariantDto extends UpdateVariantDto {
  @ApiProperty({ example: 10, minimum: 0, maximum: MAX_QUANTITY })
  @IsInt()
  @Min(0)
  @Max(MAX_QUANTITY)
  quantity: number;
}

export class CreateProductDto extends UpdateProductDto {
  @ApiProperty({ type: CreateVariantDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_VARIANTS)
  @ValidateNested({ each: true })
  @Type(() => CreateVariantDto)
  variants: CreateVariantDto[];
}

export class ArchiveDto {
  @ApiProperty({ description: 'true = เก็บถาวร, false = กู้คืน' })
  @IsBoolean()
  archived: boolean;
}

export class StockMovementDto {
  @ApiProperty({ example: -2, description: 'บวก = รับเข้า, ลบ = ตัดออก' })
  @IsInt()
  @NotEquals(0)
  @Min(-MAX_QUANTITY)
  @Max(MAX_QUANTITY)
  delta: number;

  @ApiProperty({ example: 'ของชำรุด', maxLength: 200 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason: string;
}

export class PageQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page: number = 1;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 10;
}

export class ProductsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'ค้นหาจากชื่อสินค้าหรือ SKU' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'slug ของประเภทสินค้า' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  category?: string;

  @ApiPropertyOptional({
    enum: STOCK_LEVELS,
    description: `in = มากกว่า ${LOW_STOCK_MAX}, low = 1–${LOW_STOCK_MAX}, out = 0`,
  })
  @IsOptional()
  @IsIn(STOCK_LEVELS)
  stock?: StockLevel;

  // A string enum, not a boolean: "false" in a query string is truthy.
  @ApiPropertyOptional({ enum: ['true', 'false'], default: 'false' })
  @IsOptional()
  @IsIn(['true', 'false'])
  archived?: 'true' | 'false';
}

// --- Responses ---------------------------------------------------------------

export class ProductCategoryResponse {
  @ApiProperty() slug: string;
  @ApiProperty() name: string;
  @ApiProperty({ description: 'ไม่รวมสินค้าที่เก็บถาวร' })
  productCount: number;
  @ApiProperty() archivedCount: number;
  @ApiProperty({ description: 'จำนวนชิ้นรวม ไม่รวมที่เก็บถาวร' })
  quantity: number;
  @ApiProperty() createdAt: Date;
}

export class ProductCategorySummary {
  @ApiProperty() slug: string;
  @ApiProperty() name: string;
}

export class ProductResponse {
  @ApiProperty() slug: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ type: ProductCategorySummary })
  category: ProductCategorySummary;
  @ApiProperty() variantCount: number;
  @ApiProperty({ description: 'จำนวนชิ้นรวมของตัวเลือกที่ใช้งานอยู่' })
  quantity: number;
  @ApiProperty({ enum: STOCK_LEVELS }) stock: StockLevel;
  @ApiProperty({ example: '199.00' }) minPrice: string;
  @ApiProperty({ example: '249.00' }) maxPrice: string;
  @ApiProperty() archived: boolean;
  @ApiProperty() createdAt: Date;
}

export class ProductVariantResponse {
  @ApiProperty() slug: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty({ example: '199.00' }) price: string;
  @ApiProperty() quantity: number;
  @ApiProperty() archived: boolean;
}

export class ProductDetailResponse extends ProductResponse {
  @ApiProperty({ type: ProductVariantResponse, isArray: true })
  variants: ProductVariantResponse[];
}

export class ProductPageMeta {
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
}

export class ProductSummary {
  @ApiProperty() products: number;
  @ApiProperty({ description: 'จำนวนชิ้นรวมทั้งสาขา' }) quantity: number;
  @ApiProperty() low: number;
  @ApiProperty() out: number;
}

export class ProductsPageResponse {
  @ApiProperty({ type: ProductResponse, isArray: true })
  data: ProductResponse[];
  @ApiProperty({ type: ProductPageMeta }) meta: ProductPageMeta;
  @ApiProperty({
    type: ProductSummary,
    description: 'ทั้งสาขา ไม่ขึ้นกับตัวกรอง ไม่รวมที่เก็บถาวร',
  })
  summary: ProductSummary;
}

export class StockMovementResponse {
  @ApiProperty() id: string;
  @ApiProperty() delta: number;
  @ApiProperty() quantityAfter: number;
  @ApiProperty() reason: string;
  @ApiProperty({ type: String, nullable: true }) actorName: string | null;
  @ApiProperty() createdAt: Date;
}

export class StockMovementsPageResponse {
  @ApiProperty({ type: StockMovementResponse, isArray: true })
  data: StockMovementResponse[];
  @ApiProperty({ type: ProductPageMeta }) meta: ProductPageMeta;
}

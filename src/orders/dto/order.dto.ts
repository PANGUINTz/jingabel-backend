import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validators/is-calendar-date.decorator.js';
import { MONEY_PATTERN } from '../../common/utils/money.js';
import {
  MAX_QUANTITY,
  PageQueryDto,
  ProductPageMeta,
} from '../../products/dto/product.dto.js';

export const PAYMENT_TYPES = ['full', 'installment'] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];
export const ORDER_STATUSES = ['paid', 'unpaid', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const MAX_ORDER_ITEMS = 100;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class OrderItemDto {
  @ApiProperty({ example: 'Vq7kP2qL0a' })
  @IsString()
  @MinLength(1)
  @MaxLength(10)
  variantSlug: string;

  @ApiProperty({ example: 2, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity: number;

  @ApiPropertyOptional({
    example: '500.00',
    description:
      'ส่วนลดเป็นบาทของทั้งรายการ (ไม่ใช่ต่อชิ้น) ไม่เกินราคารวมของรายการ',
  })
  @IsOptional()
  @IsString()
  @Matches(MONEY_PATTERN)
  discount?: string;
}

export class CreateOrderDto {
  @ApiProperty({
    format: 'uuid',
    description: 'สร้างโดย client ต่อ 1 ฟอร์ม — ส่งซ้ำจะได้รายการเดิม',
  })
  @IsUUID()
  requestId: string;

  @ApiProperty({ type: OrderItemDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_ITEMS)
  @ArrayUnique((item: OrderItemDto | null) => item?.variantSlug)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];

  @ApiProperty({ enum: PAYMENT_TYPES })
  @IsIn(PAYMENT_TYPES)
  paymentType: PaymentType;

  @ApiProperty({
    example: '12000.00',
    description:
      'ยอดสุทธิหลังหักส่วนลดที่ผู้ใช้เห็น — ไม่ตรงกับราคาปัจจุบันจะได้ 409',
  })
  @IsString()
  @Matches(MONEY_PATTERN)
  expectedTotal: string;

  @ApiPropertyOptional({
    example: '4000.00',
    description:
      'เงินที่รับตอนซื้อ: แบบเต็มจำนวนต้องเท่ายอดรวมหรือ 0, แบบผ่อนเป็นเงินดาวน์',
  })
  @IsOptional()
  @IsString()
  @Matches(MONEY_PATTERN)
  initialPayment?: string;

  @ApiPropertyOptional({
    example: '2026-11-30',
    description:
      'วันที่ซื้อ (เวลาไทย) ไม่ส่ง = วันนี้ ย้อนหลังได้ไม่เกิน 30 วัน',
  })
  @IsOptional()
  @IsCalendarDate()
  soldOn?: string;

  @ApiPropertyOptional({
    example: '2026-11-30',
    description:
      'วันที่รับเงินตอนซื้อ ไม่ส่ง = วันที่ซื้อ ต้องไม่ก่อนวันที่ซื้อ',
  })
  @IsOptional()
  @IsCalendarDate()
  paidOn?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CreatePaymentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  requestId: string;

  @ApiProperty({ example: '3000.00' })
  @IsString()
  @Matches(MONEY_PATTERN)
  amount: string;

  @ApiPropertyOptional({
    example: '2026-11-30',
    description:
      'วันที่รับเงิน (เวลาไทย) ไม่ส่ง = วันนี้ ย้อนหลังได้ไม่เกิน 30 วันและไม่ก่อนวันที่ซื้อ',
  })
  @IsOptional()
  @IsCalendarDate()
  paidOn?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class CancelDto {
  @ApiProperty({ example: 'บันทึกผิดรายการ', maxLength: 200 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason: string;
}

export class SellableVariantsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'ชื่อสินค้า ชื่อตัวเลือก หรือ SKU' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class OrderFiltersDto {
  @ApiPropertyOptional({ description: 'เลขบิล ชื่อ หรือเบอร์โทรลูกค้า' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ORDER_STATUSES })
  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: OrderStatus;

  @ApiPropertyOptional({ enum: PAYMENT_TYPES })
  @IsOptional()
  @IsIn(PAYMENT_TYPES)
  paymentType?: PaymentType;

  @ApiPropertyOptional({ example: '2026-11-01', description: 'เวลาไทย' })
  @IsOptional()
  @IsCalendarDate()
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'รวมวันนี้ด้วย' })
  @IsOptional()
  @IsCalendarDate()
  to?: string;
}

export class OrdersQueryDto extends IntersectionType(
  PageQueryDto,
  OrderFiltersDto,
) {
  @ApiPropertyOptional({ enum: ['newest', 'oldest'], default: 'newest' })
  @IsOptional()
  @IsIn(['newest', 'oldest'])
  sort?: 'newest' | 'oldest';
}

// --- Responses ---------------------------------------------------------------

export class OrderItemResponse {
  @ApiProperty() productName: string;
  @ApiProperty() variantName: string;
  @ApiProperty() sku: string;
  @ApiProperty({ example: '199.00' }) unitPrice: string;
  @ApiProperty() quantity: number;
  @ApiProperty({ example: '500.00' }) discount: string;
  @ApiProperty({ example: '398.00', description: 'หลังหักส่วนลด' })
  amount: string;
}

export class OrderPaymentResponse {
  @ApiProperty() slug: string;
  @ApiProperty() amount: string;
  @ApiProperty({ type: String, nullable: true }) note: string | null;
  @ApiProperty({ type: String, nullable: true }) receivedByName: string | null;
  @ApiProperty() receivedAt: Date;
  @ApiProperty() voided: boolean;
  @ApiProperty({ type: String, nullable: true }) voidReason: string | null;
}

export class OrderCustomer {
  @ApiProperty() slug: string;
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
}

export class OrderResponse {
  @ApiProperty() slug: string;
  @ApiProperty({ type: OrderCustomer }) customer: OrderCustomer;
  @ApiProperty({ enum: PAYMENT_TYPES }) paymentType: PaymentType;
  @ApiProperty({ enum: ORDER_STATUSES }) status: OrderStatus;
  @ApiProperty({ description: 'ก่อนหักส่วนลด' }) subtotal: string;
  @ApiProperty({ description: 'ส่วนลดรวมทุกรายการ' }) discount: string;
  @ApiProperty({ description: 'ยอดสุทธิ' }) total: string;
  @ApiProperty({ description: 'ไม่รวมรายการรับเงินที่ยกเลิก' }) paid: string;
  @ApiProperty({ description: '0 เมื่อยกเลิกการซื้อ' }) outstanding: string;
  @ApiProperty({ type: String, nullable: true }) note: string | null;
  @ApiProperty({ type: String, nullable: true }) createdByName: string | null;
  @ApiProperty({ description: 'วันที่ซื้อ' }) soldAt: Date;
  @ApiProperty({ description: 'เวลาที่บันทึกจริง' }) createdAt: Date;
  @ApiProperty({ type: String, nullable: true }) cancelReason: string | null;
  @ApiProperty({ type: Date, nullable: true }) cancelledAt: Date | null;
  @ApiProperty({ type: OrderItemResponse, isArray: true })
  items: OrderItemResponse[];
  @ApiProperty({ type: OrderPaymentResponse, isArray: true })
  payments: OrderPaymentResponse[];
}

export class OrdersPageResponse {
  @ApiProperty({ type: OrderResponse, isArray: true }) data: OrderResponse[];
  @ApiProperty({ type: ProductPageMeta }) meta: ProductPageMeta;
}

export class OrdersSummary {
  @ApiProperty() orders: number;
  @ApiProperty() total: string;
  @ApiProperty() paid: string;
  @ApiProperty() outstanding: string;
}

export class BranchOrdersPageResponse extends OrdersPageResponse {
  @ApiProperty({
    type: OrdersSummary,
    description: 'ตามตัวกรอง ไม่รวมบิลที่ยกเลิก',
  })
  summary: OrdersSummary;
}

export class SellableVariantResponse {
  @ApiProperty() slug: string;
  @ApiProperty() productName: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() price: string;
  @ApiProperty() quantity: number;
}

export class SellableVariantsPageResponse {
  @ApiProperty({ type: SellableVariantResponse, isArray: true })
  data: SellableVariantResponse[];
  @ApiProperty({ type: ProductPageMeta }) meta: ProductPageMeta;
}

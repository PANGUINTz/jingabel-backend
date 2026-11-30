import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  PageQueryDto,
  ProductPageMeta,
} from '../../products/dto/product.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// "+66 81-234 5678" and "081 234 5678" are the same phone.
export function normalizePhone(value: string): string {
  return value.replace(/[\s().-]/g, '').replace(/^\+66/, '0');
}

export class CustomerDto {
  @ApiProperty({ example: 'สมชาย ใจดี', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: '081-234-5678', description: 'ไม่ซ้ำในสาขา' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizePhone(value) : value,
  )
  @IsString()
  @Matches(/^0\d{8,9}$/)
  phone: string;

  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  address: string;

  @ApiPropertyOptional({ maxLength: 1000, description: 'รายละเอียดเพิ่มเติม' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ArchiveCustomerDto {
  @ApiProperty()
  @IsBoolean()
  archived: boolean;
}

export const CUSTOMER_PAYMENT_FILTERS = ['paid', 'outstanding'] as const;

export class CustomersQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'ค้นหาจากชื่อหรือเบอร์โทร' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: CUSTOMER_PAYMENT_FILTERS,
    description: 'paid = เคยซื้อและไม่มียอดค้าง, outstanding = มียอดค้าง',
  })
  @IsOptional()
  @IsIn(CUSTOMER_PAYMENT_FILTERS)
  payment?: (typeof CUSTOMER_PAYMENT_FILTERS)[number];

  @ApiPropertyOptional({ enum: ['true', 'false'], default: 'false' })
  @IsOptional()
  @IsIn(['true', 'false'])
  archived?: 'true' | 'false';
}

export class CustomerResponse {
  @ApiProperty() slug: string;
  @ApiProperty() name: string;
  @ApiProperty({ example: '0812345678' }) phone: string;
  @ApiProperty() address: string;
  @ApiProperty({ type: String, nullable: true }) note: string | null;
  @ApiProperty({ description: 'ไม่รวมรายการที่ยกเลิก' }) orderCount: number;
  @ApiProperty({ example: '12000.00' }) total: string;
  @ApiProperty({ example: '5000.00' }) outstanding: string;
  @ApiProperty() archived: boolean;
  @ApiProperty() createdAt: Date;
}

export class CustomerSummary {
  @ApiProperty() customers: number;
  @ApiProperty() total: string;
  @ApiProperty() outstanding: string;
  @ApiProperty({ description: 'จำนวนลูกค้าที่มียอดค้าง' }) debtors: number;
}

export class CustomersPageResponse {
  @ApiProperty({ type: CustomerResponse, isArray: true })
  data: CustomerResponse[];
  @ApiProperty({ type: ProductPageMeta }) meta: ProductPageMeta;
  @ApiProperty({
    type: CustomerSummary,
    description: 'ทั้งสาขา รวมยอดของลูกค้าที่เก็บถาวร',
  })
  summary: CustomerSummary;
}

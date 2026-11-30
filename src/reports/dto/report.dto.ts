import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export const SALES_PERIODS = ['day', 'week', 'month', 'year'] as const;
export type SalesPeriod = (typeof SALES_PERIODS)[number];

export class SalesQueryDto {
  @ApiPropertyOptional({
    enum: SALES_PERIODS,
    default: 'day',
    description: 'กราฟ: 30 วัน / 12 สัปดาห์ / 12 เดือน / 5 ปีล่าสุด',
  })
  @IsOptional()
  @IsIn(SALES_PERIODS)
  period: SalesPeriod = 'day';
}

export class SalesFigures {
  @ApiProperty({ example: '12000.00', description: 'ยอดสุทธิตามวันที่ขาย' })
  sales: string;
  @ApiProperty() orders: number;
  @ApiProperty({ example: '4000.00', description: 'เงินที่รับตามวันที่รับ' })
  received: string;
}

export class SalesTotal extends SalesFigures {
  @ApiProperty({ enum: SALES_PERIODS }) period: SalesPeriod;
  @ApiProperty({
    description: 'ยอดขายของช่วงก่อนหน้า นับถึงเวลาเดียวกันของช่วง',
  })
  previousSales: string;
}

export class SalesBucket extends SalesFigures {
  @ApiProperty({ example: '2026-11-30', description: 'วันแรกของช่วง' })
  start: string;
}

export class SalesReportResponse {
  @ApiProperty({ example: '2026-11-30', description: 'วันนี้ตามเวลาไทย' })
  today: string;
  @ApiProperty({ type: SalesTotal, isArray: true }) totals: SalesTotal[];
  @ApiProperty({ type: SalesBucket, isArray: true }) series: SalesBucket[];
}

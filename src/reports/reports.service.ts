import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SHOP_TIME_ZONE } from '../common/utils/shop-time.js';
import type { BranchScope } from '../shops/branch-scope.service.js';
import {
  SALES_PERIODS,
  type SalesBucket,
  type SalesPeriod,
  type SalesReportResponse,
  type SalesTotal,
} from './dto/report.dto.js';

const BUCKETS: Record<SalesPeriod, number> = {
  day: 30,
  week: 12,
  month: 12,
  year: 5,
};

// Sales count on the day of sale and money on the day it was received; neither
// counts anything from a cancelled order. date_trunc weeks start on Monday.
const TZ = `'${SHOP_TIME_ZONE}'`;

@Injectable()
export class ReportsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async sales(
    { branchId }: BranchScope,
    period: SalesPeriod,
    now = new Date(),
  ): Promise<SalesReportResponse> {
    const [totals, series, [{ today }]] = await Promise.all([
      this.dataSource.query<SalesTotal[]>(
        `WITH ranges AS (
           SELECT u.period, u.position,
                  date_trunc(u.period, c.t) AT TIME ZONE ${TZ} AS lower,
                  (date_trunc(u.period, c.t) - ('1 ' || u.period)::interval) AT TIME ZONE ${TZ} AS previous_lower,
                  (c.t - ('1 ' || u.period)::interval) AT TIME ZONE ${TZ} AS previous_upper
           FROM (SELECT $2::timestamptz AT TIME ZONE ${TZ} AS t) c
           CROSS JOIN unnest($3::text[]) WITH ORDINALITY AS u(period, position)
         )
         SELECT r.period, s.sales, s.orders, m.received, b.sales AS "previousSales"
         FROM ranges r
         CROSS JOIN LATERAL (
           SELECT COALESCE(SUM(total), 0)::numeric(20,2) AS sales, COUNT(*)::int AS orders
           FROM orders
           WHERE branch_id = $1 AND cancelled_at IS NULL
             AND sold_at >= r.lower AND sold_at <= $2
         ) s
         CROSS JOIN LATERAL (
           SELECT COALESCE(SUM(total), 0)::numeric(20,2) AS sales
           FROM orders
           WHERE branch_id = $1 AND cancelled_at IS NULL
             AND sold_at >= r.previous_lower AND sold_at <= r.previous_upper
         ) b
         CROSS JOIN LATERAL (
           SELECT COALESCE(SUM(p.amount), 0)::numeric(20,2) AS received
           FROM order_payments p JOIN orders o ON o.id = p.order_id
           WHERE p.branch_id = $1 AND p.voided_at IS NULL AND o.cancelled_at IS NULL
             AND p.received_at >= r.lower AND p.received_at <= $2
         ) m
         ORDER BY r.position`,
        [branchId, now, SALES_PERIODS],
      ),
      this.dataSource.query<SalesBucket[]>(
        `WITH clock AS (
           SELECT date_trunc($3::text, $2::timestamptz AT TIME ZONE ${TZ}) AS last,
                  ('1 ' || $3::text)::interval AS step
         ), buckets AS (
           SELECT generate_series(last - step * ($4::int - 1), last, step) AS start
           FROM clock
         ), bounds AS (
           SELECT MIN(start) AT TIME ZONE ${TZ} AS lower FROM buckets
         ), sold AS (
           SELECT date_trunc($3::text, sold_at AT TIME ZONE ${TZ}) AS start,
                  SUM(total) AS sales, COUNT(*)::int AS orders
           FROM orders
           WHERE branch_id = $1 AND cancelled_at IS NULL
             AND sold_at >= (SELECT lower FROM bounds) AND sold_at <= $2
           GROUP BY 1
         ), paid AS (
           SELECT date_trunc($3::text, p.received_at AT TIME ZONE ${TZ}) AS start,
                  SUM(p.amount) AS received
           FROM order_payments p JOIN orders o ON o.id = p.order_id
           WHERE p.branch_id = $1 AND p.voided_at IS NULL AND o.cancelled_at IS NULL
             AND p.received_at >= (SELECT lower FROM bounds) AND p.received_at <= $2
           GROUP BY 1
         )
         SELECT to_char(b.start, 'YYYY-MM-DD') AS start,
                COALESCE(sold.sales, 0)::numeric(20,2) AS sales,
                COALESCE(sold.orders, 0) AS orders,
                COALESCE(paid.received, 0)::numeric(20,2) AS received
         FROM buckets b
         LEFT JOIN sold ON sold.start = b.start
         LEFT JOIN paid ON paid.start = b.start
         ORDER BY b.start`,
        [branchId, now, period, BUCKETS[period]],
      ),
      this.dataSource.query<{ today: string }[]>(
        `SELECT to_char($1::timestamptz AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS today`,
        [now],
      ),
    ]);
    return { today, totals, series };
  }
}

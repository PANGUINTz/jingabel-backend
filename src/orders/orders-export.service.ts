import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import writeExcelFile, {
  type Row,
  type SheetData,
} from 'write-excel-file/node';
import { AuditService } from '../audit/audit.service.js';
import { fromSatang, toSatang } from '../common/utils/money.js';
import { SHOP_UTC_OFFSET_MS } from '../common/utils/shop-time.js';
import type { BranchScope } from '../shops/branch-scope.service.js';
import type {
  OrderFiltersDto,
  OrderResponse,
  OrderStatus,
  PaymentType,
} from './dto/order.dto.js';
import { OrdersService } from './orders.service.js';

const STATUS_LABELS: Record<OrderStatus, string> = {
  paid: 'ชำระครบแล้ว',
  unpaid: 'ยังไม่ครบ',
  cancelled: 'ยกเลิก',
};
const PAYMENT_LABELS: Record<PaymentType, string> = {
  full: 'ชำระเต็มจำนวน',
  installment: 'ผ่อนชำระ',
};

// Characters XML can't hold would make Excel refuse the whole file.
const clean = (value: string) =>
  value
    .replace(/[\ud800-\udfff]/gu, '')
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');

// Always typed as text: never parsed as a formula, and phones keep their 0.
const text = (value: string | null) =>
  ({ type: String, value: clean(value ?? '') }) as const;
const money = (value: string) =>
  ({ type: Number, value: Number(value), format: '#,##0.00' }) as const;
const count = (value: number) =>
  ({ type: Number, value, format: '#,##0' }) as const;
// Excel has no timezone: shift, so the cell reads as the shop's wall clock.
const time = (value: Date) =>
  ({
    type: Date,
    value: new Date(value.getTime() + SHOP_UTC_OFFSET_MS),
    format: 'dd/mm/yyyy hh:mm',
  }) as const;
const head = (labels: string[]): Row =>
  labels.map((value) => ({ type: String, value, fontWeight: 'bold' }));

@Injectable()
export class OrdersExportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
  ) {}

  async excel(scope: BranchScope, filters: OrderFiltersDto): Promise<Buffer> {
    // One snapshot, so the sheets agree with each other.
    const { orders, names } = await this.dataSource.transaction(
      'REPEATABLE READ',
      async (manager) => {
        const orders = await this.orders.all(scope, filters, manager);
        const [names] = await manager.query<{ shop: string; branch: string }[]>(
          `SELECT s.name AS shop, b.name AS branch
           FROM shop_branches b JOIN shops s ON s.id = b.shop_id
           WHERE b.id = $1`,
          [scope.branchId],
        );
        // Not the search text: it may be a customer's name or phone.
        const { from, to, status, paymentType } = filters;
        await this.audit.record(
          {
            actorUserId: scope.actorUserId,
            shopId: scope.shopId,
            action: 'report.export',
            details: { from, to, status, paymentType, rows: orders.length },
          },
          manager,
        );
        return { orders, names };
      },
    );

    return writeExcelFile([
      {
        sheet: 'สรุป',
        data: summarySheet(names, filters, orders),
        columns: [{ width: 24 }, { width: 32 }],
      },
      {
        sheet: 'ออเดอร์',
        data: ordersSheet(orders),
        columns: [18, 14, 24, 14, 16, 14, 14, 14, 14, 14, 14, 20, 18, 40].map(
          (width) => ({ width }),
        ),
        stickyRowsCount: 1,
      },
      {
        sheet: 'รายการสินค้า',
        data: itemsSheet(orders),
        columns: [18, 14, 24, 14, 28, 20, 18, 14, 10, 14, 14].map((width) => ({
          width,
        })),
        stickyRowsCount: 1,
      },
    ]).toBuffer();
  }
}

function summarySheet(
  names: { shop: string; branch: string },
  filters: OrderFiltersDto,
  orders: OrderResponse[],
): SheetData {
  const active = orders.filter((order) => order.status !== 'cancelled');
  const sum = (
    key: 'subtotal' | 'discount' | 'total' | 'paid' | 'outstanding',
  ) =>
    money(
      fromSatang(
        active.reduce((total, order) => total + toSatang(order[key]), 0n),
      ),
    );
  const row = (label: string, cell: Row[number]): Row => [
    { type: String, value: label, fontWeight: 'bold' },
    cell,
  ];
  return [
    row('ร้าน', text(names.shop)),
    row('สาขา', text(names.branch)),
    row('ตั้งแต่วันที่', text(filters.from ?? 'ทั้งหมด')),
    row('ถึงวันที่', text(filters.to ?? 'ทั้งหมด')),
    row(
      'สถานะ',
      text(filters.status ? STATUS_LABELS[filters.status] : 'ทั้งหมด'),
    ),
    row(
      'วิธีชำระ',
      text(
        filters.paymentType ? PAYMENT_LABELS[filters.paymentType] : 'ทั้งหมด',
      ),
    ),
    row('คำค้นหา', text(filters.search || '-')),
    row('ออกรายงานเมื่อ', time(new Date())),
    [],
    row('จำนวนบิล', count(active.length)),
    row('รวมสินค้า', sum('subtotal')),
    row('ส่วนลด', sum('discount')),
    row('ยอดขายสุทธิ', sum('total')),
    row('ชำระแล้ว', sum('paid')),
    row('คงค้าง', sum('outstanding')),
    row('บิลที่ยกเลิก (ไม่รวมในยอด)', count(orders.length - active.length)),
  ];
}

function ordersSheet(orders: OrderResponse[]): SheetData {
  return [
    head([
      'วันที่ซื้อ',
      'เลขบิล',
      'ลูกค้า',
      'เบอร์โทร',
      'วิธีชำระ',
      'สถานะ',
      'รวมสินค้า',
      'ส่วนลด',
      'ยอดสุทธิ',
      'ชำระแล้ว',
      'คงค้าง',
      'ผู้บันทึก',
      'บันทึกเมื่อ',
      'รายละเอียดเพิ่มเติม',
    ]),
    ...orders.map((order): Row => [
      time(order.soldAt),
      text(order.slug),
      text(order.customer.name),
      text(order.customer.phone),
      text(PAYMENT_LABELS[order.paymentType]),
      text(STATUS_LABELS[order.status]),
      money(order.subtotal),
      money(order.discount),
      money(order.total),
      money(order.paid),
      money(order.outstanding),
      text(order.createdByName),
      time(order.createdAt),
      text(order.note),
    ]),
  ];
}

function itemsSheet(orders: OrderResponse[]): SheetData {
  return [
    head([
      'วันที่ซื้อ',
      'เลขบิล',
      'ลูกค้า',
      'สถานะ',
      'สินค้า',
      'ตัวเลือก',
      'SKU',
      'ราคา/ชิ้น',
      'จำนวน',
      'ส่วนลด',
      'ยอดสุทธิ',
    ]),
    ...orders.flatMap((order) =>
      order.items.map((item): Row => [
        time(order.soldAt),
        text(order.slug),
        text(order.customer.name),
        text(STATUS_LABELS[order.status]),
        text(item.productName),
        text(item.variantName),
        text(item.sku),
        money(item.unitPrice),
        count(item.quantity),
        money(item.discount),
        money(item.amount),
      ]),
    ),
  ];
}

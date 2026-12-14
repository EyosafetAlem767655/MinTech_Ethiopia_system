import sql from "@/lib/sql";
import { receiptKey } from "@/lib/sales-invoice";

/**
 * The sale that already carries this receipt / invoice number, if any.
 *
 * Owner, 14 Dec 2026: every sale has a receipt number, and the same number
 * filed twice is refused — it is almost always one sale reported twice.
 * Compared without case, spaces, dashes, dots or slashes, so "FS 0123" and
 * "fs-0123" are the same receipt. `exceptId` leaves out the sale being edited.
 */
export async function saleWithReceipt(
  receiptNo: string,
  exceptId?: string
): Promise<{ id: string; day: string; customer: string } | null> {
  const key = receiptKey(receiptNo);
  if (!key) return null;
  const [row] = await sql<{ id: string; day: string; customer: string }[]>`
    select id, to_char((date at time zone 'Africa/Addis_Ababa')::date, 'YYYY-MM-DD') as day, customer
      from sales_invoices
     where regexp_replace(lower(coalesce(delivery_no, '')), '[\\s\\-_./]', '', 'g') = ${key}
       ${exceptId ? sql`and id <> ${exceptId}::uuid` : sql``}
     order by date desc
     limit 1
  `;
  return row ?? null;
}

/** The refusal, in both languages. */
export function duplicateReceiptMessage(receiptNo: string, hit: { day: string; customer: string }): string {
  return (
    `⚠️ የደረሰኝ ቁጥር ${receiptNo} ቀደም ብሎ ተመዝግቧል፦ ${hit.day} · ${hit.customer}። ` +
    `Receipt No ${receiptNo} is already filed: ${hit.day} · ${hit.customer}.`
  );
}

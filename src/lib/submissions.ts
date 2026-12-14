/**
 * Registry of everything filed through the Telegram bot, so the web app can list,
 * correct and remove submissions from one place.
 *
 * Each table grew its own shape over time — the date lives in `date_key`, `date`
 * or only `created_at`; the author is `full_name`, `counted_by`, `reported_by` or
 * `requested_by`; photos are a `uuid[]` on three tables and a single `uuid` on
 * one. Rather than spreading those differences through the API and the UI, they
 * are declared once here and everything else reads this table.
 *
 * This file is imported by client components, so it must stay free of `sql` and
 * anything else server-only.
 */

export const SUBMISSION_COLLECTIONS = [
  "daily",
  "hr",
  "materials",
  "ops",
  "production",
  "stock_status",
  "raw_material",
  "raw_material_daily",
  "delivery",
  "purchase_items",
  "tool_request",
  "pp_bag_damage",
  "sales_invoice",
  "damage_claim",
  "expense_receipt",
  "stone_delivery",
  "shift",
  "invoice",
  "payment",
  // The two paper vouchers.
  "grv",
  "store_issue",
  // Production's own records.
  "pp_bag_usage",
  "whiteness",
  "store_count",
  "downtime",
  "bank_collection",
  // Finance, rebuilt.
  "tool_purchase",
  "pp_bag_purchase",
  "base_balance",
  "price_list",
  "material_issue",
  "wht_holder",
  // Raw material bought on credit, and its payments.
  "rm_credit",
  // An item finance bought (🛍).
  "item_purchase",
  // The 📋 Sales data manager's approvals and corrections, under the reviewer.
  "sales_review",
  // 💸 Money paid on a raw-material load.
  "rm_credit_payment",
] as const;

export type SubmissionCollection = (typeof SUBMISSION_COLLECTIONS)[number];

export interface SubmissionField {
  /** Column name in the database. */
  column: string;
  /** Key used in the JSON payload and the edit form. */
  key: string;
  label: string;
  type: "text" | "longtext" | "number" | "date";
}

export interface SubmissionSpec {
  table: string;
  label: string;
  icon: string;
  /** Column the list is filtered and sorted by. */
  dateColumn: string;
  /** True when dateColumn is a text "YYYY-MM-DD" rather than a timestamptz. */
  dateIsText?: boolean;
  /**
   * Who filed it. Optional because `payments` records no author at all — the row
   * exists, but nobody can be named as having entered it.
   */
  authorColumn?: string;
  /** Columns searched by the `q` filter. */
  searchColumns: string[];
  /** Columns shown in the list, in order. */
  displayFields: SubmissionField[];
  /** Subset of displayFields that PATCH will accept. */
  editableKeys: string[];
  /** uuid[] column of attached photos, if any. */
  photosColumn?: string;
  /** single uuid column of an attached photo, if any. */
  photoColumn?: string;
  /**
   * Photos held in a child table rather than on the row itself, which is how the
   * two evidence-backed reports store them (one row per photo, carrying its own
   * hash and AI verdict). Aggregated into a `photo_ids` array by the API so the
   * UI treats them exactly like a `uuid[]` column.
   */
  photoJoin?: { table: string; foreignKey: string; fileColumn: string };
  /**
   * Rows in other tables that belong to this one and die with it.
   *
   * `on delete cascade` already removes them, which is exactly why they are
   * listed: the recycle bin has to capture them BEFORE the parent goes, or a
   * restored purchase would come back with no line items and a restored damage
   * report with no photos. A `photoJoin` table is a child too and is folded in
   * by `childTablesOf` below rather than being written twice.
   */
  extraChildren?: { table: string; foreignKey: string }[];
  /**
   * When the entry "arrived", for the quick range and the newest-first order.
   * created_at unless said otherwise: a review arrives when it is made, not when
   * the sale it reviews was filed.
   */
  arrivalColumn?: string;
  /** Only rows where this column is set (a sale is a review once it has a status). */
  onlyWhereSet?: string;
  /**
   * The entry is a view onto another table's row, so it cannot be deleted from
   * here: deleting a review must never delete the sale. Clear it by editing.
   */
  noDelete?: boolean;
  /**
   * Fields kept inside a jsonb column, shown and edited one by one: the
   * whiteness readings live in `readings` as { wb1: "88.4", … }. Each key is
   * also a displayField key (column = key) so the list and the edit form treat
   * it like any other field.
   */
  jsonFields?: { column: string; keys: string[] };
  /**
   * Columns of the row this one belongs to, shown beside it: a payment says
   * which load it paid. Read only.
   */
  parentFields?: { table: string; foreignKey: string; columns: { column: string; as: string }[] };
}

/** Every child table of a collection, from both declarations. */
export function childTablesOf(spec: SubmissionSpec): { table: string; foreignKey: string }[] {
  const out = spec.photoJoin
    ? [{ table: spec.photoJoin.table, foreignKey: spec.photoJoin.foreignKey }]
    : [];
  for (const c of spec.extraChildren || []) {
    if (!out.some((x) => x.table === c.table)) out.push(c);
  }
  return out;
}

const TEXT = (column: string, label: string): SubmissionField => ({
  column,
  key: column,
  label,
  type: "text",
});
const LONG = (column: string, label: string): SubmissionField => ({
  column,
  key: column,
  label,
  type: "longtext",
});
const NUM = (column: string, label: string): SubmissionField => ({
  column,
  key: column,
  label,
  type: "number",
});

export const SUBMISSIONS: Record<SubmissionCollection, SubmissionSpec> = {
  daily: {
    table: "daily_reports",
    label: "Daily report",
    icon: "📝",
    dateColumn: "date_key",
    dateIsText: true,
    authorColumn: "full_name",
    searchColumns: ["full_name", "text"],
    displayFields: [TEXT("date_key", "Date"), TEXT("full_name", "By"), LONG("text", "Report")],
    editableKeys: ["text", "date_key"],
    photosColumn: "photo_file_ids",
  },
  hr: {
    table: "hr_reports",
    label: "HR / customer report",
    icon: "👥",
    dateColumn: "created_at",
    authorColumn: "full_name",
    searchColumns: ["full_name", "text", "kind"],
    displayFields: [TEXT("kind", "Kind"), TEXT("full_name", "By"), LONG("text", "Report")],
    editableKeys: ["text"],
    photosColumn: "photo_file_ids",
  },
  // RETIRED. The 📦 የዕቃ ቆጠራ button that wrote this table is gone — the guided
  // 🧰 የመጋዘን ዕቃዎች ቆጠራ counts the store properly now, item by item. The entry
  // stays because the rows do: they are somebody's work, and they have to
  // remain readable and deletable here.
  materials: {
    table: "material_counts",
    label: "Material count",
    icon: "📦",
    dateColumn: "date_key",
    dateIsText: true,
    authorColumn: "counted_by",
    searchColumns: ["counted_by", "raw_text"],
    displayFields: [TEXT("date_key", "Date"), TEXT("counted_by", "By"), LONG("raw_text", "Count")],
    editableKeys: ["raw_text", "date_key"],
    photosColumn: "photo_file_ids",
  },
  ops: {
    table: "daily_ops_reports",
    label: "Daily operations report",
    icon: "📊",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["reported_by", "date_label", "raw_text"],
    displayFields: [TEXT("date_label", "Date"), TEXT("reported_by", "By"), LONG("raw_text", "Raw text")],
    editableKeys: ["raw_text"],
  },
  production: {
    table: "production_reports",
    label: "Production report",
    icon: "🏭",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["reported_by", "fgr_no"],
    displayFields: [TEXT("fgr_no", "FGR No"), TEXT("reported_by", "By")],
    editableKeys: ["fgr_no"],
  },
  stock_status: {
    table: "stock_status_reports",
    label: "Stock status",
    icon: "📦",
    dateColumn: "created_at",
    authorColumn: "reported_by",
    searchColumns: ["reported_by", "month"],
    displayFields: [TEXT("month", "Month"), TEXT("reported_by", "By")],
    editableKeys: ["month"],
  },
  raw_material: {
    table: "raw_material_receipts",
    label: "Raw material received",
    icon: "🚚",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["supplier", "truck_plate", "dn_no", "mrv_no", "reported_by"],
    displayFields: [
      TEXT("supplier", "Supplier"),
      TEXT("dn_no", "Sup.Dn.No."),
      TEXT("truck_plate", "Truck Plate"),
      TEXT("mrv_no", "M.R.V"),
      TEXT("reported_by", "By"),
    ],
    editableKeys: ["supplier", "dn_no", "truck_plate", "mrv_no"],
  },
  delivery: {
    table: "delivery_reports",
    label: "Delivery report",
    icon: "🚛",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["customer", "delivery_no", "invoice_no", "reported_by"],
    displayFields: [
      TEXT("customer", "Deliver to"),
      NUM("invoice_cash", "Invoice in cash"),
      NUM("invoice_credit", "Invoice in credit"),
      NUM("qty", "Total quantity"),
      TEXT("delivery_no", "Receipt No"),
      TEXT("reported_by", "By"),
    ],
    editableKeys: ["customer", "invoice_cash", "invoice_credit", "delivery_no"],
  },
  purchase_items: {
    table: "purchase_item_reports",
    label: "Purchased items",
    icon: "🧾",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["description", "supplier", "purchaser", "reported_by"],
    displayFields: [
      TEXT("description", "Description"),
      TEXT("uom", "UoM"),
      NUM("qty", "Qty"),
      TEXT("supplier", "Supplier"),
      NUM("amount", "Amount"),
      TEXT("purchaser", "Purchaser"),
    ],
    editableKeys: ["description", "uom", "qty", "supplier", "amount", "purchaser"],
  },
  tool_request: {
    table: "purchase_requests",
    label: "Purchase request",
    icon: "🛒",
    dateColumn: "created_at",
    authorColumn: "requested_by",
    searchColumns: ["title", "description", "justification", "department", "requested_by"],
    // The four columns after `kind` arrive in 0028; the API only selects what
    // the database has, so they simply do not show until it runs.
    displayFields: [
      TEXT("title", "Item"),
      TEXT("kind", "Type"),
      LONG("description", "Description"),
      NUM("quantity", "Qty"),
      TEXT("unit", "Unit"),
      LONG("justification", "Reason"),
      TEXT("department", "Department"),
      LONG("notes", "Notes"),
      TEXT("status", "Status"),
      TEXT("requested_by", "By"),
    ],
    editableKeys: ["title", "description", "quantity", "unit", "justification", "department", "notes"],
    photoColumn: "photo_file_id",
  },
  pp_bag_damage: {
    table: "pp_bag_damage_reports",
    label: "PP bag damage",
    icon: "💔",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["reason", "reported_by"],
    displayFields: [
      LONG("reason", "Reason"),
      NUM("quantity", "Quantity"),
      NUM("trust_score", "Trust score"),
      TEXT("status", "Status"),
      TEXT("reported_by", "By"),
    ],
    // trust_score is the AI's own output and status belongs to the review
    // buttons on the asset panel — neither is something to hand-edit here.
    editableKeys: ["reason", "quantity"],
    photoJoin: { table: "pp_bag_damage_photos", foreignKey: "report_id", fileColumn: "file_id" },
  },
  sales_invoice: {
    table: "sales_invoices",
    label: "Sales report",
    icon: "🧾",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["customer", "delivery_no", "bank", "reported_by"],
    displayFields: [
      TEXT("customer", "Deliver to"),
      NUM("invoice_cash", "Cash (net of WHT)"),
      NUM("invoice_credit", "Credit (net of WHT)"),
      NUM("wht_amount", "WHT 3%"),
      NUM("qty", "Invoice qty"),
      TEXT("delivery_no", "Deli"),
      TEXT("bank", "Bank"),
      TEXT("reported_by", "By"),
      // The 📋 Sales data manager's review (0047): "approved" or "edited", and who.
      // Clearing the review status takes the review off the sale.
      TEXT("review_status", "Review (approved / edited)"),
      TEXT("reviewed_by", "Reviewed by"),
    ],
    // `qty` is the sum of the brand tonnages in `products`, so it is shown but
    // not editable — changing it alone would leave the row disagreeing with its
    // own brand lines. A wrong tonnage is corrected by re-filing the sale.
    editableKeys: ["customer", "invoice_cash", "invoice_credit", "delivery_no", "bank", "review_status", "reviewed_by"],
  },
  damage_claim: {
    table: "damage_claims",
    label: "Damaged bags claim",
    icon: "🛡",
    dateColumn: "created_at",
    authorColumn: "worker",
    searchColumns: ["worker", "status", "source"],
    displayFields: [
      NUM("quantity", "Bags"),
      TEXT("worker", "By"),
      TEXT("shift", "Shift"),
      TEXT("status", "Status"),
      TEXT("source", "Source"),
    ],
    // status is driven by the verify/reject buttons on the bag-control panel;
    // editing it here would bypass the co-sign rule those buttons enforce.
    editableKeys: ["quantity", "shift"],
    photoJoin: { table: "claim_photos", foreignKey: "claim_id", fileColumn: "file_id" },
  },
  expense_receipt: {
    table: "receipts",
    label: "Receipt / WHT receipt",
    icon: "🧾",
    dateColumn: "created_at",
    authorColumn: "submitted_by",
    searchColumns: ["vendor", "client", "category", "tax_invoice_number", "submitted_by"],
    displayFields: [
      TEXT("vendor", "Vendor"),
      TEXT("client", "Client"),
      NUM("amount", "Amount"),
      TEXT("category", "Category"),
      TEXT("tax_invoice_number", "Tax invoice no"),
      TEXT("submitted_by", "By"),
    ],
    editableKeys: ["vendor", "client", "amount", "category", "tax_invoice_number"],
    photoColumn: "photo_file_id",
  },
  stone_delivery: {
    table: "stone_deliveries",
    label: "Truck / stone delivery",
    icon: "🚚",
    dateColumn: "date",
    authorColumn: "gate_clerk",
    searchColumns: ["truck_plate", "supplier", "quarry", "driver_name", "gate_clerk"],
    displayFields: [
      TEXT("truck_plate", "Truck plate"),
      TEXT("supplier", "Supplier"),
      TEXT("quarry", "Quarry"),
      TEXT("driver_name", "Driver"),
      NUM("loads", "Loads"),
      TEXT("quality_grade", "Grade"),
      TEXT("gate_clerk", "By"),
    ],
    // quality_grade is a checked enum in the database, so a free-text edit here
    // would be rejected by the constraint rather than saved.
    editableKeys: ["truck_plate", "supplier", "quarry", "driver_name", "loads"],
    photoColumn: "photo_file_id",
  },
  shift: {
    table: "shift_reports",
    label: "Shift report",
    icon: "🏭",
    dateColumn: "date",
    authorColumn: "supervisor",
    searchColumns: ["supervisor", "shift", "notes"],
    displayFields: [
      TEXT("shift", "Shift"),
      NUM("filled_sacks", "Filled sacks"),
      NUM("bag_weight_kg", "Bag kg"),
      NUM("downtime_minutes", "Downtime (min)"),
      LONG("notes", "Notes"),
      TEXT("supervisor", "By"),
    ],
    editableKeys: ["filled_sacks", "downtime_minutes", "notes"],
  },
  tool_purchase: {
    table: "finance_purchase_batches",
    label: "Tool purchase batch",
    icon: "🧾",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["supplier", "cost_center", "purchaser", "reported_by"],
    displayFields: [
      NUM("sr_no", "Sr.No"),
      TEXT("supplier", "Supplier"),
      TEXT("cost_center", "Cost centre"),
      TEXT("purchaser", "Purchaser"),
      TEXT("currency", "Currency"),
      NUM("total_amount", "Total"),
    ],
    // sr_no is the batch number written on the paper and allocated by a
    // sequence; editing it here would let two batches claim the same one.
    editableKeys: ["supplier", "cost_center", "purchaser", "total_amount"],
    photosColumn: "photo_file_ids",
    // The items ARE the purchase. Without them a restored batch is a total with
    // nothing to say what was bought.
    extraChildren: [{ table: "finance_purchase_items", foreignKey: "batch_id" }],
  },
  pp_bag_purchase: {
    table: "pp_bag_purchases",
    label: "PP bag purchase",
    icon: "🛍",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["supplier", "dn_no", "reported_by"],
    // filed_by_dept is shown because the two copies of a purchase are not
    // interchangeable: the asset one carries the counts the monthly report sums,
    // the finance one carries only the receipt. Deleting the wrong one loses a
    // month's bag intake.
    displayFields: [
      TEXT("filed_by_dept", "Filed by"),
      TEXT("supplier", "Supplier"),
      TEXT("dn_no", "D.N No."),
      TEXT("currency", "Currency"),
      NUM("total_amount", "Total"),
      TEXT("reported_by", "By"),
    ],
    // The bag counts live in the `bags` jsonb and are corrected by re-filing
    // through the bot, the same rule the base balance follows. filed_by_dept is
    // not editable either: it says which flow wrote the row, not an opinion.
    editableKeys: ["supplier", "dn_no", "total_amount"],
    photosColumn: "photo_file_ids",
  },
  pp_bag_usage: {
    table: "pp_bag_usage",
    label: "PP bags used",
    icon: "🧺",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["date_label", "reported_by"],
    displayFields: [TEXT("date_label", "Date"), TEXT("reported_by", "By")],
    // The figures live in the item rows; correcting one means re-filing the day
    // through the bot, which replaces its lines rather than adding to them.
    editableKeys: [],
    extraChildren: [{ table: "pp_bag_usage_items", foreignKey: "usage_id" }],
  },
  raw_material_daily: {
    table: "raw_material_daily",
    label: "Daily raw material",
    icon: "🧱",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["date_label", "reported_by"],
    displayFields: [TEXT("date_label", "Date"), TEXT("reported_by", "By")],
    // Received, issued and stock are three jsonb maps answered as one block.
    // Editing one figure here without the other two would leave a day whose
    // stock contradicts its own arithmetic, so a correction is re-filed on the
    // bot instead, where it upserts the whole day.
    editableKeys: [],
  },
  store_count: {
    table: "store_counts",
    label: "Store count",
    icon: "🧰",
    dateColumn: "date",
    authorColumn: "counted_by",
    searchColumns: ["date_label", "counted_by"],
    displayFields: [TEXT("date_label", "Date"), TEXT("counted_by", "By")],
    // 132 quantities in one jsonb map; the same argument as above.
    editableKeys: [],
  },
  // One row per month filed: the Production Hours Report. Its per-line figures
  // are in production_hours, replaced together by re-filing the month — so
  // they are corrected by filing again, not field by field here.
  downtime: {
    table: "downtime_months",
    label: "Production hours",
    icon: "⏱",
    dateColumn: "created_at",
    authorColumn: "reported_by",
    searchColumns: ["month", "reported_by"],
    displayFields: [
      TEXT("month", "Month"),
      NUM("stoppages", "Lines"),
      NUM("total_hours", "Hours lost"),
      TEXT("reported_by", "By"),
    ],
    editableKeys: [],
  },
  bank_collection: {
    table: "bank_collections",
    label: "Bank collections",
    icon: "🏦",
    dateColumn: "created_at",
    authorColumn: "reported_by",
    searchColumns: ["month", "reported_by"],
    displayFields: [TEXT("month", "Month"), NUM("total", "Total"), TEXT("reported_by", "By")],
    // The per-bank figures are a jsonb map answered as one sheet; correcting
    // one of them means re-filing the month, which upserts.
    editableKeys: [],
  },
  whiteness: {
    table: "whiteness_checks",
    label: "Whiteness check",
    icon: "⚪",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["date_label", "product_code", "reported_by"],
    displayFields: [
      TEXT("date_label", "Date"),
      NUM("quarter", "Quarter"),
      TEXT("product_code", "Product"),
      NUM("line", "Line"),
      NUM("avg", "Avg %"),
      TEXT("wb1", "Reading 1"),
      TEXT("wb2", "Reading 2"),
      TEXT("wb3", "Reading 3"),
      TEXT("wb4", "Reading 4"),
      TEXT("wb5", "Reading 5"),
      TEXT("wb6", "Reading 6"),
      TEXT("reported_by", "By"),
    ],
    // The six readings, one by one (a %, or MNT / OFF / blank, as in the bot).
    // The average is never typed: it is worked out again from the readings on
    // every save, so the two cannot disagree.
    jsonFields: { column: "readings", keys: ["wb1", "wb2", "wb3", "wb4", "wb5", "wb6"] },
    editableKeys: ["wb1", "wb2", "wb3", "wb4", "wb5", "wb6"],
  },
  grv: {
    table: "goods_receiving_vouchers",
    label: "Goods receiving voucher",
    icon: "📥",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["grv_no", "supplier", "supplier_invoice_no", "reported_by"],
    displayFields: [
      TEXT("grv_no", "Voucher No."),
      TEXT("supplier", "Supplier"),
      TEXT("supplier_invoice_no", "Invoice No."),
      TEXT("currency", "Currency"),
      NUM("total_amount", "Total"),
      TEXT("received_by", "Received by"),
    ],
    // grv_no is not editable: it is uniquely indexed to stop the same voucher
    // being filed twice, and retyping it here could silently claim another
    // voucher's number.
    editableKeys: ["supplier", "supplier_invoice_no", "total_amount", "received_by"],
    photosColumn: "photo_file_ids",
    extraChildren: [{ table: "goods_receiving_items", foreignKey: "grv_id" }],
  },
  store_issue: {
    table: "store_issue_vouchers",
    label: "Store issue voucher",
    icon: "📤",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["siv_no", "issued_to", "department_section", "reported_by"],
    displayFields: [
      TEXT("siv_no", "Voucher No."),
      TEXT("issuing_store", "Issuing store"),
      TEXT("issued_to", "Issued to"),
      TEXT("department_section", "Department"),
      TEXT("received_by", "Received by"),
    ],
    editableKeys: ["issuing_store", "issued_to", "department_section", "received_by"],
    photosColumn: "photo_file_ids",
    extraChildren: [{ table: "store_issue_items", foreignKey: "siv_id" }],
  },
  base_balance: {
    table: "monthly_base_balances",
    label: "Monthly base balance",
    icon: "📊",
    dateColumn: "created_at",
    authorColumn: "reported_by",
    searchColumns: ["month", "reported_by"],
    displayFields: [TEXT("month", "Month"), TEXT("reported_by", "By")],
    // The figures live in three jsonb maps; correcting one means re-filing the
    // month through the bot, which upserts on the month rather than duplicating.
    editableKeys: [],
  },
  price_list: {
    table: "monthly_price_lists",
    label: "Monthly price list",
    icon: "💲",
    dateColumn: "created_at",
    authorColumn: "reported_by",
    searchColumns: ["month", "reported_by"],
    displayFields: [TEXT("month", "Month"), NUM("usd_rate", "USD rate"), TEXT("reported_by", "By")],
    editableKeys: ["usd_rate"],
  },
  material_issue: {
    table: "material_issues",
    label: "Raw material issued",
    icon: "🔥",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["date_label", "reported_by"],
    displayFields: [TEXT("date_label", "Date"), TEXT("reported_by", "By")],
    editableKeys: [],
  },
  wht_holder: {
    table: "wht_holders",
    label: "WHT receipt holder",
    icon: "📄",
    dateColumn: "created_at",
    authorColumn: "registered_by",
    searchColumns: ["company", "phone", "description", "registered_by"],
    displayFields: [
      TEXT("company", "Company"),
      TEXT("phone", "Phone"),
      LONG("description", "Description"),
      TEXT("status", "Status"),
      TEXT("registered_by", "By"),
    ],
    // status is driven by the "receipt received" button, which is what stops the
    // daily SMS; editing it as free text here would bypass that.
    editableKeys: ["company", "phone", "description"],
    // The send log has to travel with the holder. It carries the once-a-day
    // claim rows, so a holder restored without it could be texted a second time
    // on a day the customer has already heard from us.
    extraChildren: [{ table: "wht_sms_log", foreignKey: "holder_id" }],
  },
  rm_credit: {
    table: "raw_material_credits",
    label: "Raw material on credit",
    icon: "🚚",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["date_label", "supplier", "truck_plate", "material", "reported_by"],
    displayFields: [
      TEXT("date_label", "Date"),
      TEXT("supplier", "Supplier"),
      TEXT("truck_plate", "Truck"),
      TEXT("material", "Material"),
      NUM("tonnes", "Tonnes"),
      NUM("price_per_tonne", "Price / t"),
      NUM("amount", "Amount"),
      TEXT("reported_by", "By"),
    ],
    // amount is tonnes × price; editing one without the other would leave a
    // figure owed that nothing on the row explains.
    editableKeys: ["supplier", "truck_plate", "note"],
    // Its payments go with it, as in the database (on delete cascade).
    extraChildren: [{ table: "raw_material_credit_payments", foreignKey: "credit_id" }],
  },
  item_purchase: {
    table: "item_purchases",
    label: "Item purchase",
    icon: "🛍",
    dateColumn: "date",
    authorColumn: "reported_by",
    searchColumns: ["date_label", "item_name", "item_key", "unit", "reported_by"],
    displayFields: [
      TEXT("date_label", "Date"),
      TEXT("item_name", "Item"),
      TEXT("item_key", "Store item"),
      NUM("qty", "Qty"),
      TEXT("unit", "Unit"),
      NUM("unit_price", "Unit price"),
      NUM("total", "Total"),
      TEXT("reported_by", "By"),
    ],
    // The unit price and the total are worked out from each other; editing
    // one alone would leave a pair that disagrees.
    editableKeys: ["item_name", "note"],
  },
  invoice: {
    table: "invoices",
    label: "Invoice",
    icon: "📄",
    dateColumn: "invoiced_at",
    // No author column: an invoice records the client, not the clerk who filed it.
    searchColumns: ["invoice_number", "client", "client_phone", "notes"],
    displayFields: [
      TEXT("invoice_number", "Invoice no"),
      TEXT("client", "Client"),
      NUM("sacks", "Sacks"),
      NUM("amount", "Amount"),
      TEXT("client_phone", "Phone"),
      LONG("notes", "Notes"),
    ],
    editableKeys: ["invoice_number", "client", "client_phone", "sacks", "amount", "notes"],
    photoColumn: "withholding_receipt_file_id",
  },
  payment: {
    table: "payments",
    label: "Payment received",
    icon: "💵",
    dateColumn: "date",
    // No author column exists on this table, so a payment can never be
    // attributed to whoever entered it — the row is still listed and deletable.
    searchColumns: ["method"],
    displayFields: [NUM("amount", "Amount"), TEXT("method", "Method")],
    editableKeys: ["amount", "method"],
  },
  sales_review: {
    table: "sales_invoices",
    label: "Sales review",
    icon: "📋",
    dateColumn: "reviewed_at",
    authorColumn: "reviewed_by",
    arrivalColumn: "reviewed_at",
    onlyWhereSet: "review_status",
    noDelete: true,
    searchColumns: ["reviewed_by", "customer", "delivery_no", "reported_by"],
    displayFields: [
      TEXT("review_status", "Review (approved / edited)"),
      TEXT("reviewed_by", "Reviewed by"),
      TEXT("customer", "Deliver to"),
      NUM("qty", "Invoice qty"),
      TEXT("delivery_no", "Deli"),
      TEXT("reported_by", "Sale filed by"),
    ],
    // Clearing the status takes the review off the sale; the sale itself stays.
    editableKeys: ["review_status", "reviewed_by"],
  },
  rm_credit_payment: {
    table: "raw_material_credit_payments",
    label: "Raw material credit payment",
    icon: "💸",
    dateColumn: "paid_on",
    authorColumn: "recorded_by",
    searchColumns: ["note", "recorded_by", "part"],
    parentFields: {
      table: "raw_material_credits",
      foreignKey: "credit_id",
      columns: [
        { column: "quarry_owner", as: "load_owner" },
        { column: "supplier", as: "load_supplier" },
        { column: "truck_plate", as: "load_truck" },
        { column: "date_label", as: "load_date" },
        { column: "material", as: "load_material" },
      ],
    },
    displayFields: [
      NUM("amount", "Amount (ETB)"),
      TEXT("part", "Paid for (material / driver)"),
      TEXT("load_owner", "Quarry owner"),
      TEXT("load_supplier", "Supplier"),
      TEXT("load_truck", "Truck"),
      TEXT("load_date", "Load date"),
      TEXT("load_material", "Material"),
      TEXT("note", "Note"),
      TEXT("recorded_by", "By"),
    ],
    // What the load still owes is always worked out from its payments, so a
    // corrected amount corrects the balance with it.
    editableKeys: ["amount", "note"],
  },
};

/**
 * The quick range filter on the submissions screen.
 *
 * Kept here rather than in the component so the API and the UI cannot disagree
 * about what "1 month" means. Months are counted as calendar months, not 30-day
 * blocks: someone asking for the last month means since this date last month.
 */
export const SUBMISSION_RANGES = {
  "24h": { label: "24 hours", hours: 24 },
  "7d": { label: "7 days", days: 7 },
  "1m": { label: "1 month", months: 1 },
  "3m": { label: "3 months", months: 3 },
  "6m": { label: "6 months", months: 6 },
  "1y": { label: "1 year", months: 12 },
  all: { label: "All time" },
} as const;

export type SubmissionRange = keyof typeof SUBMISSION_RANGES;

export function isSubmissionRange(v: unknown): v is SubmissionRange {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SUBMISSION_RANGES, v);
}

/** The instant a range starts, or null for "all time". */
export function rangeStart(range: SubmissionRange, now = new Date()): Date | null {
  const spec = SUBMISSION_RANGES[range] as { hours?: number; days?: number; months?: number };
  if (spec.hours) return new Date(now.getTime() - spec.hours * 3600_000);
  if (spec.days) return new Date(now.getTime() - spec.days * 86_400_000);
  if (spec.months) {
    const d = new Date(now);
    d.setUTCMonth(d.getUTCMonth() - spec.months);
    return d;
  }
  return null;
}

export function isSubmissionCollection(v: unknown): v is SubmissionCollection {
  return typeof v === "string" && (SUBMISSION_COLLECTIONS as readonly string[]).includes(v);
}

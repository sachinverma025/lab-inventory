// Shapes returned by the API. Kept in one place so a backend change shows up as a type error here.

export type Role = "admin" | "manager" | "operator" | "viewer";
export const ROLE_RANK: Record<Role, number> = { admin: 4, manager: 3, operator: 2, viewer: 1 };

export interface User {
  id: number;
  username: string;
  full_name: string;
  display_name: string;
  email: string;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  locked: boolean;
}

export interface AuthStatus {
  needs_setup: boolean;
  setup_code_required?: boolean;
  lab_name: string;
  user: User | null;
  csrf_token: string | null;
}

export type StockStatus = "IN STOCK" | "LOW STOCK" | "OUT OF STOCK" | "NEGATIVE";

export interface Item {
  id: number;
  item_code: string;
  item_name: string;
  category_id: number;
  category_code: string;
  category_name: string;
  mfr_part_no: string;
  unit: string;
  opening_stock: number;
  min_stock: number | null;
  lab_location: string;
  unit_price: number;
  remarks: string;
  photo_path: string;
  photo_url: string;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  total_in: number;
  total_out: number;
  current_stock: number;
  stock_status: StockStatus | string;
  bom_qtys: Record<string, number>;
  used_in: string;
  total_required: number;
  shortage: number;
  stock_value: number;
}

export interface Tx {
  id: number;
  tx_date: string;
  tx_type: "IN" | "OUT";
  item_id: number;
  item_code: string;
  item_name: string;
  unit: string;
  quantity: number;
  project: string;
  crpa: string;
  unit_price: number;
  total_value: number;
  party: string;
  purpose: string;
  entered_by: string;
  user_id: number | null;
  vendor_id: number | null;
  po_id: number | null;
  build_id: number | null;
  created_at: string;
}

export interface Page<T> {
  total: number;
  limit?: number;
  offset?: number;
  rows: T[];
}

export interface ItemHistory {
  item: Item;
  transactions: Tx[];
  boms: { name: string; qty_per_unit: number }[];
}

export interface Bom {
  id: number;
  name: string;
  description: string;
  planned_qty: number;
  sort_order: number;
  total_bom_items: number;
  items_short: number;
  /** Parts without enough stock for even one unit. */
  items_blocking: number;
  max_buildable: number;
  unit_cost: number;
  status: "READY TO BUILD" | "SHORTAGE" | "CAN'T BUILD" | "EMPTY" | "RETIRED ITEMS" | string;
}

export interface BomLine {
  sr: number;
  line_id: number;
  item_id: number;
  item_code: string;
  item_name: string;
  category_name: string;
  unit: string;
  qty_per_unit: number;
  required_total: number;
  current_stock: number;
  shortage: number;
  can_make: number;
  status: "OK" | "SHORT" | "NOT ENOUGH" | string;
  lab_location: string;
  unit_price: number;
  line_cost: number;
  remarks: string;
  photo_url: string;
}

export interface RetiredBomLine {
  item_code: string;
  item_name: string;
  qty_per_unit: number;
}

export interface BomDetail extends Bom {
  items: BomLine[];
  /** Retired items still listed in this BOM. While any are here, the BOM can't be built. */
  retired_items: RetiredBomLine[];
}

export interface BuildLog {
  id: number;
  bom_id: number | null;
  bom_name: string;
  crpa: string;
  qty_built: number;
  built_by: string;
  notes: string;
  created_at: string;
  tx_count: number;
}

export interface BuildResult {
  build_log_id: number;
  bom_id: number;
  crpa: string;
  qty_built: number;
  transactions_created: number;
  short_items_warning: { item_code: string; item_name: string; needed: number; available: number }[];
}

export interface Shortage {
  sr: number;
  item_id: number;
  item_code: string;
  item_name: string;
  category_name: string;
  unit: string;
  current_stock: number;
  total_required: number;
  /** Missing for the planned builds. */
  shortage: number;
  min_stock: number | null;
  /** How far stock is below its minimum right now. */
  reorder_qty: number;
  /** Planned builds + keep the minimum afterwards. */
  to_buy: number;
  reason: string;
  used_in: string;
  unit_price: number;
  est_cost: number;
  lab_location: string;
  on_order: number;
  still_to_order: number;
}

export interface Alert {
  item_code: string;
  item_name: string;
  current_stock: number;
  min_stock: number | null;
  unit: string;
  stock_status: string;
  lab_location: string;
  on_order: number;
}

export interface Dashboard {
  lab_name: string;
  registered_items: number;
  in_stock_items: number;
  low_stock_items: number;
  out_of_stock_items: number;
  total_in_tx: number;
  total_out_tx: number;
  total_purchase_value: number;
  total_stock_value: number;
  items_to_buy: number;
  shortage_cost: number;
  open_pos: number;
  crpa_status: Bom[];
  recent_transactions: Tx[];
  alerts: Alert[];
}

export interface Category {
  id: number;
  code: string;
  name: string;
  item_count: number;
}

export interface Prefix {
  id: number;
  prefix: string;
  cat_code: string;
  category_name: string;
  description: string;
  next_seq: number;
  next_code: string;
}

export interface Coding {
  categories: Category[];
  prefixes: Prefix[];
}

export interface Settings {
  lab_name: string;
  currency_symbol: string;
  units: string[];
  allow_negative_stock: boolean;
  label_footer: string;
}

export interface Vendor {
  id: number;
  vendor_code: string;
  name: string;
  contact_person: string;
  mobile: string;
  email: string;
  address: string;
  gstin: string;
  items_supplied: string;
  remarks: string;
  created_at: string;
  purchases: number;
  purchase_value: number;
}

export type POStatus = "DRAFT" | "ORDERED" | "PARTIAL" | "RECEIVED" | "CANCELLED";

export interface POLine {
  id: number;
  item_id: number;
  item_code: string;
  item_name: string;
  unit: string;
  qty_ordered: number;
  qty_received: number;
  qty_pending: number;
  unit_price: number;
  line_total: number;
}

export interface PO {
  id: number;
  po_number: string;
  vendor_id: number | null;
  vendor_name: string;
  vendor_code: string;
  status: POStatus;
  order_date: string;
  expected_date: string | null;
  received_date: string | null;
  notes: string;
  created_by: string;
  created_at: string;
  line_count: number;
  total_value: number;
  received_value: number;
  overdue: boolean;
  lines: POLine[];
  transactions_created?: number;
}

export interface ImportErrorRow {
  sheet: string;
  row: number;
  error: string;
}

export interface ImportReport {
  dry_run: boolean;
  items_added: number;
  items_updated: number;
  transactions_added: number;
  transactions_skipped_duplicate: number;
  boms_created: string[];
  categories_created: string[];
  errors: ImportErrorRow[];
}

export interface LegacyReport {
  imported: Record<string, number>;
  warnings: string[];
  old_staff_names: string[];
}

export interface BackupInfo {
  name: string;
  size: number;
  created_at: string;
}

export interface AuditRow {
  id: number;
  at: string;
  username: string;
  action: string;
  entity: string;
  entity_key: string;
  details: Record<string, unknown> | null;
}

export interface SessionInfo {
  id: number;
  created_at: string;
  last_seen_at: string;
  user_agent: string;
  ip_address: string;
  current: boolean;
}

/**
 * Core domain types shared across the application.
 */

export interface CompanyProfile {
  id: string;
  owner_id?: string;
  name: string;
  address: string;
  contact_email: string;
  contact_phone: string;
  gstin?: string;
  msme_number?: string;
  business_subtitle?: string;
  qr_code_url?: string;
  invoice_prefix?: string;
  invoice_padding?: number;
  last_issued_invoice_seq?: number;
  last_issued_invoice_number?: string;
  gst_rates?: number[];
  default_currency: string;
  payment_instructions: string;
  created_at: string;
  updated_at: string;
}

export interface CompanyFormInput {
  name: string;
  address: string;
  contactEmail: string;
  contactPhone: string;
  gstin?: string;
  msmeNumber?: string;
  businessSubtitle?: string;
  qrCodeUrl?: string;
  invoicePrefix?: string;
  invoicePadding?: number;
  gstRates?: number[];
  defaultCurrency: string;
  paymentInstructions: string;
}

export interface Customer {
  id: string;
  company_id: string;
  name: string;
  billing_address: string;
  contact_person: string;
  phone: string;
  email: string;
  gstin: string;
  created_at: string;
  updated_at: string;
}

export interface CustomerFormInput {
  name: string;
  billingAddress: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstin: string;
}

export type GstMode = 'none' | 'cgst_sgst' | 'igst';

export type CloudProvider = 'zoho_workdrive';

export type CloudUploadStatus = 'none' | 'pending' | 'uploaded' | 'failed';

export interface CloudConnectionStatus {
  provider: CloudProvider;
  connected: boolean;
  account_label: string;
  accounts_domain: string;
  folder_id: string;
  folder_name: string;
  updated_at: string | null;
}

export interface WorkDriveFolderOption {
  id: string;
  name: string;
  team_name?: string;
}

export type InvoiceStatus =
  | 'draft'
  | 'sent'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'cancelled';

export interface InvoiceLineItem {
  id?: string;
  sort_order: number;
  description: string;
  hsn_sac?: string;
  quantity: number;
  unit?: string;
  unit_price: number;
  discount_amount: number;
  gst_rate: number;
  taxable_amount: number;
  gst_amount: number;
  line_total: number;
}

export interface InvoicePayment {
  id: string;
  invoice_id: string;
  company_id: string;
  amount: number;
  payment_date: string;
  payment_method: string;
  reference: string;
  notes: string;
  created_at: string;
}

export interface PaymentFormInput {
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  reference: string;
  notes: string;
}

export interface InvoiceActivity {
  id: string;
  invoice_id: string;
  company_id: string;
  action: string;
  description: string;
  changes?: { fields?: string[] } & Record<string, unknown>;
  created_at: string;
}

export interface Invoice {
  id: string;
  company_id: string;
  customer_id: string | null;
  invoice_number: string;
  status: InvoiceStatus;
  invoice_date: string;
  payment_terms: string;
  due_date: string;
  eway_bill_number: string;
  vehicle_number: string;
  po_number?: string;
  po_date?: string;
  dispatched_through?: string;
  destination?: string;
  place_of_supply: string;
  currency_code: string;
  gst_mode: GstMode;
  seller_name: string;
  seller_address: string;
  seller_gstin: string;
  seller_msme_number?: string;
  seller_business_subtitle?: string;
  seller_qr_code_url?: string;
  seller_contact: string;
  seller_payment_instructions: string;
  buyer_name: string;
  buyer_billing_address: string;
  buyer_contact_person: string;
  buyer_phone: string;
  buyer_email: string;
  buyer_gstin: string;
  ship_to_name?: string;
  ship_to_address?: string;
  notes: string;
  subtotal: number;
  discount_total: number;
  taxable_total: number;
  cgst_total: number;
  sgst_total: number;
  igst_total: number;
  gst_total: number;
  grand_total: number;
  amount_paid: number;
  was_issued?: boolean;
  issued_at: string | null;
  archived_at?: string | null;
  cloud_provider?: CloudProvider | null;
  cloud_file_id?: string;
  cloud_file_url?: string;
  cloud_folder_id?: string;
  cloud_folder_name?: string;
  cloud_upload_status?: CloudUploadStatus;
  cloud_upload_error?: string;
  cloud_uploaded_at?: string | null;
  irn?: string;
  ack_no?: string;
  ack_date?: string;
  signed_qr_code?: string;
  created_at: string;
  updated_at: string;
  items: InvoiceLineItem[];
  payments?: InvoicePayment[];
  activities?: InvoiceActivity[];
}

export interface InvoiceFormInput {
  customerId: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  paymentTerms: string;
  dueDate: string;
  ewayBillNumber: string;
  vehicleNumber: string;
  poNumber?: string;
  poDate?: string;
  dispatchedThrough?: string;
  destination?: string;
  placeOfSupply: string;
  currencyCode: string;
  gstMode: GstMode;
  shipToName?: string;
  shipToAddress?: string;
  notes: string;
  items: Array<{
    description: string;
    hsnSac?: string;
    quantity: number;
    unit?: string;
    unitPrice: number;
    discountAmount: number;
    discountType?: 'amount' | 'percent';
    discountValue?: number;
    gstRate: number;
  }>;
}

export interface SampleInvoiceRow {
  id: string;
  invoiceNumber: string;
  customerName: string;
  issueDate: string;
  dueDate: string;
  currencyCode: string;
  totalAmount: number;
  amountPaid: number;
  status: InvoiceStatus;
}

export interface SampleDashboardSummary {
  currencyCode: string;
  outstandingTotal: number;
  collectedThisMonth: number;
  overdueCount: number;
  draftCount: number;
  recentInvoices: SampleInvoiceRow[];
}

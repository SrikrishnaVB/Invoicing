import { getSupabaseClient } from '../lib/supabase';
import type { Customer, CustomerFormInput } from '../types/domain';

const DEV_STORAGE_KEY = 'ledgerly_dev_customers_v1';

function readDevCustomers(): Customer[] {
  try {
    const raw = localStorage.getItem(DEV_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Customer[]) : [];
  } catch {
    return [];
  }
}

function writeDevCustomers(customers: Customer[]): void {
  localStorage.setItem(DEV_STORAGE_KEY, JSON.stringify(customers));
}

export async function listCustomers(
  companyId: string,
  isDevBypass: boolean,
): Promise<Customer[]> {
  if (isDevBypass) {
    return readDevCustomers().sort((a, b) => a.name.localeCompare(b.name));
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .eq('company_id', companyId)
    .order('name', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as Customer[];
}

export async function createCustomer(
  companyId: string,
  input: CustomerFormInput,
  isDevBypass: boolean,
): Promise<Customer> {
  const payload = {
    company_id: companyId,
    name: input.name.trim(),
    billing_address: input.billingAddress.trim(),
    contact_person: input.contactPerson.trim(),
    phone: input.phone.trim(),
    email: input.email.trim(),
    gstin: input.gstin.trim().toUpperCase(),
  };

  if (isDevBypass) {
    const now = new Date().toISOString();
    const created: Customer = {
      id: crypto.randomUUID(),
      ...payload,
      created_at: now,
      updated_at: now,
    };
    const existing = readDevCustomers();
    writeDevCustomers([...existing, created]);
    return created;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data, error } = await supabase
    .from('customers')
    .insert(payload)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as Customer;
}

export async function updateCustomer(
  companyId: string,
  customerId: string,
  input: CustomerFormInput,
  isDevBypass: boolean,
): Promise<Customer> {
  const payload = {
    name: input.name.trim(),
    billing_address: input.billingAddress.trim(),
    contact_person: input.contactPerson.trim(),
    phone: input.phone.trim(),
    email: input.email.trim(),
    gstin: input.gstin.trim().toUpperCase(),
  };

  if (isDevBypass) {
    const existing = readDevCustomers();
    const now = new Date().toISOString();
    let updatedItem: Customer | null = null;
    const next = existing.map((item) => {
      if (item.id !== customerId) return item;
      updatedItem = { ...item, ...payload, updated_at: now };
      return updatedItem;
    });
    if (!updatedItem) throw new Error('Customer not found.');
    writeDevCustomers(next);
    return updatedItem;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data, error } = await supabase
    .from('customers')
    .update(payload)
    .eq('id', customerId)
    .eq('company_id', companyId)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as Customer;
}

export async function deleteCustomer(
  companyId: string,
  customerId: string,
  isDevBypass: boolean,
): Promise<void> {
  if (isDevBypass) {
    const existing = readDevCustomers();
    writeDevCustomers(existing.filter((item) => item.id !== customerId));
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { error } = await supabase
    .from('customers')
    .delete()
    .eq('id', customerId)
    .eq('company_id', companyId);

  if (error) throw new Error(error.message);
}

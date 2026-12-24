import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Eye,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createCustomer,
  deleteCustomer,
  listCustomers,
  updateCustomer,
} from '../services/customersService';
import type { Customer, CustomerFormInput } from '../types/domain';

const EMPTY_FORM: CustomerFormInput = {
  name: '',
  billingAddress: '',
  contactPerson: '',
  phone: '',
  email: '',
  gstin: '',
};

type ModalMode = 'closed' | 'create' | 'edit' | 'view';

export function CustomersPage() {
  const { company, isDevBypass } = useAuth();
  const companyId = company?.id ?? 'dev-preview-company';

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [modalMode, setModalMode] = useState<ModalMode>('closed');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [form, setForm] = useState<CustomerFormInput>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const loadRequestIdRef = useRef(0);

  const loadData = useCallback(async () => {
    const reqId = ++loadRequestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const rows = await listCustomers(companyId, isDevBypass);
      if (reqId !== loadRequestIdRef.current) return;
      setCustomers(rows);
    } catch (err) {
      if (reqId !== loadRequestIdRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load customers.');
    } finally {
      if (reqId === loadRequestIdRef.current) setLoading(false);
    }
  }, [companyId, isDevBypass]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) =>
      [c.name, c.contact_person, c.email, c.phone, c.gstin]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [customers, searchQuery]);

  const openCreate = () => {
    setSelectedCustomer(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalMode('create');
  };

  const openEdit = (customer: Customer) => {
    setSelectedCustomer(customer);
    setForm({
      name: customer.name,
      billingAddress: customer.billing_address,
      contactPerson: customer.contact_person,
      phone: customer.phone,
      email: customer.email,
      gstin: customer.gstin,
    });
    setFormError(null);
    setModalMode('edit');
  };

  const openView = (customer: Customer) => {
    setSelectedCustomer(customer);
    setModalMode('view');
  };

  const closeModal = () => {
    setModalMode('closed');
    setSelectedCustomer(null);
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!form.name.trim()) {
      setFormError('Customer name is required.');
      return;
    }

    setSubmitting(true);
    setSuccessMessage(null);
    try {
      const msg =
        modalMode === 'create'
          ? (await createCustomer(companyId, form, isDevBypass),
            `Customer "${form.name.trim()}" added.`)
          : modalMode === 'edit' && selectedCustomer
            ? (await updateCustomer(companyId, selectedCustomer.id, form, isDevBypass),
              `Customer "${form.name.trim()}" updated.`)
            : null;
      closeModal();
      await loadData();
      if (msg) setSuccessMessage(msg);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (customer: Customer) => {
    if (!window.confirm(`Delete customer "${customer.name}"?`)) return;
    setError(null);
    setSuccessMessage(null);
    try {
      await deleteCustomer(companyId, customer.id, isDevBypass);
      await loadData();
      setSuccessMessage(`Customer "${customer.name}" deleted.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete customer.');
    }
  };

  return (
    <div>
      {isDevBypass && (
        <div className="sample-banner" role="note">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>
            <p className="sample-banner-title">Development Preview · Local Browser Storage</p>
            <p className="sample-banner-text">
              Sign-in is currently disabled, so customer records are stored locally in your browser
              instead of Supabase. Database RLS policies remain active.
            </p>
          </div>
        </div>
      )}

      <div className="page-header">
        <div>
          <h2>Customers</h2>
          <p className="page-subtitle">Manage billing contacts, addresses, and optional GSTIN</p>
        </div>

        <button type="button" className="btn btn-primary" onClick={openCreate}>
          <Plus size={16} aria-hidden="true" />
          <span>Add Customer</span>
        </button>
      </div>

      {error && (
        <div className="alert-box alert-danger" role="alert">
          <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>{error}</div>
        </div>
      )}

      {successMessage && (
        <div className="alert-box alert-success" role="status">
          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <div>{successMessage}</div>
        </div>
      )}

      <div className="card">
        <div className="table-card-header">
          <div className="search-input-wrap">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="search-input"
              placeholder="Search by name, contact, email, phone, or GSTIN..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search customers"
            />
          </div>
          <span className="sample-tag">{filteredCustomers.length} customers</span>
        </div>

        {loading ? (
          <div className="card-body">
            <p className="page-subtitle">Loading customers...</p>
          </div>
        ) : filteredCustomers.length === 0 ? (
          <div className="card-body empty-state">
            <Users size={28} className="empty-state-icon" aria-hidden="true" />
            <p className="empty-state-title">
              {customers.length === 0 ? 'No customers yet' : 'No matching customers'}
            </p>
            <p className="page-subtitle">
              {customers.length === 0
                ? 'Add your first customer to select them on invoices.'
                : 'Try a different search term.'}
            </p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer Name</th>
                  <th>Contact Person</th>
                  <th>Phone / Email</th>
                  <th>GSTIN</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredCustomers.map((customer) => (
                  <tr key={customer.id}>
                    <td>
                      <strong>{customer.name}</strong>
                      {customer.billing_address && (
                        <div className="page-subtitle">{customer.billing_address}</div>
                      )}
                    </td>
                    <td>{customer.contact_person || '—'}</td>
                    <td>
                      <div>{customer.phone || '—'}</div>
                      {customer.email && <div className="page-subtitle">{customer.email}</div>}
                    </td>
                    <td className="mono">{customer.gstin || '—'}</td>
                    <td className="text-right">
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => openView(customer)}
                          title="View customer"
                        >
                          <Eye size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => openEdit(customer)}
                          title="Edit customer"
                        >
                          <Edit3 size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm btn-danger-text"
                          onClick={() => void handleDelete(customer)}
                          title="Delete customer"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalMode !== 'closed' && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="card modal-card">
            <div className="table-card-header">
              <h3>
                {modalMode === 'create'
                  ? 'Add Customer'
                  : modalMode === 'edit'
                    ? 'Edit Customer'
                    : 'Customer Details'}
              </h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={closeModal}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            {modalMode === 'view' && selectedCustomer ? (
              <div className="card-body detail-stack">
                <div>
                  <span className="detail-label">Customer Name</span>
                  <div className="detail-value">{selectedCustomer.name}</div>
                </div>
                <div>
                  <span className="detail-label">Billing Address</span>
                  <div className="detail-value">{selectedCustomer.billing_address || '—'}</div>
                </div>
                <div className="form-grid-2">
                  <div>
                    <span className="detail-label">Contact Person</span>
                    <div className="detail-value">{selectedCustomer.contact_person || '—'}</div>
                  </div>
                  <div>
                    <span className="detail-label">GSTIN</span>
                    <div className="detail-value mono">{selectedCustomer.gstin || 'Not provided'}</div>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div>
                    <span className="detail-label">Phone</span>
                    <div className="detail-value">{selectedCustomer.phone || '—'}</div>
                  </div>
                  <div>
                    <span className="detail-label">Email</span>
                    <div className="detail-value">{selectedCustomer.email || '—'}</div>
                  </div>
                </div>
                <div className="button-row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => openEdit(selectedCustomer)}
                  >
                    Edit Customer
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={closeModal}>
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form className="card-body form-stack" onSubmit={handleSubmit}>
                {formError && (
                  <div className="alert-box alert-danger" role="alert">
                    <div>{formError}</div>
                  </div>
                )}

                <div className="form-field">
                  <label htmlFor="cust-name">Customer Name *</label>
                  <input
                    id="cust-name"
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Business or individual name"
                    disabled={submitting}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="cust-address">Billing Address</label>
                  <textarea
                    id="cust-address"
                    rows={2}
                    value={form.billingAddress}
                    onChange={(e) => setForm({ ...form, billingAddress: e.target.value })}
                    placeholder="Street, locality, city, state, PIN code"
                    disabled={submitting}
                  />
                </div>

                <div className="form-grid-2">
                  <div className="form-field">
                    <label htmlFor="cust-contact">Contact Person</label>
                    <input
                      id="cust-contact"
                      type="text"
                      value={form.contactPerson}
                      onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                      placeholder="Primary contact name"
                      disabled={submitting}
                    />
                  </div>

                  <div className="form-field">
                    <label htmlFor="cust-gstin">GSTIN (Optional)</label>
                    <input
                      id="cust-gstin"
                      type="text"
                      maxLength={20}
                      value={form.gstin}
                      onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                      placeholder="Leave blank if not applicable"
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="form-grid-2">
                  <div className="form-field">
                    <label htmlFor="cust-phone">Phone</label>
                    <input
                      id="cust-phone"
                      type="tel"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      placeholder="+91 98765 43210"
                      disabled={submitting}
                    />
                  </div>

                  <div className="form-field">
                    <label htmlFor="cust-email">Email</label>
                    <input
                      id="cust-email"
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      placeholder="accounts@customer.in"
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="button-row">
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    {submitting
                      ? 'Saving...'
                      : modalMode === 'create'
                        ? 'Create Customer'
                        : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={closeModal}
                    disabled={submitting}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

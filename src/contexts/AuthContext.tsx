import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { AUTH_ENABLED } from '../config/auth';
import { supabaseConfig } from '../config/env';
import { getSupabaseClient } from '../lib/supabase';
import type { CompanyFormInput, CompanyProfile } from '../types/domain';

export type AuthStatus =
  | 'unconfigured'
  | 'loading'
  | 'unauthenticated'
  | 'needs_company_setup'
  | 'error'
  | 'ready';

interface AuthContextValue {
  status: AuthStatus;
  isDevBypass: boolean;
  session: Session | null;
  user: User | null;
  company: CompanyProfile | null;
  errorMessage: string | null;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  createCompany: (input: CompanyFormInput) => Promise<{ error: string | null }>;
  updateCompany: (input: CompanyFormInput) => Promise<{ error: string | null }>;
  refreshCompany: () => Promise<void>;
}

const DEV_COMPANY_STORAGE_KEY = 'ledgerly_dev_company_v1';

const DEFAULT_DEV_COMPANY: CompanyProfile = {
  id: 'dev-preview-company',
  name: 'My Company',
  address: '',
  contact_email: '',
  contact_phone: '',
  gstin: '',
  msme_number: '',
  qr_code_url: '',
  invoice_prefix: 'INV-',
  invoice_padding: 3,
  default_currency: 'INR',
  payment_instructions: '',
  created_at: new Date(0).toISOString(),
  updated_at: new Date(0).toISOString(),
};

function readDevCompany(): CompanyProfile {
  try {
    const raw = localStorage.getItem(DEV_COMPANY_STORAGE_KEY);
    if (!raw) return DEFAULT_DEV_COMPANY;
    return { ...DEFAULT_DEV_COMPANY, ...(JSON.parse(raw) as Partial<CompanyProfile>) };
  } catch {
    return DEFAULT_DEV_COMPANY;
  }
}

function formatSupabaseError(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (err && typeof err === 'object') {
    const record = err as { code?: string; message?: string; details?: string; hint?: string };
    const parts = [record.message, record.details, record.hint].filter(
      (part): part is string => typeof part === 'string' && part.trim().length > 0,
    );
    const code = typeof record.code === 'string' && record.code.trim() ? record.code.trim() : '';
    const base = parts.join(' — ') || 'Unable to load company profile from Supabase.';

    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === 'PGRST202' ||
      base.includes('does not exist') ||
      base.includes('Could not find the table') ||
      base.includes('Could not find the function')
    ) {
      return `${base} (Verify that Supabase migrations 0001–0010 have been applied in the SQL Editor.)`;
    }
    return code ? `[${code}] ${base}` : base;
  }
  return 'Unable to load company profile from Supabase.';
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() => {
    if (!AUTH_ENABLED) return 'ready';
    return supabaseConfig.isConfigured ? 'loading' : 'unconfigured';
  });
  const [session, setSession] = useState<Session | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(() =>
    AUTH_ENABLED ? null : readDevCompany(),
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadCompanyForSession = useCallback(async (activeSession: Session | null) => {
    if (!AUTH_ENABLED) {
      setCompany(readDevCompany());
      setErrorMessage(null);
      setStatus('ready');
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setStatus('unconfigured');
      return;
    }

    if (!activeSession?.user) {
      setCompany(null);
      setErrorMessage(null);
      setStatus('unauthenticated');
      return;
    }

    setStatus('loading');
    setErrorMessage(null);

    try {
      const { data: companyRow, error: companyError } = await supabase
        .from('companies')
        .select('*')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (companyError) {
        throw companyError;
      }

      if (companyRow) {
        setCompany(companyRow as CompanyProfile);
        setStatus('ready');
        return;
      }

      setCompany(null);
      setStatus('needs_company_setup');
    } catch (err) {
      setErrorMessage(formatSupabaseError(err));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!AUTH_ENABLED) {
      setStatus('ready');
      setCompany(readDevCompany());
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setStatus('unconfigured');
      return;
    }

    let mounted = true;

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error) {
          setErrorMessage(error.message);
          setStatus('error');
          return;
        }
        setSession(data.session);
        void loadCompanyForSession(data.session);
      })
      .catch((err) => {
        if (!mounted) return;
        setErrorMessage(err instanceof Error ? err.message : 'Failed to initialize session.');
        setStatus('error');
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      void loadCompanyForSession(nextSession);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadCompanyForSession]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!AUTH_ENABLED) {
      setStatus('ready');
      return { error: null };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        error:
          'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.',
      };
    }

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      return { error: error.message };
    }

    return { error: null };
  }, []);

  const signOut = useCallback(async () => {
    if (!AUTH_ENABLED) {
      setStatus('ready');
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;
    await supabase.auth.signOut();
    setSession(null);
    setCompany(null);
    setErrorMessage(null);
    setStatus('unauthenticated');
  }, []);

  const createCompany = useCallback(
    async (input: CompanyFormInput) => {
      if (!AUTH_ENABLED) {
        return { error: 'Company creation requires authentication to be enabled.' };
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        return { error: 'Supabase is not configured.' };
      }

      const { error } = await supabase.rpc('create_single_company', {
        p_name: input.name,
        p_address: input.address,
        p_contact_email: input.contactEmail,
        p_contact_phone: input.contactPhone,
        p_default_currency: input.defaultCurrency,
        p_payment_instructions: input.paymentInstructions,
      });

      if (error) {
        return { error: error.message };
      }

      await loadCompanyForSession(session);
      return { error: null };
    },
    [loadCompanyForSession, session],
  );

  const updateCompany = useCallback(
    async (input: CompanyFormInput) => {
      if (!AUTH_ENABLED) {
        const nextCompany: CompanyProfile = {
          ...(company ?? DEFAULT_DEV_COMPANY),
          name: input.name.trim(),
          address: input.address.trim(),
          contact_email: input.contactEmail.trim(),
          contact_phone: input.contactPhone.trim(),
          gstin: (input.gstin ?? '').trim().toUpperCase(),
          msme_number: (input.msmeNumber ?? '').trim().toUpperCase(),
          qr_code_url: (input.qrCodeUrl ?? '').trim(),
          invoice_prefix: input.invoicePrefix ?? 'INV-',
          invoice_padding: Math.min(8, Math.max(1, Number(input.invoicePadding) || 3)),
          default_currency: input.defaultCurrency.trim().toUpperCase(),
          payment_instructions: input.paymentInstructions.trim(),
          updated_at: new Date().toISOString(),
        };
        localStorage.setItem(DEV_COMPANY_STORAGE_KEY, JSON.stringify(nextCompany));
        setCompany(nextCompany);
        return { error: null };
      }

      const supabase = getSupabaseClient();
      if (!supabase || !company) {
        return { error: 'No active company loaded.' };
      }

      const { data, error } = await supabase
        .from('companies')
        .update({
          name: input.name.trim(),
          address: input.address.trim(),
          contact_email: input.contactEmail.trim(),
          contact_phone: input.contactPhone.trim(),
          gstin: (input.gstin ?? '').trim().toUpperCase(),
          msme_number: (input.msmeNumber ?? '').trim().toUpperCase(),
          qr_code_url: (input.qrCodeUrl ?? '').trim(),
          invoice_prefix: input.invoicePrefix ?? 'INV-',
          invoice_padding: Math.min(8, Math.max(1, Number(input.invoicePadding) || 3)),
          default_currency: input.defaultCurrency.trim().toUpperCase(),
          payment_instructions: input.paymentInstructions.trim(),
        })
        .eq('id', company.id)
        .select('*')
        .single();

      if (error) {
        return { error: error.message };
      }

      setCompany(data as CompanyProfile);
      return { error: null };
    },
    [company],
  );

  const refreshCompany = useCallback(async () => {
    await loadCompanyForSession(session);
  }, [loadCompanyForSession, session]);

  return (
    <AuthContext.Provider
      value={{
        status,
        isDevBypass: !AUTH_ENABLED,
        session,
        user: session?.user ?? null,
        company,
        errorMessage,
        signIn,
        signOut,
        createCompany,
        updateCompany,
        refreshCompany,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

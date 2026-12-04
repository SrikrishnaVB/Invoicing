-- Phase 8: SECURITY INVOKER create_single_company RPC matching app call signature
-- Apply this migration after 0011_company_owner_isolation.sql.

create or replace function public.create_single_company(
  p_name text,
  p_address text default '',
  p_contact_email text default '',
  p_contact_phone text default '',
  p_default_currency text default '',
  p_payment_instructions text default ''
)
returns public.companies
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid;
  v_company public.companies;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required to create a company.';
  end if;

  if char_length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Company name is required.';
  end if;

  if char_length(trim(coalesce(p_default_currency, ''))) not between 3 and 10 then
    raise exception 'A valid default currency code is required.';
  end if;

  perform pg_advisory_xact_lock(hashtext('ledgerly_owner_company_' || v_user_id::text));

  if exists (select 1 from public.companies where owner_id = v_user_id) then
    raise exception 'This account already owns a company profile.';
  end if;

  insert into public.companies (
    owner_id,
    name,
    address,
    contact_email,
    contact_phone,
    default_currency,
    payment_instructions
  )
  values (
    v_user_id,
    trim(p_name),
    trim(coalesce(p_address, '')),
    trim(coalesce(p_contact_email, '')),
    trim(coalesce(p_contact_phone, '')),
    upper(trim(p_default_currency)),
    trim(coalesce(p_payment_instructions, ''))
  )
  returning * into v_company;

  return v_company;
end;
$$;

revoke all on function public.create_single_company(text, text, text, text, text, text) from public;
revoke all on function public.create_single_company(text, text, text, text, text, text) from anon;
grant execute on function public.create_single_company(text, text, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';

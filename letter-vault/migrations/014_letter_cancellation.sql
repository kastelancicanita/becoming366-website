-- Letter Vault: customer cancellation (staging/preview — apply before deploy)

alter table public.letter_vault_letters
  add column if not exists cancelled_at timestamptz;

alter table public.letter_vault_letters
  drop constraint if exists letter_vault_letters_status_check;

alter table public.letter_vault_letters
  add constraint letter_vault_letters_status_check
  check (status in (
    'SEALED', 'PROCESSING', 'SENT', 'DELIVERED',
    'BOUNCED', 'BLOCKED', 'FAILED', 'RETRY_REQUIRED',
    'AWAITING_DELIVERY_EMAIL', 'CANCELLED'
  ));

update public.letter_vault_schema_meta
set schema_version = 'phase8_cancellation',
    updated_at = now()
where singleton = true;

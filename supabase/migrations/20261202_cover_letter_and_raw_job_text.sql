-- Migration: Cover Letter & Personal Note (PDF + text) and Raw Job Text persistence
-- Run this SQL in your Supabase SQL Editor if not already applied.

-- Allow pasted-text jobs without a URL while keeping UNIQUE deduplication on non-null URLs
alter table public.jobs
  alter column url drop not null;

alter table public.jobs
  add column if not exists input_type text not null default 'url'
    check (input_type in ('url', 'text'));

alter table public.jobs
  add column if not exists cover_letter_text text;

alter table public.jobs
  add column if not exists personal_note_text text;

alter table public.jobs
  add column if not exists cover_letter_pdf_base64 text;

alter table public.jobs
  add column if not exists personal_note_pdf_base64 text;

alter table public.jobs
  add column if not exists cover_letter_updated_at timestamptz;

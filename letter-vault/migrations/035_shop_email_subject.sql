-- Add an optional shop download email subject.
-- Does not change Letter Vault tables.
-- Apply in the Supabase SQL editor on letter-vault-staging only.
-- Do not run this against production from this change set.
-- Safe to run after 033 and 034. Existing non-empty subjects and notes are left as they are.

alter table public.products
  add column if not exists email_note text;

alter table public.products
  add column if not exists email_subject text;

comment on column public.products.email_note is
  'Personal note placed under the payment confirmation in the shop download email. Edit this column to change the note. Not returned to the browser.';

comment on column public.products.email_subject is
  'Optional shop download email subject. Empty means the Worker uses Your [product name] is here. Not returned to the browser.';

update public.products
set email_note = 'Thank you for buying the planner. Start with the read-me, pick the format that suits you, and give Day 1 a go. It''s undated on purpose, so if life gets in the way, you just turn the page and keep going.'
where id = 'planner_366_days_becoming_her'
  and (email_note is null or btrim(email_note) = '');

update public.products
set email_note = 'Thank you for getting both. My honest suggestion: read the first chapter of the book tonight, open the planner tomorrow morning. The book gives you the why, the planner gives you somewhere to actually do it.'
where id = 'bundle_planner_book'
  and (email_note is null or btrim(email_note) = '');

update public.products
set email_note = 'Thank you! Save the mobile version to your phone and open today''s number. One reminder, ten seconds, done. The printable cards are for the days you want it on paper, on your desk or your mirror.'
where id = 'daily_reminders_366'
  and (email_note is null or btrim(email_note) = '');

update public.products
set email_note = 'Thank you! Print, cut, and put them where you''ll actually see them. The mirror, the fridge, the car. Say them out loud if you can. It feels silly for about three days.'
where id = 'affirmation_cards_450'
  and (email_note is null or btrim(email_note) = '');

update public.products
set email_note = 'Thank you for buying my book. It''s the most personal thing I''ve made. Take your time with it, and use the workbook as you go. If something in it makes you stop and think, that''s exactly where to stay a little longer.'
where id = 'life_you_havent_lived_yet'
  and (email_note is null or btrim(email_note) = '');

update public.products
set email_subject = 'Your book is here: The Life You Haven''t Lived Yet'
where id = 'life_you_havent_lived_yet'
  and (email_subject is null or btrim(email_subject) = '');

update public.products
set email_subject = 'Your planner and book are here'
where id = 'bundle_planner_book'
  and (email_subject is null or btrim(email_subject) = '');

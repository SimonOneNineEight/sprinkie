-- Onboarding funnel (#170): what a new User did in the Onboarding, recorded
-- so the first App Store users show whether it works. First-party on
-- purpose: the privacy policy promises no analytics SDK.
--
-- page is 1-based (1-3 introduce the app, 4 writes the first Entry); it is
-- set for page_shown and skipped (the page Skip was tapped on) and null for
-- the two ways page 4 ends. utc_offset_minutes is the phone's offset at the
-- event, the one way the funnel query can tell a User's calendar days apart:
-- the server keeps no timezone, and an Entry's entry_date is chosen, not
-- when it was written. `at` is the server's clock, never the phone's.
create table onboarding_events (
    id bigint generated always as identity primary key,
    user_id uuid not null references users (id),
    event text not null check (event in ('page_shown', 'skipped', 'saved', 'later')),
    page smallint check (page between 1 and 4),
    utc_offset_minutes smallint not null check (utc_offset_minutes between -840 and 840),
    at timestamptz not null default now(),
    check ((event in ('page_shown', 'skipped')) = (page is not null))
);

create index onboarding_events_user_idx on onboarding_events (user_id);

alter table onboarding_events enable row level security;

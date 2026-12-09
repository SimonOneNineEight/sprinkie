-- The Onboarding funnel (#170): one row per User who signed up since the
-- launch, newest first. Run by hand in the Supabase SQL editor; at launch
-- scale the rows are read one by one, so there is no summary to trust.
--
-- Every duration counts from sign-up (users.created_at). Calendar days are
-- the User's own, from the UTC offset their phone sent with the Onboarding
-- events; a User with no events (the funnel unreachable, say) shows no
-- first return, since their days cannot be told apart.
--
-- Not sqlc input: api/queries is compiled by sqlc, this file never is.

with launch as (
    -- Accounts created before this are Simon's and the PM's, whose imported
    -- Entries would skew everything. Set to the release day.
    select timestamptz '2026-12-08 00:00+08' as since
),
signups as (
    select u.id, u.created_at
    from users u, launch
    where u.created_at >= launch.since
),
steps as (
    select
        e.user_id,
        (array_agg(e.utc_offset_minutes order by e.id))[1] as utc_offset_minutes,
        max(e.page) filter (where e.event = 'page_shown') as furthest_page,
        min(e.page) filter (where e.event = 'skipped') as skipped_from,
        (array_agg(e.event order by e.id) filter (where e.event in ('saved', 'later')))[1] as ended,
        min(e.at) filter (where e.event in ('saved', 'later')) as ended_at
    from onboarding_events e
    join signups s on s.id = e.user_id
    group by e.user_id
),
written as (
    select j.owner_id as user_id, en.created_at
    from entries en
    join journals j on j.id = en.journal_id
    join signups s on s.id = j.owner_id
)
select
    left(s.id::text, 8) as user,
    s.created_at as signed_up,
    st.utc_offset_minutes as utc_offset,
    st.furthest_page,
    st.skipped_from,
    -- quit: left before page 4 ended; blank: no events reached us at all.
    case when st.user_id is not null then coalesce(st.ended, 'quit') end as ended,
    st.ended_at - s.created_at as to_end,
    (select min(w.created_at) from written w where w.user_id = s.id) - s.created_at as to_first_entry,
    (
        select min(w.created_at)
        from written w
        where w.user_id = s.id
          and (w.created_at at time zone 'UTC' + make_interval(mins => st.utc_offset_minutes))::date
            > (s.created_at at time zone 'UTC' + make_interval(mins => st.utc_offset_minutes))::date
    ) - s.created_at as to_first_return,
    (select count(*) from written w where w.user_id = s.id) as entries
from signups s
left join steps st on st.user_id = s.id
order by s.created_at desc;

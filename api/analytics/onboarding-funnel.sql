-- The Onboarding funnel (#170), for Users who signed up since the launch.
-- Run by hand in the Supabase SQL editor. The last statement gives the
-- totals; to read Users row by row, swap it for the one in the comment at
-- the end.
--
-- Every duration counts from sign-up (users.created_at). Calendar days are
-- the User's own, from the UTC offset their phone sent with their first
-- Onboarding event; a User with no events (the funnel unreachable, say)
-- shows no first return, since their days cannot be told apart.
--
-- Not sqlc input: api/queries is compiled by sqlc, this file never is.

with launch as (
    -- Accounts created before this are Simon's, the PM's and test ones,
    -- whose Entries would skew everything. Set to the release time.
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
    select en.author_id as user_id, en.created_at
    from entries en
    join signups s on s.id = en.author_id
),
per_user as (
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
)
select
    count(*) as signups,
    count(*) filter (where furthest_page >= 1) as saw_page_1,
    count(*) filter (where furthest_page >= 2) as reached_page_2,
    count(*) filter (where furthest_page >= 3) as reached_page_3,
    count(*) filter (where furthest_page >= 4) as reached_page_4,
    count(*) filter (where skipped_from = 1) as skipped_from_1,
    count(*) filter (where skipped_from = 2) as skipped_from_2,
    count(*) filter (where skipped_from = 3) as skipped_from_3,
    count(*) filter (where ended = 'saved') as saved,
    count(*) filter (where ended = 'later') as later,
    count(*) filter (where ended = 'quit') as quit,
    count(*) filter (where ended is null) as no_events,
    count(to_first_entry) as wrote_an_entry,
    count(to_first_return) as came_back,
    percentile_cont(0.5) within group (order by to_first_entry) as median_to_first_entry,
    percentile_cont(0.5) within group (order by to_first_return) as median_to_first_return
from per_user;
-- Row by row instead: replace the select above (it is still part of the
-- WITH statement, so per_user only exists there) with
--   select * from per_user order by signed_up desc;

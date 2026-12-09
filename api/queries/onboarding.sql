-- name: InsertOnboardingEvent :exec
insert into onboarding_events (user_id, event, page, utc_offset_minutes)
values (@user_id::uuid, @event, sqlc.narg(page)::smallint, @utc_offset_minutes::smallint);

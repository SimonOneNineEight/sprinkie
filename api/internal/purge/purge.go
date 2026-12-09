// Package purge runs the account purge (#15): permanent deletion of every
// deactivated account whose 30-day grace has elapsed, cascading through
// Entries, Categories, Onboarding events, stored photo files, and the
// Supabase Auth user. Run by cmd/purge on a schedule; a run interrupted
// midway finishes on the next one, because every cascade step is idempotent.
package purge

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/SimonOneNineEight/sprinkie/api/gen/dbgen"
)

// ObjectStore is the storage slice the purge needs; storage.Client satisfies
// it.
type ObjectStore interface {
	Remove(ctx context.Context, paths []string) error
}

// AuthAdmin is the sign-in slice the purge needs; authadmin.Client satisfies
// it. Deleting a user that is already gone must succeed, so a rerun after an
// interrupted purge does not stall on it.
type AuthAdmin interface {
	DeleteUser(ctx context.Context, userID string) error
}

// GracePeriod is how long a deactivated account survives before the purge:
// domain policy, so it lives here rather than in the cmd shim.
const GracePeriod = 30 * 24 * time.Hour

// Run purges every account deactivated before the cutoff and returns how
// many it finished. The caller picks the cutoff (now minus GracePeriod in
// cmd/purge; tests pass a future cutoff to stand in for elapsed time).
//
// One account that fails, run after run (Auth refusing its sign-in, say),
// must not hold up the accounts behind it, which are owed their deletion
// too: Run carries on past it and returns every failure, each naming its
// account, which stays due for the next run.
func Run(ctx context.Context, queries dbgen.Querier, store ObjectStore, auth AuthAdmin, cutoff time.Time) (int, error) {
	due, err := queries.ListPurgeDue(ctx, pgtype.Timestamptz{Time: cutoff, Valid: true})
	if err != nil {
		return 0, err
	}
	purged := 0
	var failures []error
	for _, userID := range due {
		if err := purgeOne(ctx, queries, store, auth, userID); err != nil {
			failures = append(failures, fmt.Errorf("account %s: %w", userID, err))
			continue
		}
		purged++
	}
	return purged, errors.Join(failures...)
}

func purgeOne(ctx context.Context, queries dbgen.Querier, store ObjectStore, auth AuthAdmin, userID string) error {
	photoRows, err := queries.ListUserPhotoPaths(ctx, userID)
	if err != nil {
		return err
	}
	paths := make([]string, 0, len(photoRows)*2)
	for _, row := range photoRows {
		paths = append(paths, row.ObjectPath, row.ThumbPath)
	}
	// Purge is erasure, so a failed object removal aborts before any row
	// disappears: the paths stay recorded and the next run retries. (Removing
	// rows first would orphan the files in the bucket forever.)
	if err := store.Remove(ctx, paths); err != nil {
		return err
	}

	entries, err := queries.PurgeUserEntries(ctx, userID)
	if err != nil {
		return err
	}
	children, err := queries.PurgeUserChildCategories(ctx, userID)
	if err != nil {
		return err
	}
	parents, err := queries.PurgeUserParentCategories(ctx, userID)
	if err != nil {
		return err
	}
	if _, err := queries.PurgeUserColorRecents(ctx, userID); err != nil {
		return err
	}
	if _, err := queries.PurgeUserOnboardingEvents(ctx, userID); err != nil {
		return err
	}
	if _, err := queries.PurgeUserJournal(ctx, userID); err != nil {
		return err
	}

	// The sign-in account (email, Apple/Google identity) goes before the user
	// row, for the same reason as the audit line below: deleting the row
	// takes the account out of ListPurgeDue, so a sign-in deletion that
	// failed after it would never be retried (#163).
	if err := auth.DeleteUser(ctx, userID); err != nil {
		return err
	}

	// The durable trail records what the cascade covered — written before the
	// user row goes, because deleting that row removes the account from
	// ListPurgeDue and an unwritten audit line would never be retried. A crash
	// between the two leaves the account due once more; the rerun writes a
	// second, all-zero line, which honestly records the interruption.
	scope, _ := json.Marshal(map[string]int64{
		"photos":     int64(len(photoRows)),
		"entries":    entries,
		"categories": children + parents,
		"sign_in":    1,
	})
	if err := queries.InsertAccountAudit(ctx, dbgen.InsertAccountAuditParams{
		UserID: userID,
		Event:  "purged",
		Scope:  scope,
	}); err != nil {
		return err
	}
	_, err = queries.PurgeUserRow(ctx, userID)
	return err
}

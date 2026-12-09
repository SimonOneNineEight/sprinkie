package purge_test

// Fault injection only: the real cascade runs in the server package's
// TestPurgeCascadesEverything against local Supabase. A live Postgres cannot
// fail on exactly one cascade step, so each error branch gets a stub that
// fails on cue. The embedded interface stays nil: purge.Run must never call
// anything these overrides don't cover.

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/SimonOneNineEight/sprinkie/api/gen/dbgen"
	"github.com/SimonOneNineEight/sprinkie/api/internal/purge"
)

type failQ struct {
	dbgen.Querier
	failOn string
}

func (f failQ) err(step string) error {
	if f.failOn == step {
		return errors.New("boom")
	}
	return nil
}

func (f failQ) ListPurgeDue(context.Context, pgtype.Timestamptz) ([]string, error) {
	return []string{"11111111-1111-1111-1111-111111111111"}, f.err("due")
}
func (f failQ) ListUserPhotoPaths(context.Context, string) ([]dbgen.ListUserPhotoPathsRow, error) {
	return []dbgen.ListUserPhotoPathsRow{{ObjectPath: "u/e/a.jpg", ThumbPath: "u/e/a_thumb.jpg"}},
		f.err("photos")
}
func (f failQ) PurgeUserEntries(context.Context, string) (int64, error) {
	return 1, f.err("entries")
}
func (f failQ) PurgeUserChildCategories(context.Context, string) (int64, error) {
	return 1, f.err("children")
}
func (f failQ) PurgeUserParentCategories(context.Context, string) (int64, error) {
	return 1, f.err("parents")
}
func (f failQ) PurgeUserColorRecents(context.Context, string) (int64, error) {
	return 0, f.err("recents")
}
func (f failQ) PurgeUserOnboardingEvents(context.Context, string) (int64, error) {
	return 0, f.err("onboarding")
}
func (f failQ) PurgeUserJournal(context.Context, string) (int64, error) {
	return 1, f.err("journal")
}
func (f failQ) PurgeUserRow(context.Context, string) (int64, error) {
	return 1, f.err("user")
}
func (f failQ) InsertAccountAudit(context.Context, dbgen.InsertAccountAuditParams) error {
	return f.err("audit")
}

type stubStore struct{ err error }

func (s stubStore) Remove(context.Context, []string) error { return s.err }

type stubAuth struct{ err error }

func (s stubAuth) DeleteUser(context.Context, string) error { return s.err }

// rowWatch records whether the user row was deleted, to prove a failed
// sign-in deletion leaves the account due for the next run.
type rowWatch struct {
	failQ
	rowDeleted *bool
}

func (r rowWatch) PurgeUserRow(ctx context.Context, id string) (int64, error) {
	*r.rowDeleted = true
	return r.failQ.PurgeUserRow(ctx, id)
}

func TestRunFailsClosedOnEachStep(t *testing.T) {
	for _, step := range []string{
		"due", "photos", "entries", "children", "parents", "recents", "onboarding", "journal", "user", "audit",
	} {
		t.Run(step, func(t *testing.T) {
			_, err := purge.Run(t.Context(), failQ{failOn: step}, stubStore{}, stubAuth{}, time.Now())
			if err == nil {
				t.Fatalf("step %q: err = nil, want failure", step)
			}
		})
	}
}

func TestRunCounts(t *testing.T) {
	purged, err := purge.Run(t.Context(), failQ{}, stubStore{}, stubAuth{}, time.Now())
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	if purged != 1 {
		t.Fatalf("purged = %d, want 1", purged)
	}
}

func TestRunAbortsBeforeRowsWhenObjectRemovalFails(t *testing.T) {
	// Erasure means the files go first: a storage failure must leave every
	// row (and the account's due status) intact for the next run.
	_, err := purge.Run(t.Context(), failQ{}, stubStore{err: errors.New("boom")}, stubAuth{}, time.Now())
	if err == nil {
		t.Fatal("err = nil, want the storage failure to abort the purge")
	}
}

func TestRunKeepsTheAccountDueWhenSignInDeletionFails(t *testing.T) {
	// The sign-in account goes before the user row: once the row is gone the
	// account leaves ListPurgeDue, and a sign-in that failed to delete would
	// then outlive the purge forever.
	deleted := false
	_, err := purge.Run(t.Context(), rowWatch{rowDeleted: &deleted}, stubStore{}, stubAuth{err: errors.New("boom")}, time.Now())
	if err == nil {
		t.Fatal("err = nil, want the sign-in deletion failure to abort the purge")
	}
	if deleted {
		t.Error("user row deleted although the sign-in account survived")
	}
}

// twoDue lists two accounts and records whose user row was deleted.
type twoDue struct {
	failQ
	deleted *[]string
}

func (q twoDue) ListPurgeDue(context.Context, pgtype.Timestamptz) ([]string, error) {
	return []string{"stuck", "next"}, nil
}

func (q twoDue) PurgeUserRow(_ context.Context, id string) (int64, error) {
	*q.deleted = append(*q.deleted, id)
	return 1, nil
}

// failFor refuses the sign-in deletion of one account only.
type failFor struct{ id string }

func (f failFor) DeleteUser(_ context.Context, id string) error {
	if id == f.id {
		return errors.New("boom")
	}
	return nil
}

func TestRunPurgesPastAnAccountThatKeepsFailing(t *testing.T) {
	// One account whose sign-in Auth refuses on every run must not hold up
	// the accounts behind it: they are owed their deletion too.
	var deleted []string
	purged, err := purge.Run(t.Context(), twoDue{deleted: &deleted}, stubStore{}, failFor{id: "stuck"}, time.Now())
	if err == nil || !strings.Contains(err.Error(), "stuck") {
		t.Fatalf("err = %v, want the stuck account's failure, naming it", err)
	}
	if purged != 1 {
		t.Errorf("purged = %d, want 1", purged)
	}
	if len(deleted) != 1 || deleted[0] != "next" {
		t.Errorf("user rows deleted = %v, want only next", deleted)
	}
}

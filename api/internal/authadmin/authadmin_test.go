package authadmin

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The happy path runs against real local Supabase Auth in the server suite's
// TestPurgeCascadesEverything; these drive the client's own branches.

func fakeAuth(t *testing.T, status int, seen *http.Request) *Client {
	return fakeAuthBody(t, status, "", seen)
}

func fakeAuthBody(t *testing.T, status int, body string, seen *http.Request) *Client {
	t.Helper()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if seen != nil {
			*seen = *r
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(ts.Close)
	return New(ts.URL, "test-key")
}

func TestDeleteUserSendsTheAdminCall(t *testing.T) {
	var seen http.Request
	c := fakeAuth(t, http.StatusOK, &seen)
	if err := c.DeleteUser(context.Background(), "u-1"); err != nil {
		t.Fatalf("DeleteUser = %v", err)
	}
	if seen.Method != http.MethodDelete || seen.URL.Path != "/admin/users/u-1" {
		t.Errorf("request = %s %s, want DELETE /admin/users/u-1", seen.Method, seen.URL.Path)
	}
	if seen.Header.Get("apikey") != "test-key" || seen.Header.Get("Authorization") != "Bearer test-key" {
		t.Errorf("auth headers = %q / %q", seen.Header.Get("apikey"), seen.Header.Get("Authorization"))
	}
}

func TestDeleteUserTreatsAlreadyGoneAsDone(t *testing.T) {
	// A purge interrupted after this call reruns it; the user is gone by then.
	c := fakeAuthBody(t, http.StatusNotFound, `{"code":404,"error_code":"user_not_found","msg":"User not found"}`, nil)
	if err := c.DeleteUser(context.Background(), "u-1"); err != nil {
		t.Fatalf("DeleteUser on a missing user = %v, want nil", err)
	}
}

func TestDeleteUserRejectsAnUnroutedNotFound(t *testing.T) {
	// A wrong base URL also answers 404; it must fail, not pass as deleted.
	c := fakeAuthBody(t, http.StatusNotFound, `{"message":"no Route matched with those values"}`, nil)
	if err := c.DeleteUser(context.Background(), "u-1"); err == nil {
		t.Fatal("DeleteUser accepted a 404 that was not user_not_found")
	}
}

func TestDeleteUserRejectsOtherFailures(t *testing.T) {
	for _, status := range []int{http.StatusUnauthorized, http.StatusForbidden, http.StatusInternalServerError} {
		if err := fakeAuth(t, status, nil).DeleteUser(context.Background(), "u-1"); err == nil {
			t.Errorf("DeleteUser accepted a %d", status)
		}
	}
}

func TestDeleteUserReportsWhatAuthSaid(t *testing.T) {
	// The purge job's log is all an operator has: a bad key and a database
	// constraint both answer non-2xx, and only Auth's message tells them apart.
	c := fakeAuthBody(t, http.StatusInternalServerError, `{"code":500,"msg":"Database error deleting user"}`, nil)
	err := c.DeleteUser(context.Background(), "u-1")
	if err == nil || !strings.Contains(err.Error(), "Database error deleting user") {
		t.Fatalf("err = %v, want Auth's message in it", err)
	}
}

func TestDeleteUserRejectsUnreachableHost(t *testing.T) {
	if err := New("http://127.0.0.1:1", "test-key").DeleteUser(context.Background(), "u-1"); err == nil {
		t.Fatal("DeleteUser reached an unreachable host")
	}
}

func TestDeleteUserEscapesTheID(t *testing.T) {
	var seen http.Request
	c := fakeAuth(t, http.StatusOK, &seen)
	if err := c.DeleteUser(context.Background(), "a/../b"); err != nil {
		t.Fatalf("DeleteUser = %v", err)
	}
	if seen.URL.EscapedPath() != "/admin/users/a%2F..%2Fb" {
		t.Errorf("path = %s, want the id as one escaped segment", seen.URL.EscapedPath())
	}
}

func TestDeleteUserRejectsInvalidURL(t *testing.T) {
	if err := New("http://bad host/\x00", "test-key").DeleteUser(context.Background(), "u-1"); err == nil {
		t.Fatal("DeleteUser accepted an invalid URL")
	}
}

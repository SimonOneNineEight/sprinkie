package server_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func recordOnboardingEvent(t *testing.T, ts *httptest.Server, token string, body map[string]any) *http.Response {
	t.Helper()
	payload, _ := json.Marshal(body)
	req, err := http.NewRequest(http.MethodPost, ts.URL+"/onboarding-events", bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("build request: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST /onboarding-events: %v", err)
	}
	return resp
}

type storedOnboardingEvent struct {
	event  string
	page   *int16
	offset int16
}

func onboardingEventsOf(t *testing.T, userID string) []storedOnboardingEvent {
	t.Helper()
	rows, err := testPool(t, testDatabaseURL()).Query(t.Context(),
		"select event, page, utc_offset_minutes from onboarding_events where user_id = $1 order by id", userID)
	if err != nil {
		t.Fatalf("list onboarding events: %v", err)
	}
	defer rows.Close()
	var events []storedOnboardingEvent
	for rows.Next() {
		var e storedOnboardingEvent
		if err := rows.Scan(&e.event, &e.page, &e.offset); err != nil {
			t.Fatalf("scan onboarding event: %v", err)
		}
		events = append(events, e)
	}
	return events
}

func TestOnboardingEventsRequireAToken(t *testing.T) {
	ts := newTestServer(t)
	checkStatus(t, recordOnboardingEvent(t, ts, "", map[string]any{"event": "later", "utcOffsetMinutes": 480}), http.StatusUnauthorized)
}

func TestOnboardingEventsAreStoredWithTheAccount(t *testing.T) {
	ts := newTestServer(t)
	token := signUpTestUser(t)
	postMe(t, ts, token).Body.Close()

	for _, body := range []map[string]any{
		{"event": "pageShown", "page": 1, "utcOffsetMinutes": 480},
		{"event": "skipped", "page": 1, "utcOffsetMinutes": 480},
		{"event": "pageShown", "page": 4, "utcOffsetMinutes": 480},
		{"event": "saved", "utcOffsetMinutes": -300},
	} {
		checkStatus(t, recordOnboardingEvent(t, ts, token, body), http.StatusNoContent)
	}

	got := onboardingEventsOf(t, tokenSub(t, token))
	want := []struct {
		event  string
		page   int16
		offset int16
	}{
		{"page_shown", 1, 480}, {"skipped", 1, 480}, {"page_shown", 4, 480}, {"saved", 0, -300},
	}
	if len(got) != len(want) {
		t.Fatalf("stored %d events, want %d", len(got), len(want))
	}
	for i, w := range want {
		page := int16(0)
		if got[i].page != nil {
			page = *got[i].page
		}
		if got[i].event != w.event || page != w.page || got[i].offset != w.offset {
			t.Errorf("event %d = %s page %d offset %d, want %s page %d offset %d",
				i, got[i].event, page, got[i].offset, w.event, w.page, w.offset)
		}
	}
}

func TestOnboardingEventsRejectAPageThatDoesNotFit(t *testing.T) {
	ts := newTestServer(t)
	token := signUpTestUser(t)
	postMe(t, ts, token).Body.Close()

	for name, body := range map[string]map[string]any{
		"pageShown without a page": {"event": "pageShown", "utcOffsetMinutes": 480},
		"skipped without a page":   {"event": "skipped", "utcOffsetMinutes": 480},
		"saved with a page":        {"event": "saved", "page": 4, "utcOffsetMinutes": 480},
		"later with a page":        {"event": "later", "page": 4, "utcOffsetMinutes": 480},
		"page 0":                   {"event": "pageShown", "page": 0, "utcOffsetMinutes": 480},
		"page 5":                   {"event": "pageShown", "page": 5, "utcOffsetMinutes": 480},
		"offset past +14h":         {"event": "later", "utcOffsetMinutes": 841},
		"offset past -14h":         {"event": "later", "utcOffsetMinutes": -841},
		"unknown event":            {"event": "finished", "utcOffsetMinutes": 480},
	} {
		t.Run(name, func(t *testing.T) {
			checkStatus(t, recordOnboardingEvent(t, ts, token, body), http.StatusBadRequest)
		})
	}
	if events := onboardingEventsOf(t, tokenSub(t, token)); len(events) != 0 {
		t.Errorf("rejected events were stored: %+v", events)
	}
}

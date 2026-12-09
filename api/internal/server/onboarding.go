package server

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/SimonOneNineEight/sprinkie/api/gen/apigen"
	"github.com/SimonOneNineEight/sprinkie/api/gen/dbgen"
	"github.com/SimonOneNineEight/sprinkie/api/internal/auth"
)

// onboardingEvents maps the contract's event names to the stored ones.
var onboardingEvents = map[apigen.OnboardingEventEvent]string{
	apigen.PageShown: "page_shown",
	apigen.Skipped:   "skipped",
	apigen.Saved:     "saved",
	apigen.Later:     "later",
}

// RecordOnboardingEvent stores one step of the Onboarding funnel (#170).
// A step names its page exactly when it happens on one: pageShown and
// skipped do, the two ways page 4 ends do not.
func (h handlers) RecordOnboardingEvent(ctx context.Context, request apigen.RecordOnboardingEventRequestObject) (apigen.RecordOnboardingEventResponseObject, error) {
	body := request.Body
	event, known := onboardingEvents[body.Event]
	if !known {
		return apigen.RecordOnboardingEvent400JSONResponse{Message: "event must be pageShown, skipped, saved or later"}, nil
	}
	onPage := body.Event == apigen.PageShown || body.Event == apigen.Skipped
	if onPage != (body.Page != nil) {
		return apigen.RecordOnboardingEvent400JSONResponse{Message: "page is required for pageShown and skipped, and only for them"}, nil
	}
	var page pgtype.Int2
	if body.Page != nil {
		if *body.Page < 1 || *body.Page > 4 {
			return apigen.RecordOnboardingEvent400JSONResponse{Message: "page must be 1 to 4"}, nil
		}
		page = pgtype.Int2{Int16: int16(*body.Page), Valid: true}
	}
	// UTC offsets run from -12:00 to +14:00; ±14 hours bounds both sides.
	if body.UtcOffsetMinutes < -840 || body.UtcOffsetMinutes > 840 {
		return apigen.RecordOnboardingEvent400JSONResponse{Message: "utcOffsetMinutes must be -840 to 840"}, nil
	}
	if err := h.queries.InsertOnboardingEvent(ctx, dbgen.InsertOnboardingEventParams{
		UserID:           auth.UserID(ctx),
		Event:            event,
		Page:             page,
		UtcOffsetMinutes: int16(body.UtcOffsetMinutes),
	}); err != nil {
		return apigen.RecordOnboardingEvent500JSONResponse(h.failure(ctx, "recording the onboarding event failed", err)), nil
	}
	return apigen.RecordOnboardingEvent204Response{}, nil
}

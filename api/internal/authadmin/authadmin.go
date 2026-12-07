// Package authadmin is the API's client for Supabase Auth's admin surface.
// The purge uses it to delete the sign-in account itself (email, Apple and
// Google identities), which no table of ours references (#163).
package authadmin

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

type Client struct {
	baseURL   string
	secretKey string
	client    *http.Client
}

// New takes the auth REST base (…/auth/v1) and the project's secret key.
func New(baseURL, secretKey string) *Client {
	return &Client{
		baseURL:   baseURL,
		secretKey: secretKey,
		client:    &http.Client{Timeout: 15 * time.Second},
	}
}

// DeleteUser removes a Supabase Auth user. A user that is already gone counts
// as deleted, so a purge rerun after an interruption goes through. Only Auth's
// own user_not_found counts: a bare 404 is just as likely a wrong base URL,
// and treating that as success would stop deleting anyone, silently.
func (c *Client) DeleteUser(ctx context.Context, userID string) error {
	path := "/admin/users/" + url.PathEscape(userID)
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, c.baseURL+path, nil)
	if err != nil {
		return err
	}
	// As in storage: the gateway exchanges the apikey for a service JWT.
	req.Header.Set("Authorization", "Bearer "+c.secretKey)
	req.Header.Set("apikey", c.secretKey)
	resp, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		var body struct {
			ErrorCode string `json:"error_code"`
		}
		if json.NewDecoder(resp.Body).Decode(&body) == nil && body.ErrorCode == "user_not_found" {
			return nil
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return fmt.Errorf("auth DELETE %s responded %d", path, resp.StatusCode)
	}
	return nil
}

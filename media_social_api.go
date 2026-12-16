package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	socialGraph   = "https://graph.facebook.com/v27.0/"
	socialUpload  = "https://rupload.facebook.com/ig-api-upload/v27.0/"
	socialProfile = "https://api.linkedin.com/v2/userinfo"
	socialPosts   = "https://api.linkedin.com/rest/posts"
)

var (
	errSocialAPI     = errors.New("The service could not confirm this request. Check the token, permissions and account eligibility.")
	errSocialAccount = errors.New("The connected account changed or cannot be verified. Disconnect and verify the account again.")
	socialNumeric    = regexp.MustCompile(`^[1-9][0-9]{0,31}$`)
	socialPostURN    = regexp.MustCompile(`^urn:li:(share|ugcPost):[1-9][0-9]{0,31}$`)
	socialHandle     = regexp.MustCompile(`^[a-zA-Z0-9_.]{1,30}$`)
	socialToken      = regexp.MustCompile(`^[a-zA-Z0-9._~+/=-]{12,}$`)
)

type socialAPI struct {
	transport http.RoundTripper
	token     string
}

// Only package constants and validated decimal IDs form endpoints. Never
// follow redirects or expose provider bodies, token-bearing errors or headers.
func (s socialAPI) call(ctx context.Context, endpoint, mime string, body []byte, out any) error {
	method, auth, timeout := "GET", "Bearer ", 20*time.Second
	if body != nil {
		method = "POST"
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, bytes.NewReader(body))
	if err != nil {
		return errSocialAPI
	}
	switch {
	case endpoint == socialPosts:
		req.Header.Set("Linkedin-Version", "202611")
		req.Header.Set("X-RestLi-Protocol-Version", "2.0.0")
	case strings.HasPrefix(endpoint, socialUpload):
		auth = "OAuth "
		timeout = 3 * time.Minute
		req.Header.Set("offset", "0")
		req.Header.Set("file_size", strconv.Itoa(len(body)))
	case endpoint == socialProfile, strings.HasPrefix(endpoint, socialGraph):
	default:
		return errSocialAPI
	}
	if mime != "" {
		req.Header.Set("Content-Type", mime)
	}
	req.Header.Set("Authorization", auth+s.token)
	c := http.Client{Timeout: timeout, Transport: s.transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	r, err := c.Do(req)
	if err != nil {
		return errSocialAPI
	}
	defer r.Body.Close()
	if endpoint == socialPosts {
		ids := r.Header.Values("X-RestLi-Id")
		if r.StatusCode != http.StatusCreated || len(ids) != 1 || !socialPostURN.MatchString(ids[0]) {
			return errSocialAPI
		}
		*out.(*string) = ids[0]
		return nil
	}
	if r.StatusCode != http.StatusOK {
		return errSocialAPI
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, 65537))
	if err != nil || len(data) > 65536 || json.Unmarshal(data, out) != nil {
		return errSocialAPI
	}
	return nil
}

type socialAccount struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Page string `json:"page,omitempty"`
}

func (s socialAPI) account(ctx context.Context, dest string) (socialAccount, error) {
	var a socialAccount
	if len(s.token) > 8192 || !socialToken.MatchString(s.token) {
		return a, errSocialAPI
	}
	if dest == "linkedin" {
		var profile struct{ Sub, Name string }
		if err := s.call(ctx, socialProfile, "", nil, &profile); err != nil {
			return a, err
		}
		if !providerID.MatchString(profile.Sub) || len(profile.Name) > 280 || strings.TrimSpace(profile.Name) == "" || strings.Contains(profile.Name, s.token) || strings.IndexFunc(profile.Name, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) }) != -1 {
			return a, errSocialAccount
		}
		a.ID, a.Name = profile.Sub, profile.Name
	} else if dest == "instagram" {
		var page struct {
			ID      string
			Account struct{ ID, Username string } `json:"instagram_business_account"`
		}
		fields := url.QueryEscape("id,instagram_business_account{id,username}")
		if err := s.call(ctx, socialGraph+"me?fields="+fields, "", nil, &page); err != nil {
			return a, err
		}
		if !socialNumeric.MatchString(page.ID) || !socialNumeric.MatchString(page.Account.ID) || !socialHandle.MatchString(page.Account.Username) {
			return a, errSocialAccount
		}
		a.ID, a.Name, a.Page = page.Account.ID, "@"+page.Account.Username, page.ID
	} else {
		return a, errSocialAccount
	}
	if strings.Contains(a.ID, s.token) || strings.Contains(a.Name, s.token) || strings.Contains(a.Page, s.token) {
		return socialAccount{}, errSocialAccount
	}
	return a, nil
}

func (s socialAPI) form(ctx context.Context, path string, fields url.Values) (string, error) {
	var result struct{ ID string }
	err := s.call(ctx, socialGraph+path, "application/x-www-form-urlencoded", []byte(fields.Encode()), &result)
	if err != nil || !socialNumeric.MatchString(result.ID) {
		return "", errSocialAPI
	}
	return result.ID, nil
}

func (s socialAPI) upload(ctx context.Context, id, caption string, video []byte) (string, error) {
	if !socialNumeric.MatchString(id) || len(video) == 0 {
		return "", errSocialAPI
	}
	container, err := s.form(ctx, id+"/media", url.Values{
		"media_type": {"REELS"}, "upload_type": {"resumable"}, "share_to_feed": {"false"}, "caption": {caption},
	})
	if err != nil {
		return "", err
	}
	var result struct{ Success bool }
	// Disregard any upload URI from the response.
	if err := s.call(ctx, socialUpload+container, "application/octet-stream", video, &result); err != nil || !result.Success {
		return "", errSocialAPI
	}
	return container, nil
}

func (s socialAPI) processing(ctx context.Context, id string) (string, error) {
	if !socialNumeric.MatchString(id) {
		return "", errSocialAPI
	}
	var result struct {
		ID     string
		Status string `json:"status_code"`
	}
	if err := s.call(ctx, socialGraph+id+"?fields=id,status_code", "", nil, &result); err != nil || result.ID != id {
		return "", errSocialAPI
	}
	switch result.Status {
	case "FINISHED":
		return "ready", nil
	case "IN_PROGRESS":
		return "processing", nil
	case "EXPIRED", "ERROR":
		return "failed", nil
	case "PUBLISHED":
		return "uncertain", nil
	default:
		return "", errSocialAPI
	}
}

// Encode the approved copy as literal text in LinkedIn's little grammar.
// A draft cannot create a rich person or organisation mention.
func linkedInLiteral(text string) string {
	var b strings.Builder
	for _, r := range text {
		if strings.ContainsRune("\\|{}@[]()<>#*_~", r) {
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return b.String()
}

func (s socialAPI) publish(ctx context.Context, dest, id, text, container string) (string, error) {
	if dest == "instagram" && socialNumeric.MatchString(id) && socialNumeric.MatchString(container) {
		return s.form(ctx, id+"/media_publish", url.Values{"creation_id": {container}})
	}
	if dest != "linkedin" || !providerID.MatchString(id) {
		return "", errSocialAPI
	}
	body, _ := json.Marshal(map[string]any{
		"author": "urn:li:person:" + id, "commentary": linkedInLiteral(text),
		"visibility": "PUBLIC", "lifecycleState": "PUBLISHED", "isReshareDisabledByAuthor": false,
		"distribution": map[string]any{"feedDistribution": "MAIN_FEED", "targetEntities": []string{}, "thirdPartyDistributionChannels": []string{}},
	})
	var post string
	err := s.call(ctx, socialPosts, "application/json", body, &post)
	return post, err
}

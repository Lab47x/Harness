package main

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"
)

var errSite = errors.New("Use a valid HTTPS website with no embedded credentials.")

func loginSite(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.User != nil || u.Host == "" || strings.HasSuffix(u.Host, ":") {
		return "", errSite
	}
	h := strings.ToLower(u.Hostname())
	if ip := net.ParseIP(h); ip != nil {
		if strings.Contains(h, ":") {
			h = "[" + h + "]"
		}
	} else {
		if len(h) > 253 {
			return "", errSite
		}
		for _, label := range strings.Split(h, ".") {
			if label == "" || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
				return "", errSite
			}
			for _, r := range label {
				if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-') {
					return "", errSite
				}
			}
		}
	}
	if port := u.Port(); port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n <= 0 || n > 65535 {
			return "", errSite
		}
		if n != 443 {
			h += ":" + strconv.Itoa(n)
		}
	}
	return "https://" + h, nil
}
func maskLogin(s string) string {
	if s == "" {
		return ""
	}
	runes := []rune(s)
	if len(runes) < 3 {
		return "••••"
	}
	return string(runes[0]) + "•••" + string(runes[len(runes)-1])
}
func validLogin(user, password string) bool {
	return user != "" && len(user) <= 1024 && password != "" && len(password) <= 8192 &&
		!strings.ContainsAny(user, "\x00\r\n") && !strings.ContainsRune(password, 0)
}

type loginPair struct{ site, manager, id string }

func (l savedLogin) pair() loginPair {
	if l.Manager != "" {
		return loginPair{l.Site, l.Manager, l.Label}
	}
	return loginPair{l.Site, "", l.Username}
}

type loginPreview struct {
	ID   string      `json:"id"`
	Rows []importRow `json:"rows"`
}
type importRow struct {
	Row       int    `json:"row"`
	Site      string `json:"site,omitempty"`
	User      string `json:"user,omitempty"`
	Error     string `json:"error,omitempty"`
	Duplicate int    `json:"duplicate,omitempty"`
	Existing  bool   `json:"existing,omitempty"`
	// Sensitive fields are held in the trusted process only until import,
	// cancellation, another vault write or auto-lock.
	login savedLogin
}

func previewCSV(data string, b loginBook) (*loginPreview, error) {
	if len(data) > 8<<20 || !utf8.ValidString(data) {
		return nil, errors.New("Choose a UTF-8 CSV under 8 MB.")
	}
	r := csv.NewReader(strings.NewReader(strings.TrimPrefix(data, "\ufeff")))
	header, err := r.Read()
	if err != nil {
		return nil, errors.New("Cannot read the CSV header.")
	}
	site, user, password := -1, -1, -1
	for i, col := range header {
		var dst *int
		switch strings.ToLower(strings.TrimSpace(col)) {
		case "url", "website", "urls", "login_uri", "login_url", "origin", "hostname":
			dst = &site
		case "username", "user name", "login_username", "login":
			dst = &user
		case "password", "login_password":
			dst = &password
		default:
			continue
		}
		if *dst != -1 {
			return nil, errors.New("Multiple sign-in columns found. Choose an export with one site, username and password column.")
		}
		*dst = i
	}
	if site < 0 || user < 0 || password < 0 {
		return nil, errors.New("Missing site, username or password column. Choose a supported CSV export.")
	}
	p := &loginPreview{ID: uid()}
	existing := map[loginPair]bool{}
	for _, a := range b.Accounts {
		existing[a.pair()] = true
	}
	seen := map[loginPair]int{}
	for {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if len(p.Rows) >= 10000 {
			return nil, errors.New("Choose a CSV with at most 10,000 records.")
		}
		if err != nil {
			var pe *csv.ParseError
			if errors.As(err, &pe) {
				p.Rows = append(p.Rows, importRow{Row: pe.StartLine, Error: "Malformed CSV row"})
				continue
			}
			return nil, errors.New("Unable to read the CSV.")
		}
		line, _ := r.FieldPos(0)
		row := importRow{Row: line}
		origin, err := loginSite(rec[site])
		loginName := strings.TrimSpace(rec[user])
		switch {
		case err != nil || strings.ContainsAny(rec[site], "\r\n"):
			row.Error = "Expected one HTTPS site"
		case !validLogin(loginName, rec[password]):
			row.Error = "Invalid username or password"
		default:
			row.Site, row.User = origin, maskLogin(loginName)
			// Clone just these values. CSV records may contain notes and TOTP seeds.
			row.login = savedLogin{Site: origin, Username: strings.Clone(loginName), Password: strings.Clone(rec[password])}
			key := row.login.pair()
			row.Existing = existing[key]
			row.Duplicate = seen[key]
			if row.Duplicate == 0 {
				seen[key] = line
			}
		}
		p.Rows = append(p.Rows, row)
	}
	if len(p.Rows) == 0 {
		return nil, errors.New("No data rows found in the CSV.")
	}
	return p, nil
}

func (b *loginBook) importCSV(p *loginPreview, q vaultRequest) (int, error) {
	if p == nil || p.ID != q.PreviewID {
		return 0, errors.New("Preview expired. Choose the export again.")
	}
	if len(q.Rows) == 0 {
		return 0, errors.New("Select at least one login.")
	}
	choices := map[int]bool{}
	replace := map[int]bool{}
	for _, row := range q.Rows {
		choices[row] = true
	}
	for _, row := range q.Replace {
		replace[row] = true
	}
	current := map[loginPair]int{}
	for i, l := range b.Accounts {
		current[l.pair()] = i
	}
	seen := map[loginPair]bool{}
	selected := []savedLogin{}
	for _, row := range p.Rows {
		if !choices[row.Row] {
			continue
		}
		key := row.login.pair()
		_, exists := current[key]
		if row.Error != "" || seen[key] || exists && !replace[row.Row] {
			return 0, fmt.Errorf("Check row %d. Select one entry per site and username and confirm replacements.", row.Row)
		}
		seen[key] = true
		selected = append(selected, row.login)
	}
	if len(selected) != len(q.Rows) {
		return 0, errors.New("Invalid selection. Review the preview.")
	}
	for _, l := range selected {
		l.ID = uid()
		if i, ok := current[l.pair()]; ok {
			b.record("replace", b.Accounts[i].ID, "")
			b.Accounts[i] = l
		} else {
			b.Accounts = append(b.Accounts, l)
		}
		b.record("import", l.ID, "")
	}
	return len(selected), nil
}

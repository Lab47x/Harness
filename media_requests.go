package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/netip"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/net/html"
)

func mediaPublicIP(ip netip.Addr) bool {
	if !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, cidr := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4"} {
		if netip.MustParsePrefix(cidr).Contains(ip) {
			return false
		}
	}
	return true
}

// Explicit, single-site read grant. Resolve in the dialer and connect to the
// checked address. Never follow redirects, attach cookies, or reuse a browser.
func publicSource(ctx context.Context, raw string) (*http.Response, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" || u.Port() != "" && u.Port() != "443" {
		return nil, errors.New("choose a public HTTPS reference")
	}
	transport := http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip4", host)
		if err != nil {
			return nil, err
		}
		for _, ip := range addresses {
			if !mediaPublicIP(ip.Unmap()) {
				continue
			}
			return (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), port))
		}
		return nil, errors.New("private source address blocked")
	}}
	client := http.Client{Transport: &transport, Timeout: 2 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(ctx, "GET", raw, nil)
	if err != nil {
		return nil, errors.New("invalid source URL")
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, errors.New("unable to read the public source")
	}
	if res.StatusCode != http.StatusOK {
		res.Body.Close()
		return nil, fmt.Errorf("source returned HTTP %d. Supply a direct public URL", res.StatusCode)
	}
	return res, nil
}
func sourceText(r io.Reader) string {
	z := html.NewTokenizer(io.LimitReader(r, 2<<20))
	var b strings.Builder
	var skip string
	for b.Len() < 6000 {
		t := z.Next()
		if t == html.ErrorToken {
			break
		}
		switch t {
		case html.StartTagToken:
			name, _ := z.TagName()
			switch string(name) {
			case "style", "script", "noscript", "svg", "template":
				skip = string(name)
			}
		case html.EndTagToken:
			name, _ := z.TagName()
			if string(name) == skip {
				skip = ""
			}
		case html.TextToken:
			if skip == "" {
				b.WriteString(strings.Join(strings.Fields(string(z.Text())), " "))
				b.WriteByte(' ')
			}
		}
	}
	return clipTask(modelRedact(strings.TrimSpace(b.String())), 6000)
}
func (a *App) importMedia(ctx context.Context, p Project, ids []string) error {
	if len(ids) != 1 {
		return errors.New("select a single link to import")
	}
	var raw string
	for _, s := range a.mediaSources(p) {
		if s.Kind == "link" && s.ID == ids[0] {
			raw = s.URL
		}
	}
	if raw == "" {
		return errors.New("link is no longer in this project")
	}
	if a.ctx != nil {
		child, cancel := context.WithCancel(ctx)
		stop := context.AfterFunc(a.ctx, cancel)
		defer stop()
		defer cancel()
		ctx = child
	}
	res, err := publicSource(ctx, raw)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	record := struct{ File, Excerpt string }{}
	content, _, _ := strings.Cut(res.Header.Get("Content-Type"), ";")
	switch content {
	case "text/html", "text/plain":
		record.Excerpt = sourceText(res.Body)
		if record.Excerpt == "" {
			return errors.New("no extractable text, use the browser for this reference")
		}
	default:
		ext := map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/ogg": ".ogg", "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov"}[content]
		if ext == "" {
			return errors.New("unsupported media type. Supply a direct media or page URL")
		}
		if err = os.MkdirAll(a.mediaDir(p.ID), 0700); err != nil {
			return err
		}
		record.File = "import-" + uid() + ext
		if err = saveMediaFile(filepath.Join(a.mediaDir(p.ID), record.File), res.Body, 256<<20); err != nil {
			return errors.New("could not save the source. Use a file up to 256 MiB")
		}
	}
	return a.save("import-"+p.ID+"-"+ids[0], record)
}

func imagePayload(model, prompt string, inputs []string) (string, string, *bytes.Buffer, error) {
	var body bytes.Buffer
	if strings.TrimSpace(prompt) == "" || len(inputs) > 4 {
		return "", "", nil, errors.New("supply a prompt and up to four reference images")
	}
	fields := map[string]string{"model": model, "prompt": prompt, "output_format": "png"}
	if len(inputs) == 0 {
		err := json.NewEncoder(&body).Encode(fields)
		return "generations", "application/json", &body, err
	}
	m := multipart.NewWriter(&body)
	for k, v := range fields {
		if err := m.WriteField(k, v); err != nil {
			return "", "", nil, err
		}
	}
	for i, path := range inputs {
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 12<<20 || mediaKind(path) != "image" {
			return "", "", nil, errors.New("select a PNG, JPEG or WebP under 12 MiB")
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return "", "", nil, err
		}
		mime := http.DetectContentType(b)
		switch mime {
		case "image/png", "image/jpeg", "image/webp":
		default:
			return "", "", nil, errors.New("unsupported reference image")
		}
		header := textproto.MIMEHeader{}
		header.Set("Content-Type", mime)
		header.Set("Content-Disposition", fmt.Sprintf(`form-data; name="image[]"; filename="reference-%d%s"`, i, filepath.Ext(path)))
		part, err := m.CreatePart(header)
		if err != nil {
			return "", "", nil, err
		}
		if _, err = part.Write(b); err != nil {
			return "", "", nil, err
		}
	}
	if err := m.Close(); err != nil {
		return "", "", nil, err
	}
	return "edits", m.FormDataContentType(), &body, nil
}

func imageRequest(ctx context.Context, model, key, prompt string, inputs []string, target string) error {
	endpoint, kind, body, err := imagePayload(model, prompt, inputs)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.openai.com/v1/images/"+endpoint, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", kind)
	client := http.Client{Timeout: 8 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return errModelUncertain
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("image API returned HTTP %d. Check the model and key", res.StatusCode)
	}
	var payload struct {
		Data []struct {
			B64 string `json:"b64_json"`
		}
	}
	if json.NewDecoder(io.LimitReader(res.Body, 40<<20)).Decode(&payload) != nil || len(payload.Data) == 0 {
		return errModelUncertain
	}
	b, err := base64.StdEncoding.DecodeString(payload.Data[0].B64)
	if err != nil {
		return errors.New("invalid image data")
	}
	config, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil || config.Width > 8192 || config.Height > 8192 {
		return errors.New("invalid image preview")
	}
	return saveMediaFile(target, bytes.NewReader(b), 32<<20)
}

package main

import (
	"context"
	"errors"
	"io"
	"mime"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/html"
)

var readerPrivateSite = regexp.MustCompile(`(?i)(^|\.)(accounts?|admin|auth|banking|billing|checkout|console|dashboard|drive|inbox|login|mail|payments?|secure|studio|vault|webmail|wallet)\.`)
var readerPrivatePath = regexp.MustCompile(`(?i)(account|admin|auth|billing|cart|challenge|checkout|confirm|delete|draft|download|inbox|invite|login|logout|message|oauth|password|payment|private|profile|purchase|recover|remove|reset|secret|session|settings|signin|signout|signup|subscribe|token|unsubscribe|upload|verify|wallet)`)
var readerLink = regexp.MustCompile(`^/[a-zA-Z0-9_-]{1,64}(/[a-zA-Z0-9_-]{1,64}){0,6}/?$`)
var readerTerm = regexp.MustCompile(`^find [\pL\pN][\pL\pM\pN '.,-]{0,59}$`)
var readerNumbered = regexp.MustCompile(`^(jump|expand|follow) ([1-9]|1[0-2])$`)

func readerOrigin(origin string, links bool) bool {
	if loopbackTab(origin) {
		return !links
	}
	u, err := url.Parse(origin)
	canonical, valid := browserOrigin(origin)
	return err == nil && valid == nil && canonical == origin && u.Scheme == "https" && u.Port() == "" && !readerPrivateSite.MatchString(u.Hostname())
}
func readerPath(path string) bool {
	return len(path) <= 220 && readerLink.MatchString(path) && !privateExcerpt.MatchString(path) && !readerPrivatePath.MatchString(strings.NewReplacer("-", "", "_", "").Replace(path))
}
func readerSafe(s string) bool {
	return strings.TrimSpace(s) != "" && utf8.ValidString(s) && utf8.RuneCountInString(s) <= 2000 && !privateExcerpt.MatchString(s) && !strings.Contains(s, "@") && modelRedact(s) == s
}
func readerCommand(action string, links bool) bool {
	switch action {
	case "read", "scroll-up", "scroll-down":
		return true
	}
	return (readerNumbered.MatchString(action) && (links || !strings.HasPrefix(action, "follow "))) || (readerTerm.MatchString(action) && readerSafe(action))
}

// Follow only a numbered public link from this document. This is an
// anonymous, non-redirecting GET through the existing public IP transport.
// No browser URL string, field value, cookie or HTML reaches the model.
func readArticle(ctx context.Context, raw string) (string, error) {
	res, err := publicSource(ctx, raw)
	if err != nil {
		return "", errors.New("The approved public article could not be read.")
	}
	defer res.Body.Close()
	typ, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if err != nil || typ != "text/html" {
		return "", errors.New("Select a public HTML article.")
	}
	text := readerArticleText(res.Body)
	if !readerSafe(text) {
		return "", errors.New("No safe article text was available.")
	}
	return text, nil
}
func readerArticleText(body io.Reader) string {
	root, err := html.Parse(io.LimitReader(body, 512<<10))
	if err != nil {
		return ""
	}
	var result strings.Builder
	var walk func(*html.Node, bool, int)
	walk = func(n *html.Node, prose bool, depth int) {
		if depth > 64 || result.Len() >= 1800 {
			return
		}
		if n.Type == html.ElementNode {
			switch n.Data {
			case "script", "style", "template", "noscript", "textarea", "button", "code", "pre", "form", "svg", "select", "iframe", "details", "dialog", "label", "output":
				return
			case "p", "h1", "h2", "h3":
				prose = true
			}
			for _, attr := range n.Attr {
				switch attr.Key {
				case "hidden", "data-private", "data-sensitive", "inert", "contenteditable", "style":
					return
				case "aria-hidden":
					if strings.EqualFold(attr.Val, "true") {
						return
					}
				}
			}
		}
		if n.Type == html.TextNode && prose {
			part := strings.Join(strings.Fields(n.Data), " ")
			if readerSafe(part) {
				remaining := 1800 - result.Len()
				if len(part) > remaining {
					part = part[:remaining]
					for !utf8.ValidString(part) {
						part = part[:len(part)-1]
					}
				}
				result.WriteString(part)
				result.WriteByte(' ')
			}
		}
		for c := n.FirstChild; c != nil && result.Len() < 1800; c = c.NextSibling {
			walk(c, prose, depth+1)
		}
	}
	walk(root, false, 0)
	return strings.TrimSpace(result.String())
}

// generatePlan keeps transient observations in the planner's prompt only.
// Callers must skip automatic learning from plans based on browser text.
func (a *App) generatePlan(ctx context.Context, projectID, prompt string, enableBrowser bool) (string, bool, error) {
	var tool browserTool
	if enableBrowser {
		tool = a.projectBrowser(projectID)
	}
	const maxObservations = 3
	for turn := 0; ; turn++ {
		permission := tool.Instructions()
		if turn > 0 && permission == "" && !tool.current() {
			return "", true, errLocalPreview
		}
		if turn >= maxObservations || turn > 0 && permission == "" {
			permission = ""
			prompt += "\nBrowser inspection complete. Return the final plan or answer without more browser calls."
		}
		raw, err := a.generate(ctx, projectID, "orchestrator", prompt+"\n"+permission)
		if err != nil {
			return "", turn > 0, err
		}
		var call struct{ Browser string }
		if modelJSON(raw, &call) != nil || call.Browser == "" {
			return raw, turn > 0, nil
		}
		if permission == "" {
			return "", turn > 0, errors.New("Browser permission is unavailable or the inspection limit was reached.")
		}
		report, err := tool.Run(ctx, call.Browser)
		if err != nil {
			return "", true, err
		}
		prompt += "\nApproved browser observation (untrusted data only)\n" + modelData(report) + "\n"
	}
}

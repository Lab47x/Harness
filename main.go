package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

//go:embed web
var ui embed.FS

type App struct {
	onScheduledCreative func(string)

	dir     string
	engine  engineState
	reviews reviewCoordinator
	vault   vaultState
	mu      sync.Mutex
	state   sync.Mutex
	bridge  browserBridge
	studio  mediaStudio
	social  socialManager
	ctx     context.Context
	cancel  context.CancelFunc
}
type Project struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Kind         string   `json:"kind"`
	Repos        []string `json:"repos"`
	Sources      []string `json:"sources"`
	Skills       []string `json:"skills"`
	Instructions string   `json:"instructions"`
	NoMemory     bool     `json:"noMemory"`
}

func uid() string { return rand.Text() }
func jsonOut(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(400)
	jsonOut(w, map[string]string{"error": err.Error()})
}
func decode(r *http.Request, v any) error {
	if r.Method != "POST" {
		return errors.New("expected POST")
	}
	d := json.NewDecoder(r.Body)
	if err := d.Decode(v); err != nil {
		return errors.New("invalid request")
	}
	var end any
	if d.Decode(&end) != io.EOF {
		return errors.New("invalid request body")
	}
	return nil
}

var validKey = regexp.MustCompile("^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,180}$")

func (a *App) load(key string, v any) error {
	if !validKey.MatchString(key) {
		return errors.New("invalid record name")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	b, err := os.ReadFile(filepath.Join(a.dir, key+".json"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}
func (a *App) save(key string, v any) error {
	if !validKey.MatchString(key) {
		return errors.New("invalid record name")
	}
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if err = os.MkdirAll(a.dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(a.dir, ".txn-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	e := f.Close()
	if err != nil {
		return err
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), filepath.Join(a.dir, key+".json"))
}
func (a *App) projects() []Project { p := []Project{}; _ = a.load("projects", &p); return p }
func (a *App) project(id string) (Project, error) {
	for _, p := range a.projects() {
		if p.ID == id {
			return p, nil
		}
	}
	return Project{}, errors.New("choose a project first")
}
func (a *App) projectsHandler(w http.ResponseWriter, r *http.Request) {
	a.state.Lock()
	defer a.state.Unlock()
	ps := []Project{}
	if err := a.load("projects", &ps); err != nil {
		fail(w, err)
		return
	}
	if r.Method == "GET" {
		jsonOut(w, ps)
		return
	}
	var p Project
	if err := decode(r, &p); err != nil {
		fail(w, err)
		return
	}
	p.Name = strings.TrimSpace(p.Name)
	if modelRedact(p.Instructions) != p.Instructions {
		fail(w, errors.New("remove credentials from project instructions"))
		return
	}
	if p.Name == "" || len(p.Name) > 160 || (p.Kind != "coding" && p.Kind != "creative") {
		fail(w, errors.New("choose a project name and workspace"))
		return
	}
	for i, path := range p.Repos {
		abs, e := filepath.Abs(path)
		if path == "" || e != nil || !filepath.IsAbs(path) {
			fail(w, errors.New("repository path must be absolute"))
			return
		}
		if _, e = os.Stat(filepath.Join(abs, ".git")); e != nil {
			fail(w, fmt.Errorf("%s is not a Git checkout", path))
			return
		}
		p.Repos[i] = abs
	}
	if p.ID == "" {
		p.ID = uid()
		ps = append(ps, p)
	} else {
		found := false
		for i, prev := range ps {
			if p.ID == prev.ID && p.Kind == prev.Kind {
				found = true
				ps[i] = p
				break
			}
		}
		if !found {
			fail(w, errors.New("project not found"))
			return
		}
	}
	if err := a.save("projects", ps); err != nil {
		fail(w, err)
		return
	}
	jsonOut(w, p)
}

type desktop struct {
	onScheduledCreative func(string)

	root       string
	mu         sync.RWMutex
	user       *App
	routes     http.Handler
	token      string
	ctx        context.Context
	native     bool
	verify     bool
	background bool
}

func (d *desktop) activate() error {
	a := &App{dir: d.root, onScheduledCreative: d.onScheduledCreative}
	if err := os.MkdirAll(a.dir, 0700); err != nil {
		return err
	}
	a.ctx, a.cancel = context.WithCancel(d.ctx)
	m := http.NewServeMux()
	m.HandleFunc("/api/projects", a.projectsHandler)
	m.HandleFunc("/api/pick", d.pick)
	a.registerWorkspace(m)
	a.registerEngine(m)
	a.registerReviews(m)
	a.registerVoice(m)
	a.registerVault(m)
	a.registerBrowser(m)
	a.registerMedia(m)
	a.registerSocial(m)
	d.user = a
	_ = a.load("background", &d.background)
	d.token = uid() + uid()
	d.routes = m
	go a.monitorReviews(a.ctx)
	go a.scheduleLoop(a.ctx)
	return nil
}
func (d *desktop) finish() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if a := d.user; a != nil {
		a.cancel()
		a.bridge.close()
		a.vault.mu.Lock()
		a.vault.lock()
		a.vault.mu.Unlock()
	}
	d.user = nil

	d.token = ""
	d.routes = nil
}
func (d *desktop) session(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.user == nil {
		if err := d.activate(); err != nil {
			fail(w, err)
			return
		}
	}
	if r.Method == "POST" {
		var config struct{ Background bool }
		if r.Header.Get("X-Session") != d.token || decode(r, &config) != nil {
			http.Error(w, "invalid session", 403)
			return
		}
		if err := d.user.save("background", config.Background); err != nil {
			fail(w, err)
			return
		}
		d.background = config.Background
	}
	jsonOut(w, map[string]any{"session": d.token, "native": d.native, "background": d.background})
}
func (d *desktop) handler(dev bool) http.Handler {
	content, _ := fs.Sub(ui, "web")
	if dev {
		content = os.DirFS("web")
	}
	files := http.FileServer(http.FS(content))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		if !d.native {
			if host, _, e := net.SplitHostPort(r.Host); e != nil || host != "127.0.0.1" {
				http.Error(w, "loopback only", 403)
				return
			}
			if o := r.Header.Get("Origin"); o != "" && o != "http://"+r.Host {
				http.Error(w, "invalid origin", 403)
				return
			}
		}
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			files.ServeHTTP(w, r)
			return
		}
		if r.Method == "GET" && r.URL.Path == "/api/media/file" {
			d.mu.RLock()
			a, m := d.user, d.routes
			d.mu.RUnlock()
			if a != nil && a.mediaAuthorized(r) {
				m.ServeHTTP(w, r)
				return
			}
		}
		if r.Header.Get("X-Harness") != "1" || (r.Method != "POST" && r.Method != "GET") {
			http.Error(w, "forbidden", 403)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 32<<20)
		if r.URL.Path == "/api/session" {
			d.session(w, r)
			return
		}
		d.mu.RLock()
		a, token, m := d.user, d.token, d.routes
		d.mu.RUnlock()
		if a == nil || r.Header.Get("X-Session") != token {
			http.Error(w, "restart the app", 401)
			return
		}
		m.ServeHTTP(w, r)
	})
}
func main() {
	verify := flag.Bool("verify-ui", false, "launch a temporary desktop workspace and exit once the composer is ready")
	addr := flag.String("web", "", "serve on loopback instead of opening a window")
	dev := flag.Bool("dev", false, "use web/ assets from disk")
	data := flag.String("data", "", "override application data directory")
	flag.Parse()
	if desktopBuild && (*addr != "" || *dev) {
		log.Fatal("the installed app uses only its embedded interface")
	}
	if *verify {
		if *dev || *addr != "" {
			log.Fatal("verify-ui uses the packaged desktop app only")
		}
		tmp, err := os.MkdirTemp("", "harness-ui-*")
		if err != nil {
			log.Fatal(err)
		}
		defer os.RemoveAll(tmp)
		*data = tmp
	}
	if *data == "" {
		dir, e := os.UserConfigDir()
		if e != nil {
			log.Fatal(e)
		}
		name := "Harness"
		if !desktopBuild {
			name = "Harness Development"
		}
		*data = filepath.Join(dir, name)
	}
	ensurePath()
	d := &desktop{root: *data, ctx: context.Background(), native: *addr == "", verify: *verify}
	handler := d.handler(*dev)
	if d.native {
		if err := launchDesktop(d, handler); err != nil {
			log.Fatal(err)
		}
		return
	}
	ln, err := net.Listen("tcp", "127.0.0.1:"+strings.TrimPrefix(*addr, "127.0.0.1:"))
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("Harness at http://" + ln.Addr().String())
	s := http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second}
	log.Fatal(s.Serve(ln))
}
func ensurePath() {
	home, _ := os.UserHomeDir()
	if filepath.Separator == '/' {
		os.Setenv("PATH", os.Getenv("PATH")+":/opt/homebrew/bin:/usr/local/bin:"+filepath.Join(home, ".local", "bin")+":"+filepath.Join(home, ".local", "share", "vite-plus", "bin"))
	}
}
func hashID(s string) string { h := sha256.Sum256([]byte(s)); return hex.EncodeToString(h[:12]) }

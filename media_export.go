package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// Only an explicit export picker can authorize a destination. Pin the chosen
// directory's identity so a path swap between picking and writing fails closed.
type mediaExportGrant struct {
	folder  string
	info    os.FileInfo
	expires time.Time
}

func (a *App) allowMediaExport(folder string) {
	a.studio.mu.Lock()
	defer a.studio.mu.Unlock()
	a.studio.export = nil
	if !filepath.IsAbs(folder) || filepath.Clean(folder) != folder {
		return
	}
	entry, err := os.Lstat(folder)
	if err != nil || !entry.IsDir() {
		return
	}
	// On Windows Lstat can defer the file ID lookup until SameFile is
	// called. Read the ID from an open handle while the picker is active,
	// before the original path has a chance to be reused.
	dir, err := os.Open(folder)
	if err != nil {
		return
	}
	defer dir.Close()
	info, err := dir.Stat()
	if err == nil && info.IsDir() && os.SameFile(entry, info) {
		a.studio.export = &mediaExportGrant{folder, info, time.Now().Add(2 * time.Minute)}
	}
}

func (a *App) exportRoot(folder string) (*os.Root, error) {
	a.studio.mu.Lock()
	grant := a.studio.export
	a.studio.export = nil
	a.studio.mu.Unlock()
	if grant == nil || folder != grant.folder || time.Now().After(grant.expires) {
		return nil, errors.New("choose an export folder in the desktop app")
	}
	root, err := os.OpenRoot(folder)
	if err != nil {
		return nil, err
	}
	info, err := root.Stat(".")
	if err != nil || !os.SameFile(info, grant.info) {
		root.Close()
		return nil, errors.New("the selected folder changed, choose it again")
	}
	return root, nil
}

type mediaAsset struct {
	ext, name, mime string
	sum             *string
}

func (a *App) mediaAssets(projectID string, x *mediaItem) ([]mediaAsset, error) {
	if !providerID.MatchString(projectID) || !providerID.MatchString(x.ID) {
		return nil, errors.New("invalid project or version")
	}
	var assets []mediaAsset
	switch x.Kind {
	case "video":
		assets = []mediaAsset{{".mp4", "video.mp4", "video/mp4", &x.Digest}, {".jpg", "thumbnail.jpg", "image/jpeg", &x.ThumbnailDigest}}
	case "image":
		assets = []mediaAsset{{".png", "image.png", "image/png", &x.Digest}}
	default:
		return nil, errors.New("select a completed image or video")
	}
	if x.Path != filepath.Join(a.mediaDir(projectID), x.ID+assets[0].ext) {
		return nil, errors.New("the media does not belong to this project version")
	}
	return assets, nil
}

// Read only a canonical project output. Check type and hash bytes through the
// same descriptor used to copy the file, so a second open cannot swap assets.
func (a *App) streamAsset(ctx context.Context, projectID, itemID string, asset mediaAsset, dst io.Writer) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	root, err := os.OpenRoot(a.dir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	for _, d := range []string{"media", filepath.Join("media", projectID)} {
		info, e := root.Lstat(d)
		if e != nil || !info.IsDir() {
			return "", errors.New("invalid project media directory")
		}
	}
	rel := filepath.Join("media", projectID, itemID+asset.ext)
	expected, err := root.Lstat(rel)
	if err != nil || !expected.Mode().IsRegular() {
		return "", errors.New("preview file is missing or was replaced")
	}
	f, err := root.Open(rel)
	if err != nil {
		return "", err
	}
	defer f.Close()
	stop := context.AfterFunc(ctx, func() { _ = f.Close() })
	defer stop()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(expected, info) {
		return "", errors.New("preview file changed, create a new version")
	}
	var header [512]byte
	n, e := io.ReadFull(f, header[:])
	if (e != nil && e != io.ErrUnexpectedEOF) || http.DetectContentType(header[:n]) != asset.mime {
		return "", fmt.Errorf("unexpected file type for %s", asset.name)
	}
	h := sha256.New()
	copied, err := io.Copy(io.MultiWriter(h, dst), io.MultiReader(bytes.NewReader(header[:n]), f))
	if err != nil {
		return "", err
	}
	if copied != info.Size() {
		return "", errors.New("preview changed while reading")
	}
	return hex.EncodeToString(h.Sum(nil)), ctx.Err()
}

func (a *App) sealMedia(ctx context.Context, projectID string, x *mediaItem) error {
	assets, err := a.mediaAssets(projectID, x)
	if err != nil {
		return err
	}
	for _, asset := range assets {
		digest, err := a.streamAsset(ctx, projectID, x.ID, asset, io.Discard)
		if err != nil {
			return err
		}
		*asset.sum = digest
	}
	return nil
}

func (a *App) exportMedia(ctx context.Context, projectID, itemID, folder string) (string, error) {
	destination, err := a.exportRoot(folder)
	if err != nil {
		return "", err
	}
	defer destination.Close()
	if !providerID.MatchString(projectID) || !providerID.MatchString(itemID) {
		return "", errors.New("invalid project or version")
	}
	project, err := a.project(projectID)
	if err != nil || project.Kind != "creative" {
		return "", errors.New("select a Creative project")
	}
	var items []mediaItem
	if err := a.load("media-items-"+projectID, &items); err != nil {
		return "", err
	}
	var x mediaItem
	for _, it := range items {
		if it.ID == itemID && it.Status == "complete" {
			x = it
			break
		}
	}
	if x.ID == "" {
		return "", errors.New("select a completed version in this project")
	}
	assets, err := a.mediaAssets(projectID, &x)
	if err != nil {
		return "", err
	}
	for _, asset := range assets {
		if *asset.sum == "" {
			return "", errors.New("this preview has no saved checksum, create a fresh version to export")
		}
	}
	name := "Harness " + time.Now().Format("2006-01-02") + " " + uid()[:8]
	if err = destination.Mkdir(name, 0700); err != nil {
		return "", err
	}
	dir, err := destination.OpenRoot(name)
	if err != nil {
		_ = destination.Remove(name)
		return "", err
	}
	var created []string
	complete := false
	defer func() {
		// Never remove pre-existing entries on failure.
		if !complete {
			for _, file := range created {
				_ = dir.Remove(file)
			}
		}
		dir.Close()
		if !complete {
			_ = destination.Remove(name)
		}
	}()
	write := func(file string, fill func(io.Writer) error) error {
		out, err := dir.OpenFile(file, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
		if err != nil {
			return err
		}
		created = append(created, file)
		err = fill(out)
		if err == nil {
			err = out.Sync()
		}
		closeErr := out.Close()
		if err != nil {
			return err
		}
		return closeErr
	}
	for _, asset := range assets {
		err = write(asset.name, func(dst io.Writer) error {
			digest, err := a.streamAsset(ctx, projectID, x.ID, asset, dst)
			if err != nil {
				return err
			}
			if digest != *asset.sum {
				return fmt.Errorf("%s changed after rendering, create a new preview", asset.name)
			}
			return nil
		})
		if err != nil {
			return "", err
		}
	}
	err = write("post.json", func(out io.Writer) error {
		enc := json.NewEncoder(out)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		return enc.Encode(struct {
			Title       string            `json:"title"`
			Description string            `json:"description"`
			Tags        []string          `json:"tags"`
			Drafts      map[string]string `json:"drafts,omitempty"`
		}{x.Title, x.Description, x.Tags, x.Plan.Drafts})
	})
	if err != nil {
		return "", err
	}
	if err = ctx.Err(); err != nil {
		return "", err
	}
	complete = true
	return filepath.Join(folder, name), nil
}

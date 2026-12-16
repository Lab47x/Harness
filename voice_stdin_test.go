//go:build darwin || linux

package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Reproduce whisper.cpp 1.9.6 treating stdin's implicit output basename
// "-" as a request to suppress ordinary console output.
func TestVoiceCLIStdinProducesTextWithoutFiles(t *testing.T) {
	cli := filepath.Join(t.TempDir(), "whisper-cli")
	script := `#!/bin/sh
base=-
while [ "$#" -gt 0 ]; do
 case "$1" in
  -of) base="$2"; shift 2 ;;
  -f) input="$2"; shift 2 ;;
  -o*|--output-*) exit 1 ;;
  *) shift ;;
 esac
done
[ "$input" = "-" ] || exit 1
/bin/cat >/dev/null
if [ "$base" != "-" ] && [ -n "$base" ]; then printf 'Test phrase'; fi
`
	if err := os.WriteFile(cli, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	state := voiceStatus{LocalOnly: true, Installed: true, ModelReady: true, EnginePath: cli, Config: voiceConfig{Model: "example.bin"}}
	text, err := (&App{}).transcribe(t.Context(), voiceRequest{Language: "auto", PCM: bytes.Repeat([]byte{0, 16}, 3200)}, state)
	if err != nil || strings.TrimSpace(text) != "Test phrase" {
		t.Fatal(text, err)
	}
}

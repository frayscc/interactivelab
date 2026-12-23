// InteractiveLab local-only static server. The executable lives next to www/.
package main

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// The classroom package sets this to the full catalogue at link time.
var startPath = "/?lab=studio&bench=1"

type gpuReading struct {
	BusyPct *float64 `json:"busyPct"`
	Source  string   `json:"source"`
}

var latest atomic.Pointer[float64]
var gpuOnce sync.Once

func startGPU() {
	gpuOnce.Do(func() { go monitorGPU() })
}

func handler(root *os.Root, host string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Host != host {
			http.Error(w, "Local access only", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Read only", http.StatusMethodNotAllowed)
			return
		}
		if r.URL.Path == "/__il/gpu" {
			startGPU()
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(gpuReading{latest.Load(), source})
			return
		}
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		if !fs.ValidPath(name) || strings.ContainsAny(name, `\:`) {
			http.NotFound(w, r)
			return
		}
		file, err := root.Open(filepath.FromSlash(name))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		// Windows registry overrides for .js can otherwise break ES modules.
		switch path.Ext(name) {
		case ".js", ".mjs":
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		case ".css":
			w.Header().Set("Content-Type", "text/css; charset=utf-8")
		case ".glb":
			w.Header().Set("Content-Type", "model/gltf-binary")
		case ".webp":
			w.Header().Set("Content-Type", "image/webp")
		case ".html":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
		}
		http.ServeContent(w, r, name, info.ModTime(), file)
	})
}

func run() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(filepath.Join(filepath.Dir(exe), "www"))
	if err != nil {
		return err
	}
	defer root.Close()
	if _, err := root.Stat("index.html"); err != nil {
		return err
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	host := listener.Addr().String()
	url := "http://" + host + startPath
	fmt.Printf("InteractiveLab  |  Offline classroom\nOpen this address in Edge or Chrome:\n%s\n\nKeep this window open. Press Ctrl+C to stop.\n", url)
	if startPath != "/" {
		startGPU()
	}
	if !slices.Contains(os.Args[1:], "--no-browser") {
		go openBrowser(url)
	}
	server := http.Server{Handler: handler(root, host), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	return server.Serve(listener)
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		fmt.Println("Extract the complete ZIP before starting InteractiveLab. Press Enter to quit.")
		fmt.Scanln()
		os.Exit(1)
	}
}

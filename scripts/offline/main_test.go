package main

import (
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEngines(t *testing.T) {
	s := make(engines)
	const engine = "_luid_0x00000000_0x0000ABCD_phys_0_eng_0_engtype_3D"
	s.add("pid_10"+engine, math.NaN())
	s.add("pid_10"+engine, -1)
	s.add("pid_10"+engine, math.Inf(1))
	s.add("pid_10"+strings.Replace(engine, "3D", "Copy", 1), 99)
	if s.busiest() != nil {
		t.Fatal("no valid 3D sample")
	}
	s.add("pid_10"+engine, 0)
	if got := s.busiest(); got == nil || *got != 0 {
		t.Fatal("idle must return zero")
	}
	s.add("pid_10"+engine, 25)
	s.add("pid_50"+strings.ToLower(engine)+"#1", 33)
	s.add("pid_42"+strings.Replace(engine, "ABCD", "ABCE", 1), 50)
	s.add("pid_12"+strings.Replace(engine, "phys_0", "phys_1", 1), 55)
	s.add("pid_42"+strings.Replace(engine, "eng_0", "eng_1", 1), 53)
	if got := *s.busiest(); got != 58 {
		t.Fatalf("wrong 3D busy percentage %v", got)
	}
	s.add("pid_15"+engine, 43)
	if got := *s.busiest(); got != 100 {
		t.Errorf("wrong clamp %v", got)
	}
}

func TestLocalServer(t *testing.T) {
	temp := t.TempDir()
	for _, name := range []string{"index.html", "module.js", "model.glb"} {
		if err := os.WriteFile(filepath.Join(temp, name), []byte("contents"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	root, err := os.OpenRoot(temp)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	const host = "127.0.0.1:12345"
	h := handler(root, host)
	for _, tc := range []struct {
		method, host, path string
		code               int
		content            string
	}{
		{"GET", host, startPath, 200, "contents"},
		{"POST", host, "/", 405, ""},
		{"GET", "invalid", "/__il/gpu", 403, ""},
		{"GET", host, "/__il/gpu", 200, `"busyPct":null`},
		{"GET", host, "/notfound", 404, ""},
		{"GET", host, "/../index.html", 404, ""},
		{"GET", host, "/..%5Cindex.html", 404, ""},
		{"GET", host, "/.", 404, ""},
		{"GET", host, "/module.js", 200, "contents"},
		{"HEAD", host, "/model.glb", 200, ""},
	} {
		r := httptest.NewRequest(tc.method, "http://"+tc.host+tc.path, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.code || !strings.Contains(w.Body.String(), tc.content) {
			t.Fatalf("%v: %d %q", tc, w.Code, w.Body.String())
		}
		if tc.path == "/module.js" && !strings.HasPrefix(w.Header().Get("Content-Type"), "text/javascript") {
			t.Fatal("missing JavaScript MIME type")
		}
	}
	busy := 47.25
	latest.Store(&busy)
	defer latest.Store(nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "http://"+host+"/__il/gpu", nil))
	if !strings.Contains(w.Body.String(), `"busyPct":47.25`) || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("incorrect GPU reading")
	}
}

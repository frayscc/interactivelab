package main

import (
	"math"
	"regexp"
	"strings"
)

// Windows exposes a GPU Engine instance per PID, adapter LUID, physical
// adapter, and engine. Ignore copy/video engines and PDH instance suffixes.
var instance = regexp.MustCompile(`(?i)^pid_[0-9]+_(luid_0x[0-9a-f]+_0x[0-9a-f]+_phys_[0-9]+_eng_[0-9]+)_engtype_3d(#[0-9]+)?$`)

type engines map[string]float64

func (s engines) add(name string, pct float64) {
	if pct < 0 || math.IsNaN(pct) || math.IsInf(pct, 0) {
		return
	}
	match := instance.FindStringSubmatch(name)
	if match != nil {
		s[strings.ToLower(match[1])] += pct
	}
}

// Preserve a genuine idle sample (0) separately from missing data (null).
func (s engines) busiest() *float64 {
	if len(s) == 0 {
		return nil
	}
	var busy float64
	for _, pct := range s {
		busy = max(busy, pct)
	}
	busy = min(100, busy)
	return &busy
}

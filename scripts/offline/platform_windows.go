package main

import (
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

const source = "Windows PDH · 3D"

func systemDLL(name string) *syscall.LazyDLL {
	return syscall.NewLazyDLL(filepath.Join(os.Getenv("SystemRoot"), "System32", name))
}

func openBrowser(url string) {
	shellExecute := systemDLL("shell32.dll").NewProc("ShellExecuteW")
	if shellExecute.Find() != nil {
		return // The console always displays the URL as a fallback.
	}
	target, _ := syscall.UTF16PtrFromString(url)
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	ole := systemDLL("ole32.dll")
	init := ole.NewProc("CoInitializeEx")
	if init.Find() == nil {
		if hr, _, _ := init.Call(0, 2); hr < 2 {
			defer ole.NewProc("CoUninitialize").Call()
		}
	}
	shellExecute.Call(0, 0, uintptr(unsafe.Pointer(target)), 0, 0, 1)
}

var (
	pdh        = systemDLL("pdh.dll")
	openQuery  = pdh.NewProc("PdhOpenQueryW")
	addCounter = pdh.NewProc("PdhAddEnglishCounterW")
	collect    = pdh.NewProc("PdhCollectQueryData")
	readArray  = pdh.NewProc("PdhGetFormattedCounterArrayW")
	closeQuery = pdh.NewProc("PdhCloseQuery")
)

// PDH_FMT_COUNTERVALUE_ITEM_W on Win64. The union is 8-byte aligned.
type item struct {
	name   *uint16
	status uint32
	_      uint32
	value  float64
}

// Keep the localized wildcard in PDH so it sees new GPU processes. Request
// the whole array, not a single formatted value or an initial list of PIDs.
// https://learn.microsoft.com/windows/win32/api/pdh/nf-pdh-pdhgetformattedcounterarrayw
func sample(counter uintptr) *float64 {
	const fmtDouble = 0x200
	const moreData = 0x800007d2
	var size, count uint32
	status, _, _ := readArray.Call(counter, fmtDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&count)), 0)
	if uint32(status) != moreData || size == 0 || size > 64<<20 {
		return nil
	}
	buffer := make([]byte, size)
	status, _, _ = readArray.Call(counter, fmtDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&count)), uintptr(unsafe.Pointer(&buffer[0])))
	if status != 0 || uint64(count)*uint64(unsafe.Sizeof(item{})) > uint64(len(buffer)) {
		return nil
	}
	s := make(engines)
	start := uintptr(unsafe.Pointer(&buffer[0]))
	end := start + uintptr(len(buffer))
	for _, v := range unsafe.Slice((*item)(unsafe.Pointer(&buffer[0])), count) {
		at := uintptr(unsafe.Pointer(v.name))
		// VALID_DATA and NEW_DATA are both usable.
		if v.status > 1 || at < start || at >= end {
			continue
		}
		name := unsafe.Slice(v.name, (end-at)/2)
		s.add(syscall.UTF16ToString(name), v.value)
	}
	runtime.KeepAlive(buffer)
	return s.busiest()
}

func monitorGPU() {
	for _, proc := range []*syscall.LazyProc{openQuery, closeQuery, addCounter, collect, readArray} {
		if proc.Find() != nil {
			return
		}
	}
	var query, counter uintptr
	if status, _, _ := openQuery.Call(0, 0, uintptr(unsafe.Pointer(&query))); status != 0 {
		return
	}
	defer closeQuery.Call(query)
	path, _ := syscall.UTF16PtrFromString(`\GPU Engine(*)\Utilization Percentage`)
	if status, _, _ := addCounter.Call(query, uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&counter))); status != 0 {
		return
	}
	// A utilization rate needs two samples taken a known interval apart.
	collect.Call(query)
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for range tick.C {
		var busy *float64
		if status, _, _ := collect.Call(query); status == 0 {
			busy = sample(counter)
		}
		latest.Store(busy)
	}
}

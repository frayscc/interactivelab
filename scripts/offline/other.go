//go:build !windows

package main

// For smoke-testing the same local server on the development host.
const source = "unavailable"

func monitorGPU()        {}
func openBrowser(string) {}

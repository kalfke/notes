package main

import (
	"net"
	"net/http"
	"slices"
	"strings"
)

// appCSP lets the page load only its own files. The favicon is a data URL.
const appCSP = "default-src 'self'; img-src 'self' data:; object-src 'none'; " +
	"base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// localSuffixes are domains that cannot be registered on the internet.
var localSuffixes = []string{".local", ".localhost", ".lan", ".home", ".home.arpa", ".internal"}

// checkHost refuses requests for host names that do not belong to this server.
// Otherwise another web site could make its own name point to this server and
// then read and change the notes (DNS rebinding). An attacker cannot do that
// with an IP address, a name without dots or a local domain, so those pass.
func checkHost(allowed []string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if name := hostName(r.Host); !isLocalHost(name) && !slices.Contains(allowed, name) {
			http.Error(w, "unknown host name; start the server with -hosts to allow it", http.StatusMisdirectedRequest)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// hostName is a Host header without the port, in lower case.
func hostName(host string) string {
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	return strings.ToLower(strings.TrimSuffix(host, "."))
}

func isLocalHost(name string) bool {
	if !strings.Contains(name, ".") || net.ParseIP(name) != nil {
		return true
	}
	return slices.ContainsFunc(localSuffixes, func(s string) bool { return strings.HasSuffix(name, s) })
}

// parseHosts reads the comma-separated -hosts flag.
func parseHosts(list string) []string {
	var out []string
	for h := range strings.SplitSeq(list, ",") {
		if h = hostName(strings.TrimSpace(h)); h != "" {
			out = append(out, h)
		}
	}
	return out
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", appCSP)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

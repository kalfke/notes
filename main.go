// Command notes serves a small shared note-taking app for a trusted local network.
//
// Notes are kept in a single JSON file and every connected browser receives
// changes live over Server-Sent Events. There is no authentication.
package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

//go:embed static
var staticFiles embed.FS

// Trashed notes are permanently deleted after this long.
const trashRetention = 7 * 24 * time.Hour

func main() {
	addr := flag.String("addr", ":8080", "address to listen on")
	dataPath := flag.String("data", "notes.json", "JSON file notes are stored in")
	flag.Parse()

	store, err := OpenStore(*dataPath)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	app := &App{store: store, hub: NewHub()}

	static, err := fs.Sub(staticFiles, "static")
	if err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	srv := &http.Server{
		Addr:              *addr,
		Handler:           app.routes(static),
		ReadHeaderTimeout: 10 * time.Second,
		// Long-lived event streams watch the request context, so cancelling
		// this on shutdown lets them end instead of holding Shutdown open.
		BaseContext: func(net.Listener) context.Context { return ctx },
	}

	go app.purgeLoop(ctx)

	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	logURLs(*addr, *dataPath)

	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	case <-ctx.Done():
		log.Println("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("shutdown: %v", err)
		}
	}
}

// purgeLoop permanently removes notes that have sat in the trash too long.
func (a *App) purgeLoop(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		ids, err := a.store.PurgeTrash(time.Now().Add(-trashRetention))
		if err != nil {
			log.Printf("purge trash: %v", err)
		} else if len(ids) > 0 {
			log.Printf("purged %d note(s) from trash", len(ids))
			a.hub.Publish(Event{Type: "delete", IDs: ids})
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// logURLs prints the addresses other devices on the network can use.
func logURLs(addr, dataPath string) {
	log.Printf("storing notes in %s", dataPath)
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		log.Printf("listening on %s", addr)
		return
	}
	if host != "" && host != "0.0.0.0" && host != "::" {
		log.Printf("listening on http://%s", net.JoinHostPort(host, port))
		return
	}
	log.Printf("listening on http://localhost:%s", port)
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return
	}
	for _, a := range addrs {
		ipnet, ok := a.(*net.IPNet)
		if !ok || ipnet.IP.IsLoopback() || ipnet.IP.To4() == nil {
			continue
		}
		log.Printf("              http://%s", net.JoinHostPort(ipnet.IP.String(), port))
	}
}

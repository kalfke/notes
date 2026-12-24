// Command notes serves a small shared note-taking app for a trusted local network.
//
// Notes are kept in a single JSON file, images in a directory beside it, and
// every connected browser receives changes live over Server-Sent Events. There
// is no authentication.
package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

//go:embed static
var embedded embed.FS

// staticFiles is the web app, with the "static/" prefix removed.
var staticFiles = func() fs.FS {
	sub, err := fs.Sub(embedded, "static")
	if err != nil {
		panic(err) // the directory is embedded at build time
	}
	return sub
}()

const (
	// Trashed notes are permanently deleted after this long.
	trashRetention = 7 * 24 * time.Hour
	// How often trashed notes and unused images are cleaned up.
	maintenanceInterval = time.Hour
)

// shutdownTimeout is how long open requests get to finish. Tests shorten it.
var shutdownTimeout = 5 * time.Second

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	err := run(ctx, os.Args[1:], os.Stderr)
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if err != nil {
		log.Fatal(err)
	}
}

// run starts the server and blocks until ctx is cancelled or serving fails.
func run(ctx context.Context, args []string, stderr io.Writer) error {
	flags := flag.NewFlagSet("notes", flag.ContinueOnError)
	flags.SetOutput(stderr)
	addr := flags.String("addr", ":8080", "address to listen on")
	dataPath := flags.String("data", "notes.json", "JSON file notes are stored in")
	imageDir := flags.String("images", "", `directory images are stored in (default: "<data file name>-images" next to the data file)`)
	hosts := flags.String("hosts", "", "comma-separated host names to accept besides IP addresses and local names, e.g. notes.example.com")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() > 0 {
		return errors.New("unexpected arguments: " + strings.Join(flags.Args(), " "))
	}
	if *imageDir == "" {
		*imageDir = defaultImageDir(*dataPath)
	}

	logger := log.New(stderr, "", log.LstdFlags)
	images, err := OpenImageStore(*imageDir)
	if err != nil {
		return err
	}
	store, err := OpenStore(*dataPath, images)
	if err != nil {
		return err
	}
	app := &App{store: store, images: images, hub: NewHub(), log: logger, hosts: parseHosts(*hosts)}

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	srv := &http.Server{
		Handler:           app.routes(staticFiles),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		ErrorLog:          logger,
		// Long-lived event streams watch the request context, so cancelling
		// this on shutdown lets them end instead of holding Shutdown open.
		BaseContext: func(net.Listener) context.Context { return ctx },
	}

	go app.maintainLoop(ctx, maintenanceInterval)

	errc := make(chan error, 1)
	go func() { errc <- srv.Serve(ln) }()
	logger.Printf("storing notes in %s and images in %s", *dataPath, *imageDir)
	logURLs(logger, ln.Addr().String())

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
		logger.Println("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		defer cancel()
		// Browsers open spare connections that never send a request, and
		// Shutdown waits for those; after the timeout, just drop them.
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Printf("shutdown: %v; closing remaining connections", err)
			return srv.Close()
		}
		return nil
	}
}

// defaultImageDir keeps each data file's images apart, so two data files in
// one directory never delete each other's images.
func defaultImageDir(dataPath string) string {
	base := strings.TrimSuffix(filepath.Base(dataPath), filepath.Ext(dataPath))
	return filepath.Join(filepath.Dir(dataPath), base+"-images")
}

// maintainLoop permanently removes notes that have sat in the trash too long
// and deletes image files that no note uses any more. Images are not swept at
// startup: if the server was started with the wrong data file, that leaves
// time to notice before anything is deleted.
func (a *App) maintainLoop(ctx context.Context, every time.Duration) {
	a.purgeTrash(time.Now())
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			a.purgeTrash(now)
			a.sweepImages(now)
		}
	}
}

func (a *App) purgeTrash(now time.Time) {
	ids, err := a.store.PurgeTrash(now.Add(-trashRetention))
	if err != nil {
		a.log.Printf("purge trash: %v", err)
		return
	}
	if len(ids) > 0 {
		a.log.Printf("purged %d note(s) from trash", len(ids))
		a.publish(Event{Type: "delete", IDs: ids})
	}
}

func (a *App) sweepImages(now time.Time) {
	n, err := a.store.SweepImages(now.Add(-imageGraceTime))
	if err != nil {
		a.log.Printf("sweep images: %v", err)
		return
	}
	if n > 0 {
		a.log.Printf("removed %d unused image(s)", n)
	}
}

// logURLs prints the addresses other devices on the network can use.
func logURLs(logger *log.Logger, addr string) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		logger.Printf("listening on %s", addr)
		return
	}
	if host != "" && host != "0.0.0.0" && host != "::" {
		logger.Printf("listening on http://%s", net.JoinHostPort(host, port))
		return
	}
	logger.Printf("listening on http://localhost:%s", port)
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return
	}
	for _, a := range addrs {
		ipnet, ok := a.(*net.IPNet)
		if !ok || ipnet.IP.IsLoopback() || ipnet.IP.To4() == nil {
			continue
		}
		logger.Printf("              http://%s", net.JoinHostPort(ipnet.IP.String(), port))
	}
}

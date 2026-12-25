# Notes

A small shared scratchpad for a home network: a single Go binary with no
dependencies beyond the standard library. It serves a notes web app styled
after Google Keep. Every open browser syncs live, so a note typed on one device
shows up on the others right away.

There is **no authentication**. Anyone who can reach the port can read and edit
every note, so run it only on a network you trust.

To stop other web sites from reaching the notes through your browser, the server
accepts only IP addresses and local names: names without a dot, and names that
end in `.local`, `.lan`, `.home`, `.home.arpa`, `.internal` or `.localhost`. If you use
another name, for example behind a reverse proxy, allow it:
`./notes -hosts notes.example.com`, `make deploy HOSTS=notes.example.com`, or
`NOTES_HOSTS=notes.example.com docker compose up -d`.

## Run

```sh
go build -o notes .
./notes                          # listens on :8080, stores notes in ./notes.json
./notes -addr :9000 -data /var/lib/notes/notes.json
```

Images go in a directory next to the data file, named after it:
`notes-images` for `notes.json`. Use `-images DIR` to put them somewhere else.

On startup it prints the LAN addresses other devices can open.

## Docker / Raspberry Pi

The image is built `FROM scratch` with a static binary, about 7 MB. It runs as
a non-root user and keeps notes in the `/data` volume.

On the Pi itself (64-bit Raspberry Pi OS):

```sh
docker compose up -d --build        # http://<pi-ip>:8088
```

Or build here and push to the Pi over ssh (the Pi only needs Docker):

```sh
make deploy PI=ubuntu@<pi-ip>        # checks the port, cross-compiles linux/arm64, ships, starts
```

`make pi-image` builds for the Pi without deploying it. Set `PLATFORM=linux/arm/v7`
for a 32-bit OS. Inside a container the startup log shows the container's
internal IP, so browse to the Pi's own address instead.

The Pi publishes the app on host port **8088** because 8080 and 8083–8087 are taken
by other services. To change it, use `NOTES_PORT=9000 docker compose up -d`
or `make deploy PORT=9000`. `make deploy` stops if something else on the Pi
already listens on that port.

Both ways to start the app keep the notes in the `notes-data` volume.

Back up with `docker cp notes:/data .` (notes and images).

## Features

- Text notes and checklists (tick items straight from the card)
- Images: paste from the clipboard, drag and drop, or pick a file. On a phone
  the picker also offers the camera and the photo library. Photos larger than
  2560 px are scaled down in the browser before upload. GIFs and animated WebP
  files are not scaled, so they keep their animation.
- Pin, archive, trash (emptied automatically after 7 days), with undo.
  A note that you clear in the editor goes to the trash with its old text
- Colors, labels (sidebar filter), and search
- Live sync across devices over Server-Sent Events. Edits send only the changed
  fields, so two devices changing different things don't clobber each other. Changes to
  different checklist items or different parts of a text are merged. If two
  devices change the same words at the same time, the last save wins.
- Autosave while typing, URLs become clickable links, a copy button that works
  over plain HTTP, and dark mode
- Keyboard shortcuts: `c` new note, `l` new list, `/` search, `Esc` close

## Storage

All notes live in one JSON file. Each save writes a temp file and renames it
over the old one, so a crash can't leave a half-written file behind.

Images are separate files in the `notes-images` directory; the JSON file holds only
their names. An image that no note uses any more (removed from its note, or
its note deleted from the trash) is deleted within about 2 hours.

To back up, copy `notes.json` and the `notes-images` directory.

## Development

The app itself has no dependencies outside the Go standard library. The
frontend tests and the linter need Node.js 22 or newer.

```sh
make test       # Go tests with the race detector, and the frontend tests
make cover      # the same, with coverage
make e2e        # tests in real Chromium and Firefox
make lint       # gofmt, go vet and ESLint
```

`make e2e` needs the test browsers. Get them once with
`npx playwright install chromium firefox`.

## Running as a service (systemd)

```ini
# /etc/systemd/system/notes.service
[Unit]
Description=Notes scratchpad
After=network.target

[Service]
ExecStart=/usr/local/bin/notes -addr :8080 -data /var/lib/notes/notes.json
StateDirectory=notes
DynamicUser=yes
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Then run `sudo systemctl enable --now notes`. If firewalld is on, also open the
port: `sudo firewall-cmd --add-port=8080/tcp --permanent && sudo firewall-cmd --reload`.

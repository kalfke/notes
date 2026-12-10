# Notes

A small shared scratchpad for a home network: a single Go binary with no
dependencies beyond the standard library. It serves a notes web app styled
after Google Keep. Every open browser syncs live, so a note typed on one device
shows up on the others right away.

There is **no authentication**. Anyone who can reach the port can read and edit
every note, so run it only on a network you trust.

## Run

```sh
go build -o notes .
./notes                          # listens on :8080, stores notes in ./notes.json
./notes -addr :9000 -data /var/lib/notes/notes.json
```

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

Back up with `docker cp notes:/data/notes.json .`.

## Features

- Text notes and checklists (tick items straight from the card)
- Pin, archive, trash (emptied automatically after 7 days), with undo
- Colors, labels (sidebar filter), and search
- Live sync across devices over Server-Sent Events. Edits send only the changed
  fields, so two devices changing different things don't clobber each other.
- Autosave while typing, URLs become clickable links, a copy button that works
  over plain HTTP, and dark mode
- Keyboard shortcuts: `c` new note, `l` new list, `/` search, `Esc` close

## Storage

All notes live in one JSON file. Each save writes a temp file and renames it
over the old one, so a crash can't leave a half-written file behind. To back
up, copy `notes.json`.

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

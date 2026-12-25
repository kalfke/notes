# Container tool: docker or podman.
DOCKER ?= $(shell command -v docker >/dev/null 2>&1 && echo docker || echo podman)
IMAGE  ?= notes
# linux/arm64 = 64-bit Raspberry Pi OS (Pi 3/4/5)
# linux/arm/v7 = 32-bit Raspberry Pi OS (Pi 2/3/4)
# linux/arm/v6 = Pi Zero / Pi 1
PLATFORM ?= linux/arm64
# Where `make deploy` copies the image, e.g. make deploy PI=ubuntu@192.168.10.20
PI ?= pi@raspberrypi.local
# Host port on the Pi. 8080, 8083-8087, 2283, 5432, 8096 and 9925 are already taken there.
PORT ?= 8088
# Extra host names to accept, comma-separated, e.g. behind a reverse proxy.
HOSTS ?=

.PHONY: build run test cover e2e lint image pi-image deploy check-port clean

# Local binary for development.
build:
	go build -o notes .

run: build
	./notes

test: node_modules
	go test -race ./...
	npm test

cover: node_modules
	go test -race -cover ./...
	npm run coverage

# The app in real browsers. "npx playwright install chromium firefox" gets them.
e2e: node_modules
	npm run e2e

lint: node_modules
	@test -z "$$(gofmt -l *.go)" || { gofmt -l *.go; exit 1; }
	go vet ./...
	npm run lint

# Development tools for the frontend; the app does not need them.
node_modules: package-lock.json
	npm ci
	@touch node_modules

# Image for the machine you're on.
image:
	$(DOCKER) build -t $(IMAGE) .

# Image for the Pi, cross-compiled from this machine.
pi-image:
	$(DOCKER) build --platform $(PLATFORM) -t $(IMAGE) .

# Build for the Pi, copy the image over ssh, and (re)start it there.
# The Pi needs docker installed; the data volume survives redeploys.
deploy: check-port pi-image
	@# podman saves the image as localhost/notes, so retag whatever was loaded.
	$(DOCKER) save $(IMAGE) | gzip | ssh $(PI) 'gunzip | docker load | sed -n "s/^Loaded image: //p" | xargs -I{} docker tag {} $(IMAGE):latest'
	ssh $(PI) 'docker rm -f notes >/dev/null 2>&1; docker run -d --name notes --restart unless-stopped -p $(PORT):8080 -v notes-data:/data $(IMAGE) -hosts "$(HOSTS)"'
	@echo "notes is running at http://$$(echo $(PI) | cut -d@ -f2):$(PORT)"

# Fail early if something other than this app already holds the port on the Pi.
check-port:
	@ssh $(PI) 'if ss -ltnH "sport = :$(PORT)" | grep -q . && ! docker port notes 2>/dev/null | grep -q ":$(PORT)$$"; then \
	  echo "port $(PORT) is already in use on the Pi:"; ss -ltnpH "sport = :$(PORT)"; exit 1; fi'
	@echo "port $(PORT) is free on the Pi"

clean:
	rm -f notes

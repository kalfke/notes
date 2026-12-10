# syntax=docker/dockerfile:1

# The build stage always runs on the build machine's own architecture and
# cross-compiles for the target, so building an ARM image for a Raspberry Pi
# on an x86 or ARM desktop is fast and needs no emulation.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS TARGETARCH TARGETVARIANT
WORKDIR /src

COPY go.mod ./
RUN go mod download
COPY *.go ./
COPY static ./static

# TARGETVARIANT is "v6" or "v7" for 32-bit ARM (Pi Zero/1 vs Pi 2/3/4 on a
# 32-bit OS) and GOARM wants just the number.
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH GOARM=${TARGETVARIANT#v} \
    go build -trimpath -ldflags="-s -w" -o /out/notes . \
 && mkdir -p /out/data

# A static binary needs nothing from a base image; scratch works on every
# architecture and keeps the image a few MB.
FROM scratch
COPY --from=build /out/notes /notes
# Owned by the unprivileged user so a fresh named volume is writable.
COPY --from=build --chown=65532:65532 /out/data /data
USER 65532:65532
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/notes", "-addr", ":8080", "-data", "/data/notes.json"]

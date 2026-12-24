package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

// Image is a picture attached to a note. The file itself lives in the
// ImageStore; the note keeps only its name and size, so cards can reserve
// the right space before the picture loads.
type Image struct {
	ID     string `json:"id"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

const (
	maxImages      = 50
	maxImageBytes  = 25 << 20
	maxImageDim    = 100_000
	imageGraceTime = time.Hour // unreferenced uploads younger than this are kept
	sniffLen       = 512       // bytes http.DetectContentType looks at
	tempPrefix     = ".upload-"
)

// imageName matches the file names ImageStore hands out. Anything else is
// refused, so a note can never point outside the image directory.
var imageName = regexp.MustCompile(`^[0-9a-f]{16}\.(?:png|jpg|gif|webp)$`)

var imageExt = map[string]string{
	"image/png":  ".png",
	"image/jpeg": ".jpg",
	"image/gif":  ".gif",
	"image/webp": ".webp",
}

var ErrBadImage = ValidationError("unsupported image type: use PNG, JPEG, GIF or WebP")

// ImageStore keeps uploaded images as files in one directory. All access goes
// through an os.Root, so no name can reach a file outside it.
type ImageStore struct {
	root *os.Root
}

func OpenImageStore(dir string) (*ImageStore, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	return &ImageStore{root: root}, nil
}

func (s *ImageStore) Close() error { return s.root.Close() }

// Save stores an image read from r and returns its file name. The type is
// taken from the bytes themselves, not from what the client claims.
func (s *ImageStore) Save(r io.Reader) (string, error) {
	br := bufio.NewReaderSize(r, sniffLen)
	head, err := br.Peek(sniffLen)
	if err != nil && !errors.Is(err, io.EOF) {
		return "", err
	}
	ext, ok := imageExt[http.DetectContentType(head)]
	if !ok {
		return "", ErrBadImage
	}
	tmp := tempPrefix + newID() + ".tmp"
	f, err := s.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return "", err
	}
	_, err = io.Copy(f, br)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	name := newID() + ext
	if err == nil {
		err = s.root.Rename(tmp, name)
	}
	if err != nil {
		s.root.Remove(tmp)
		return "", err
	}
	if dir, err := s.root.Open("."); err == nil {
		syncDir(dir)
	}
	return name, nil
}

// Open opens a stored image. Names ImageStore could not have made are
// reported as not existing.
func (s *ImageStore) Open(name string) (*os.File, error) {
	if !imageName.MatchString(name) {
		return nil, fs.ErrNotExist
	}
	return s.root.Open(name)
}

// Exists reports whether a stored image with this name is present. A disk
// error is not the same as a missing file: the picture may still be there.
func (s *ImageStore) Exists(name string) (bool, error) {
	if !imageName.MatchString(name) {
		return false, nil
	}
	_, err := s.root.Stat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}

// Sweep deletes image files that are not in keep. Files changed after cutoff
// stay, because a browser uploads a picture just before it saves the note
// that uses it. Leftover temp files from a crash are removed too.
func (s *ImageStore) Sweep(keep map[string]bool, cutoff time.Time) (int, error) {
	dir, err := s.root.Open(".")
	if err != nil {
		return 0, err
	}
	entries, err := dir.ReadDir(-1)
	dir.Close()
	if err != nil {
		return 0, err
	}
	removed := 0
	var errs []error
	for _, e := range entries {
		name := e.Name()
		if !e.Type().IsRegular() || keep[name] {
			continue
		}
		if !imageName.MatchString(name) && !strings.HasPrefix(name, tempPrefix) {
			continue // not ours
		}
		info, err := e.Info()
		if err != nil {
			if !errors.Is(err, fs.ErrNotExist) {
				errs = append(errs, err)
			}
			continue
		}
		if info.ModTime().After(cutoff) {
			continue
		}
		if err := s.root.Remove(name); err != nil {
			if !errors.Is(err, fs.ErrNotExist) {
				errs = append(errs, fmt.Errorf("remove %s: %w", name, err))
			}
			continue
		}
		removed++
	}
	return removed, errors.Join(errs...)
}

// cleanImages checks the image list a client sent. exists drops pictures
// whose file is gone, e.g. one removed on another device and swept since.
func cleanImages(in []Image, exists func(string) (bool, error)) ([]Image, error) {
	if len(in) > maxImages {
		return nil, ValidationError("too many images")
	}
	out := make([]Image, 0, len(in))
	seen := map[string]bool{}
	for _, img := range in {
		if !imageName.MatchString(img.ID) {
			return nil, ValidationError("invalid image id")
		}
		if seen[img.ID] {
			continue
		}
		ok, err := exists(img.ID)
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		seen[img.ID] = true
		if img.Width <= 0 || img.Width > maxImageDim || img.Height <= 0 || img.Height > maxImageDim {
			img.Width, img.Height = 0, 0
		}
		out = append(out, img)
	}
	return out, nil
}

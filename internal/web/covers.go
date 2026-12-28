package web

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxKeptCovers = 500
	maxCoverBytes = 1 << 20
	coverTimeout  = 20 * time.Second
	coverType     = "image/jpeg"
	coverArchive  = "archive.org"
	maxRedirects  = 5
	cacheOnPhone  = "private, max-age=31536000, immutable"
)

var errNoCover = errors.New("not a cover")

type coverStore struct {
	url    string
	client http.Client

	mu    sync.Mutex
	known map[int64]*cover
}

type cover struct {
	done  chan struct{}
	image []byte
	err   error
}

func newCoverStore(url string) *coverStore {
	return &coverStore{url: url, client: http.Client{Timeout: coverTimeout, CheckRedirect: stayWithCovers}, known: map[int64]*cover{}}
}

func stayWithCovers(next *http.Request, before []*http.Request) error {
	host := next.URL.Hostname()
	if host != before[0].URL.Hostname() && host != coverArchive && !strings.HasSuffix(host, "."+coverArchive) {
		return fmt.Errorf("a cover must not come from %s", host)
	}
	if len(before) >= maxRedirects {
		return errors.New("too many redirects")
	}
	return nil
}

func (s *coverStore) start(id int64) *cover {
	s.mu.Lock()
	defer s.mu.Unlock()
	if kept, known := s.known[id]; known {
		return kept
	}
	if len(s.known) >= maxKeptCovers {
		clear(s.known)
	}
	wanted := &cover{done: make(chan struct{})}
	s.known[id] = wanted
	go func() {
		wanted.image, wanted.err = s.load(id)
		if wanted.err != nil {
			slog.Warn("loading a cover failed", "error", wanted.err)
			s.mu.Lock()
			if s.known[id] == wanted {
				delete(s.known, id)
			}
			s.mu.Unlock()
		}
		close(wanted.done)
	}()
	return wanted
}

func (s *coverStore) load(id int64) ([]byte, error) {
	response, err := s.client.Get(fmt.Sprintf("%s/b/id/%d-M.jpg?default=false", s.url, id))
	if err != nil {
		return nil, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s answered %s", response.Request.URL.Host, response.Status)
	}
	image, err := io.ReadAll(io.LimitReader(response.Body, maxCoverBytes+1))
	if err != nil {
		return nil, err
	}
	if len(image) > maxCoverBytes || http.DetectContentType(image) != coverType {
		return nil, errNoCover
	}
	return image, nil
}

func (s *server) searchBooks(ctx context.Context, query, language string) ([]foundTitle, error) {
	found, err := s.library.search(ctx, query, language)
	for _, book := range found {
		if id, err := strconv.ParseInt(book.Poster, 10, 64); err == nil {
			s.covers.start(id)
		}
	}
	return found, err
}

func (s *server) showCover(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		http.NotFound(w, r)
		return
	}
	wanted := s.covers.start(id)
	select {
	case <-wanted.done:
	case <-r.Context().Done():
		return
	}
	if wanted.err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "cover unavailable"})
		return
	}
	w.Header().Set("Cache-Control", cacheOnPhone)
	w.Header().Set("Content-Type", coverType)
	_, _ = w.Write(wanted.image)
}

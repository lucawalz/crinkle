package web

import (
	"io/fs"
	"net/http"
	"path"
	"strings"
)

const (
	shellFile      = "index.html"
	assetPrefix    = "assets/"
	cacheRecheck   = "no-cache"
	cacheForever   = "public, max-age=31536000, immutable"
	cacheNever     = "no-store"
	securityPolicy = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: blob: https://image.tmdb.org https://covers.openlibrary.org https://archive.org https://*.us.archive.org; connect-src 'self' https://tiles.openfreemap.org; worker-src 'self'"
)

func (s *server) site(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if path.Ext(name) == "" && !strings.HasPrefix(r.URL.Path, "/"+assetPrefix) {
		name = shellFile
	}
	if info, err := fs.Stat(s.config.Site, name); err != nil || info.IsDir() {
		http.NotFound(w, r)
		return
	}
	cache := cacheRecheck
	if strings.HasPrefix(name, assetPrefix) {
		cache = cacheForever
	}
	w.Header().Set("Cache-Control", cache)
	http.ServeFileFS(w, r, s.config.Site, name)
}

func secure(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", cacheNever)
		w.Header().Set("Content-Security-Policy", securityPolicy)
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		next.ServeHTTP(w, r)
	})
}

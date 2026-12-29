package reels

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	fewestFrames    = 12
	mostFrames      = 20
	secondsPerFrame = 4
	frameWidth      = 720
	longestReel     = 10 * time.Minute
	largestVideo    = "100M"
	videoFormat     = "b[ext=mp4]/bv*[ext=mp4]+ba/b"
	workTimeout     = 2 * time.Minute
	maxErrorLength  = 300
)

var reelCode = regexp.MustCompile(`^[A-Za-z0-9_-]{5,40}$`)

type Video struct {
	Frames [][]byte `json:"frames"`
	Sound  []byte   `json:"sound"`
}

type service struct {
	address string
	busy    chan struct{}
}

func New(address string) http.Handler {
	s := &service{address: address, busy: make(chan struct{}, 1)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	mux.HandleFunc("GET /reels/{code}", s.reel)
	return mux
}

func (s *service) reel(w http.ResponseWriter, r *http.Request) {
	code := r.PathValue("code")
	if !reelCode.MatchString(code) {
		http.Error(w, "not a reel", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), workTimeout)
	defer cancel()
	select {
	case s.busy <- struct{}{}:
		defer func() { <-s.busy }()
	case <-ctx.Done():
		http.Error(w, "busy", http.StatusServiceUnavailable)
		return
	}
	video, err := s.open(ctx, code)
	if err != nil {
		slog.WarnContext(ctx, "a reel could not be opened", "reel", code, "error", err)
		http.Error(w, "the reel could not be opened", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(video); err != nil {
		slog.WarnContext(ctx, "a reel could not be sent", "reel", code, "error", err)
	}
}

func (s *service) open(ctx context.Context, code string) (Video, error) {
	folder, err := os.MkdirTemp("", "reel-")
	if err != nil {
		return Video{}, err
	}
	defer func() { _ = os.RemoveAll(folder) }()
	file := filepath.Join(folder, "video.mp4")
	if _, err := run(ctx, "yt-dlp", "--no-config", "--no-cache-dir", "--no-playlist", "--quiet", "--no-warnings", "--max-filesize", largestVideo,
		"--format", videoFormat, "--merge-output-format", "mp4", "--output", file, s.address+"/reel/"+code+"/"); err != nil {
		return Video{}, err
	}
	length, streams, err := describe(ctx, file)
	if err != nil {
		return Video{}, err
	}
	if length <= 0 || length > longestReel {
		return Video{}, fmt.Errorf("a reel of %s is not read", length)
	}
	var video Video
	if slices.Contains(streams, "video") {
		if video.Frames, err = frames(ctx, file, folder, length); err != nil {
			return Video{}, err
		}
	}
	if slices.Contains(streams, "audio") {
		if video.Sound, err = sound(ctx, file, folder); err != nil {
			return Video{}, err
		}
	}
	return video, nil
}

func describe(ctx context.Context, file string) (time.Duration, []string, error) {
	answer, err := run(ctx, "ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file)
	if err != nil {
		return 0, nil, err
	}
	var found struct {
		Format  struct{ Duration string }
		Streams []struct {
			Kind string `json:"codec_type"`
		}
	}
	if err := json.Unmarshal(answer, &found); err != nil {
		return 0, nil, err
	}
	seconds, err := strconv.ParseFloat(found.Format.Duration, 64)
	if err != nil {
		return 0, nil, err
	}
	var kinds []string
	for _, stream := range found.Streams {
		kinds = append(kinds, stream.Kind)
	}
	return time.Duration(seconds * float64(time.Second)), kinds, nil
}

func frames(ctx context.Context, file, folder string, length time.Duration) ([][]byte, error) {
	count := min(mostFrames, max(fewestFrames, int(length.Seconds())/secondsPerFrame))
	filter := fmt.Sprintf("fps=%d/%f,scale='min(%d,iw)':-2", count, length.Seconds(), frameWidth)
	if _, err := run(ctx, "ffmpeg", "-v", "error", "-i", file, "-vf", filter, "-frames:v", strconv.Itoa(count), "-q:v", "5", filepath.Join(folder, "frame-%02d.jpg")); err != nil {
		return nil, err
	}
	names, err := fs.Glob(os.DirFS(folder), "frame-*.jpg")
	if err != nil {
		return nil, err
	}
	var pictures [][]byte
	for _, name := range names {
		picture, err := os.ReadFile(filepath.Join(folder, name))
		if err != nil {
			return nil, err
		}
		pictures = append(pictures, picture)
	}
	return pictures, nil
}

func sound(ctx context.Context, file, folder string) ([]byte, error) {
	target := filepath.Join(folder, "sound.mp3")
	if _, err := run(ctx, "ffmpeg", "-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", target); err != nil {
		return nil, err
	}
	return os.ReadFile(target)
}

func run(ctx context.Context, name string, arguments ...string) ([]byte, error) {
	answer, err := exec.CommandContext(ctx, name, arguments...).Output()
	if err != nil {
		var said string
		if failed, ok := errors.AsType[*exec.ExitError](err); ok {
			said = strings.TrimSpace(string(failed.Stderr))
		}
		return nil, fmt.Errorf("%s: %w: %s", name, err, said[:min(len(said), maxErrorLength)])
	}
	return answer, nil
}

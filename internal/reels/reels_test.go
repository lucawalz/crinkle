package reels_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/lucawalz/crinkle/internal/reels"
)

const (
	withSound = "WithSound01"
	silent    = "Silent00001"
	missing   = "Missing0001"
)

func record(t *testing.T, name string, arguments ...string) string {
	t.Helper()
	file := filepath.Join(t.TempDir(), name)
	arguments = append(append([]string{"-v", "error", "-f", "lavfi", "-i", "testsrc=duration=8:size=1080x1920:rate=10"}, arguments...), "-pix_fmt", "yuv420p", "-t", "8", file)
	if said, err := exec.Command("ffmpeg", arguments...).CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, said)
	}
	return file
}

func open(t *testing.T, address, code string) (int, reels.Video) {
	t.Helper()
	answer := httptest.NewRecorder()
	reels.New(address).ServeHTTP(answer, httptest.NewRequest(http.MethodGet, "/reels/"+code, nil))
	var video reels.Video
	if answer.Code == http.StatusOK {
		if err := json.Unmarshal(answer.Body.Bytes(), &video); err != nil {
			t.Fatal(err)
		}
	}
	return answer.Code, video
}

func TestReelsBecomeFramesAndSound(t *testing.T) {
	for _, tool := range []string{"yt-dlp", "ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("%s is not installed; the image check runs this test", tool)
		}
	}
	files := map[string]string{
		"/reel/" + withSound + "/": record(t, "sound.mp4", "-f", "lavfi", "-i", "sine=duration=8"),
		"/reel/" + silent + "/":    record(t, "silent.mp4"),
	}
	instagram := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		file, known := files[r.URL.Path]
		if !known {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "video/mp4")
		http.ServeFile(w, r, file)
	}))
	defer instagram.Close()

	for code, wantSound := range map[string]bool{withSound: true, silent: false} {
		status, video := open(t, instagram.URL, code)
		if status != http.StatusOK || len(video.Frames) != 12 || (len(video.Sound) > 0) != wantSound {
			t.Fatalf("%s: got %d with %d frames and %d bytes of sound", code, status, len(video.Frames), len(video.Sound))
		}
		if kind := http.DetectContentType(video.Frames[0]); kind != "image/jpeg" {
			t.Errorf("%s: got a frame of type %s", code, kind)
		}
	}
	if status, _ := open(t, instagram.URL, missing); status != http.StatusBadGateway {
		t.Errorf("a missing reel gave %d", status)
	}
}

func TestOnlyReelCodesAreOpened(t *testing.T) {
	for _, code := range []string{"--exec=id", "a", "a%2Fb%2F..%2Fc", "https:%2F%2Fexample.com"} {
		if status, _ := open(t, "http://127.0.0.1:1", code); status != http.StatusBadRequest {
			t.Errorf("%q gave %d", code, status)
		}
	}
}

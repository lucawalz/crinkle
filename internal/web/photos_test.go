package web_test

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	firstPhoto    = "7a1b1c52-6a0e-4a57-9d0e-2f6a8f0f0001"
	photoLimit    = 5
	photoSide     = 2_048
	photoBytes    = 3 << 20
	photoWidth    = 60
	photoHeight   = 40
	appMarker     = 0xe1
	pressMarker   = 0xed
	commentMarker = 0xfe
	location      = "GPS 52.516275 13.377704"
)

func picture(width, height int) image.Image {
	drawn := image.NewRGBA(image.Rect(0, 0, width, height))
	for x := range width {
		for y := range height {
			drawn.Set(x, y, color.RGBA{R: 200, G: uint8(x), B: uint8(y), A: 255})
		}
	}
	return drawn
}

func jpegOf(t *testing.T, width, height int) string {
	t.Helper()
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, picture(width, height), nil); err != nil {
		t.Fatal(err)
	}
	return encoded.String()
}

func withMetadata(photo string) string {
	segment := func(marker byte, content string) string {
		size := len(content) + 2
		return string([]byte{0xff, marker, byte(size >> 8), byte(size)}) + content
	}
	return photo[:2] + segment(appMarker, "Exif\x00\x00"+location) + segment(appMarker, "http://ns.adobe.com/xap/1.0/\x00"+location) + segment(pressMarker, location) + segment(commentMarker, location) + photo[2:] + location
}

func photoPath(noteID, photoID string) string { return "/api/notes/" + noteID + "/photos/" + photoID }

func numberedPhoto(number int) string {
	return fmt.Sprintf("7a1b1c52-6a0e-4a57-9d0e-2f6a8f0f%04d", number)
}

func (p *phone) upload(noteID, photoID, content string) (int, string) {
	p.t.Helper()
	response, body := p.sendBody(http.MethodPut, photoPath(noteID, photoID), content)
	return response.StatusCode, body
}

func (p *phone) mustUpload(noteID, photoID, content string) {
	p.t.Helper()
	if status, body := p.upload(noteID, photoID, content); status != http.StatusOK {
		p.t.Fatalf("got %d %q, want 200", status, body)
	}
}

func memoryOfTwo(t *testing.T) (*world, *phone, *phone) {
	t.Helper()
	w, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	first.mustSettle(firstID, "done")
	return w, first, second
}

func TestAPhotoIsStoredWithoutItsMetadata(t *testing.T) {
	_, first, second := memoryOfTwo(t)
	first.mustUpload(firstID, firstPhoto, withMetadata(jpegOf(t, photoWidth, photoHeight)))
	if memory := second.wantOnlyNoteIs("done"); !slices.Equal(memory.Photos, []string{firstPhoto}) {
		t.Fatalf("got the photos %v", memory.Photos)
	}
	response, body := second.send(http.MethodGet, photoPath(firstID, firstPhoto))
	if response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "image/jpeg" || response.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("got %d %v", response.StatusCode, response.Header)
	}
	for _, trace := range []string{"GPS", "Exif", "adobe", "52.516275"} {
		if strings.Contains(body, trace) {
			t.Errorf("the stored photo still holds %q", trace)
		}
	}
	stored, err := jpeg.Decode(strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if size := stored.Bounds().Size(); size != image.Pt(photoWidth, photoHeight) {
		t.Errorf("got %v", size)
	}
}

func TestPhotosAreLimitedInNumberSizeAndType(t *testing.T) {
	_, first, _ := memoryOfTwo(t)
	var drawing bytes.Buffer
	if err := png.Encode(&drawing, picture(photoWidth, photoHeight)); err != nil {
		t.Fatal(err)
	}
	photo := jpegOf(t, photoWidth, photoHeight)
	for name, refused := range map[string]struct {
		content string
		status  int
	}{
		"another type":  {drawing.String(), http.StatusUnsupportedMediaType},
		"no image":      {"<script>alert(1)</script>", http.StatusUnsupportedMediaType},
		"nothing":       {"", http.StatusUnsupportedMediaType},
		"half an image": {photo[:len(photo)/2], http.StatusUnsupportedMediaType},
		"many pixels":   {jpegOf(t, photoSide+1, 1), http.StatusRequestEntityTooLarge},
		"many bytes":    {photo + strings.Repeat("x", photoBytes), http.StatusRequestEntityTooLarge},
	} {
		if status, body := first.upload(firstID, firstPhoto, refused.content); status != refused.status {
			t.Errorf("%s: got %d %q, want %d", name, status, body, refused.status)
		}
	}
	if memory := first.wantOnlyNoteIs("done"); memory.Photos == nil || len(memory.Photos) != 0 {
		t.Fatalf("got the photos %v, want an empty list", memory.Photos)
	}

	var statuses [photoLimit + 2]int
	var all sync.WaitGroup
	for i := range statuses {
		all.Go(func() { statuses[i], _ = first.upload(firstID, numberedPhoto(i), photo) })
	}
	all.Wait()
	slices.Sort(statuses[:])
	if want := [...]int{200, 200, 200, 200, 200, 409, 409}; statuses != want {
		t.Errorf("got %v, want %v", statuses, want)
	}
	memory := first.wantOnlyNoteIs("done")
	if len(memory.Photos) != photoLimit {
		t.Fatalf("got %d photos", len(memory.Photos))
	}
	first.mustUpload(firstID, memory.Photos[0], photo)
	if again := first.wantOnlyNoteIs("done"); !slices.Equal(again.Photos, memory.Photos) {
		t.Errorf("sending a photo again changed %v to %v", memory.Photos, again.Photos)
	}
}

func TestEitherPersonDeletesAPhoto(t *testing.T) {
	_, first, second := memoryOfTwo(t)
	photo := jpegOf(t, photoWidth, photoHeight)
	first.mustUpload(firstID, numberedPhoto(2), photo)
	first.mustUpload(firstID, numberedPhoto(1), photo)
	if memory := first.wantOnlyNoteIs("done"); !slices.Equal(memory.Photos, []string{numberedPhoto(2), numberedPhoto(1)}) {
		t.Fatalf("got %v, want the order they were added in", memory.Photos)
	}
	for range 2 {
		if response, body := second.send(http.MethodDelete, photoPath(firstID, numberedPhoto(2))); response.StatusCode != http.StatusOK {
			t.Fatalf("got %d %q", response.StatusCode, body)
		}
	}
	if memory := first.wantOnlyNoteIs("done"); !slices.Equal(memory.Photos, []string{numberedPhoto(1)}) {
		t.Errorf("got %v", memory.Photos)
	}
	if response, _ := first.send(http.MethodGet, photoPath(firstID, numberedPhoto(2))); response.StatusCode != http.StatusNotFound {
		t.Errorf("a deleted photo: got %d, want 404", response.StatusCode)
	}
}

func TestOnlyMemoriesHoldPhotos(t *testing.T) {
	_, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	photo := jpegOf(t, photoWidth, photoHeight)
	for path, want := range map[string]int{
		photoPath(firstID, firstPhoto):   http.StatusConflict,
		photoPath(unknownID, firstPhoto): http.StatusNotFound,
		photoPath("x", firstPhoto):       http.StatusNotFound,
		photoPath(firstID, "x"):          http.StatusNotFound,
	} {
		if response, body := first.sendBody(http.MethodPut, path, photo); response.StatusCode != want {
			t.Errorf("%s: got %d %q, want %d", path, response.StatusCode, body, want)
		}
	}
}

func TestPhotosNeedASession(t *testing.T) {
	w, first, _ := memoryOfTwo(t)
	first.mustUpload(firstID, firstPhoto, jpegOf(t, photoWidth, photoHeight))
	stranger := w.phone()
	for _, method := range []string{http.MethodGet, http.MethodPut, http.MethodDelete} {
		if response, body := stranger.send(method, photoPath(firstID, firstPhoto)); response.StatusCode != http.StatusUnauthorized || strings.Contains(body, "JFIF") {
			t.Errorf("%s: got %d, want 401", method, response.StatusCode)
		}
	}
}

func TestAPhotoMayTakeLongerThanOtherRequests(t *testing.T) {
	t.Parallel()
	w, first, _ := memoryOfTwo(t)
	photo := jpegOf(t, photoWidth, photoHeight)
	body, sender := io.Pipe()
	go func() {
		_, _ = io.WriteString(sender, photo[:len(photo)/2])
		time.Sleep(11 * time.Second)
		_, _ = io.WriteString(sender, photo[len(photo)/2:])
		_ = sender.Close()
	}()
	request, err := http.NewRequestWithContext(t.Context(), http.MethodPut, w.server.URL+photoPath(firstID, firstPhoto), body)
	if err != nil {
		t.Fatal(err)
	}
	response, err := first.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Errorf("got %d, want 200", response.StatusCode)
	}
}

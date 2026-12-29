package web

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"strings"
	"time"

	"github.com/lucawalz/crinkle/internal/reels"
)

const (
	videoTimeout  = 3 * time.Minute
	speechTimeout = 2 * time.Minute
	maxVideoBody  = 40 << 20
	maxSpeechBody = 1 << 20
	maxFrames     = 20
	speechPath    = "/v1/audio/transcriptions"
)

type video struct {
	frames [][]byte
	speech string
}

type videoClient struct {
	url, modelURL, key, speechModel string
}

func newVideoClient(config Config) (*videoClient, error) {
	if config.ReelsURL == "" {
		return nil, nil
	}
	if config.ModelURL == "" {
		return nil, errors.New("reading the videos of reels needs a model")
	}
	return &videoClient{url: config.ReelsURL, modelURL: config.ModelURL, key: config.ModelKey, speechModel: config.SpeechModel}, nil
}

func (c *videoClient) find(ctx context.Context, reel string) (video, error) {
	ctx, cancel := context.WithTimeout(ctx, videoTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url+"/reels/"+reel, nil)
	if err != nil {
		return video{}, err
	}
	var opened reels.Video
	if err := answerOf(request, maxVideoBody, &opened); err != nil {
		return video{}, err
	}
	found := video{frames: opened.Frames[:min(len(opened.Frames), maxFrames)]}
	if c.speechModel != "" && len(opened.Sound) > 0 {
		if found.speech, err = c.transcribe(ctx, opened.Sound); err != nil {
			slog.WarnContext(ctx, "a reel is read without its speech", "error", err)
		}
	}
	return found, nil
}

func (c *videoClient) transcribe(ctx context.Context, sound []byte) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, speechTimeout)
	defer cancel()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	file, err := form.CreateFormFile("file", "sound.mp3")
	if err != nil {
		return "", err
	}
	if _, err := file.Write(sound); err != nil {
		return "", err
	}
	if err := errors.Join(form.WriteField("model", c.speechModel), form.Close()); err != nil {
		return "", err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, c.modelURL+speechPath, &body)
	if err != nil {
		return "", err
	}
	request.Header.Set("Content-Type", form.FormDataContentType())
	request.Header.Set("Authorization", "Bearer "+c.key)
	var heard struct {
		Text string `json:"text"`
	}
	err = answerOf(request, maxSpeechBody, &heard)
	return cleaned(strings.TrimSpace(heard.Text), maxTextLength), err
}

func answerOf(request *http.Request, limit int64, into any) error {
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %d", request.URL.Host, response.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(response.Body, limit)).Decode(into)
}

package web

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
)

type streamingService struct {
	name      string
	providers []int64
}

func parseStreamingServices(setting string) ([]streamingService, error) {
	if setting == "" {
		return nil, nil
	}
	var services []streamingService
	for entry := range strings.SplitSeq(setting, ";") {
		name, ids, _ := strings.Cut(entry, "=")
		service := streamingService{name: strings.TrimSpace(name)}
		if service.name == "" {
			return nil, fmt.Errorf("a streaming service has no name in %q", entry)
		}
		for id := range strings.SplitSeq(ids, ",") {
			provider, err := strconv.ParseInt(strings.TrimSpace(id), 10, 64)
			if err != nil {
				return nil, fmt.Errorf("the providers of the streaming service %q: %w", service.name, err)
			}
			if provider <= 0 {
				return nil, fmt.Errorf("the streaming service %q has the invalid provider %d", service.name, provider)
			}
			service.providers = append(service.providers, provider)
		}
		services = append(services, service)
	}
	return services, nil
}

func streamingOn(services []streamingService, subscriptions []tmdbProvider) titleStreaming {
	on := titleStreaming{Services: []string{}, Others: []string{}}
	for _, service := range services {
		included := func(offer tmdbProvider) bool { return slices.Contains(service.providers, offer.ID) }
		if slices.ContainsFunc(subscriptions, included) {
			on.Services = append(on.Services, service.name)
		}
		subscriptions = slices.DeleteFunc(slices.Clone(subscriptions), included)
	}
	for _, offer := range subscriptions {
		on.Others = append(on.Others, offer.Name)
	}
	return on
}

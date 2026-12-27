package web

const (
	maxRoutePoints = 1000
	minLinePoints  = 2
)

type route [][][]float64

func (r route) validate() error {
	points := 0
	for _, line := range r {
		if len(line) < minLinePoints {
			return errInvalidNote
		}
		for _, point := range line {
			if len(point) != pointLength || !onEarth(point[1], point[0]) {
				return errInvalidNote
			}
		}
		points += len(line)
	}
	if points == 0 {
		return errInvalidNote
	}
	if points > maxRoutePoints {
		return errNoteTooLong
	}
	return nil
}

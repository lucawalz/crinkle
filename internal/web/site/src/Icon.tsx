import {
  ArrowClockwiseIcon,
  ArrowUUpLeftIcon,
  BookOpenIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CheckIcon,
  ConfettiIcon,
  CookingPotIcon,
  FilmSlateIcon,
  ForkKnifeIcon,
  HandGrabbingIcon,
  ListIcon,
  MagnifyingGlassIcon,
  MapTrifoldIcon,
  MountainsIcon,
  PlayIcon,
  PlusIcon,
  SuitcaseIcon,
  TelevisionIcon,
  TrashIcon,
  UserIcon,
} from '@phosphor-icons/react'

const SHAPES = {
  add: PlusIcon,
  back: CaretLeftIcon,
  more: CaretDownIcon,
  person: UserIcon,
  map: MapTrifoldIcon,
  search: MagnifyingGlassIcon,
  list: ListIcon,
  streaming: TelevisionIcon,
  open: HandGrabbingIcon,
  done: CheckIcon,
  jar: ArrowUUpLeftIcon,
  binned: TrashIcon,
  again: ArrowClockwiseIcon,
  play: PlayIcon,
  movies: FilmSlateIcon,
  books: BookOpenIcon,
  activities: ConfettiIcon,
  cooking: CookingPotIcon,
  food: ForkKnifeIcon,
  tours: MountainsIcon,
  travel: SuitcaseIcon,
}

export type Shape = keyof typeof SHAPES

export function Icon({ shape }: { shape: Shape }) {
  const Drawing = SHAPES[shape]
  return <Drawing className="icon" weight="bold" aria-hidden="true" />
}

export function IconButton({ shape, label, onClick }: { shape: Shape; label: string; onClick: () => void }) {
  return (
    <button type="button" className="icon-button" aria-label={label} onClick={onClick}>
      <Icon shape={shape} />
    </button>
  )
}

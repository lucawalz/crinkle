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
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  SuitcaseIcon,
  TelevisionIcon,
  TrashIcon,
  TrayIcon,
  UserIcon,
} from '@phosphor-icons/react'

const SHAPES = {
  add: PlusIcon,
  pen: PencilSimpleIcon,
  back: CaretLeftIcon,
  more: CaretDownIcon,
  person: UserIcon,
  tray: TrayIcon,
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

export function IconButton({ shape, label, count, onClick }: { shape: Shape; label: string; count?: number; onClick: () => void }) {
  return (
    <button type="button" className="icon-button" aria-label={label} onClick={onClick}>
      <Icon shape={shape} />
      {count !== undefined && <span className="count">{count}</span>}
    </button>
  )
}

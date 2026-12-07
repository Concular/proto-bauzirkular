'use client'

import { useState } from 'react'
import clsx from 'clsx'
import { IconUser } from '../../icons'
import type { IconComponent } from '../../types/icon'

export type AvatarSize = 'xs' | 's' | 'm' | 'l' | 'xl'
export type AvatarShape = 'circle' | 'square'
export type AvatarStatus = 'online' | 'away' | 'busy' | 'offline'

export type AvatarProps = {
  /** Name of the person, company or project. Accessible name and source of the initials. */
  name?: string
  /** Figma: photo. Shown when set and loadable; otherwise falls back to the initials, then to the icon. */
  src?: string
  /** Figma: Size. XS = table cells and chips, S = lists and menus, M = header, L = cards, XL = profile and detail pages. */
  size?: AvatarSize
  /** Figma: Shape. Circle = person, Square = company or project. */
  shape?: AvatarShape
  /** Figma: Icon. Fallback when there is neither a photo nor a name. Any icon from `src/icons`. */
  icon?: IconComponent
  /** Figma: Ring. Separates the avatar from its neighbour when avatars overlap in a group. */
  ring?: boolean
  /** Figma: Status. Only for persons (circle) and only with real presence data. */
  status?: AvatarStatus
  className?: string
}

// Fixed sizes from the spacing scale – Avatar does not follow density or pointer mode
const sizeClasses: Record<AvatarSize, { root: string; initials: string; icon: string; status: string; square: string; ring: string }> = {
  xs: { root: 'size-5', initials: 'typo-avatar-initials-sm', icon: 'size-3', status: 'size-2.5', square: 'rounded-sm', ring: 'rounded-md' },
  s: { root: 'size-6', initials: 'typo-avatar-initials-sm', icon: 'size-3', status: 'size-2.5', square: 'rounded-sm', ring: 'rounded-md' },
  m: { root: 'size-8', initials: 'typo-avatar-initials-md', icon: 'size-4', status: 'size-3', square: 'rounded-md', ring: 'rounded-lg' },
  l: { root: 'size-10', initials: 'typo-avatar-initials-lg', icon: 'size-5', status: 'size-3', square: 'rounded-md', ring: 'rounded-lg' },
  xl: { root: 'size-16', initials: 'typo-avatar-initials-xl', icon: 'size-8', status: 'size-4', square: 'rounded-xl', ring: 'rounded-2xl' },
}

const statusClasses: Record<AvatarStatus, string> = {
  online: 'bg-fg-success',
  away: 'bg-warning',
  busy: 'bg-fg-danger',
  // Outline, so offline is not told apart by color alone
  offline: 'border border-fg-subtlest',
}

const statusLabels: Record<AvatarStatus, string> = {
  online: 'Online',
  away: 'Away',
  busy: 'Busy',
  offline: 'Offline',
}

/** Max. 2 uppercase letters: person = first and last name, company or project = first two words. */
function getInitials(name: string, shape: AvatarShape) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const picked = shape === 'circle' && words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 2)
  return picked.map((w) => w[0]).join('').toUpperCase()
}

/**
 * Shows a person, company or project as an image, initials or an icon. Not clickable – for interaction, place it inside a Button or link.
 * Status of an object → Chip.
 */
export function Avatar({ name, src, size = 'xs', shape = 'circle', icon: Icon = IconUser, ring = false, status, className }: AvatarProps) {
  const [failed, setFailed] = useState<string | undefined>()
  const s = sizeClasses[size]
  const radius = shape === 'circle' ? 'rounded-full' : s.square
  const showImage = src && failed !== src
  const initials = name ? getInitials(name, shape) : ''
  const label = name && status ? `${name}, ${statusLabels[status]}` : name

  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={clsx('relative inline-flex shrink-0', s.root, className)}
    >
      {ring && <span className={clsx('absolute -inset-0.5 bg-surface', shape === 'circle' ? 'rounded-full' : s.ring)} />}
      <span
        className={clsx(
          'relative flex size-full items-center justify-center overflow-hidden',
          radius,
          !showImage && initials ? 'bg-brand-subtle text-fg-brand' : 'bg-neutral text-fg-subtle',
        )}
      >
        {showImage ? (
          <img src={src} alt="" onError={() => setFailed(src)} className="size-full object-cover" />
        ) : initials ? (
          <span className={s.initials}>{initials}</span>
        ) : (
          <Icon aria-hidden="true" className={s.icon} />
        )}
      </span>
      {status && (
        <span className={clsx('absolute -right-0.5 -bottom-0.5 flex rounded-full bg-surface p-0.5', s.status)}>
          <span className={clsx('size-full rounded-full', statusClasses[status])} />
        </span>
      )}
    </span>
  )
}

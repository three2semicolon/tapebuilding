/**
 * Icon - single icon wrapper for lucide-react icons.
 * Centralizes icon sizing and styling so the icon set can change in one place.
 * Accepts a lucide component via `as`; `size` is applied as width/height.
 */

import { forwardRef, type SVGProps } from 'react'

type LucideIcon = React.ComponentType<SVGProps<SVGSVGElement>>

interface IconProps {
  as: LucideIcon
  size?: number
  className?: string
  style?: React.CSSProperties
}

export const Icon = forwardRef<SVGSVGElement, IconProps>(
  ({ as: IconComp, size = 16, className, style, ...props }, ref) => (
    <IconComp ref={ref} className={className} style={{ width: size, height: size, ...style }} {...props} />
  )
)

Icon.displayName = 'Icon'

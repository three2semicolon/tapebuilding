/**
 * Icon - single icon wrapper for lucide-react icons.
 * Centralizes icon sizing and styling so the icon set can change in one place.
 */

import { forwardRef, type SVGProps } from 'react'

export const Icon = forwardRef<SVGSVGElement, IconProps>(
  ({ as: Icon, size = 16, className, ...props }, ref) => (
    <Icon ref={ref} size={size} className={className} {...props} />
  )
)

Icon.displayName = 'Icon'

interface IconProps {
  as: React.ComponentType<SVGProps<SVGSVGElement>>
  size?: number
  className?: string
}

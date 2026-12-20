/**
 * SourceBadge - small brand badge showing a playlist's source (Spotify, SoundCloud,
 * local, detached). Uses inline SVGs so no react-icons dependency is needed.
 */

import type { Playlist } from '@/services/api'

const SPOTIFY_SVG = (
  <svg viewBox="0 0 24 24" fill="var(--badge-color, #1db954)" aria-hidden="true">
    <path d="M2.887 11.886a3.177 3.177 0 0 1 0-3.772A7.11 7.11 0 0 1 12 1.43c3.018 0 5.853 1.002 7.878 2.62a4.766 4.766 0 0 1 0 3.802 12.87 12.87 0 0 1-7.878 2.62 12.87 12.87 0 0 1-7.878-2.62 3.177 3.177 0 0 1 0-3.772zm12.026-2.154a7.4 7.4 0 0 0-2.01-.566 8 8 0 0 0-1.696-.234c-.724 0-1.447.097-2.155.272a9 9 0 0 0-1.584.424 11 11 0 0 0-1.39.537 8 8 0 0 0-1.293.649 8 8 0 0 0-1.182.813 6 6 0 0 0-.525.425 5 5 0 0 0-.392.392 5 5 0 0 0-.424.525 6 6 0 0 0-.813 1.182 8 8 0 0 0-.649 1.293 11 11 0 0 0-.424 1.584c-.175.708-.272 1.431-.272 2.155s.097 1.447.272 2.155c.14.708.327 1.393.424 2.155.083.637.244 1.253.472 1.842q.306.787.752 1.499c.175.283.384.538.584.794.423.542.924 1.028 1.499 1.435a12 12 0 0 0 1.842.473c.764.175 1.487.272 2.215.272s1.451-.097 2.177-.272c.724-.175 1.412-.424 2.054-.772.764-.412 1.463-.98 2.054-1.666.566-.652 1.042-1.417 1.39-2.253q.524-1.254.752-2.62c.117-.685.175-1.39.175-2.109s-.058-1.425-.175-2.11a11 11 0 0 0-.752-2.62 11.6 11.6 0 0 0-1.39-2.253c-.591-.685-1.29-1.254-2.054-1.666a11 11 0 0 0-2.076-.772c-.728-.175-1.451-.272-2.215-.272s-1.487.097-2.199.273c-.685.174-1.342.423-1.966.735s-1.182.895-1.666 1.617c-.345.514-.635 1.09-.895 1.712s-.345 1.254-.345 1.966c0 .712.117 1.412.345 2.091.234.678.55 1.314.895 1.911s.902 1.055 1.617 1.492c.566.345 1.182.566 1.842.735.708.174 1.413.271 2.097.271s1.389-.097 2.097-.271a12 12 0 0 0 1.842-.735c.714-.437 1.351-.952 1.617-1.492s.661-1.233.895-1.911c.228-.679.345-1.379.345-2.091 0-.712-.116-1.452-.344-1.966a11 11 0 0 0-.895-1.712 11 11 0 0 0-1.617-1.617c-.624-.312-1.281-.56-1.966-.735a12 12 0 0 0-2.177-.273" />
  </svg>
)


const LOCAL_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="var(--badge-color, #c3b69a)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 2h4a2 2 0 0 1 2 2z" />
    <polyline points="14 2 14 8 20 8" />
  </svg>
)

const DETACHED_SVG = (
  <svg viewBox="0 0 24 24" fill="none" stroke="var(--badge-color, #c3b69a)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="6" y="4" width="4" height="16" />
    <rect x="14" y="4" width="4" height="16" />
  </svg>
)

interface SourceBadgeProps {
  source: Playlist['kind']
  size?: number
  className?: string
}

export function SourceBadge({ source, size = 14, className }: SourceBadgeProps) {
  const svg = source === 'synced' ? SPOTIFY_SVG
    : source === 'detached' ? DETACHED_SVG
    : LOCAL_SVG

  return (
    <span
      className={`inline-flex items-center gap-1 ${className ?? ''}`}
      style={{ fontSize: size }}
    >
      {svg}
    </span>
  )
}

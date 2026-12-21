/**
 * Generates an original 36x36 (@2x for 18x18 pt) monochrome droplet bitmap
 * for the macOS menu bar tray icon (template image).
 */
function createTrayIconBitmap(size = 36) {
  const buffer = Buffer.alloc(size * size * 4, 0)
  const cx = size / 2
  const cy = size * 0.57
  const radius = size * 0.34

  // Two small eye cutouts so the droplet reads as Pingo
  const eyeOffsetX = size * 0.11
  const eyeY = cy + size * 0.01
  const eyeRx = size * 0.045
  const eyeRy = size * 0.065

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5
      const py = y + 0.5

      // Lower circle of droplet
      const dx = px - cx
      const dy = py - cy
      const inCircle = dx * dx + dy * dy <= radius * radius

      // Upper pointed tip of droplet (tapers from y = size * 0.10 down to cy)
      const tipY = size * 0.10
      let inTip = false
      if (py >= tipY && py <= cy) {
        const t = (py - tipY) / (cy - tipY)
        const halfWidth = radius * Math.pow(t, 0.85)
        inTip = Math.abs(dx) <= halfWidth
      }

      if (!inCircle && !inTip) continue

      // Punch out eyes for subtle personality
      const leftEye =
        Math.pow((px - (cx - eyeOffsetX)) / eyeRx, 2) +
          Math.pow((py - eyeY) / eyeRy, 2) <=
        1
      const rightEye =
        Math.pow((px - (cx + eyeOffsetX)) / eyeRx, 2) +
          Math.pow((py - eyeY) / eyeRy, 2) <=
        1
      if (leftEye || rightEye) continue

      const idx = (y * size + x) * 4
      // Electron createFromBitmap expects BGRA on macOS/Windows; for black template
      // pixels (0,0,0,255) RGBA and BGRA are identical.
      buffer[idx] = 0
      buffer[idx + 1] = 0
      buffer[idx + 2] = 0
      buffer[idx + 3] = 255
    }
  }

  return { buffer, width: size, height: size, scaleFactor: 2.0 }
}

module.exports = { createTrayIconBitmap }

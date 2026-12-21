const MAX_IMAGE_BASE64_BYTES = 8 * 1024 * 1024

function stripDataUrlPrefix(dataUrl) {
  if (typeof dataUrl !== 'string') return null
  const trimmed = dataUrl.trim()
  if (!trimmed || trimmed.length > MAX_IMAGE_BASE64_BYTES) return null
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed)
  if (!match) return null
  return {
    mimeType: `image/${match[1]}`,
    base64: match[2],
  }
}

async function captureScreenPreview({ desktopCapturer, systemPreferences, platform = process.platform }) {
  if (platform === 'darwin' && systemPreferences && typeof systemPreferences.getMediaAccessStatus === 'function') {
    const status = systemPreferences.getMediaAccessStatus('screen')
    if (status === 'denied' || status === 'restricted') {
      return {
        ok: false,
        code: 'PERMISSION_DENIED',
        error:
          'Permissão de Gravação de Tela negada no macOS. Ative em Ajustes do Sistema → Privacidade e Segurança → Gravação de Tela. O chat por texto continua funcionando normalmente.',
      }
    }
  }

  if (!desktopCapturer || typeof desktopCapturer.getSources !== 'function') {
    return {
      ok: false,
      code: 'UNSUPPORTED',
      error: 'Captura de tela indisponível neste ambiente.',
    }
  }

  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1280, height: 800 },
    })
    const primary = Array.isArray(sources) ? sources[0] : null
    if (!primary || !primary.thumbnail || primary.thumbnail.isEmpty()) {
      return {
        ok: false,
        code: 'CAPTURE_EMPTY',
        error:
          'Não consegui capturar a tela. Verifique a permissão de Gravação de Tela nos Ajustes do macOS.',
      }
    }
    const size = primary.thumbnail.getSize()
    const dataUrl = primary.thumbnail.toDataURL()
    return {
      ok: true,
      dataUrl,
      width: size.width,
      height: size.height,
      capturedAt: new Date().toISOString(),
    }
  } catch {
    return {
      ok: false,
      code: 'CAPTURE_ERROR',
      error: 'Falha ao capturar a tela. O chat por texto continua funcionando normalmente.',
    }
  }
}

module.exports = {
  MAX_IMAGE_BASE64_BYTES,
  stripDataUrlPrefix,
  captureScreenPreview,
}

import base64
import io
import json
import re
import sys

import numpy as np


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def normalize_for_kokoro(text: str) -> str:
    # Reticências e travessões viram pausas suaves de vírgula (melhor prosódia no espeak-ng PT-BR)
    cleaned = re.sub(r"(\.{2,}|…)", ", ", text)
    cleaned = re.sub(r"\s*[—–]\s*", ", ", cleaned)
    # Remove emojis, ícones Unicode (BMP + suplementar), bandeiras, ZWJ e variation selectors
    cleaned = re.sub(
        r"[\U00010000-\U0010ffff\u2600-\u27BF\u2300-\u23FF\u2B00-\u2BFF\u2190-\u21FF\uFE0E\uFE0F\u200D\u20E3]",
        " ",
        cleaned,
    )
    # Remove emoticons ASCII isolados (ex.: :), :-D, ;), <3)
    cleaned = re.sub(r"(^|\s)(?:[:;=][-']?[)D(\]/\\OpP]|<3)(?=\s|$|[,.!?])", r"\1", cleaned)
    cleaned = re.sub(r"\s+([,.!?])", r"\1", cleaned)
    cleaned = re.sub(r"\s*,\s*,+", ", ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def trim_silence(samples: np.ndarray, sr: int, threshold: float = 0.008) -> np.ndarray:
    if samples.size == 0:
        return samples
    mag = np.abs(samples)
    above = np.flatnonzero(mag > threshold)
    if above.size == 0:
        return samples
    pad = int(sr * 0.02)  # 20ms de respiro natural nas pontas
    start = max(0, int(above[0]) - pad)
    end = min(samples.size, int(above[-1]) + pad)
    trimmed = samples[start:end].astype(np.float32, copy=True)

    # Fade-in/out curto (8ms) para evitar estalos entre frases encadeadas
    fade = min(int(sr * 0.008), trimmed.size // 4)
    if fade > 1:
        ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
        trimmed[:fade] *= ramp
        trimmed[-fade:] *= ramp[::-1]
    return trimmed


def resolve_voice(kokoro, voice_spec: str, cache: dict):
    if not voice_spec.startswith("blend:"):
        return voice_spec
    if voice_spec in cache:
        return cache[voice_spec]
    parts = [p.strip() for p in voice_spec[6:].split(",") if p.strip()]
    blended = None
    total_weight = 0.0
    for part in parts:
        if ":" not in part:
            continue
        name, raw_w = part.rsplit(":", 1)
        weight = float(raw_w)
        if weight <= 0:
            continue
        style = kokoro.get_voice_style(name.strip())
        blended = style * weight if blended is None else blended + style * weight
        total_weight += weight
    if blended is None or total_weight <= 0:
        return "pf_dora"
    result = blended / total_weight
    cache[voice_spec] = result
    return result


def main():
    if len(sys.argv) < 3:
        emit({"type": "fatal", "error": "Uso: kokoro-worker.py <model.onnx> <voices.bin>"})
        sys.exit(1)

    model_path = sys.argv[1]
    voices_path = sys.argv[2]

    try:
        import soundfile as sf
        from kokoro_onnx import Kokoro

        kokoro = Kokoro(model_path, voices_path)
    except Exception as exc:
        emit({"type": "fatal", "error": f"Falha ao carregar Kokoro-82M: {exc}"})
        sys.exit(1)

    emit({"type": "ready"})
    voice_cache = {}

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            text = normalize_for_kokoro(str(req.get("text") or ""))
            voice = str(req.get("voice") or "pf_dora").strip()
            lang = str(req.get("lang") or "pt-br").strip()
            speed = float(req.get("speed") or 1.0)
            speed = max(0.6, min(1.6, speed))

            if not text:
                emit({"type": "result", "id": req_id, "ok": False, "error": "Texto vazio"})
                continue

            resolved_voice = resolve_voice(kokoro, voice, voice_cache)
            samples, sr = kokoro.create(text, voice=resolved_voice, speed=speed, lang=lang)
            trimmed = trim_silence(np.asarray(samples, dtype=np.float32), sr)
            buf = io.BytesIO()
            sf.write(buf, trimmed, sr, format="WAV")
            wav_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            emit({"type": "result", "id": req_id, "ok": True, "wavBase64": wav_b64})
        except Exception as exc:
            emit({"type": "result", "id": req_id, "ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()

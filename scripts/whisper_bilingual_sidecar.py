#!/usr/bin/env python3
"""
Vietnamese/English local Whisper sidecar for TomniHubOS (INT8 on CPU).

Same newline-delimited JSON protocol as whisper_sidecar.py, so LocalWhisperSidecar can run either script.

    argv:  <pho_model_dir> <multilingual_model_dir> <lid_model_dir>

A Vietnamese-tuned model turns English phrases into Vietnamese-looking noise ("wat dơ nem"). Each clip is cut at
pauses; a small multilingual model gives every piece a language probability; pieces that are confidently English
(>= ROUTE_CONFIDENCE) go to the multilingual model forced to English, everything else to the Vietnamese model.
A clip with no English piece is decoded whole by the Vietnamese model, exactly as the single-model sidecar does.
The multilingual model is loaded only when an English piece appears, so a Vietnamese-only session never pays for it.
"""

import json
import os
import sys
import time

ROUTE_CONFIDENCE = 0.8
SAMPLE_RATE = 16000
MIN_PIECE_S = 0.35


MAX_WORDS_PER_SECOND = 7.0


def impossible_rate(segment):
    """A later segment packing more words than speech allows is a trailing hallucination, not speech."""
    seconds = max(segment.end - segment.start, 0.05)
    return len(segment.text.split()) / seconds > MAX_WORDS_PER_SECOND


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def fail_startup(code, message):
    emit({"status": "startup_error", "code": code, "error": message})
    sys.exit(2)


def main():
    if sys.platform == "win32":
        import io

        sys.stdin = io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8")
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

    if len(sys.argv) < 4:
        fail_startup("USAGE", "pho, multilingual and language-detection model directories are required")
    pho_dir, multi_dir, lid_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    for directory in (pho_dir, multi_dir, lid_dir):
        if not os.path.isfile(os.path.join(directory, "model.bin")):
            fail_startup("MODEL_NOT_FOUND", f"no Whisper model in {directory}")

    try:
        from faster_whisper import WhisperModel
        from faster_whisper.audio import decode_audio
        from faster_whisper.vad import VadOptions, get_speech_timestamps
    except Exception as error:  # noqa: BLE001
        fail_startup("DEPENDENCY_MISSING", f"faster-whisper is not installed: {error}")

    threads = max(1, min(8, (os.cpu_count() or 4) // 2))

    def load(directory):
        return WhisperModel(directory, device="cpu", compute_type="int8", cpu_threads=threads, local_files_only=True)

    try:
        pho = load(pho_dir)
        lid = load(lid_dir)
    except Exception as error:  # noqa: BLE001
        fail_startup("MODEL_LOAD_FAILED", str(error))
    multi = None

    emit({"status": "ready", "backend": "faster-whisper", "compute": "int8", "model": pho_dir, "mode": "bilingual", "threads": threads})

    common = dict(beam_size=1, condition_on_previous_text=False, temperature=0.0)

    def pieces(audio):
        stamps = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=100, speech_pad_ms=60, min_speech_duration_ms=150))
        spans = [(t["start"], t["end"]) for t in stamps] or [(0, len(audio))]
        merged = []
        floor = int(MIN_PIECE_S * SAMPLE_RATE)
        for start, end in spans:
            if merged and ((end - start) < floor or (merged[-1][1] - merged[-1][0]) < floor):
                merged[-1] = (merged[-1][0], end)
            else:
                merged.append((start, end))
        pad = int(0.1 * SAMPLE_RATE)
        return [audio[max(0, s - pad) : min(len(audio), e + pad)] for s, e in merged]

    def english_probability(piece):
        _, _, probabilities = lid.detect_language(piece)
        return dict(probabilities).get("en", 0.0)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request_id = None
        try:
            request = json.loads(line)
            request_id = request.get("id")
            action = request.get("action", "transcribe")
            if action == "ping":
                emit({"id": request_id, "status": "pong"})
                continue
            if action != "transcribe":
                emit({"id": request_id, "status": "error", "code": "BAD_ACTION", "error": f"unknown action {action}"})
                continue
            path = request.get("path")
            if not isinstance(path, str) or not os.path.isfile(path):
                emit({"id": request_id, "status": "error", "code": "NO_AUDIO", "error": "audio file not found"})
                continue
            prompt = request.get("prompt") or None
            started = time.perf_counter()
            audio = decode_audio(path, sampling_rate=SAMPLE_RATE)
            parts = pieces(audio)
            english = [english_probability(part) >= ROUTE_CONFIDENCE for part in parts]
            if not any(english):
                segments, info = pho.transcribe(audio, language="vi", vad_filter=True, initial_prompt=prompt, **common)
                text = " ".join(s.text.strip() for i, s in enumerate(segments) if i == 0 or not impossible_rate(s)).strip()
                routed = "vi"
            else:
                if multi is None:
                    multi = load(multi_dir)
                texts = []
                for part, is_english in zip(parts, english):
                    if is_english:
                        segments, _ = multi.transcribe(part, language="en", vad_filter=False, **common)
                    else:
                        segments, _ = pho.transcribe(part, language="vi", vad_filter=False, initial_prompt=prompt, **common)
                    texts.append(" ".join(s.text.strip() for s in segments).strip())
                text = " ".join(t for t in texts if t).strip()
                routed = "mixed" if not all(english) else "en"
            emit(
                {
                    "id": request_id,
                    "status": "ok",
                    "text": text,
                    "language": routed,
                    "duration": round(len(audio) / SAMPLE_RATE, 2),
                    "ms": round((time.perf_counter() - started) * 1000),
                }
            )
        except Exception as error:  # noqa: BLE001
            emit({"id": request_id, "status": "error", "code": "TRANSCRIBE_FAILED", "error": str(error)[:300]})


if __name__ == "__main__":
    main()

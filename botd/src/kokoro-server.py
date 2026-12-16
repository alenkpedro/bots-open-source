# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["soundfile>=0.12", "fastapi", "uvicorn", "numpy",
#   "mlx-audio==0.6.0; sys_platform == 'darwin' and platform_machine == 'arm64'",
#   "ptts==0.4.1; sys_platform == 'darwin' and platform_machine == 'arm64'"]
# ///
"""The Bots' local voice on a Mac with Apple silicon, with an OpenAI-compatible API.

The voice is Phonon (Gradium, phonon-40m-pt, CC BY-NC 4.0): the seven pt-BR voices Alex picked by ear
(21/10/2026), first sound in ~15 ms, 117 MB. Qwen3-TTS and Kokoro are gone (Alex, 23/10: "deixa só o
fish audio e o phonon"). The model is gated on Hugging Face: where this Mac has no access (or on an Intel
Mac, where this server isn't needed), /v1/audio/speech answers 503 and botd speaks with Fish Audio, the
cloud voice, instead. A voice from before (Lia / Caio, pf_* / pm_*) speaks as Phonon's default / Davi.

  GET  /health                  {"status": "ok", "engine": "phonon", "version": 12, "loaded": bool, "ear": bool,
                                 "opus": bool, "phonon": "ok" | "unavailable" | "unknown"}
  GET  /v1/audio/voices         {"voices": [...]}
  POST /v1/audio/speech         {"input", "voice", "speed", "response_format": "pcm" | "wav" | "mp3"}
                                pcm streams 24 kHz 16-bit mono as each piece is ready; 503 when Phonon can't speak
  POST /v1/audio/transcriptions raw 16 kHz 16-bit mono PCM in, {"text"} out (Parakeet)
  POST /v1/audio/encode         raw 24 kHz 16-bit mono PCM in, MP3 out (?format=opus: Ogg Opus)

The models load on the first request and leave memory after KOKORO_IDLE_MINUTES (15) without use,
so the server costs almost nothing while nobody is talking. Listens on 127.0.0.1 only. (The file keeps
its old name: the installed service runs it by that name.)
"""

import argparse
import io
import os
import platform
import threading
import time
import wave

import numpy as np
import soundfile as sf
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel

SAMPLE_RATE = 24000
VERSION = 12
# The ear on a call (Wi-Fi link): Parakeet v3 heard 11 s of Portuguese in 0.15 s on an M-series Mac,
# several times faster than Whisper turbo, and understands the language without being told.
EAR_MODEL = os.environ.get("BOTS_EAR_MODEL") or "mlx-community/parakeet-tdt-0.6b-v3"
EAR_RATE = 16000
IDLE_SECONDS = float(os.environ.get("KOKORO_IDLE_MINUTES", "15")) * 60

PHONON_MODEL = os.environ.get("BOTS_PHONON_MODEL") or "hf://gradium/phonon-40m-pt"
PHONON_VOICES = {"ph_padrao": None, "ph_clarice": "Clarice", "ph_debora": "Débora", "ph_flavia": "Flávia",
                 "ph_otavio": "Otávio", "ph_marcelo": "Marcelo", "ph_davi": "Davi"}
VOICES = list(PHONON_VOICES)


def apple_silicon() -> bool:
    return platform.system() == "Darwin" and platform.machine() == "arm64"


def phonon_voice(voice: str) -> str | None:
    """The Phonon voice for an app voice: its own, or for one from before (Lia, Caio, Bia, Rui, Clara, Tomás)
    the default (women's) or Davi (men's). None: not a voice this server speaks."""
    first = (voice or "").split(",")[0]
    if first in PHONON_VOICES:
        return first
    if first.startswith("pf_") or first.startswith("af_") or first.startswith("bf_"):
        return "ph_padrao"
    if first.startswith("pm_") or first.startswith("am_") or first.startswith("bm_"):
        return "ph_davi"
    return None


app = FastAPI(title="Bots local voice")
# "unknown" until the first sentence tries; "unavailable" when the model can't load here (botd asks /health).
_phonon_state = "unknown"


def _voice_worker(conn):
    """Child process that holds Phonon. Ending it is the only way to give the memory back."""
    phonon = None
    while True:
        job = conn.recv()
        if job is None:
            return
        text, voice = job
        try:
            if phonon is None:
                try:
                    import ptts
                    phonon = ptts.TTS(PHONON_MODEL, lang="pt")
                except Exception as e:  # no access to the model on Hugging Face, say
                    conn.send(("unavailable", str(e)))
                    continue
            # Phonon has no speed or tone to ask for: the voice is the tone. It spells numbers out itself.
            name = PHONON_VOICES[voice]
            with (phonon.stream(text, voice=name) if name else phonon.stream(text)) as audio:
                for pcm in audio:
                    a = np.asarray(pcm, dtype=np.float32).reshape(-1)
                    conn.send((a * 32767).clip(-32768, 32767).astype(np.int16).tobytes())
            conn.send(None)
        except Exception as e:  # report and stay alive
            conn.send(("error", str(e)))


_worker = None      # (process, connection)
_lock = threading.Lock()
_last_used = time.monotonic()


def _ear_worker(conn):
    """Child process that holds the speech recognizer: apart from the voice, so hearing you while the
    Bot talks doesn't wait for its sentences."""
    model = None
    while True:
        pcm = conn.recv()
        if pcm is None:
            return
        try:
            if model is None:
                import mlx.core as mx  # noqa: F401
                from mlx_audio.stt.utils import load_model
                model = load_model(EAR_MODEL)
            import mlx.core as mx
            audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
            text = model.generate(mx.array(audio)).text.strip() if len(audio) >= EAR_RATE // 10 else ""
            conn.send(("ok", text))
        except Exception as e:  # report and stay alive
            conn.send(("error", str(e)))


_ear = None         # (process, connection)
_ear_lock = threading.Lock()
_ear_used = time.monotonic()


def _hear(pcm: bytes) -> str:
    """What was said in a piece of 16 kHz PCM. Starts the recognizer if needed."""
    global _ear, _ear_used
    import multiprocessing as mp
    with _ear_lock:
        if _ear is None or not _ear[0].is_alive():
            ctx = mp.get_context("spawn")
            parent, child = ctx.Pipe()
            proc = ctx.Process(target=_ear_worker, args=(child,), daemon=True)
            proc.start()
            _ear = (proc, parent)
        proc, conn = _ear
        try:
            conn.send(pcm)
            while not conn.poll(1):
                if not proc.is_alive():
                    raise EOFError
            kind, value = conn.recv()
        except EOFError:
            _ear = None
            raise HTTPException(500, "the recognizer stopped; try again")
        finally:
            _ear_used = time.monotonic()
        if kind == "error":
            raise HTTPException(500, f"recognition failed: {value}")
        return value


def _synthesize(text: str, voice: str):
    """Yields 16-bit PCM chunks as Phonon makes them. Starts the worker if needed."""
    global _worker, _last_used, _phonon_state
    import multiprocessing as mp
    with _lock:
        if _worker is None or not _worker[0].is_alive():
            ctx = mp.get_context("spawn")
            parent, child = ctx.Pipe()
            proc = ctx.Process(target=_voice_worker, args=(child,), daemon=True)
            proc.start()
            _worker = (proc, parent)
        proc, conn = _worker
        conn.send((text, voice))
        try:
            while True:
                # A voice process that died (out of memory, a broken install) used to leave this waiting forever.
                while not conn.poll(1):
                    if not proc.is_alive():
                        raise EOFError
                item = conn.recv()
                if item is None:
                    break
                if isinstance(item, tuple):
                    if item[0] == "unavailable":
                        _phonon_state = "unavailable"
                        print(f"phonon unavailable (botd speaks with the cloud voice): {item[1]}", flush=True)
                        raise HTTPException(503, "phonon unavailable")
                    raise HTTPException(500, f"voice failed: {item[1]}")
                _phonon_state = "ok"
                yield item
        except EOFError:
            _worker = None
            raise HTTPException(500, "the voice process stopped; try again")
        finally:
            _last_used = time.monotonic()


def _stop_when_idle():
    global _worker, _ear
    while True:
        time.sleep(15)
        with _ear_lock:
            if _ear is not None and time.monotonic() - _ear_used > IDLE_SECONDS:
                proc, conn = _ear
                try: conn.send(None)
                except Exception: pass
                proc.join(5)
                if proc.is_alive(): proc.terminate()
                _ear = None
                print("recognizer unloaded (idle)", flush=True)
        with _lock:
            if _worker is not None and time.monotonic() - _last_used > IDLE_SECONDS:
                proc, conn = _worker
                try: conn.send(None)
                except Exception: pass
                proc.join(5)
                if proc.is_alive(): proc.terminate()
                _worker = None
                print("voice model unloaded (idle)", flush=True)


class Speech(BaseModel):
    model: str | None = "phonon"
    input: str
    voice: str | None = "ph_padrao"
    speed: float | None = 1.0
    instruct: str | None = None   # ignored: Phonon takes no tone (botd still sends one)
    response_format: str | None = "mp3"


@app.get("/")
@app.get("/health")
def health():
    phonon = _phonon_state if apple_silicon() else "unavailable"
    return {"status": "ok", "engine": "phonon", "version": VERSION, "loaded": _worker is not None and _worker[0].is_alive(),
            "ear": apple_silicon(), "opus": _opus_ok(), "phonon": phonon}


@app.get("/v1/audio/voices")
def voices():
    return {"voices": VOICES}


@app.post("/v1/audio/encode")
async def encode(request: Request):
    """Raw 24 kHz 16-bit mono PCM in, MP3 out: a call's pieces of sound go to the apps as MP3 (they play
    it everywhere, and it's several times smaller than WAV over the call's channel). ?format=opus: Ogg
    Opus instead (the apps from 0.9.10 play it; cleaner speech at the same size, no padding at the
    seams), made by the libsndfile that soundfile already brings; MP3 if this one can't."""
    raw = await request.body()
    if not raw or len(raw) > 24000 * 2 * 30:
        raise HTTPException(400, "pcm missing or too long")
    audio = np.frombuffer(raw[: len(raw) - len(raw) % 2], dtype=np.int16)
    # In a thread: encoding here held up every other request (the ear's, the next piece's) meanwhile.
    import asyncio
    if request.query_params.get("format") == "opus" and _opus_ok():
        try:
            return Response(await asyncio.to_thread(_opus, audio), media_type="audio/ogg")
        except Exception as e:  # MP3 instead; botd tells them apart by their first bytes
            print(f"opus encoding failed, sending mp3: {e}", flush=True)
    return Response(await asyncio.to_thread(_mp3, audio), media_type="audio/mpeg")


def _mp3(audio) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, audio, SAMPLE_RATE, format="MP3", compression_level=0.6)
    return buf.getvalue()


def _opus_ok() -> bool:
    """Whether this libsndfile writes Opus (1.0.29 and later; soundfile 0.12 brings 1.2)."""
    try:
        return "OPUS" in sf.available_subtypes("OGG")
    except Exception:
        return False


def _opus(audio) -> bytes:
    # About 32 kb/s: as small as the MP3 pieces, and speech sounds clean (0 is the most bits, 1 the fewest).
    buf = io.BytesIO()
    sf.write(buf, audio, SAMPLE_RATE, format="OGG", subtype="OPUS", compression_level=0.9)
    return buf.getvalue()


@app.post("/v1/audio/transcriptions")
async def transcriptions(request: Request):
    """Raw 16 kHz 16-bit mono PCM in, {"text"} out: what you said on a call, heard on this Mac."""
    if not apple_silicon():
        raise HTTPException(501, "recognition needs a Mac with Apple silicon")
    raw = await request.body()
    if len(raw) > EAR_RATE * 2 * 60:
        raise HTTPException(400, "pcm too long")
    import asyncio
    return {"text": await asyncio.to_thread(_hear, raw[: len(raw) - len(raw) % 2])}


@app.post("/v1/audio/speech")
def speech(req: Speech):
    text = (req.input or "").strip()
    if not text:
        raise HTTPException(400, "input is empty")
    voice = phonon_voice(req.voice or "ph_padrao")
    if not voice:
        raise HTTPException(404, f"unknown voice {req.voice}")
    if not apple_silicon() or _phonon_state == "unavailable":
        raise HTTPException(503, "phonon unavailable")
    fmt = (req.response_format or "mp3").lower()
    pieces = _synthesize(text, voice)
    # The first piece before answering: a Phonon that can't load says 503 (botd then uses the cloud voice),
    # not a 200 with no sound.
    first = next(pieces, None)

    def chunks():
        if first is not None:
            yield np.frombuffer(first, dtype=np.int16)
        for raw in pieces:
            yield np.frombuffer(raw, dtype=np.int16)

    if fmt == "pcm":
        return StreamingResponse((c.tobytes() for c in chunks()), media_type="audio/pcm")
    audio = np.concatenate(list(chunks()) or [np.zeros(1, np.int16)])
    if fmt == "wav":
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SAMPLE_RATE); w.writeframes(audio.tobytes())
        return Response(buf.getvalue(), media_type="audio/wav")
    return Response(_mp3(audio), media_type="audio/mpeg")


def main():
    parser = argparse.ArgumentParser(description="Bots local voice (Phonon) and ear (Parakeet)")
    parser.add_argument("--port", type=int, default=8881)
    parser.add_argument("--check", action="store_true", help="prepare the packages and the models, then exit (installers)")
    args = parser.parse_args()
    if args.check:
        if apple_silicon():
            import mlx.core as mx
            from mlx_audio.stt.utils import load_model as load_ear
            load_ear(EAR_MODEL).generate(mx.array(np.zeros(EAR_RATE, np.float32)))   # the ear (about 1 GB, once)
            try:
                import ptts
                ptts.TTS(PHONON_MODEL, lang="pt").synth("Oi.")                        # and the voice (117 MB, once)
                print("phonon ok")
            except Exception as e:
                print(f"phonon unavailable (the cloud voice speaks instead): {e}")
        print("voice ok")
        return
    threading.Thread(target=_stop_when_idle, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()

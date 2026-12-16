// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Hoje/Ajuste on an approval card (BotKitUI CompareVideo.swift, BotMac CompareClips.swift; Iago, tela 4, 25/10):
// botd's record_compare records both versions and sends two MP4s, side by side and one above the other; the card
// plays the default one and a chip switches. The labels HOJE and AJUSTE are burned into the video, so they're in
// any player. Then Recusar, Mudar, Aprovar; Mudar asks what, in one line, and that goes to the Bot.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Columns2, Repeat, Rows2 } from "lucide-react";
import type { ApprovalRow, FileRow, MessageRow } from "../../lib/models.ts";
import { useApp, send, decide } from "../../lib/store.ts";
import { native } from "../../lib/native.ts";
import { arrangementLabel, changeMessage, compareAspect, type CompareArrangement, type CompareVideo } from "../../lib/pagesExtra.ts";
import { CardButton, Spinner, useEscape } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import "./pages.css";

export { compareVideo, changeAsked } from "../../lib/pagesExtra.ts";

/** The player's height cap (the Mac's; the chat gives the card its width). */
const MAX_HEIGHT = 460;

/**
 * The player on the card: #0d0d0d, radius 12, padding 10; the video, then the chips (play/pause, Loop, 0,5x and, on
 * the right, the layout). Muted, in a loop and at half speed, like the spec; each switch keeps the moment it was at,
 * so the two layouts show the same instant. A click on the video opens it full screen.
 */
export function CompareVideoPlayer({ video }: { video: CompareVideo }) {
  const [arrangement, setArrangement] = useState<CompareArrangement>(video.arrangement);
  const [urls, setUrls] = useState<Partial<Record<CompareArrangement, string>>>({});
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [slow, setSlow] = useState(true);
  const [full, setFull] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  /** Where the clip was when the layout changed (the other clip starts there). */
  const at = useRef(0);
  const clip = arrangement === "side" ? video.side : video.stacked;
  const url = urls[arrangement];

  useEffect(() => {
    if (urls[arrangement]) return;
    let alive = true;
    void clipURL(clip.fileId).then((u) => {
      if (!alive) return;
      if (u) { setFailed(false); setUrls((x) => ({ ...x, [arrangement]: u })); } else setFailed(true);
    });
    return () => { alive = false; };
  }, [arrangement, clip.fileId]);

  // The rate, after every new clip too (a new source starts at 1×).
  useEffect(() => { const v = ref.current; if (v) v.playbackRate = slow ? 0.5 : 1; }, [slow, url]);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (playing) { if (v.ended) v.currentTime = 0; void v.play().catch(() => {}); } else v.pause();
  }, [playing, url]);

  const switchLayout = () => { at.current = ref.current?.currentTime ?? 0; setArrangement((a) => (a === "side" ? "stacked" : "side")); };
  const label = `Vídeo comparando Hoje e Ajuste, ${arrangementLabel(arrangement).toLowerCase()}`;

  return (
    <div className="compare">
      <div className="compare-screen" role="button" tabIndex={0} aria-label={label} title="Abre em tela cheia"
        style={{ aspectRatio: String(compareAspect(clip)), maxHeight: MAX_HEIGHT }}
        onClick={() => { if (url) setFull(true); }} onKeyDown={(e) => { if (e.key === "Enter" && url) setFull(true); }}>
        {url ? (
          <video ref={ref} src={url} muted loop={loop} autoPlay={playing} playsInline
            onLoadedMetadata={(e) => { const v = e.currentTarget; v.playbackRate = slow ? 0.5 : 1; if (at.current > 0 && at.current < v.duration) v.currentTime = at.current; }}
            onEnded={() => { if (!loop) setPlaying(false); }} />
        ) : failed ? <span className="t-small">O vídeo não chegou a este aparelho.</span> : <Spinner size={14} style={{ color: "#fff" }} />}
      </div>
      <div className="compare-controls">
        <button type="button" className="compare-chip" aria-label={playing ? "Pausar" : "Tocar"} title={playing ? "Pausar" : "Tocar"} onClick={() => setPlaying(!playing)}>
          <Icon name={playing ? "pause.fill" : "play.fill"} size={10} weight="bold" />
        </button>
        <button type="button" className={`compare-chip${loop ? " on" : ""}`} aria-label={loop ? "Loop ligado" : "Loop desligado"} onClick={() => setLoop(!loop)}>
          <Repeat size={10} strokeWidth={2.25} aria-hidden />Loop
        </button>
        <button type="button" className={`compare-chip${slow ? " on" : ""}`} aria-label={slow ? "Velocidade 0,5x" : "Velocidade 1x"} onClick={() => setSlow(!slow)}>
          {slow ? "0,5x" : "1x"}
        </button>
        <span className="grow" />
        <button type="button" className="compare-chip" aria-label={`Layout: ${arrangementLabel(arrangement)}. Trocar`} onClick={switchLayout}>
          {arrangement === "side" ? <Columns2 size={10} strokeWidth={2.25} aria-hidden /> : <Rows2 size={10} strokeWidth={2.25} aria-hidden />}
          {arrangementLabel(arrangement)}
        </button>
      </div>
      {full && url && <FullScreenCompare url={url} from={ref.current} slow={slow} onClose={() => setFull(false)} />}
    </div>
  );
}

/** Full screen: the same clip with the player's own controls (scrub, pause), at the same moment, and Fechar. */
function FullScreenCompare({ url, from, slow, onClose }: { url: string; from: HTMLVideoElement | null; slow: boolean; onClose: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEscape(onClose);
  useEffect(() => { from?.pause(); return () => { const v = ref.current; if (from && v) { from.currentTime = v.currentTime; void from.play().catch(() => {}); } }; }, []);
  return createPortal(
    <div className="compare-full">
      <video ref={ref} src={url} controls autoPlay muted loop
        onLoadedMetadata={(e) => { const v = e.currentTarget; v.playbackRate = slow ? 0.5 : 1; v.currentTime = from?.currentTime ?? 0; }} />
      <button type="button" className="compare-full-close" onClick={onClose}>Fechar</button>
    </div>, document.body);
}

/** The clip's file on this PC (botd's own copy when it runs here), else the copy botd mirrored to Storage. Its row can come a few seconds after the card. */
const clipURLs = new Map<string, Promise<string | null>>();
function clipURL(fileId: string): Promise<string | null> {
  let job = clipURLs.get(fileId);
  if (!job) {
    job = (async () => {
      for (let i = 0; i < 40; i++) {
        const f: FileRow | undefined = useApp.getState().files[fileId];
        if (f) {
          let data = f.local_path ? await native.files.read(f.local_path).catch(() => null) : null;
          if (!data && f.storage_path) data = await useApp.getState().db?.download(f.storage_path).catch(() => null) ?? null;
          return data ? URL.createObjectURL(new Blob([data as BlobPart], { type: "video/mp4" })) : null;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      return null;
    })();
    clipURLs.set(fileId, job);
    // A clip that didn't come is asked again next time the card shows.
    void job.then((u) => { if (!u) clipURLs.delete(fileId); });
  }
  return job;
}

/**
 * Mudar on the card: what to change goes to the Bot as a message, and the card closes (botd reads the "Mudar: …" and
 * doesn't stop, as it would on Recusar). The words go first and the card closes a moment later, so botd has them when
 * it hears the answer (the other way round, a slow message read as Recusar: "Você recusou" and the Bot stopped).
 */
export async function askChange(a: ApprovalRow, conversationId: string, text: string) {
  await send(conversationId, changeMessage(text));
  await new Promise((r) => setTimeout(r, 1500));
  await decide(a, false);
  // Not a refusal: no "why?" under the card.
  if (useApp.getState().reasonFor === a.message_id) useApp.setState({ reasonFor: null });
}

/** The card's answers while it's pending: Recusar, Mudar, Aprovar (Ctrl+Enter), and Mudar's line. */
export function CompareAnswers({ a, m }: { a: ApprovalRow; m: MessageRow }) {
  const [changing, setChanging] = useState(false);
  const [text, setText] = useState("");
  const sendChange = () => {
    const t = text.trim();
    if (!t) return;
    setChanging(false); setText("");
    void askChange(a, m.conversation_id, t);
  };
  return (
    <>
      <div className="card-buttons" onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); void decide(a, true); } }}>
        <CardButton variant="outline" onClick={() => void decide(a, false)}>Recusar</CardButton>
        <CardButton variant="outline" onClick={() => setChanging(!changing)}>Mudar</CardButton>
        <CardButton variant="primary" title="Ctrl+Enter" onClick={() => void decide(a, true)}>Aprovar</CardButton>
      </div>
      {changing && (
        <div className="compare-change">
          <input autoFocus value={text} placeholder={`O que mudar? · ex.: "mola mais suave"`} aria-label="O que mudar no ajuste" spellCheck={false}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); sendChange(); } }} />
          <span style={{ display: "flex", flex: "none", width: 84 }}><CardButton variant="primary" disabled={!text.trim()} onClick={sendChange}>Enviar</CardButton></span>
        </div>
      )}
    </>
  );
}

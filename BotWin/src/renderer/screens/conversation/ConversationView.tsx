// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A conversation (ConversationView.swift; spec/screens.md §4, port-1.2-conversation.md): floating header with the
// Bot's state and, on the right, "Fotos e arquivos", "Mandar depois" and the call; pinned messages under it; the
// messages anchored to the bottom (up to 1000 px wide), opening on the last ones and loading older ones as you
// scroll up; Ctrl+F to find in it; banners, what's going up or didn't go, the "Mandar quando terminar" queue and
// suggestions above the composer; drag and drop of files; the chat's files open inside the window.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useApp, send, saveDraft, markRead, stop, setBotsPaused, setPaused, setCloudStandby, answer, select, scripted, agentOffline, myName, myPhoto, directConversation,
  sendLater, cancelLater, clearQuoteRequest, sendVoice, retrySend, noteTyping, loadEarlier, mayHaveEarlier, togglePinMessage, ROUTINE_PROMPT, type PendingAttachment,
  proactive, setProactive, PROACTIVE_DETAIL,
} from "../../lib/store.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { isTeam, type BotRow, type FileRow, type MessageRow, type RunRow } from "../../lib/models.ts";
import { isGuest, answeredInCard } from "../../lib/derive.ts";
import { native } from "../../lib/native.ts";
import {
  title, members, mainThread, activeRuns, activeRun, openQuestion, skillsFor, skillName, isBackstage, rendersNothing, quoteOf, composerPlaceholder, activity, activityProp,
  isMakingPicture, waitingForYou, groupActivity, hidingCardTaps, albums as albumsOf, isColleague, samePerson, personName, personPhoto, groupFace, cloudSilent,
  mentionOptions, mentionTargets, pinnedMessages, canSchedule, isTyping, botNow,
} from "../../lib/derive.ts";
import { dayLabel, elapsed } from "../../lib/text.ts";
import { FIRST_PAGE, PAGE, NEAR_TOP, NEAR_END, shownFor, pinLabel, composerFillMerge, failedBack } from "../../lib/conversationExtra.ts";
import { HUES, HUE_INK_DARK, HUE_INK_LIGHT, Mascot } from "../../ui/Mascot.tsx";
import { hueIndex } from "../../lib/mascot.ts";
import { Banner, Button, IconButton, useEscape } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar, GroupAvatar, PersonAvatar } from "../../ui/Avatar.tsx";
import { TypingIndicator } from "../../ui/Indicators.tsx";
import { MentionProvider, type Mentions } from "../../ui/Markdown.tsx";
import { menuHandler } from "../../ui/AppMenu.tsx";
import { Composer, savePicture, type ReplyQuote } from "./Composer.tsx";
import { MessageContent, MessageTime, ThreadSummary, showsTime } from "./Message.tsx";
import { GeneratingImage } from "./Cards.tsx";
import { SendStateRow } from "./Lines.tsx";
import { ModelChip } from "./ModelChip.tsx";
import { EditSheet, EngineUpdateCards, ScheduleSheet, WorkSheet, WorkingMascot } from "./Sheets.tsx";
import { Glyph } from "./Glyph.tsx";
import { completing, findHits, mentionQuery, recall, shortcutIn, shortcutMatches, slashQuery, type Shortcut } from "./composerText.ts";
import { MessageLine, useConversationLook, LINE_COLUMN } from "./MessageLines.tsx";
import { PassageBar } from "./Passage.tsx";
import { ScreenSheet } from "../panel/RightPanel.tsx";
import { lookFor, lineContinues, lineGap, bottomRoom, escapeAction, channelDisplay, channelTopic, channelLine } from "../../lib/conversation14.ts";
import { turnOnAndWait } from "./agent.ts";
import { CallBar } from "../call/CallScreen.tsx";
import { useCall } from "../call/session.ts";
import { useErrorAbove } from "../onboarding/Services.tsx";
import "./conversation.css";
import "./conversation-12.css";
import "./conversation-14.css";
import { TopicCard } from "./Topics.tsx";
import { topic } from "../../lib/topics.ts";

const SPEAKER_KINDS = new Set(["text", "voice", "file", "chart", "widget", "connector_card"]);
/** Who said it ("user", a colleague, a Bot's id), or null for cards and status lines: the gap between rows (ChatRhythm). */
const speaker = (m: MessageRow) => (SPEAKER_KINDS.has(m.kind) && m.author_kind !== "system" ? (m.author_kind === "user" ? `user:${m.author_user_id ?? ""}` : m.author_bot_id) : null);
/** Working or queued here, not a new Bot's introduction (AppModel.stoppableRuns): what "Mandar quando terminar" waits for. */
const busyRun = (r: RunRow) => !r.intro && (r.status === "running" || r.status === "queued");

export function ConversationView({ conversationId }: { conversationId: string }) {
  const s = useApp();
  const errorAbove = useErrorAbove(); // the error is up in the banners (it happened behind Ajustes, a page…): not here too
  const conv = s.conversations[conversationId];
  const bots = members(s, conv);
  const bot = bots[0];
  // An answer you picked on a card shows on the card, not again as a bubble; the backstage stays out. A Bot still
  // writing shows in the working row at the end, not where it started in the middle of what others said meanwhile
  // (Alex, 22/10). Photos and videos in a row: one album (the first message), the others out of the list.
  const grouped = albumsOf(s, hidingCardTaps(mainThread(s, conversationId).filter((m) => !answeredInCard(s, m) && !isBackstage(s, m) && m.status !== "streaming" && !rendersNothing(s, m))));
  const all = grouped.shown;
  const [limit, setLimit] = useState(FIRST_PAGE);
  const shown = all.slice(-limit);
  const runs = activeRuns(s, conversationId).filter((r) => r.status === "running" || r.status === "queued");
  const pair = conv.kind === "pair";
  const group = conv.kind === "group";
  /** A chat with one Bot: its mascot floats in the header with the name capsule hanging below (FloatingBotHeader). */
  const floating = conv.kind === "direct" && !!bot;
  const live = s.connection.kind === "live";
  const onCall = useCall((c) => c.conversationId === conversationId && c.phase !== "ended");

  // ── draft, reply, attachments ──
  const [draft, setDraft] = useState(conv.draft ?? "");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [reply, setReply] = useState<MessageRow | null>(null);
  /** "Citar": the passage of `reply` you quoted (null: the whole message). */
  const [excerpt, setExcerpt] = useState<string | null>(null);
  const history = useRef<{ recalled: number | null; typed: string }>({ recalled: null, typed: "" });
  const draftRef = useRef(draft);
  const hadText = useRef(!!draft);
  draftRef.current = draft;
  useEffect(() => {
    // You started typing: the Bots' computer wakes ahead (if this Bot uses it), not at the first tool.
    if (!hadText.current && draft) noteTyping(conversationId);
    hadText.current = !!draft;
    const t = setTimeout(() => void saveDraft(conversationId, draft), 800);
    return () => clearTimeout(t);
  }, [draft]);
  useEffect(() => () => void saveDraft(conversationId, draftRef.current), []);
  const fill = s.composerFill[conversationId];
  useEffect(() => {
    if (fill == null) return;
    // Added to what you were writing, never in its place.
    setDraft((d) => composerFillMerge(d, fill));
    useApp.setState((st) => { const c = { ...st.composerFill }; delete c[conversationId]; return { composerFill: c }; });
  }, [fill]);
  const quoteRequest = s.quoteRequest;
  useEffect(() => {
    if (!quoteRequest || quoteRequest.message.conversation_id !== conversationId) return;
    setReply(quoteRequest.message); setExcerpt(quoteRequest.excerpt === quoteRequest.message.body ? null : quoteRequest.excerpt);
    clearQuoteRequest();
  }, [quoteRequest?.at]);
  useEffect(() => {
    // A finished "Ensinar uma tarefa" recording comes back as an attachment, with a starter text.
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { conversationId: string; path: string };
      if (d.conversationId !== conversationId) return;
      setAttachments((a) => [...a, { path: d.path, name: d.path.split(/[\\/]/).pop()! }]);
      setDraft((t) => t.trim() ? t : "Gravei como faço esta tarefa: ");
    };
    window.addEventListener("bots:taught", h);
    return () => window.removeEventListener("bots:taught", h);
  }, [conversationId]);

  // ── read state and the "NOVAS" divider ──
  const [unreadSince] = useState(() => {
    const lastRead = conv.last_read_at;
    const hasUnread = all.some((m) => m.author_kind !== "user" && (!lastRead || m.created_at > lastRead));
    return hasUnread ? lastRead ?? "" : null;
  });
  const lastId = all[all.length - 1]?.id;
  useEffect(() => {
    const last = all[all.length - 1];
    if (last && (!conv.last_read_at || last.created_at > conv.last_read_at)) void markRead(conversationId);
  }, [lastId]);
  const opened = useRef(Date.now());

  // ── scroll anchored at the bottom ──
  const scroller = useRef<HTMLDivElement>(null);
  // The brain-update cards take room under the header instead of covering the first messages (EngineUpdateViews.swift,
  // design review 28/10): the messages start that much lower.
  const updatesRef = useRef<HTMLDivElement>(null);
  const [updatesHeight, setUpdatesHeight] = useState(0);
  useEffect(() => {
    const el = updatesRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setUpdatesHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The "trabalhando" row over the bottom: its height is room the list keeps under the last message, so it never covers it.
  const wrapRef = useRef<HTMLDivElement>(null);
  const workRef = useRef<HTMLDivElement>(null);
  const [workRoom, setWorkRoom] = useState(0);
  useEffect(() => {
    const el = workRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWorkRoom(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const following = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const toBottom = (smooth = false) => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" }); };
  /** Rows keep measuring (markdown, cards) after a jump to the end: settle there a few times, unless you scrolled. */
  const settle = () => [80, 170, 350, 600].map((ms) => setTimeout(() => { if (following.current) toBottom(); }, ms));
  useLayoutEffect(() => {
    toBottom();
    const timers = settle();
    return () => timers.forEach(clearTimeout);
  }, []);
  // Older messages drawn above: the place you're reading stays put (measured from the end).
  const fromEnd = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && fromEnd.current != null) { el.scrollTop = el.scrollHeight - fromEnd.current; fromEnd.current = null; }
  }, [limit]);
  const showOlder = (count = PAGE) => {
    const el = scroller.current;
    if (el && !following.current) fromEnd.current = el.scrollHeight - el.scrollTop;
    setLimit((l) => l + count);
  };
  const lastBody = all[all.length - 1]?.body.length;
  useLayoutEffect(() => { if (following.current) toBottom(); }, [lastBody, runs.length, workRoom]);
  const count = useRef(all.length);
  useLayoutEffect(() => {
    const before = count.current;
    count.current = all.length;
    const last = all[all.length - 1];
    if (!following.current && last?.author_kind !== "user") return;
    following.current = true;
    // Many at once (the chat's history coming in after it opened): to the end without a glide, and settle there.
    if (all.length - before > 3) { toBottom(); const timers = settle(); return () => timers.forEach(clearTimeout); }
    // Glides to the new message (yours or the Bot's), then again once the new card has its real height.
    toBottom(true);
    const t = setTimeout(() => { if (following.current) toBottom(true); }, 120);
    return () => clearTimeout(t);
  }, [all.length]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (following.current) toBottom(); });
    ro.observe(el.firstElementChild!);
    return () => ro.disconnect();
  }, []);
  const onScroll = () => {
    const el = scroller.current!;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END;
    following.current = near;
    setAtBottom(near);
    // Older messages a page at a time, as you scroll up near the top (only those already here; further back is
    // "Mostrar mensagens anteriores", which asks the server).
    if (!near && el.scrollTop < NEAR_TOP && all.length > limit && fromEnd.current == null) showOlder();
  };

  // ── a quote's click, Ctrl+F, a pin: to that message (drawing older ones if needed), flashed a moment ──
  const [flashed, setFlashed] = useState<string | null>(null);
  const jumpTo = (id: string, flash = true) => {
    const at = all.findIndex((m) => m.id === id);
    if (at < 0) return false;
    setLimit((l) => shownFor(l, all.length, at));
    following.current = false; setAtBottom(false);
    setTimeout(() => {
      const el = document.getElementById(`msg-${id}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      if (flash) { setTimeout(() => setFlashed(id), 250); setTimeout(() => setFlashed((f) => (f === id ? null : f)), 1450); }
    }, 60);
    return true;
  };
  const jumpRequest = s.jumpRequest;
  useEffect(() => {
    if (!jumpRequest) return;
    if (jumpTo(jumpRequest.messageId)) useApp.setState({ jumpRequest: null });
  }, [jumpRequest?.at]);

  // ── Ctrl+F: find in this conversation ──
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [hitIndex, setHitIndex] = useState(0);
  const findRef = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => (finding ? findHits(all, query) : []), [finding, query, all.length]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && !useApp.getState().showSettings) {
        e.preventDefault(); setFinding(true); setTimeout(() => findRef.current?.select(), 0);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  useEscape(finding ? () => { setFinding(false); setQuery(""); } : null);
  const jump = (i: number, list = hits) => {
    const target = list[i];
    if (!target || !jumpTo(target.id, false)) return;
    setTimeout(() => { const el = document.getElementById(`msg-${target.id}`); el?.classList.remove("found"); void el?.offsetWidth; el?.classList.add("found"); }, 60);
  };
  const step = (by: number) => { if (!hits.length) return; const i = (hitIndex + by + hits.length) % hits.length; setHitIndex(i); jump(i); };

  // ── sheets ──
  const [pinIndex, setPinIndex] = useState(0);
  const [scheduling, setScheduling] = useState(false);
  const [showWork, setShowWork] = useState(false);
  const editing = s.editingMessageId && s.messages[s.editingMessageId]?.conversation_id === conversationId ? s.editingMessageId : null;

  // ── drop ──
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);

  // ── sending ──
  const q = openQuestion(s, conversationId);
  const stoppable = runs.filter(busyRun);
  const busy = stoppable.length > 0;
  const stopAll = busy ? () => stoppable.forEach((r) => void stop(r.id)) : null;
  const outbox = s.outbox[conversationId] ?? [];
  const failed = s.failedSends[conversationId];
  const sendingFiles = s.sendingFiles[conversationId];
  const runShortcut = (slug: Shortcut["slug"]) => {
    setDraft("");
    switch (slug) {
      case "ensinar": window.dispatchEvent(new CustomEvent("bots:teach", { detail: { conversationId } })); break;
      case "rotina": setDraft(ROUTINE_PROMPT); break;
      case "parar": stopAll?.(); break;
      case "login": window.dispatchEvent(new CustomEvent("bots:takeover", { detail: { reason: "Entre na conta que os Bots vão usar (o login fica salvo para todos). Depois devolva o controle.", conversationId } })); break;
      // botd acts on these two: they go to the Bot as the message itself (AppModel.sentToBot).
      case "compactar": case "limpar": following.current = true; void send(conversationId, `/${slug}`, [], null, null); break;
    }
  };
  const doSend = async () => {
    const text = draft.trim();
    // The app's own shortcuts ("/parar", "/login"…) act here instead of going to the Bot.
    const slug = attachments.length ? null : shortcutIn(draft);
    if (slug) { runShortcut(slug); return; }
    // An open question takes the typed text as its answer ("ou responda no chat abaixo").
    if (q && q.allow_custom && text && !attachments.length) { setDraft(""); setReply(null); setExcerpt(null); await answer(q, text); return; }
    const atts = attachments, r = reply, ex = excerpt;
    setDraft(""); setAttachments([]); setReply(null); setExcerpt(null);
    history.current.recalled = null;
    following.current = true;
    // With a Bot working, the message joins what it's doing (botd); what didn't go stays over the field (failedSends).
    await send(conversationId, draft, atts, r, ex);
  };
  // Ctrl+Enter: kept for when the Bots here are done (no bar under the field any more: Alex, 22/10).
  const later = () => {
    if (!busy || !draft.trim()) return false;
    sendLater(draft, conversationId); setDraft(""); void saveDraft(conversationId, "");
    return true;
  };
  /** "Editar" on what didn't go: back in the field, its attachments and quote too. */
  const editFailed = () => {
    if (!failed) return;
    useApp.setState((st) => { const f = { ...st.failedSends }; delete f[conversationId]; return { failedSends: f }; });
    setDraft((d) => failedBack(d, failed.text));
    setAttachments((a) => [...failed.attachments, ...a]);
    if (failed.replyTo) { setReply(failed.replyTo); setExcerpt(failed.excerpt); }
  };

  // ── Esc: the panel, then a reply being written, then a Bot working stops, else the chat closes to the start ──
  // (ConversationView.swift onClose, Alex 14/11). A menu, a sheet or a field take their Esc first: they mark it handled.
  const escState = useRef({ written: false, reply: false, busy: false, stopAll: null as (() => void) | null });
  escState.current = { written: !!draft.trim() || attachments.length > 0, reply: !!reply, busy, stopAll };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.repeat) return;
      const st = useApp.getState();
      if (st.showSettings || st.showSearch || st.showConnectors || st.showSetup || st.showNewChat || st.showNewGroup || st.showNewBot) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && !active.closest(".composer-area") && !active.closest(".conversation")) return;
      if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && !active.closest(".composer-area")) return;
      const now = escState.current;
      switch (escapeAction({ panel: st.showPanel, written: now.written, reply: now.reply, busy: now.busy })) {
        case "panel": useApp.setState({ showPanel: false }); break;
        case "reply": setReply(null); setExcerpt(null); break;
        case "stop": now.stopAll?.(); break;
        case "close": useApp.setState({ showPanel: false }); select(null); break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // ── suggestions: "/" shortcuts and skills, "@" Bots, people and tools ──
  const slash = slashQuery(draft);
  const skills = slash == null ? [] : skillsFor(s, conv.bot_ids).filter((k) => !slash || skillName(s, k).toLowerCase().startsWith(slash.toLowerCase())).slice(0, 6);
  const shortcuts = pair ? [] : shortcutMatches(draft);
  const mq = mentionQuery(draft);
  // The whole name typed still offers it (picking adds the space); a group's people come too; in a Bot's own chat, its tools.
  const mentionMatches = mq == null || pair ? [] : mentionOptions(s, conversationId, group ? bots : [], mq);
  const pickMention = (name: string) => { const m2 = mentionQuery(draft); if (m2 != null) setDraft(draft.slice(0, draft.length - m2.length) + name + " "); };
  const onTab = () => {
    if (mentionMatches[0]) { setDraft(completing(draft, "@", mentionMatches[0].name)); return true; }
    if (shortcuts[0]) { setDraft(`/${shortcuts[0].slug}`); return true; }
    if (skills[0]) { setDraft(completing(draft, "/", skillName(s, skills[0]))); return true; }
    return false;
  };
  const mine = useMemo(() => all.filter((m) => m.author_kind === "user" && m.kind === "text" && m.body.trim() && !isColleague(s, m)).map((m) => m.body), [all.length]);
  const onHistory = (dir: -1 | 1) => { const next = recall(mine, draft, dir, history.current); if (next == null) return false; setDraft(next); return true; };

  // ── "@Name" in a message: in that Bot's colour, and a click opens its chat ──
  const mentions = useChatMentions(conversationId);
  // The "@Name"s you write, marked as in the sent message: the group's Bots, or any of yours elsewhere.
  const composerMentions = useMemo(() => mentionTargets(s, conversationId, group ? bots : Object.values(s.bots)).map((t) => ({ id: t.id, name: t.name, color: t.seed ? HUES[hueIndex(t.seed)] : "var(--link)" })),
    [s.bots, s.groups, conversationId, group]);

  const ink = s.dark ? HUE_INK_DARK : HUE_INK_LIGHT;
  const inGroup = group || pair;
  // A chat with one Bot reads like WhatsApp, in bubbles; a channel in the look picked in Ajustes › Aparência › Canais.
  const lines = lookFor(conv.kind, useConversationLook()) === "lines";
  const working = runs.length > 0;
  const rows = useMemo(() => {
    const out: Array<{ m: MessageRow; day?: string; novas?: boolean; showName?: boolean; showAvatar?: boolean; gap: number; time: boolean; colleague: boolean; header?: boolean; read?: boolean | null }> = [];
    let prevDay = "", novasDone = false;
    // Lines: your message is read once a Bot spoke after it, or while one works on the last one.
    let lastBot = -1;
    shown.forEach((m, i) => { if (m.author_kind === "bot") lastBot = i; });
    const same = (a: MessageRow | undefined, b: MessageRow) => !!a && ((a.author_kind === "bot" && b.author_kind === "bot" && a.author_bot_id === b.author_bot_id) || samePerson(a, b));
    shown.forEach((m, i) => {
      const prev = shown[i - 1], next = shown[i + 1];
      const day = new Date(m.created_at).toDateString();
      const sp = speaker(m);
      const colleague = isColleague(s, m);
      const item: (typeof out)[number] = lines
        ? { m, gap: lineGap(prev, m), time: false, colleague, header: !lineContinues(prev, m),
            read: m.author_kind === "user" && !colleague ? i < lastBot || (i === shown.length - 1 && working) : null }
        : { m, gap: !prev ? 0 : sp && sp === speaker(prev) ? 4 : 16, time: showsTime(m, next), colleague };
      if (day !== prevDay) { item.day = dayLabel(m.created_at); prevDay = day; }
      if (unreadSince != null && !novasDone && m.author_kind !== "user" && m.created_at > unreadSince) { item.novas = true; novasDone = true; }
      if ((inGroup && m.author_kind === "bot") || colleague) {
        // A Bot's (or a colleague's) name above the first message of a run, the face beside the last one.
        item.showName = !same(prev, m);
        item.showAvatar = !(next && same(next, m));
      }
      out.push(item);
    });
    return out;
  }, [shown, unreadSince, inGroup, s.groups, lines, working]);

  // ── who's working here, above the composer (WorkingRow): on a call the answer is heard, not watched ──
  let workingRow: React.ReactNode = null;
  if (!onCall) {
    const crew = (inGroup ? bots : bot ? [bot] : []).map((b) => ({ b, r: activeRun(s, b.id, conversationId) })).filter((x): x is { b: BotRow; r: RunRow } => !!x.r && (x.r.status === "running" || x.r.status === "queued"))
      // A paused Bot's queued run is the banner's "esperam na fila": not a second "na fila" here.
      .filter((x) => x.r.status !== "queued" || !(s.botsPaused || s.bots[x.b.id]?.paused === true));
    if (crew.length && !inGroup) {
      // One Bot: its mascot "avançando" in its own colour, saying what it's doing ("Kirk lendo o arquivo"), "Digitando…" once it writes.
      const { b, r } = crew[0];
      const phase = r.status === "queued" ? "queued" : r.intro ? "arriving" : isTyping(s, b.id, conversationId) ? "typing" : "thinking";
      workingRow = <>
        <WorkingMascot key={`thinking-${r.id}`} seed={b.avatar_seed} phase={phase} name={b.name} doing={activity(s, r, conversationId, false)} prop={activityProp(s, r, conversationId)} />
        {/* Making a picture: the grain it's coming out of, until it arrives. */}
        {isMakingPicture(s, r) && <div style={{ marginTop: 4 }}><GeneratingImage tint={HUES[hueIndex(b.avatar_seed)]} since={r.started_at ?? r.created_at} /></div>}
      </>;
    } else if (crew.length && group) {
      // One line for the team, its faces stacked: "Nara e Tom estão trabalhando · 1 min" (Alex, 13/11: a line per Bot
      // stacked up; what each does is in the sheet a click opens).
      const busyOnes = crew.filter((x) => x.r.status !== "queued").sort((a, b) => (a.r.created_at < b.r.created_at ? -1 : 1));
      const shownCrew = busyOnes.length ? busyOnes : crew;
      const first = shownCrew[0];
      workingRow = (
        <WorkingMascot seed={first.b.avatar_seed} name={first.b.name} crew={shownCrew.slice(1).map((x) => ({ seed: x.b.avatar_seed, name: x.b.name }))}
          phase={!busyOnes.length ? "queued" : busyOnes.some((x) => isTyping(s, x.b.id, conversationId)) ? "typing" : "thinking"}
          since={first.r.started_at ?? first.r.created_at} />
      );
    } else if (crew.length) {
      const first = crew.map((x) => x.r).sort((a, b) => (a.created_at < b.created_at ? -1 : 1))[0];
      workingRow = <TypingIndicator label={groupActivity(s, conversationId) || "Trabalhando…"} since={first.started_at ?? first.created_at} onStop={() => crew.forEach((x) => void stop(x.r.id))} />;
    }
  }

  const actions = {
    onReply: (m: MessageRow) => { setReply(m); setExcerpt(null); },
    onThread: (m: MessageRow) => useApp.setState({ openThreadMessageId: m.id, showPanel: true }),
  };
  const replyView: ReplyQuote | null = reply ? { author: quoteOf(s, reply).author, text: excerpt ?? quoteOf(s, reply).text } : null;
  const attach = async (files: File[]) => {
    const paths: string[] = [];
    for (const f of files) {
      const p = window.bots.pathForFile(f) || (f.type.startsWith("image/") ? await savePicture(f, f.name) : null);
      if (p && !attachments.some((a) => a.path === p)) paths.push(p);
    }
    const add: PendingAttachment[] = [];
    for (const p of paths) {
      // Any size: a big file (or one on another drive) is used where it is, not copied.
      const st = await native.files.stat(p);
      if (st?.isFile) add.push({ path: p, name: p.split(/[\\/]/).pop()!, size: st.size });
    }
    if (add.length) setAttachments((a) => [...a, ...add]);
  };
  const pins = pinnedMessages(s, conversationId);
  const pin = pins.length ? pins[pinIndex % pins.length] : null;
  const pausedBot = !s.botsPaused ? bots.find((b) => b.paused) : undefined;

  return (
    <MentionProvider value={mentions}>
    <div className="conversation"
      onDragEnter={(e) => { if (e.dataTransfer.types.includes("Files")) { dragDepth.current++; setDropping(true); } }}
      onDragLeave={() => { if (--dragDepth.current <= 0) { dragDepth.current = 0; setDropping(false); } }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={(e) => {
        e.preventDefault(); dragDepth.current = 0; setDropping(false);
        if (pair) return;
        // Files from Explorer, and pictures from a browser or a screenshot tool (those arrive without a file behind them).
        void attach([...e.dataTransfer.files]);
      }}>
      <Header conversationId={conversationId} draft={draft} onSchedule={() => setScheduling(true)} />
      <div className="conv-overlays" style={floating ? { top: 56 + FLOAT_ROOM } : undefined}>
        <div ref={updatesRef} className="engine-updates-slot"><EngineUpdateCards /></div>
        {/* Pinned messages, under the header: a click goes to one; they take turns. */}
        {!finding && pin && (
          <button type="button" className="pin-bar" onClick={() => { jumpTo(pin.id); setPinIndex((i) => i + 1); }}
            onContextMenu={menuHandler(() => [{ kind: "item", icon: "pin.slash", title: "Desafixar", action: () => void togglePinMessage(pin) }])}>
            <Icon name="pin.fill" size={11} color="var(--accent-ink)" />
            <span className="t-caption semibold" style={{ color: "var(--accent-ink)", flexShrink: 0 }}>{pinLabel(pinIndex, pins.length)}</span>
            <span className="t-small one-line">{pin.body.replace(/\n/g, " ")}</span>
          </button>
        )}
      </div>
      {finding && (
        <div className="find-bar" role="search">
          <Icon name="magnifyingglass" size={14} color="var(--text-muted)" />
          <input ref={findRef} autoFocus className="find-input" placeholder="Procurar nesta conversa" value={query}
            onChange={(e) => { const v = e.target.value; setQuery(v); setHitIndex(0); jump(0, findHits(all, v)); }}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
              else if (e.key === "ArrowUp") { e.preventDefault(); step(1); }
              else if (e.key === "ArrowDown") { e.preventDefault(); step(-1); }
            }} />
          <span className="t-caption subtle" style={{ fontVariantNumeric: "tabular-nums" }}>{!query ? "" : hits.length ? `${hitIndex + 1} de ${hits.length}` : "nada"}</span>
          <IconButton icon="chevron.up" label="Anterior" size={24} disabled={hits.length < 2} onClick={() => step(1)} />
          <IconButton icon="chevron.down" label="Seguinte" size={24} disabled={hits.length < 2} onClick={() => step(-1)} />
          <IconButton icon="xmark" label="Fechar (Esc)" size={24} onClick={() => { setFinding(false); setQuery(""); }} />
        </div>
      )}
      <div className="messages-wrap" ref={wrapRef}>
      <div className="messages" ref={scroller} style={updatesHeight || floating ? { paddingTop: 76 + (floating ? FLOAT_ROOM : 0) + updatesHeight } : undefined} onScroll={onScroll} onMouseDown={(e) => { if (e.target === e.currentTarget) window.getSelection()?.removeAllRanges(); }}>
        <div className="messages-col">
          {(all.length > limit || mayHaveEarlier(conversationId)) && (
            <div className="row" style={{ justifyContent: "center", padding: 8 }}>
              <Button variant="ghost" size="sm" onClick={() => {
                if (all.length > limit) showOlder();
                else void loadEarlier(conversationId).then((more) => { if (more) showOlder(); });
              }}>Mostrar mensagens anteriores</Button>
            </div>
          )}
          {rows.map(({ m, day, novas, showName, showAvatar, gap, time, colleague, header, read }) => {
            const b = m.author_bot_id ? s.bots[m.author_bot_id] : null;
            const fresh = Date.now() - Date.parse(m.created_at) < 4000 && Date.now() - opened.current > 500;
            const lined = inGroup && m.author_kind === "bot" && !!b;
            const person = colleague ? personName(s, m) : null;
            const right = m.author_kind === "user" && !colleague;
            const album = grouped.albums[m.id] as FileRow[] | undefined;
            if (lines) return (
              <Fragment key={m.id}>
                {novas && <div className="novas-div" aria-label="Mensagens novas"><span /><span className="t-caption semibold">NOVAS</span><span /></div>}
                {day && <div className="date-sep t-caption subtle">{day}</div>}
                <div id={`msg-${m.id}`} className={`msg lined${fresh ? " fresh" : ""}${flashed === m.id ? " flashed" : ""}`} style={{ marginTop: day || novas ? 0 : gap }}>
                  {topic(m) ? <TopicCard m={m} onOpen={() => actions.onThread(m)} /> : <>
                    <MessageLine m={m} header={header ?? true} read={read ?? null} a={actions}>
                      <MessageContent m={m} a={actions} album={album} lines />
                    </MessageLine>
                    <div style={{ paddingLeft: LINE_COLUMN }}><ThreadSummary m={m} onOpen={() => actions.onThread(m)} /></div>
                  </>}
                </div>
              </Fragment>
            );
            return (
              <Fragment key={m.id}>
                {novas && <div className="novas-div" aria-label="Mensagens novas"><span /><span className="t-caption semibold">NOVAS</span><span /></div>}
                {day && <div className="date-sep t-caption subtle">{day}</div>}
                <div id={`msg-${m.id}`} className={`msg${fresh ? " fresh" : ""}${right ? " mine" : ""}${flashed === m.id ? " flashed" : ""}`} style={{ marginTop: day || novas ? 0 : gap }}>
                  {/* A topic (a project inside the team): its card, which opens it (Topics.tsx). */}
                  {topic(m) ? <TopicCard m={m} onOpen={() => actions.onThread(m)} /> : <>
                  {person != null ? (
                    // A colleague (a group with colleagues): their face beside, their name above the first.
                    <div className="row group-row" aria-label={person}>
                      <span className="group-face">{showAvatar && <PersonAvatar name={person} photo={personPhoto(s, m)} size={26} />}</span>
                      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
                        {showName && <span className="msg-name t-small medium muted">{person}</span>}
                        <MessageContent m={m} a={actions} inGroup album={album} />
                      </div>
                    </div>
                  ) : lined ? (
                    <div className="row group-row" aria-label={b.name}>
                      <span className="group-face">{showAvatar && <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={26} />}</span>
                      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
                        {showName && (
                          <button type="button" className="msg-name t-small medium" style={{ color: ink[hueIndex(b.avatar_seed)] }} title={`Abrir a conversa com ${b.name}`}
                            aria-label={`Abrir a conversa com ${b.name}`} onClick={() => { const c = directConversation(b.id); if (c) select(c.id); }}>{b.name}</button>
                        )}
                        <MessageContent m={m} a={actions} inGroup album={album} />
                      </div>
                    </div>
                  ) : <MessageContent m={m} a={actions} inGroup={inGroup} album={album} />}
                  <div style={{ paddingLeft: lined || person != null ? 34 : 0, alignSelf: right ? "flex-end" : "flex-start" }}><ThreadSummary m={m} onOpen={() => actions.onThread(m)} /></div>
                  </>}
                  {time && <MessageTime at={m.created_at} mine={right} leading={inGroup || colleague ? 36 : 0} />}
                </div>
              </Fragment>
            );
          })}
          {/* The end carries the room the working row takes, and a block's step under the last message. */}
          <div style={{ height: bottomRoom(workingRow ? workRoom : 0), flexShrink: 0 }} />
        </div>
      </div>
      {/* Bots at work here: the "avançando" row with its mascot, above the composer, the messages fading under it.
          A click opens what it's doing, step by step, with Parar. */}
      <div className="work-row-slot" ref={workRef}>
        {workingRow && (
          <div className="work-row">
            <div className="working-line clickable" role="button" tabIndex={0} title="Ver o que está fazendo" aria-label="Ver o que está fazendo"
              onClick={() => setShowWork(true)} onKeyDown={(e) => { if (e.key === "Enter") setShowWork(true); }}>{workingRow}</div>
          </div>
        )}
      </div>
      {!atBottom && (
        <button type="button" className="to-bottom" style={{ bottom: 8 + (workingRow ? workRoom : 0) }} aria-label="Ir para a mensagem mais recente" onClick={() => { following.current = true; toBottom(true); setAtBottom(true); }}>
          <Icon name="arrow.down" size={15} weight="semibold" />
        </button>
      )}
      {/* A passage selected in a Bot's message: Explicar, Perguntar sobre isso, or your own question. */}
      {!pair && <PassageBar wrap={wrapRef} scroller={scroller} conversationId={conversationId} msgs={all} />}
      </div>
      <CallBar conversationId={conversationId} />
      <div className="composer-area">
        <div className="composer-col">
          {s.lastError && !errorAbove && <Banner title="Não deu certo" detail={s.lastError} action="Ok" onAction={() => useApp.setState({ lastError: null })} />}
          {s.botsPaused && <Banner title="Seus Bots estão pausados" detail="Nada novo começa até você retomar. Suas mensagens ficam na fila." action="Retomar" onAction={() => void setBotsPaused(false)} />}
          {pausedBot && <Banner title={`${pausedBot.name} está pausado`} detail="Suas mensagens esperam na fila até você retomar." action="Retomar" onAction={() => void setPaused(pausedBot.id, false)} />}
          <DailyOffer conversationId={conversationId} />
          {cloudSilent(s) ? (
            <Banner title="A nuvem não está respondendo" detail="Seus Bots estão na nuvem, e ela pode estar acordando (leva uns minutos). Se demorar, volte para o PC: os Bots trabalham aqui e o que está na fila segue."
              action="Voltar para o PC" onAction={() => void setCloudStandby(false)} />
          ) : agentOffline(s) && <AgentBanner />}
          {scripted(s) && <Banner title="Nenhum motor disponível" detail="Faça login no Claude Code, Codex, OpenCode, Antigravity, Grok ou Cursor, ou abra o LM Studio/Ollama com um modelo carregado." />}
          {/* What's going up, or what didn't go: Tentar de novo, or Editar to have it back in the field. */}
          {failed ? <SendStateRow failed={failed.why} onRetry={() => retrySend(conversationId)} onEdit={editFailed} />
            : sendingFiles != null && sendingFiles > 0 ? <SendStateRow sending={sendingFiles} voice={s.sendingVoice[conversationId]} /> : null}
          {/* Kept for when the Bot is done (Ctrl+Enter): the queue shows and can be cancelled. */}
          {!pair && outbox.length > 0 && (
            <div className="col outbox">
              {outbox.map((item) => (
                <div key={item.id} className="row outbox-row">
                  <Icon name="clock" size={11} color="var(--text-subtle)" />
                  <span className="t-small muted one-line grow">{item.text}</span>
                  <button type="button" className="outbox-x" title="Não mandar" aria-label="Não mandar esta mensagem" onClick={() => cancelLater(conversationId, item.id)}><Icon name="xmark" size={10} weight="semibold" /></button>
                </div>
              ))}
            </div>
          )}
          {(shortcuts.length > 0 || skills.length > 0) && (
            <div className="suggestions">
              {shortcuts.map((k) => (
                <button key={k.slug} type="button" className="suggestion" aria-label={k.name} onClick={() => runShortcut(k.slug)}>
                  <span style={{ width: 18, display: "inline-flex" }}><Glyph name={k.icon} size={13} color="var(--accent-ink)" /></span>
                  <span className="t-small semibold">/{k.slug}</span><span className="t-small muted one-line">{k.name}</span>
                </button>
              ))}
              {shortcuts.length > 0 && skills.length > 0 && <div className="suggestion-divider" />}
              {skills.map((k) => (
                <button key={k.id} type="button" className="suggestion" aria-label={`Usar a habilidade ${k.name}`} onClick={() => setDraft(completing(draft, "/", skillName(s, k)))}>
                  <span style={{ width: 18, display: "inline-flex" }}><Icon name="sparkles" size={13} color="var(--text-muted)" /></span>
                  <span className="t-small semibold">/{skillName(s, k)}</span><span className="t-small muted one-line">{k.name}</span>
                </button>
              ))}
            </div>
          )}
          {mentionMatches.length > 0 && (
            <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
              {mentionMatches.map((o) => (
                <button key={`${o.name}-${o.seed}`} type="button" className="mention-chip" aria-label={`Mencionar ${o.name}`} onClick={() => pickMention(o.name)}>
                  {o.person ? <PersonAvatar name={o.name} photo={o.photo} size={16} /> : o.symbol ? <Glyph name={o.symbol} size={13} color="var(--text-muted)" /> : <BotAvatar seed={o.seed} size={16} />}
                  <span className="t-small">@{o.name}</span>
                  {o.tag && <span className="t-caption subtle" style={{ fontWeight: 400 }}>{o.tag}</span>}
                </button>
              ))}
            </div>
          )}
          {pair ? (
            <div className="readonly-pill t-small muted" aria-label="Conversa entre Bots, somente leitura"><Icon name="lock" size={12} />Somente leitura</div>
          ) : (
            <Composer value={draft} onChange={setDraft} onSend={() => void doSend()} disabled={!live}
              placeholder={composerPlaceholder(s, conversationId)} mentions={composerMentions}
              attachments={attachments} setAttachments={setAttachments}
              reply={replyView} onCancelReply={() => { setReply(null); setExcerpt(null); }}
              teach={() => window.dispatchEvent(new CustomEvent("bots:teach", { detail: { conversationId } }))}
              pickMessage={group ? "Escolha arquivos para mandar à equipe" : `Escolha arquivos para mandar ao ${bot?.name ?? "Bot"}`}
              stopAction={stopAll} call={null}
              onTab={onTab} onHistory={onHistory} onLater={later}
              // The mic records a voice message (its words, written down on this PC, go as the text); what's typed stays.
              onVoice={(rec) => { following.current = true; void sendVoice(conversationId, rec, reply); setReply(null); setExcerpt(null); }} />
          )}
        </div>
      </div>
      {dropping && !pair && (
        // The Bot comes up to take the files: it grows a little and looks at them.
        <div className="drop-target">
          <div className="col" style={{ alignItems: "center", gap: 8 }}>
            {bot && <span className="drop-mascot"><Mascot seed={bot.avatar_seed} size={96} looking={{ x: 0, y: -0.6 }} /></span>}
            <span className="t-callout" style={{ color: "var(--accent-ink)" }}>{bot && !group ? `Solte para ${bot.name}` : "Solte para anexar"}</span>
            <span className="t-small muted">Arquivos e imagens vão junto com a sua próxima mensagem.</span>
          </div>
        </div>
      )}
      {scheduling && <ScheduleSheet conversationId={conversationId} draft={draft} onClose={() => setScheduling(false)} onDone={() => { setDraft(""); void saveDraft(conversationId, ""); }} />}
      {editing && <EditSheet messageId={editing} onClose={() => useApp.setState({ editingMessageId: null })} />}
      {showWork && <WorkSheet conversationId={conversationId} onClose={() => setShowWork(false)} />}
    </div>
    </MentionProvider>
  );
}

/** "O agente deste PC está desligado": the click says it's turning on and waits for it, and says why if it doesn't come. */
function AgentBanner() {
  const [turning, setTurning] = useState(false);
  return (
    <Banner title="O agente deste PC está desligado"
      detail={turning ? "Ligando o agente… pode levar até um minuto." : "Suas mensagens ficam na fila e ele responde assim que ligar."}
      action={turning ? undefined : "Ligar o agente"}
      onAction={() => { setTurning(true); void turnOnAndWait().finally(() => setTurning(false)); }} />
  );
}

/** How far the Bot's name capsule hangs below the header row, plus room under it (FloatingBotHeader.hang + 10). */
const FLOAT_ROOM = 24;

function Header({ conversationId, draft, onSchedule }: { conversationId: string; draft: string; onSchedule: () => void }) {
  const s = useApp();
  const conv = s.conversations[conversationId];
  const bots = members(s, conv);
  const [hover, setHover] = useState(false);
  const [screen, setScreen] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);
  // The buttons on the right: the title keeps that much room on both sides, so it stays centred and shortens instead
  // of going under them (ConversationView.swift headerSide; design review, 28/10).
  const headerRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(0);
  useEffect(() => {
    const h = headerRef.current, a = actionsRef.current;
    if (!h || !a) return;
    const measure = () => setSide(Math.max(0, h.getBoundingClientRect().right - a.getBoundingClientRect().left + 8));
    const ro = new ResizeObserver(measure);
    ro.observe(h); ro.observe(a);
    return () => ro.disconnect();
  }, [conv.kind]);
  if (conv.kind === "pair") {
    return (
      <div className="conv-header drag">
        <IconButton icon="chevron.left" label="Voltar" size={32} className="no-drag header-back" onClick={() => {
          const back = s.threadOpenedFrom && s.conversations[s.threadOpenedFrom] ? s.threadOpenedFrom : bots[0] ? directConversation(bots[0].id)?.id ?? null : null;
          select(back);
        }} />
        <div className="header-pill static">
          <span className="row">{bots.map((b, i) => <span key={b.id} className="pair-face" style={{ marginLeft: i ? -6 : 0 }}><BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={20} /></span>)}</span>
          <span className="t-callout one-line">{bots.map((b) => b.name).join(" e ")}</span>
        </div>
      </div>
    );
  }
  const open = s.showPanel;
  const group = conv.kind === "group";
  const bot = group ? null : bots[0];
  const face = group ? groupFace(s, conversationId) : null;
  const toggle = () => useApp.setState({ showPanel: !open });
  const chevron = (hover || open) && <Icon name="chevron.right" size={10} weight="bold" color="var(--text-muted)" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform var(--disclose)" }} />;
  // What it's doing now, beside the name, in the same words as the profile (derive.botNow).
  const at = bot ? botNow(s, bot.id, conversationId) : null;
  const state = !at ? null
    : at.kind === "waiting" ? <span className="t-caption one-line" style={{ color: "var(--warning)" }}>· esperando você</span>
    : at.kind === "paused" ? <span className="t-caption one-line" style={{ color: "var(--warning)" }}>· pausado</span>
    : at.kind === "queued" ? <span className="t-caption muted one-line">· na fila</span>
    : at.kind === "working" ? <span className="t-caption one-line" style={{ color: "var(--success)" }}>· trabalhando{elapsed(now - Date.parse(at.run.started_at ?? at.run.created_at))}</span>
    : null;
  let titleView: React.ReactNode;
  if (bot) {
    // The Bot itself at the top, its name (and what it's doing) in a small capsule over its chin, hanging below the
    // row (Alex, 14/11, as on the iPhone). Click either for its profile.
    titleView = (
      <button type="button" className="floating-bot no-drag" title={open ? "Fechar o perfil" : "Ver o perfil"} aria-label={open ? `Fechar o perfil de ${bot.name}` : `Ver o perfil de ${bot.name}`}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onClick={toggle}>
        <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={40} working={at?.kind === "working"} follow={{ near: 220 }} blinks badge={false} />
        <span className={`floating-name${hover ? " hover" : ""}`}>
          <span className="t-small semibold one-line">{bot.name}</span>
          {state}
          <span className="floating-chevron" style={{ opacity: hover || open ? 1 : 0 }}><Icon name="chevron.right" size={9} weight="bold" color="var(--text-muted)" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform var(--disclose)" }} /></span>
        </span>
      </button>
    );
  } else if (group && isTeam(conv)) {
    // A channel as on the iPhone (14/11): "# nome" and under it who's working, else its topic or how many Bots.
    const name = (conv.title ? channelDisplay(conv.title) : "") || title(s, conv);
    const working = bots.map((b) => ({ b, r: activeRun(s, b.id, conversationId) })).filter((x) => x.r && (x.r.status === "running" || x.r.status === "queued"));
    const line = channelLine({
      waiting: waitingForYou(s).some((w) => w.message.conversation_id === conversationId),
      working: working.filter((x) => x.r!.status !== "queued").map((x) => x.b.name),
      queued: working.length > 0, topic: channelTopic(conv.team?.about, bots.map((b) => b.name)), bots: bots.length,
    });
    titleView = (
      <button type="button" className="header-pill tall no-drag" style={side ? { maxWidth: "100%" } : undefined} title={open ? "Fechar o perfil" : "Ver o perfil"} aria-label={`# ${name}, ${line.text}. ${open ? "Fechar o perfil" : "Ver o perfil"}`}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onClick={toggle}>
        <span className="col channel-title">
          <span className="t-callout one-line">{`# ${name}`}</span>
          <span className="t-caption one-line" style={{ fontWeight: 400, color: line.tone === "warning" ? "var(--warning)" : line.tone === "success" ? "var(--success)" : "var(--text-muted)" }}>{line.text}</span>
        </span>
        {chevron}
      </button>
    );
  } else {
    titleView = (
      <button type="button" className="header-pill no-drag" style={side ? { maxWidth: "100%" } : undefined} title={open ? "Fechar o perfil" : "Ver o perfil"} aria-label={open ? "Fechar o perfil" : "Ver o perfil"}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onClick={toggle}>
        <GroupAvatar members={bots} person={face?.name ?? myName(s)} personPhoto={face?.photo ?? myPhoto(s)} personFirst={face != null} size={20} cutout={hover ? "var(--surface-hover)" : "var(--surface-2)"} />
        <span className="t-callout one-line">{title(s, conv)}</span>
        {chevron}
      </button>
    );
  }
  return (
    <div className={`conv-header drag${bot ? " floating" : ""}`} ref={headerRef} style={side ? { paddingLeft: side, paddingRight: side } : undefined}>
      {titleView}
      {/* What you wrote, sent later; the Bot's brain; its computer, where the call was. */}
      <div className={`row header-actions no-drag${open ? "" : " flush"}`} ref={actionsRef}>
        {canSchedule(s, conversationId) && draft.trim() && <HeaderButton icon="clock" label="Mandar depois" onClick={onSchedule} />}
        {/* The Bot's brain, changed right here (a Windows tester, 28/10). */}
        {bot && !isGuest(s, conversationId) && <ModelChip bot={bot} />}
        {/* Where the call was (Alex, 13/11: "remove a opção de ligação"): the Bot's own computer, to watch it work, as on the iPhone. */}
        {bot && <HeaderButton icon="display" label={`Ver o computador de ${bot.name}`} onClick={() => setScreen(true)} />}
      </div>
      {screen && bot && <ScreenSheet bot={bot} onClose={() => setScreen(false)} />}
    </div>
  );
}
/** 32, the one size of the top row's round buttons (sidebar, this header, the panel; 10/11). */
function HeaderButton({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return <button type="button" className="icon-btn" style={{ width: 32, height: 32, color: "var(--text-muted)" }} title={label} aria-label={label} onClick={onClick}><Glyph name={icon} size={14} weight="medium" /></button>;
}

/** "@Name" in a chat's messages: every Bot in its colour (a group's people and tools in the link colour), and a click on a Bot opens its chat (also used by the thread panel). */
export function useChatMentions(conversationId: string): Mentions {
  const bots = useApp((st) => st.bots);
  const groups = useApp((st) => st.groups);
  return useMemo(() => {
    const s = useApp.getState();
    const extra = mentionTargets(s, conversationId, []).map((t) => ({ id: t.id, name: t.name, color: "var(--link)" }));
    return {
      targets: [...Object.values(bots).map((b) => ({ id: b.id, name: b.name, color: HUES[hueIndex(b.avatar_seed)] })), ...extra],
      open: (id) => { if (!useApp.getState().bots[id]) return; const c = directConversation(id); if (c && c.id !== conversationId) select(c.id); },
    };
  }, [bots, groups, conversationId]);
}

/**
 * Ofertas do dia, offered right after the main Bot's first finished task, when you've just seen what it does, instead
 * of waiting in Ajustes (off by default; ConversationView.swift, activation review 28/10). Once.
 */
function DailyOffer({ conversationId }: { conversationId: string }) {
  const s = useApp();
  const [answered, setAnswered] = useState(() => pref("dailyOffered"));
  const conv = s.conversations[conversationId];
  const runs = Object.values(s.runs).filter((r) => r.conversation_id === conversationId);
  const show = !answered && !proactive(s) && !!s.primaryBotId && conv?.kind === "direct" && conv.bot_ids.length === 1 && conv.bot_ids[0] === s.primaryBotId
    && runs.some((r) => r.status === "done") && !runs.some((r) => r.status === "running" || r.status === "queued" || r.status === "waiting_user");
  if (!show) return null;
  const answer = (on: boolean) => { if (on) void setProactive(true); setPref("dailyOffered", true); setAnswered(true); };
  return (
    <div className="banner">
      <div className="grow col" style={{ gap: 1 }}>
        <div className="t-small">Quer que eu traga 3 ideias toda manhã?</div>
        <div className="t-caption muted" style={{ fontWeight: 400 }}>{PROACTIVE_DETAIL}</div>
      </div>
      <Button size="sm" variant="ghost" onClick={() => answer(false)}>Agora não</Button>
      <Button size="sm" variant="primary" onClick={() => answer(true)}>Quero</Button>
    </div>
  );
}

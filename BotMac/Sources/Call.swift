// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import Speech
import AVFoundation
import BotKitUI

/// A voice call with a Bot. One turn at a time: you speak (Apple speech recognition, on the
/// device when it can), a pause (about a second and a half, longer when you trail off) sends what you said, the Bot answers, and its
/// voice (Phonon on your Mac, or Fish Audio in the cloud, see botd/src/voice.ts) plays sentence by sentence as it arrives.
/// Then it listens again. Talk over it (or tap it) to cut it short: it keeps listening while it
/// thinks and talks, and stops as soon as it hears words of yours (not its own, from the speaker).
///
/// What's said on a call stays in the call (its own transcript), apart from the chat; when you
/// hang up, the Bot leaves one line in the chat with what was settled.
///
/// On the same Wi-Fi as the Mac the call has a direct line (CallLine.swift): the voice comes raw and
/// plays with no seams, Parakeet on the Mac hears you (faster than here), and cutting in stops the
/// Bot's voice there at once. Without it, everything as above, through Supabase.
///
/// A call's life: it connects within 30 s (its channel up and the Mac answering) or ends saying why;
/// one at a time per Mac (botd says "busy" to a second one); 30 minutes at most, with a word a minute
/// before; brief drops are ridden out (the channel down 5 s in a row, or the Mac not answering 3 times
/// in a row, end it). Each turn has an id, so sending it again never makes a second answer. Hanging up
/// is silent at once and keeps the connection until botd lets go; closing the app (or its last window)
/// hangs up too; the hang-up note carries what you were still saying, and waits on this device if it
/// can't go. (The lifecycle follows opendots' voice calls, MIT, Atai Barkai: begin/expire, the poll
/// grace period, end() keeping the peer until hangup is confirmed, saveLateTranscript, resumePending.)
@MainActor @Observable
final class CallSession {
    enum Phase: Equatable { case connecting, listening, thinking, speaking, ended, failed(String) }
    private(set) var phase: Phase = .connecting { didSet { if case .failed(let why) = phase { AppLog.note("ligação", why) } } }
    /// What you're saying right now.
    private(set) var heard = ""
    /// The sentence the Bot is saying.
    private(set) var saying = ""
    /// 0…1: your voice while listening, the Bot's while it talks (the mascot breathes with it).
    private(set) var level: Double = 0
    var muted = false { didSet { if muted { stopListening() } else if phase == .listening { startListening() } } }
    #if os(iOS)
    /// Viva-voz (the call bar and the full screen): as you left it on the last call, unless a headset has the sound.
    var speaker = AudioCapture.speakerOn && !AudioCapture.headsetConnected { didSet { AudioCapture.speakerOn = speaker } }
    #endif
    /// The last few seconds of levels, for the waveform.
    private(set) var levels: [Double] = []
    /// Full screen (transcript and settings) or the bar on top of the chat.
    var expanded = false
    let startedAt = Date()
    /// The system is asking you for the microphone or speech recognition (first call on this device).
    private(set) var askingPermission = false
    /// Turns you spoke: hanging up after at least one asks the Bot for its line in the chat.
    private(set) var turns = 0
    /// A word from the call itself ("termina em 1 minuto"), with the time.
    private(set) var notice: String?
    /// When the call connected: its 30 minutes count from here.
    private(set) var connectedAt: Date?
    static let longest: TimeInterval = 30 * 60
    static let connectWithin: TimeInterval = 30

    // Settings, remembered between calls.
    /// Each Bot keeps its own voice (picked on its call); a Bot never called uses the last one picked.
    var voice: String {
        didSet {
            UserDefaults.standard.set(voice, forKey: "callVoice.\(conversationId)")
            UserDefaults.standard.set(voice, forKey: "callVoice")
            Task { await model.store.warmVoice(voice: voice, conversationId: nil) }
        }
    }
    var speed: Double { didSet { UserDefaults.standard.set(speed, forKey: "callSpeed") } }
    var language: String { didSet { UserDefaults.standard.set(language, forKey: "callLanguage"); recognizer = Self.recognizer(for: language) } }
    var pauseLength: String { didSet { UserDefaults.standard.set(pauseLength, forKey: "callPause") } }

    /// Only Brazilian Portuguese. Qwen and Kokoro (Lia, Caio) are gone (Alex, 23/10: "deixa só o fish audio e o
    /// phonon"): Phonon's seven (Gradium, phonon-40m-pt, CC BY-NC, picked by ear on 21/10), on the Mac; and six of
    /// Fish Audio's, in the cloud, with names of our own. A Phonon voice speaks with a Fish one of the same gender
    /// where Phonon can't (an Intel Mac, no access to the model). A voice from before speaks as Phonon / Davi.
    static let voices: [(id: String, name: String)] = [
        ("ph_padrao", "Phonon"), ("ph_clarice", "Clarice"), ("ph_debora", "Débora"), ("ph_flavia", "Flávia"),
        ("ph_otavio", "Otávio"), ("ph_marcelo", "Marcelo"), ("ph_davi", "Davi"),
        ("fs_isabela", "Isabela (nuvem)"), ("fs_carlinha", "Carlinha (nuvem)"), ("fs_helena", "Helena (nuvem)"),
        ("fs_rafael", "Rafael (nuvem)"), ("fs_lucas", "Lucas (nuvem)"), ("fs_mateus", "Mateus (nuvem)"),
    ]
    /// Voices from your own ElevenLabs or OpenAI account, when its key is in Ajustes › Chaves (botd voice.ts
    /// apiVoice; Pessoa5, 24/10). They speak with your key, from the Mac; without it they don't show.
    static let elevenVoices: [(id: String, name: String)] = [("el_21m00Tcm4TlvDq8ikWAM", "Rachel (ElevenLabs)"), ("el_pNInz6obpgDQGcFmaJgB", "Adam (ElevenLabs)")]
    static let openAIVoices: [(id: String, name: String)] = [("oa_coral", "Coral (OpenAI)"), ("oa_nova", "Nova (OpenAI)"), ("oa_ash", "Ash (OpenAI)"), ("oa_onyx", "Onyx (OpenAI)")]
    /// The keys saved on the Mac, by name (asked when the call opens).
    var keyNames: Set<String> = []
    /// Every voice this call can use: ours, and those of your keys.
    var allVoices: [(id: String, name: String)] {
        Self.voices
            + (keyNames.contains("ELEVENLABS_API_KEY") ? (keyNames.contains("ELEVENLABS_VOICE_ID") ? [("el_mine", "Sua voz (ElevenLabs)")] : []) + Self.elevenVoices : [])
            + (keyNames.contains("OPENAI_API_KEY") ? Self.openAIVoices : [])
    }
    /// The men's voices (a voice from before that was a man's speaks as Davi).
    static let men: Set<String> = ["ph_otavio", "ph_marcelo", "ph_davi", "fs_rafael", "fs_lucas", "fs_mateus", "oa_ash", "oa_onyx", "el_pNInz6obpgDQGcFmaJgB"]
    /// A few words on each voice, under its name in the list.
    static func about(_ id: String) -> String {
        let who = men.contains(id) ? "Masculina" : "Feminina"
        if id == "el_mine" { return "A voz da sua conta da ElevenLabs" }
        if id.hasPrefix("el_") { return "\(who) · ElevenLabs, com a sua chave" }
        if id.hasPrefix("oa_") { return "\(who) · OpenAI, com a sua chave" }
        if id.hasPrefix("fs_") { return "\(who) · Fish Audio, na nuvem" }
        return id == "ph_padrao" ? "\(who) · Phonon, a padrão" : "\(who) · Phonon, no Mac"
    }

    /// "Ouvir": this voice, at the speed chosen, saying who it is (Pessoa12's idea 1, Alex 22/10).
    func preview(voice: String) async throws -> Data {
        let name = model.conversations[conversationId].flatMap { model.members($0).first?.name } ?? "seu Bot"
        let me = AppModel.myName.split(separator: " ").first.map(String.init) ?? ""
        return try await model.store.previewVoice(voice: voice, speed: speed,
                                                  text: "Oi\(me.isEmpty ? "" : ", \(me)"), eu sou o \(name). É assim que eu vou falar com você.")
    }
    static let speeds: [Double] = [0.8, 1, 1.2, 1.4]
    static let languages: [(id: String, name: String)] = [("auto", "Auto"), ("pt-BR", "Português"), ("en-US", "Inglês"), ("es-ES", "Espanhol")]

    let conversationId: String
    private let callId = UUID().uuidString.lowercased()
    private let model: AppModel
    private var recognizer: SFSpeechRecognizer?
    private let capture = AudioCapture(forCall: true)
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var pause: Task<Void, Never>?
    private var audio: Task<Void, Never>?
    private var replyDone = false
    /// The microphone stays on for the whole call (restarting it each turn lost your first words);
    /// recognitions come and go on top of it, each starting with the moment before it began.
    private let feed = MicFeed()
    private var micOn = false
    /// Which recognition is current: a finished one can still deliver its last result, and that was
    /// taken for you talking again (the same message sent twice).
    private var generation = 0
    /// When the microphone last heard a voice, and the room's quiet level (it learns it as you go).
    private var lastVoice = Date.distantPast
    private var lastText = Date.distantPast
    private var floor = 0.15
    /// When the Bot's voice last stopped: the moment before it isn't you.
    private var botStopped = Date.distantPast
    /// When your last turn was sent: what came before it is already said.
    private var turnEnded = Date.distantPast
    /// The direct line, whether the Mac hears you (Parakeet), the listening it's hearing now, and its player.
    private var line: CallLine?
    private var lineEar = false
    private var remoteGen: Int?
    /// The Bot's voice, from either way, on one player (CallLine.swift).
    private var stream: StreamPlayer?
    private var sayings: [Int: String] = [:]
    /// The Bot's voice is still playing (or waiting to start).
    private var playing: Bool { stream?.busy ?? false }

    /// The turn waiting for its answer: pieces of any other reply (one you cut short) are dropped.
    private var currentTurn: String?
    /// The cloud's pieces back in order, a missing one waited on for 150 ms at most (CallLine.swift).
    private var jitter = JitterBuffer<CallChunk>()
    private var jitterTick: Task<Void, Never>?
    /// Watching the call: the 30 s to connect, its length, the channel, the Mac's answers.
    private var deadline: Task<Void, Never>?
    private var lifetime: Task<Void, Never>?
    private var watch: Task<Void, Never>?
    private var channelUp = false
    private var downSince: Date?
    private var lineUp = false
    private var macAnswered = false
    private var misses = 0
    /// The key sent with the line's request; the same request every 20 s says the call is still on.
    private var lineKey: String?
    /// Hung up (by you, the app closing, or the call failing): nothing more happens on it.
    private var hungUp = false
    private var observers: [NSObjectProtocol] = []
    /// The hang-up of the call before this one: the next one waits for it (botd lets go of a call first).
    private static var closing: Task<Void, Never>?
    private static var closingDone = true

    /// How long you can stop talking before it's the Bot's turn. Short was the only one, and it
    /// answered while people were still thinking ("ele não espera eu pensar").
    /// Normal was 2.2 s plus extra while any sound came in, and replies felt slow ("eu falo, paro…
    /// mil anos depois… resposta"): 1.5 s now, longer only when the sentence clearly isn't over.
    /// 0.9 s now (was 1.5): the wait after you stop was the longest part of every reply. A sentence that
    /// trails off ("e…", "tipo…") still waits longer, up to about 1.6 s.
    static let pauses: [(id: String, name: String, seconds: Double)] = [("short", "Curta", 0.6), ("normal", "Normal", 0.9), ("long", "Longa", 1.8)]
    /// Words a sentence doesn't end on: when you stop after one, you're probably still thinking.
    private static let unfinished: Set<String> = [
        "e", "mas", "então", "entao", "tipo", "é", "eh", "né", "ne", "aí", "ai", "que", "pra", "para", "de", "do", "da",
        "o", "a", "os", "as", "um", "uma", "com", "porque", "por", "se", "quando", "hum", "hmm", "ah", "ahn", "assim", "como", "no", "na", "em",
        "and", "but", "so", "the", "to", "of", "like", "um", "uh",
    ]
    /// The quiet that ends your turn now: longer when what you said so far trails off.
    /// Like a turn detector: a sentence that's clearly over ("…, pode ser?") ends sooner (0.5 s is the
    /// floor), one that trails off waits longer (up to 3 s), the rest waits the pause you picked.
    private var turnPause: Double {
        let base = Self.pauses.first { $0.id == pauseLength }?.seconds ?? 1.5
        let text = heard.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if text.hasSuffix(",") || text.hasSuffix("…") || text.hasSuffix("...") { return min(3, base * 1.8) }
        let last = text.split(whereSeparator: { !$0.isLetter }).last.map(String.init) ?? ""
        if Self.unfinished.contains(last) && !text.hasSuffix(".") && !text.hasSuffix("?") { return min(3, base * 1.8) }
        if text.hasSuffix("?") || text.hasSuffix(".") || text.hasSuffix("!") { return max(0.5, base * 0.55) }
        return base
    }
    /// Sounds that don't take the turn from the Bot ("uhum", "tá").
    private static let fillers: Set<String> = ["uhum", "hum", "hmm", "humm", "aham", "ahã", "ah", "é", "eh", "tá", "ta", "ok", "okay", "certo", "sim", "isso", "uh", "mhm", "yeah", "yes"]

    init(model: AppModel, conversationId: String) {
        self.model = model; self.conversationId = conversationId
        let d = UserDefaults.standard
        // A voice from the old list (English, Spanish) falls back to Lia.
        // This Bot's own voice, else the last one picked; an old voice (Bia, Rui) becomes the nearest one.
        let saved = d.string(forKey: "callVoice.\(conversationId)") ?? d.string(forKey: "callVoice") ?? "ph_padrao"
        // A voice of your key stays picked (if the key goes, botd speaks with ours meanwhile).
        voice = Self.voices.contains { $0.id == saved } || saved.hasPrefix("el_") || saved.hasPrefix("oa_") ? saved : saved.hasPrefix("pm_") ? "ph_davi" : "ph_padrao"
        speed = d.object(forKey: "callSpeed") as? Double ?? 1
        language = d.string(forKey: "callLanguage") ?? "auto"
        pauseLength = d.string(forKey: "callPause") ?? "normal"
        recognizer = Self.recognizer(for: language)
        // Your keys' voices: asked once, while the call opens.
        Task { [weak self] in if let keys = try? await model.store.manageKeys("keys_list", name: nil, value: nil) { self?.keyNames = Set(keys.map(\.name)) } }
    }

    /// "Auto": the device's language when speech recognition knows it, else Portuguese.
    private static func recognizer(for language: String) -> SFSpeechRecognizer? {
        if language != "auto" { return SFSpeechRecognizer(locale: Locale(identifier: language)) }
        return SFSpeechRecognizer(locale: Locale.current).flatMap { $0.isAvailable ? $0 : nil } ?? SFSpeechRecognizer(locale: Locale(identifier: "pt-BR"))
    }

    /// The call's own transcript: what you said and what the Bot answered, oldest first.
    var transcript: [Message] {
        // What the Bot sent to the chat during the call (a path, a link) stays in the transcript too.
        model.thread(conversationId).filter { ($0.callId == callId || $0.payload[snake: "from_call"]?.string == callId) && $0.payload[snake: "call_end"] == nil && !$0.body.isEmpty }
    }

    func start() {
        // The voice warms up on the Mac meanwhile, and the Bot's first turn starts there ahead;
        // the call doesn't wait for them, only for permissions.
        Task { await model.store.warmVoice(voice: voice, conversationId: conversationId) }
        watchTheApp()
        Task {
            // The call before this one lets go of the Mac first (a moment; 4 s at most), and hang-up
            // notes that didn't go before go now.
            if let before = Self.closing, !Self.closingDone {
                await withTaskGroup(of: Void.self) { g in
                    g.addTask { await before.value }
                    g.addTask { try? await Task.sleep(for: .seconds(4)) }
                    await g.next(); g.cancelAll()
                }
            }
            CallEnds.retry(store: model.store)
            askingPermission = SFSpeechRecognizer.authorizationStatus() == .notDetermined
            defer { askingPermission = false }
            let allowed = await Self.authorized()
            // Hung up while the permission was being asked: nothing starts (the microphone used to
            // come on after the call was gone, with nothing on screen).
            guard phase != .ended, !hungUp else { return }
            guard allowed else {
                fail("Para ligar, permita o microfone e o reconhecimento de fala nos ajustes do sistema.", hangUp: true); return
            }
            guard AudioCapture.hasInput else { fail("Nenhum microfone disponível neste aparelho.", hangUp: true); return }
            listenForReplies()
            openLine()
            // 30 s to connect (the channel up, the Mac answering): a call that doesn't ends saying why.
            deadline = Task { [weak self] in
                try? await Task.sleep(for: .seconds(Self.connectWithin))
                guard let self, !Task.isCancelled, !self.hungUp else { return }
                if !self.channelUp && !self.lineUp {
                    self.fail("A ligação não conectou em 30 segundos. Veja a internet e ligue de novo.", hangUp: true)
                } else if !self.macAnswered {
                    self.fail("O Mac não respondeu em 30 segundos. Veja se o Bots está aberto no Mac, com o agente ligado, e ligue de novo.", hangUp: true)
                }
            }
            keepWatching()
        }
    }

    /// The call is up (its channel joined): the chime, and your turn.
    private func connected() {
        guard connectedAt == nil, phase == .connecting, !hungUp else { return }
        connectedAt = .now
        CallChime.connected()
        phase = .listening
        startListening()
        // 30 minutes at most, with a word a minute before.
        lifetime = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.longest - 60))
            guard let self, !Task.isCancelled else { return }
            self.notice = "termina em 1 minuto"
            try? await Task.sleep(for: .seconds(60))
            guard !Task.isCancelled else { return }
            self.fail("A ligação chegou a 30 minutos e foi encerrada. Ligue de novo para continuar.", hangUp: true)
        }
    }

    /// Every second: the channel down 5 s in a row (and no direct line carrying the call) ends it.
    /// Every 20 s: the line's request again, the call's sign that it's on; 3 unanswered in a row end it.
    private func keepWatching() {
        watch = Task { [weak self] in
            var tick = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard let self, !Task.isCancelled, !self.hungUp else { return }
                tick += 1
                if self.connectedAt != nil, !self.lineUp, let since = self.downSince, Date().timeIntervalSince(since) >= 5 {
                    self.fail("A conexão caiu e a ligação foi encerrada. Ligue de novo quando a internet voltar.", hangUp: true); return
                }
                guard tick % 20 == 0, let key = self.lineKey else { continue }
                let answer = await self.model.store.callLine(callId: self.callId, key: key)
                self.answered(answer)
            }
        }
    }

    /// What botd said to the line's request (the first one, or the call's sign every 20 s).
    private func answered(_ answer: CallLineAnswer) {
        guard !hungUp else { return }
        switch answer {
        case .busy:
            fail("O Mac já está em outra ligação (em outro aparelho). Desligue a outra e ligue de novo.", hangUp: true)
        case .noAnswer:
            misses += 1
            AppLog.note("ligação", "o Mac não respondeu (\(misses) seguida\(misses == 1 ? "" : "s"))")
            if misses >= 3 { fail("O Mac parou de responder e a ligação foi encerrada. Veja se o Bots está aberto no Mac.", hangUp: true) }
        case .line, .noLine:
            misses = 0; macAnswered = true
        }
    }

    func end() {
        guard phase != .ended else { return }
        hangUp()
        phase = .ended
    }

    /// The call can't go on: it says why (and hangs up, unless it's only the message that's shown).
    private func fail(_ why: String, hangUp: Bool) {
        guard phase != .ended, !hungUp else { return }
        if hangUp { self.hangUp() } else { silenceBot(); stopListening(micToo: true) }
        phase = .failed(why)
    }

    /// Hanging up: silent at once (your microphone and the Bot's voice stop now, botd stops making
    /// the rest of the reply), then the hang-up note and botd's word that it let go of the call; the
    /// line and the channel stay until then (3 s at most for botd), so nothing is cut off on the way.
    private func hangUp() {
        guard !hungUp else { return }
        // What you were still saying: it never became a turn, but it goes with the hang-up note.
        let late = phase == .listening ? heard.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        let wasLive = connectedAt != nil
        hungUp = true
        for o in observers { NotificationCenter.default.removeObserver(o) }
        observers = []
        for t in [deadline, lifetime, watch, jitterTick, pause] { t?.cancel() }
        stopListening(micToo: true)
        stream?.shutDown(); stream = nil
        line?.stop()
        capture.stop()
        if wasLive { CallChime.ended() }   // after the microphone lets go of the audio session
        // Hanging up after talking (or mid-sentence): the Bot leaves one line in the chat. Kept on
        // this device until it goes (the next launch or call sends it if this one can't).
        let note = turns > 0 || !late.isEmpty ? CallEnds.Pending(conversationId: conversationId, callId: callId, late: late.isEmpty ? nil : late) : nil
        if let note { CallEnds.add(note) }
        let store = model.store, callId = callId, line = line, audio = audio
        self.line = nil; self.audio = nil
        Self.closingDone = false
        Self.closing = Task {
            if let note, await CallEnds.send(note, store: store) { CallEnds.remove(note.callId) }
            _ = await store.callLine(callId: callId, key: nil)
            line?.close()
            audio?.cancel()
            Self.closingDone = true
        }
    }

    /// Quitting the app (or closing its last window, on the Mac) hangs up, like the red button: the
    /// note and botd's letting go get a moment to go out before the app is gone.
    private func watchTheApp() {
        let center = NotificationCenter.default
        #if os(macOS)
        let quit = NSApplication.willTerminateNotification
        observers.append(center.addObserver(forName: NSWindow.willCloseNotification, object: nil, queue: .main) { [weak self] n in
            // Only a real window (not a popover, a menu or a tooltip closing).
            guard let closing = n.object as? NSWindow, closing.canBecomeMain else { return }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self, !self.hungUp else { return }
                    // Another window still there (Ajustes, the chat in its own window, one in the Dock): the call goes on.
                    if NSApp.windows.contains(where: { $0 !== closing && $0.canBecomeMain && ($0.isVisible || $0.isMiniaturized) }) { return }
                    self.model.endCall()
                }
            }
        })
        #else
        let quit = UIApplication.willTerminateNotification
        #endif
        observers.append(center.addObserver(forName: quit, object: nil, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, !self.hungUp else { return }
                self.end()
                // Up to 2 s for the note and botd's letting go; if they don't make it, the next launch sends the note.
                let until = Date().addingTimeInterval(2)
                while !Self.closingDone && Date() < until { RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05)) }
            }
        })
    }

    /// Cuts the Bot short and gives you the turn back.
    func interrupt() {
        guard phase == .speaking || phase == .thinking else { return }
        silenceBot()
        stopListening()
        phase = .listening
        startListening()
    }

    private func silenceBot() {
        if playing { botStopped = .now }
        stream?.stop()
        line?.stop()   // botd stops making the rest of this reply
        replyDone = true
        saying = ""
    }

    /// Everything the Bot said in this reply, as words: what the microphone hears of it from the
    /// speaker isn't you talking.
    private var botWords: Set<String> = []
    private static func words(_ text: String) -> [String] {
        text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
    }

    /// Heard while the Bot thinks or talks: enough words that aren't its own means you're talking.
    /// The turn becomes yours, keeping what you've said so far.
    private func maybeBargeIn(_ text: String) {
        let all = Self.words(text)
        let mine = all.filter { !botWords.contains($0) && $0.count > 1 && !Self.fillers.contains($0) }
        guard mine.count >= (phase == .speaking ? 3 : 2) else { return }
        silenceBot()
        phase = .listening
        // From your first word on (what came before was the Bot, from the speaker).
        let first = all.firstIndex { !botWords.contains($0) && $0.count > 1 && !Self.fillers.contains($0) } ?? 0
        heard = all[first...].joined(separator: " ")
        bargeOffset = all.count - all[first...].count
        waitForPause()
    }
    /// Words at the start of this recognition that were the Bot's, after a barge-in.
    private var bargeOffset = 0

    // MARK: listening

    private func startListening() {
        guard !muted, !hungUp, task == nil, remoteGen == nil, phase != .ended, phase != .connecting else { return }
        // The Mac hears you: your microphone goes over the line, and what it heard comes back.
        if lineEar, let line {
            heard = ""; bargeOffset = 0
            generation += 1
            remoteGen = generation
            feed.attach(line: line, gen: generation, since: max(botStopped.addingTimeInterval(0.2), turnEnded))
            startMic()
            return
        }
        guard let recognizer, recognizer.isAvailable else { return }
        heard = ""; bargeOffset = 0
        generation += 1
        let gen = generation
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        self.request = request
        task = recognizer.recognitionTask(with: request) { [weak self] result, _ in
            Task { @MainActor in
                guard let self, let result, gen == self.generation else { return }   // an old recognition's last word: not you
                self.recognized(result.bestTranscription.formattedString)
            }
        }
        // The moment before this recognition (your first syllables), unless that was the Bot talking.
        feed.attach(request, since: max(botStopped.addingTimeInterval(0.2), turnEnded))
        startMic()
    }

    /// What you've said so far in the current listening (here or on the Mac).
    private func recognized(_ text: String) {
        lastText = .now
        switch phase {
        case .listening:
            heard = bargeOffset == 0 ? text : Self.words(text).dropFirst(bargeOffset).joined(separator: " ")
            waitForPause()
        case .thinking, .speaking:
            maybeBargeIn(text)
        default: break
        }
    }

    private func startMic() {
        guard !micOn else { return }
        micOn = true
        let feed = feed
        Task {
            var ok = await capture.start(onBuffer: { feed.push($0) },
                                         onLevel: { [weak self] l in Task { @MainActor in self?.heardLevel(l) } })
            #if os(macOS)
            // Once more without echo cancellation (the call goes on; the Bot's voice may echo a little).
            if !ok, capture.echoCancellation, !self.hungUp {
                capture.echoCancellation = false
                ok = await capture.start(onBuffer: { feed.push($0) },
                                         onLevel: { [weak self] l in Task { @MainActor in self?.heardLevel(l) } })
            }
            #endif
            if !ok { micOn = false; self.fail("Não deu para usar o microfone. Confira em Ajustes do Sistema › Privacidade e Segurança › Microfone se o Bots está liberado.", hangUp: true) }
            else if self.hungUp { self.capture.stop() }   // hung up while it was starting
        }
    }

    /// The microphone's level: a voice is well above the room's quiet.
    private func heardLevel(_ l: Double) {
        floor = l < floor ? l : floor + (l - floor) * 0.002
        if l > max(floor + 0.18, 0.3) { lastVoice = .now }
        if phase == .listening { setLevel(l) }
    }

    private func stopListening(micToo: Bool = false) {
        pause?.cancel(); pause = nil
        generation += 1
        remoteGen = nil
        feed.attach(nil, since: .distantFuture)
        request?.endAudio(); request = nil
        task?.cancel(); task = nil
        level = 0
        if micToo || muted { capture.stop(keepSession: true); micOn = false }
    }

    /// Your turn ends after a pause in the voice AND in the words: a slow transcription no longer
    /// turns into "Pensando" while you're still talking. Never more than 3 s past the last word.
    private func waitForPause() {
        pause?.cancel()
        pause = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                guard let self, !Task.isCancelled, self.phase == .listening else { return }
                let quiet = Date().timeIntervalSince(self.lastVoice), still = Date().timeIntervalSince(self.lastText)
                let wait = self.turnPause
                if (quiet >= wait && still >= min(wait, 0.4)) || still >= max(wait, 3) { self.finishTurn(); return }
            }
        }
    }

    /// Your turn is over: send what you said.
    private func finishTurn() {
        let text = heard.trimmingCharacters(in: .whitespacesAndNewlines)
        turnEnded = .now
        stopListening()
        guard !text.isEmpty else { startListening(); return }
        phase = .thinking
        replyDone = false
        stream?.reset()
        botWords = []
        turns += 1
        // A new turn: its own id (and client_id), and its pieces count from 0.
        let turn = UUID().uuidString.lowercased()
        currentTurn = turn
        jitter.reset()
        // Keep listening while it thinks and talks, so you can cut in.
        startListening()
        // When you stopped talking: the Mac measures from here to the Bot's first sound.
        let endedAt = Int(lastVoice.timeIntervalSince1970 * 1000)
        let message = CallMessage(conversationId: conversationId, body: text, callId: callId, voice: voice, speed: speed,
                                  endedAt: endedAt, turn: turn, opus: StreamPlayer.playsOpus)
        let store = model.store
        Task {
            // Again if it didn't go (the same turn id: never a second answer); 3 failures in a row end the call.
            for attempt in 0..<3 {
                do { try await store.sendCallMessage(message); return }
                catch { if attempt < 2 { try? await Task.sleep(for: .seconds(Double(attempt + 1))) } }
            }
            if currentTurn == turn { fail("A mensagem não foi enviada. Veja a conexão e ligue de novo.", hangUp: true) }
        }
    }

    // MARK: the Bot's voice

    private func listenForReplies() {
        let feed = model.store.callAudio(callId: callId)
        audio = Task { [weak self] in
            for await event in feed {
                guard let self else { return }
                switch event {
                case .up(let up): self.channel(up: up)
                case .chunk(let chunk): self.arrived(chunk)
                }
            }
        }
    }

    /// The call's channel came up (the call connects) or went down (5 s like that ends it).
    private func channel(up: Bool) {
        channelUp = up
        if up { downSince = nil; connected() } else if downSince == nil { downSince = .now }
    }

    /// A piece from the cloud: only this turn's, back in order (JitterBuffer).
    private func arrived(_ chunk: CallChunk) {
        guard !hungUp else { return }
        if chunk.error == "busy" {
            fail("O Mac já está em outra ligação (em outro aparelho). Desligue a outra e ligue de novo.", hangUp: true); return
        }
        if let turn = chunk.turn, turn != currentTurn { return }   // a reply cut short
        for c in jitter.push(chunk.seq, chunk) { receive(c) }
        if chunk.done { for c in jitter.drain() { receive(c) } }
        guard jitter.isWaiting, jitterTick == nil else { return }
        jitterTick = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(50))
                guard let self else { return }
                for c in self.jitter.tick() { self.receive(c) }
                if !self.jitter.isWaiting { self.jitterTick = nil; return }
            }
        }
    }

    private func receive(_ chunk: CallChunk) {
        guard phase == .thinking || phase == .speaking else { return }   // interrupted: drop the rest
        if chunk.done {
            replyDone = true
            if chunk.error != nil && !playing {
                phase = .failed("A voz do Mac não respondeu. Instale a voz local (scripts/voice) e tente de novo.")
                return
            }
            stream?.flush()
            if !playing { backToListening() }
            return
        }
        botWords.formUnion(Self.words(chunk.text))
        guard let sound = chunk.sound else { return }
        // From the cloud the pieces come in bursts: 0.7 s waiting before the voice starts, so a late
        // one doesn't cut it mid-word.
        let player = voicePlayer(preroll: 0.7, maxWait: 1.0)
        guard player.play(encoded: sound) else { return }
        phase = .speaking
        saying = chunk.text
    }

    /// The one player for the Bot's voice on this call, made at its first sound.
    private func voicePlayer(preroll: Double, maxWait: Double) -> StreamPlayer {
        if let stream { stream.preroll = preroll; stream.maxWait = maxWait; return stream }
        #if os(macOS)
        let s = StreamPlayer(preroll: preroll, maxWait: maxWait, shared: capture.voice)
        #else
        let s = StreamPlayer(preroll: preroll, maxWait: maxWait)
        #endif
        s.onLevel = { [weak self] l in self?.setLevel(l) }
        s.onDrained = { [weak self] in
            guard let self, self.replyDone, self.phase == .speaking else { return }
            self.backToListening()
        }
        stream = s
        return s
    }

    // MARK: the direct line

    /// Asks botd for the line (the key goes over your private channel) and connects; nothing changes
    /// for the call if it doesn't come (away from home, an older botd).
    private func openLine() {
        let line = CallLine(callId: callId)
        self.line = line
        lineKey = line.keyBase64
        let store = model.store, callId = callId
        Task { [weak self] in
            let answer = await store.callLine(callId: callId, key: line.keyBase64)
            await MainActor.run { self?.answered(answer) }
            guard case .line(let port, let hosts) = answer else {
                await MainActor.run { if self?.line === line { self?.line = nil } }
                return
            }
            let ok = await line.connect(hosts: hosts, port: port) { [weak self] e in Task { @MainActor in self?.lineEvent(e, from: line) } }
            await MainActor.run {
                guard let self, self.line === line, !self.hungUp else { line.close(); return }
                if ok {
                    // The line carries the call even before (or without) the channel: it's connected.
                    self.lineUp = true
                    self.connected()
                } else {
                    self.line = nil
                    AppLog.note("ligação", "sem linha direta com o Mac, seguindo pela nuvem: \(line.whyNot)")
                }
            }
        }
    }

    private func lineEvent(_ e: CallLine.Event, from l: CallLine) {
        guard l === line, phase != .ended else { return }
        switch e {
        case .welcome(let ear):
            lineEar = ear
            // The ear moves to the Mac at the next listening; right away if you haven't started talking.
            if ear, phase == .listening, heard.isEmpty { stopListening(); startListening() }
        case .heard(let gen, let text):
            if gen == remoteGen { recognized(text) }
        case .say(let seq, let text, let turn):
            if let turn, turn != currentTurn { return }   // a reply cut short
            sayings[seq] = text
            botWords.formUnion(Self.words(text))
        case .audio(let seq, let pcm):
            guard phase == .thinking || phase == .speaking else { return }   // interrupted: drop the rest
            // The line is steady: 0.3 s waiting is enough to ride out a hiccup of the voice.
            let player = voicePlayer(preroll: 0.3, maxWait: 0.5)
            phase = .speaking
            if let text = sayings[seq] { saying = text }
            player.play(pcm)
        case .done(_, _, let turn):
            if let turn, turn != currentTurn { return }
            guard phase == .thinking || phase == .speaking else { return }
            replyDone = true
            sayings.removeAll()
            stream?.flush()
            if !playing { backToListening() }
        case .closed:
            line = nil
            lineUp = false
            if !channelUp, downSince == nil { downSince = .now }
            // Off the Wi-Fi mid-call: the ear comes back here, the voice goes through the cloud.
            if lineEar { lineEar = false; if phase == .listening { stopListening(); startListening() } }
            AppLog.note("ligação", "a linha direta caiu; seguindo pela nuvem")
        }
    }

    private func setLevel(_ l: Double) {
        level = l
        levels.append(l)
        if levels.count > 120 { levels.removeFirst(levels.count - 120) }
    }

    private func backToListening() {
        saying = ""
        botStopped = .now
        phase = .listening
        // A fresh recognition: the one running while the Bot talked heard its voice too.
        stopListening()
        startListening()
    }

    private static func authorized() async -> Bool {
        let speech = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
        guard speech == .authorized else { return false }
        #if os(iOS)
        return await AVAudioApplication.requestRecordPermission()
        #else
        return await AVCaptureDevice.requestAccess(for: .audio)
        #endif
    }
}

extension Message {
    /// The call this message belongs to (what was said on it), if any.
    var callId: String? { payload[snake: "voice_call"]?.string }
}

/// Hang-up notes that haven't gone (offline as you hung up, the app closed first): kept on this device
/// and sent at the next launch or call. Each call's note has one client_id, so sent twice it's one message.
/// (Like opendots' resumePending for call receipts; MIT, Atai Barkai.)
@MainActor
enum CallEnds {
    struct Pending: Codable, Equatable {
        var conversationId: String
        var callId: String
        var late: String?
        var at = Date()
    }
    private static let key = "callEndsPending"
    static var all: [Pending] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([Pending].self, from: $0) } ?? []
    }
    private static func save(_ list: [Pending]) { UserDefaults.standard.set(try? JSONEncoder().encode(list), forKey: key) }
    static func add(_ p: Pending) { save(all.filter { $0.callId != p.callId } + [p]) }
    static func remove(_ callId: String) { save(all.filter { $0.callId != callId }) }

    /// One note, three tries.
    static func send(_ p: Pending, store: any DataStore) async -> Bool {
        let message = CallMessage(conversationId: p.conversationId, body: "A ligação terminou.", callId: p.callId, end: true, late: p.late)
        for attempt in 0..<3 {
            do { try await store.sendCallMessage(message); return true }
            catch { if attempt < 2 { try? await Task.sleep(for: .seconds(Double(attempt + 1))) } }
        }
        return false
    }

    private static var retrying = false
    /// The notes left from before (a week old at most: after that the Bot's line would make no sense).
    static func retry(store: any DataStore) {
        guard !retrying else { return }
        let fresh = all.filter { Date().timeIntervalSince($0.at) < 7 * 86_400 }
        if fresh.count != all.count { save(fresh) }
        guard !fresh.isEmpty else { return }
        retrying = true
        Task {
            for p in fresh where await send(p, store: store) { remove(p.callId) }
            retrying = false
        }
    }
}

/// The call while you keep reading the chat: a bar on top of the conversation, like a phone call
/// you've minimised. The Bot, the live waveform, settings, mute and hang up. Tap it (or pull it
/// down) for the full call.
struct CallBar: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accentColors) private var accent
    @Bindable var session: CallSession
    let bot: Bot
    @State private var settings = false

    var body: some View {
        HStack(spacing: Space.sm) {
            Button { withAnimation(Motion.spring) { session.expanded = true } } label: {
                HStack(spacing: Space.sm) {
                    BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 34, photo: bot.avatarUrl, blinks: true)
                        .scaleEffect(1 + session.level * 0.12)
                        .animation(.easeOut(duration: 0.1), value: session.level)
                    Group {
                        switch session.phase {
                        case .connecting: Text(session.askingPermission ? "Permita o microfone e a fala na janela do sistema" : "Ligando…")
                        case .thinking: Text("\(bot.name) está pensando…")
                        case .failed: Text("Não deu certo. Abra a ligação")
                        case _ where session.notice != nil: Text("A ligação \(session.notice ?? "")")
                        default: CallWaveform(levels: session.levels, tint: session.phase == .speaking ? BotHue.color(for: bot.avatarSeed) : Color.text)
                        }
                    }
                    .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    .frame(height: 26).frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Ligação com \(bot.name). Abrir a ligação")
            CallButton(symbol: "gearshape.fill", label: "Ajustes da ligação", size: 36, fill: Color.surface2, ink: Color.text) { settings.toggle() }
                // Solid, not glass: the text no longer fights what's behind it (Iago, approved by Alex 26/10).
                .popover(isPresented: $settings) { CallSettings(session: session).padding(Space.md).frame(width: 300).solidPopover() }
            #if os(iOS)
            CallButton(symbol: session.speaker ? "speaker.wave.3.fill" : "speaker.fill", label: session.speaker ? "Desligar o viva-voz" : "Viva-voz", size: 36,
                       fill: session.speaker ? Color.text : Color.surface2, ink: session.speaker ? Color.bg : Color.text) { session.speaker.toggle() }
            #endif
            CallButton(symbol: session.muted ? "mic.slash.fill" : "mic.fill", label: session.muted ? "Ligar o microfone" : "Silenciar", size: 36,
                       fill: session.muted ? Color.text : Color.surface2, ink: session.muted ? Color.bg : Color.text) { session.muted.toggle() }
            CallButton(symbol: "xmark", label: "Encerrar a ligação", size: 36, fill: Color.danger, ink: Color.onDanger) { model.endCall() }
                #if os(iOS)
                .padding(.leading, Space.sm)   // 16 pt from mute: a finger that slips there doesn't end the call
                #endif
        }
        .padding(.leading, Space.sm).padding(.trailing, Space.xs).padding(.vertical, Space.xs)
        .background(Capsule().fill(Color.surface).elevation(Elevation.pop))
        .overlay(Capsule().stroke(Color.border.opacity(0.6), lineWidth: 1))
        .gesture(DragGesture(minimumDistance: 12).onEnded { v in
            if v.translation.height > 30 { withAnimation(Motion.spring) { session.expanded = true } }
        })
    }
}

/// A call in the chat, as one line ("Ligação · 0:38", like the Grok app's "Chat de voz"); a tap opens
/// what was said on it.
struct CallSummaryRow: View {
    @Environment(AppModel.self) private var model
    let message: Message
    @State private var open = false

    var body: some View {
        let call = message.callId.map { model.callLines($0, in: message.conversationId) }
        Button { open = true } label: {
            HStack(spacing: Space.xs) {
                Image(systemName: "phone.fill").font(.system(size: 11, weight: .semibold))
                Text("Ligação").fontWeight(.medium)
                if let s = call?.seconds, s > 0 { Text("· \(s / 60):\(String(format: "%02d", s % 60))").monospacedDigit() }
                Text(message.createdAt, format: .dateTime.hour().minute()).foregroundStyle(Color.textSubtle)
            }
            .textStyle(.small).foregroundStyle(Color.textMuted)
            .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
            .background(Capsule().fill(Color.surface2))
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .padding(.vertical, Space.xs)
        .accessibilityLabel("Ligação, ver o que foi dito")
        .sheet(isPresented: $open) {
            CallTranscriptSheet(lines: call?.lines ?? [], late: message.payload[snake: "late"]?.string, botName: model.conversations[message.conversationId].flatMap { $0.botIds.first }.flatMap { model.bots[$0]?.name } ?? "Bot")
        }
    }
}

/// What was said on a past call, opened from its row in the chat.
struct CallTranscriptSheet: View {
    @Environment(\.dismiss) private var dismiss
    let lines: [Message]
    /// What you were still saying as you hung up (it went with the hang-up note, never as a turn).
    var late: String? = nil
    let botName: String
    private var empty: Bool { lines.isEmpty && (late ?? "").isEmpty }
    private var transcript: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            if empty { EmptyState("Nada foi dito", line: "Esta ligação terminou antes de alguém falar.", compact: true).frame(maxWidth: .infinity) }
            ForEach(lines) { m in said(m.body, mine: m.authorKind == "user") }
            if let late, !late.isEmpty { said(late, mine: true) }
        }
    }

    var body: some View {
        #if os(macOS)
        // The Mac's sheet frame, not a navigation window with its title and Fechar (Iago, approved by Alex 26/10).
        PartSheet(title: "Ligação", subtitle: "com \(botName)", width: 460) { transcript }
        #else
        NavigationStack {
            ScrollView { transcript.padding(Space.lg) }
            .navigationTitle("Ligação")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fechar") { dismiss() } } }
        }
        #endif
    }

    private func said(_ text: String, mine: Bool) -> some View {
        VStack(alignment: mine ? .trailing : .leading, spacing: 2) {
            Text(mine ? "Você" : botName).textStyle(.small).foregroundStyle(Color.textSubtle)
            Text(text).textStyle(.body).foregroundStyle(mine ? Color.textMuted : Color.text).multilineTextAlignment(mine ? .trailing : .leading)
        }
        .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    }
}

/// The full call: the Bot in its sphere, the time, settings, and this call's transcript (what's
/// said here stays here; the chat gets one line when you hang up).
struct CallScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Bindable var session: CallSession
    let bot: Bot
    @State private var settings = false

    var body: some View {
        VStack(spacing: Space.md) {
            HStack {
                CallButton(symbol: "chevron.up", label: "Voltar para a conversa", size: 40, fill: Color.surface, ink: Color.text) {
                    withAnimation(Motion.spring) { session.expanded = false }
                }
                .keyboardShortcut(.cancelAction)
                Spacer()
            }
            VStack(spacing: Space.xs) {
                ZStack {
                    CallOrb(hue: BotHue.color(for: bot.avatarSeed), level: session.level, speaking: session.phase == .speaking)
                        .frame(width: 150, height: 150)
                    Button { session.interrupt() } label: {
                        BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 76, photo: bot.avatarUrl, blinks: true)
                            .scaleEffect(1 + (session.phase == .speaking ? session.level * 0.08 : 0))
                            .animation(.easeOut(duration: Motion.fast), value: session.level)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(session.phase == .speaking ? "Interromper \(bot.name)" : bot.name)
                }
                Text(bot.name).textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                TimelineView(.periodic(from: session.startedAt, by: 1)) { ctx in
                    Text(status(ctx.date)).monospacedDigit().textStyle(.small).foregroundStyle(Color.textMuted)
                }
            }
            if settings {
                CallSettings(session: session)
                    .padding(Space.md)
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                    .frame(maxWidth: 460)
                    .transition(.slide(from: .top, reduce: reduce))
            }
            transcript
            HStack(spacing: Space.md) {
                CallButton(symbol: session.muted ? "mic.slash.fill" : "mic.fill", label: session.muted ? "Ligar o microfone" : "Silenciar", size: 52,
                           fill: session.muted ? Color.text : Color.surface, ink: session.muted ? Color.bg : Color.text) { session.muted.toggle() }
                #if os(iOS)
                // Viva-voz, like a phone call's: off, the Bot speaks in the earpiece at your ear.
                CallButton(symbol: session.speaker ? "speaker.wave.3.fill" : "speaker.fill", label: session.speaker ? "Desligar o viva-voz" : "Viva-voz", size: 52,
                           fill: session.speaker ? Color.text : Color.surface, ink: session.speaker ? Color.bg : Color.text) { session.speaker.toggle() }
                #endif
                CallButton(symbol: "gearshape.fill", label: "Ajustes da ligação", size: 52,
                           fill: settings ? accent.fill : Color.surface, ink: settings ? accent.onFill : Color.text) {
                    withAnimation(.easeOut(duration: Motion.fast)) { settings.toggle() }
                }
                Spacer()
                CallButton(symbol: "xmark", label: "Encerrar a ligação", size: 52, fill: Color.danger, ink: Color.onDanger) { model.endCall() }
            }
            .frame(maxWidth: 560)
        }
        .padding(Space.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.bg.ignoresSafeArea())
    }

    /// What was said on this call, newest at the bottom; what you're saying right now as you say it.
    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: Space.md) {
                    ForEach(session.transcript) { m in line(m.body, mine: m.authorKind == "user").id(m.id) }
                    if session.phase == .listening, !session.heard.isEmpty { line(session.heard, mine: true, live: true).id("live") }
                    if session.phase == .failed("") || isFailed { Text(failure).textStyle(.body).foregroundStyle(Color.danger).id("fail") }
                    Color.clear.frame(height: 1).id("end")
                }
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .defaultScrollAnchor(.bottom)
            .scrollIndicators(.hidden)
            .onChange(of: session.transcript.count) { proxy.scrollTo("end", anchor: .bottom) }
            .onChange(of: session.heard) { proxy.scrollTo("end", anchor: .bottom) }
        }
        .frame(maxHeight: .infinity)
    }

    private func line(_ text: String, mine: Bool, live: Bool = false) -> some View {
        Text(mine ? text : CallChime.plain(text))
            .textStyle(.body)
            .foregroundStyle(mine ? Color.textMuted : Color.text)
            .opacity(live ? 0.7 : 1)
            .multilineTextAlignment(mine ? .trailing : .leading)
            .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
            .padding(mine ? .leading : .trailing, Space.xl)
    }

    private var isFailed: Bool { if case .failed = session.phase { return true } else { return false } }
    private var failure: String { if case .failed(let why) = session.phase { return why } else { return "" } }

    private func status(_ now: Date) -> String {
        let t = Int(now.timeIntervalSince(session.connectedAt ?? session.startedAt))
        var clock = String(format: "%d:%02d", t / 60, t % 60)
        if let notice = session.notice { clock += " · \(notice)" }
        switch session.phase {
        case .connecting: return session.askingPermission ? "Permita o microfone e a fala na janela do sistema" : "Ligando…"
        case .thinking: return "\(clock) · pensando…"
        case .speaking: return "\(clock) · toque no \(bot.name) para interromper"
        default: return session.muted ? "\(clock) · microfone desligado" : clock
        }
    }
}

/// Voice, speed and language of the call.
struct CallSettings: View {
    @Bindable var session: CallSession
    var body: some View {
        VStack(spacing: Space.sm) {
            VoiceList(session: session)
            Divider()
            row("Velocidade") {
                // The app's menu, like the rows below (the system's picker repeated its own label).
                SelectMenu(Self.speedName(session.speed), selection: $session.speed) {
                    ForEach(CallSession.speeds, id: \.self) { Text(Self.speedName($0)).tag($0) }
                }
            }
            Divider()
            row("Esperar quando eu paro") {
                SelectMenu(CallSession.pauses.first { $0.id == session.pauseLength }?.name ?? "", selection: $session.pauseLength) { ForEach(CallSession.pauses, id: \.id) { Text($0.name).tag($0.id) } }
            }
            Divider()
            row("Idioma") {
                SelectMenu(CallSession.languages.first { $0.id == session.language }?.name ?? "", selection: $session.language) { ForEach(CallSession.languages, id: \.id) { Text($0.name).tag($0.id) } }
            }
        }
    }
    static func speedName(_ x: Double) -> String { x == 1 ? "1x" : String(format: "%.1fx", x).replacingOccurrences(of: ".", with: ",") }
        private func row<C: View>(_ title: String, @ViewBuilder _ control: () -> C) -> some View {
        HStack {
            Text(title).textStyle(.body).foregroundStyle(Color.text)
            Spacer()
            control()
        }
    }
}

/// The voices, each one you can hear before choosing: a round play, its name and a few words, the
/// chosen one checked. A tap on the row picks it; playing another stops the one before (Alex, 22/10).
struct VoiceList: View {
    @Bindable var session: CallSession
    @State private var playing: String?
    @State private var loading: String?
    @State private var player: AVAudioPlayer?
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Voz").textStyle(.body).foregroundStyle(Color.text).padding(.bottom, Space.xxs)
            ForEach(session.allVoices, id: \.id) { v in row(v.id, v.name) }
            if session.keyNames.isDisjoint(with: ["ELEVENLABS_API_KEY", "OPENAI_API_KEY"]) {
                Text("Mais vozes com a sua chave da ElevenLabs ou da OpenAI, em Ajustes › Chaves.")
                    .textStyle(.caption).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true).padding(.top, Space.xxs)
            }
            if let problem { Text(problem).textStyle(.caption).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
        }
        .onDisappear { player?.stop() }
    }

    private func row(_ id: String, _ name: String) -> some View {
        let on = playing == id
        return HStack(spacing: Space.sm) {
            Button { toggle(id) } label: {
                Group {
                    if loading == id { ProgressView().controlSize(.small) }
                    else { Image(systemName: on ? "pause.fill" : "play.fill").font(.system(size: 11, weight: .bold)).foregroundStyle(on ? Color.onAccent : Color.text) }
                }
                .frame(width: 30, height: 30).background(Circle().fill(on ? Color.accent : Color.surface2))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(on ? "Parar a voz \(name)" : "Ouvir a voz \(name)")
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: Space.xs) {
                    Text(name).textStyle(.body).foregroundStyle(Color.text)
                    if on { VoiceWave().frame(width: 30, height: 12) }
                }
                let about = CallSession.about(id)
                if !about.isEmpty { Text(about).textStyle(.caption).foregroundStyle(Color.textSubtle).lineLimit(1) }
            }
            Spacer(minLength: 0)
            if session.voice == id { Image(systemName: "checkmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.accent) }
        }
        .padding(.vertical, 3)
        .contentShape(Rectangle())
        .onTapGesture { session.voice = id }
        .accessibilityAction(named: "Escolher esta voz") { session.voice = id }
        .accessibilityAddTraits(session.voice == id ? .isSelected : [])
    }

    private func toggle(_ id: String) {
        problem = nil
        if playing == id { player?.stop(); playing = nil; return }
        player?.stop(); playing = nil; loading = id
        Task {
            do {
                let data = try await session.preview(voice: id)
                guard loading == id else { return }
                let p = try AVAudioPlayer(data: data)
                player = p; loading = nil; playing = id
                p.play()
                try? await Task.sleep(for: .seconds(p.duration + 0.1))
                if playing == id, player === p { playing = nil }
            } catch {
                guard loading == id else { return }
                loading = nil
                if case .http(_, let why)? = error as? StoreError { problem = why } else { problem = "A voz do Mac não respondeu." }
            }
        }
    }
}

/// Nine bars in the accent colour, moving like a voice, beside the name while it plays.
private struct VoiceWave: View {
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        // Reduzir movimento: the bars stand still (the pause button already says it is playing).
        TimelineView(.animation(minimumInterval: 1 / 20, paused: reduce)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            HStack(alignment: .center, spacing: 1.5) {
                ForEach(0..<9, id: \.self) { i in
                    Capsule().fill(Color.accent)
                        .frame(width: 2, height: 3 + 9 * abs(sin(t * 6 + Double(i) * 0.7)))
                }
            }
        }
        .accessibilityHidden(true)
    }
}

struct CallButton: View {
    let symbol: String
    let label: String
    let size: CGFloat
    let fill: Color
    let ink: Color
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size * 0.36, weight: .semibold)).foregroundStyle(ink)
                .frame(width: size, height: size).background(Circle().fill(fill))
                .touchReach((44 - size) / 2)   // iPhone: 44 pt for the finger around the bar's 36 pt circles (hang-up beside mute)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// The two soft notes when a call connects (rising) and when it ends (falling). Made here, as a
/// little bell: a sine with a touch of its octave, fading fast.
@MainActor
enum CallChime {
    private static var player: AVAudioPlayer?
    static func connected() { play([784.0, 1174.66]) }   // G5 → D6
    static func ended() { play([1174.66, 784.0]) }

    private static func play(_ notes: [Double]) {
        guard let data = wav(notes) else { return }
        player = try? AVAudioPlayer(data: data)
        player?.volume = 0.55
        player?.play()
    }

    static func wav(_ notes: [Double], rate: Double = 44_100, note: Double = 0.16, gap: Double = 0.02) -> Data? {
        var samples: [Int16] = []
        for f in notes {
            let n = Int(rate * note)
            for i in 0..<n {
                let t = Double(i) / rate
                let attack = min(1, t / 0.006)
                let decay = exp(-t * 14)
                let v = (sin(2 * .pi * f * t) + 0.25 * sin(4 * .pi * f * t)) / 1.25 * attack * decay
                samples.append(Int16(max(-1, min(1, v)) * 0.8 * Double(Int16.max)))
            }
            samples += Array(repeating: 0, count: Int(rate * gap))
        }
        samples += Array(repeating: 0, count: Int(rate * 0.25))   // let the last note ring out
        var d = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        let bytes = UInt32(samples.count * 2)
        d.append(contentsOf: Array("RIFF".utf8)); u32(36 + bytes); d.append(contentsOf: Array("WAVE".utf8))
        d.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(UInt32(rate)); u32(UInt32(rate) * 2); u16(2); u16(16)
        d.append(contentsOf: Array("data".utf8)); u32(bytes)
        samples.forEach { u16(UInt16(bitPattern: $0)) }
        return d
    }

    /// A reply as it reads in the call's transcript: no markdown marks or links.
    static func plain(_ text: String) -> String {
        var s = text
        s = s.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        s = s.replacingOccurrences(of: #"(\*\*|__|`)"#, with: "", options: .regularExpression)
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// The call's microphone, fed to whichever recognition is current, with the last second kept so a
/// new recognition starts with what you'd already begun to say.
final class MicFeed: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    /// Or the direct line, when the Mac hears you: 16 kHz pieces with their listening's generation.
    private var remote: (line: CallLine, gen: Int)?
    private let resampler = MicResampler()
    private var ring: [(at: Date, buffer: AVAudioPCMBuffer)] = []

    func push(_ b: AVAudioPCMBuffer) {
        lock.lock(); defer { lock.unlock() }
        request?.append(b)
        if let r = remote, let pcm = resampler.convert(b) { r.line.mic(gen: r.gen, pcm: pcm) }
        ring.append((Date(), b))
        let cutoff = Date().addingTimeInterval(-1.0)
        while let first = ring.first, first.at < cutoff { ring.removeFirst() }
    }
    /// A new recognition: it gets the buffered moment (only what came after `since`), then the live audio.
    func attach(_ r: SFSpeechAudioBufferRecognitionRequest?, since: Date) {
        lock.lock(); defer { lock.unlock() }
        request = r; remote = nil
        if let r { for (at, b) in ring where at > since { r.append(b) } }
    }
    /// The Mac's ear instead: the buffered moment first, then the live audio.
    func attach(line: CallLine, gen: Int, since: Date) {
        lock.lock(); defer { lock.unlock() }
        request = nil; remote = (line, gen)
        for (at, b) in ring where at > since { if let pcm = resampler.convert(b) { line.mic(gen: gen, pcm: pcm) } }
    }
}
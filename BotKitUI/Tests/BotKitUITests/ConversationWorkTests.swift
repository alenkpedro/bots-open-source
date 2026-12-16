// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
@testable import BotKitUI

/// The work pill's sentence and time (design pass of 12/11).
@Test func workPillSaysWhoAndHowLong() {
    #expect(WorkPill.phrase(["Bento"]) == "Bento está trabalhando")
    #expect(WorkPill.phrase(["Bento", "Nara"]) == "Bento e Nara estão trabalhando")
    #expect(WorkPill.phrase(["Bento", "Nara", "Otto"]) == "Bento e mais 2 estão trabalhando")
    #expect(WorkPill.phrase(["Otto"], queued: true) == "Otto está na fila")
    #expect(WorkPill.elapsed(40) == "40 s")
    #expect(WorkPill.elapsed(130) == "2 min")
    #expect(WorkPill.elapsed(3900) == "1 h 5 min")
    #expect(WorkPill.elapsed(7200) == "2 h")
}

/// One call is the line itself, never "1 passo".
@Test func stepsLineCountsOnlySeveralSteps() {
    #expect(StepsLine(steps: ["Leu a.md", "Rodou: ls"], seconds: 72, done: true).trailing == "2 passos · 1 min 12 s")
    #expect(StepsLine(steps: ["Leu a.md"], seconds: 1, done: true, ms: [600]).trailing == "0,6 s")
    #expect(StepsLine(steps: ["Leu a.md"], seconds: 1, done: false).trailing == "agora")
}

@Test func stepKindsGroupTheSameKind() {
    #expect(StepKind.of("Leu roteiro.md").key == StepKind.of("Procurou TODO").key)
    #expect(StepKind.of("Rodou: ffmpeg -i a.mov").key == "run")
    #expect(StepKind.of("Buscou na web: preço").key == "search")
    #expect(StepKind.of("notion: search pages").letter == "N")
    #expect(StepKind.of("algo sem forma").key == "other")
}

@Test func loopStopsSayWhy() {
    #expect(StoppedLine.loop("sameError") == "Parou porque estava batendo no mesmo erro")
    #expect(StoppedLine.loop("whatever") == "Parou porque estava andando em círculos")
}

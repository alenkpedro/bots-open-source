// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
@testable import BotKitUI

@Test func dictationJoinsStretchesWithOneSpace() {
    #expect(DictationText.join("Primeiro eu fui ao mercado.", " Depois passei na farmácia.", sentences: true)
            == "Primeiro eu fui ao mercado. Depois passei na farmácia.")
    #expect(DictationText.join("", "  Oi, tudo bem?  ", sentences: true) == "Oi, tudo bem?")
    #expect(DictationText.join("Oi.", "", sentences: true) == "Oi.")
}

@Test func dictationEndsALongStretchBeforeANewSentence() {
    #expect(DictationText.join("Depois passei na farmácia", "Amanhã eu volto", sentences: true)
            == "Depois passei na farmácia. Amanhã eu volto")
    // Short or continuing: no period made up.
    #expect(DictationText.join("Falei com", "Maria", sentences: true) == "Falei com Maria")
    #expect(DictationText.join("Eu queria marcar", "uma reunião", sentences: true) == "Eu queria marcar uma reunião")
}

@Test func dictationCapitalizesAfterAPeriod() {
    #expect(DictationText.join("Oi, tudo bem?", "eu queria falar", sentences: true) == "Oi, tudo bem? Eu queria falar")
}

@Test func dictationLeavesTypedTextAlone() {
    // What you'd typed can be half a sentence: the dictation only goes after it.
    #expect(DictationText.join("Bom dia pessoal, hoje eu", "Vou chegar tarde") == "Bom dia pessoal, hoje eu Vou chegar tarde")
    #expect(DictationText.join("Anota aí:", "comprar pão") == "Anota aí: comprar pão")
}

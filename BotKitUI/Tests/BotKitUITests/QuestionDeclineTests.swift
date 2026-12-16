// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
@testable import BotKitUI

/// "Hoje não" went along with "Reconectar o Google" on Pixel's card (Alex, 31/10): a no goes alone.
@Test func aNoOptionGoesAlone() {
    #expect(QuestionCard.declines("Hoje não"))
    #expect(QuestionCard.declines("Nenhuma delas"))
    #expect(QuestionCard.declines("Não, obrigado"))
    #expect(!QuestionCard.declines("Reconectar o Google (Gmail e Agenda estão recusando acesso)"))
    #expect(!QuestionCard.declines("Nadar amanhã"))
    #expect(!QuestionCard.declines("Notificar o time"))
}

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Testing
@testable import BotKitUI

@Test func sourcesLineInTheMiddleGoes() {
    let text = """
    Pela busca, o mais barato é no Mercado Livre.

    - [Mercado Livre](https://www.mercadolivre.com.br/x): R$ 1.264,90
    - Magalu: R$ 1.837,80

    Outras fontes: [TechTudo](https://www.techtudo.com.br/noticias/x), [Busqa](https://busqa.com.br/y)

    Quer que eu abra as páginas das quatro lojas?
    """
    let out = inliningSources(text).body
    #expect(!out.contains("Outras fontes"))
    #expect(out.contains("Quer que eu abra"))
    #expect(out.contains("[Mercado Livre](https://www.mercadolivre.com.br/x)"))
}

@Test func trailingSourcesMoveOntoTheirNames() {
    let text = "Na Amazon está R$ 10.\n\nFontes:\n- [Amazon](https://www.amazon.com.br/a)"
    let out = inliningSources(text).body
    #expect(out == "Na [Amazon](https://www.amazon.com.br/a) está R$ 10.")
}

@Test func scrollBarCountsTheMessagesNotYetDrawn() {
    var m = ChatScrollMetrics(); m.visible = 800; m.content = 4000; m.offset = 3200   // at the end of 100 drawn messages
    let all = m.thumb(loaded: 100, total: 100)!
    #expect(abs(all.length - 0.2) < 0.001)
    #expect(abs(all.start + all.length - 1) < 0.001)
    let more = m.thumb(loaded: 100, total: 400)!   // 300 older ones not drawn: the bar is 4x shorter, still at the end
    #expect(abs(more.length - 0.06) < 0.001)
    #expect(abs(more.start + more.length - 1) < 0.001)
    m.offset = 0
    #expect(m.thumb(loaded: 100, total: 400)!.start > 0.7, "top of the drawn part is still far down the conversation")
}

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Testing
@testable import BotKitUI

private let page = PageInfo(id: "p1", title: "Canal Exemplo: semana 43", bot: "Rafa", botSeed: "rafa", version: 4,
                            updatedAt: Date(timeIntervalSince1970: 1_800_000_000),
                            html: #"<p class="lead" data-b="a">4 episódios</p><p data-b="b" data-changed>O EP 216 está atrasado</p>"#)

@Test func pageBodyLosesWhatRuns() {
    let out = PageDocument.clean(##"<p onclick="x()">oi</p><script>alert(1)</script><a href="javascript:x()">l</a><iframe src="https://a"></iframe><style>p{}</style>"##)
    // The Bot's <style> stays now (each page with its own look, 29/10); what runs still goes.
    #expect(out == ##"<p>oi</p><a href="#">l</a><style>p{}</style>"##)
}

@Test func pageKeepsItsLookAndLivePiecesButNothingFromOutside() {
    let live = ##"<figure data-b="a1" data-live data-height="300"><template>&lt;script&gt;el.onclick = go; x = "https://a";&lt;/script&gt;</template></figure>"##
    let out = PageDocument.clean(##"<style>@import url(https://a/f.css); body{background:url("https://a/b.png") #000;font:ui-serif}</style>"## + live + ##"<p onclick="x()">oi</p>"##)
    #expect(out.contains(live), "the live piece's code stays as the Bot wrote it")
    #expect(out.contains("font:ui-serif"))
    #expect(!out.contains("@import") && !out.contains("https://a/b.png") && !out.contains("https://a/f.css"))
    #expect(out.hasSuffix("<p>oi</p>"))
    // Read: the script mounts the piece in a frame of its own; the card's picture and the PDF show the quiet box.
    let page = PageInfo(id: "p", title: "T", bot: "Rafa", botSeed: "x", version: 1, updatedAt: .now, html: live + #"<section data-team="waiting"></section>"#)
    let read = PageDocument.html(page, mode: .read, phone: false, vars: "")
    #expect(read.contains("allow-scripts") && read.contains("mountLive") && read.contains("paintTeam"))
    let thumb = PageDocument.html(page, mode: .thumb, phone: false, vars: "")
    #expect(!thumb.contains("<script") && thumb.contains("Animação ao vivo no app") && thumb.contains("Equipe ao vivo no app"))
}

@Test func pageTeamGoesInWithEachBotsColour() {
    var t = PageTeam()
    t.members = [.init(id: "b", name: "Lia", seed: "y", state: "working", doing: "Resumo")]
    t.waiting = [.init(bot: "Lia", seed: "y", text: "Mando hoje?", when: "hoje 9:00", chat: "c")]
    let json = t.json(dark: false)
    #expect(json.contains(#""name":"Lia""#) && json.contains(#""chat":"c""#) && json.contains(##""color":"#"##))
}

@Test func pageReadsWithItsCoverAndMarks() {
    let html = PageDocument.html(page, mode: .read, phone: false, vars: "")
    #expect(html.contains("<h1>Canal Exemplo: semana 43</h1>"))
    #expect(html.contains("data-changed"))
    #expect(!html.contains("<main contenteditable"))
    #expect(html.contains("window.__page"))
    #expect(html.contains("max-width: 720px"))
}

@Test func pageEditsInPlaceAndThumbHasNoScript() {
    #expect(PageDocument.html(page, mode: .edit, phone: true, vars: "").contains(#"<main contenteditable="true">"#))
    let thumb = PageDocument.html(page, mode: .thumb, phone: false, vars: "")
    #expect(!thumb.contains("<script>"))
    #expect(thumb.contains("zoom: 0.5"))
}

@Test func pageCoverIsEscaped() {
    var p = page; p.title = "A <b>&</b>"
    #expect(PageDocument.html(p, mode: .read, phone: false, vars: "").contains("<h1>A &lt;b&gt;&amp;&lt;/b&gt;</h1>"))
}

@Test func pageTitlesAndDates() {
    #expect(PageText.short("Canal Exemplo: semana 43") == "Semana 43")
    #expect(PageText.short("Memo da reunião") == "Memo da reunião")
    #expect(PageText.keeps("Toda segunda, 9h") == "Atualiza toda segunda, 9h")
    let now = Date()
    #expect(PageText.ago(now.addingTimeInterval(-60), now: now) == "agora há pouco")
    #expect(PageText.when(now, now: now).hasPrefix("hoje "))
    #expect(PageText.when(now.addingTimeInterval(-86_400), now: now).hasPrefix("ontem "))
    #expect(!PageText.when(now.addingTimeInterval(-30 * 86_400), now: now).contains(":"))
}

@Test func pageMarksWhatTheBotChanged() {
    let html = #"<p data-b="a">um</p><h2 data-b="b2">dois</h2><p data-b="c">três</p>"#
    let out = PageText.marking(html, changed: ["b2", "c"])
    #expect(out == #"<p data-b="a">um</p><h2 data-b="b2" data-changed>dois</h2><p data-b="c" data-changed>três</p>"#)
    #expect(PageText.marking(out, changed: ["c"]) == out, "marked once")
    #expect(PageText.marking(html, changed: []) == html)
    #expect(PageText.marking(html, changed: ["a.*"]) == html, "an id is text, not a pattern")
}

@Test func pagePrintsWithoutScriptOrMarks() {
    let html = PageDocument.html(page, mode: .print, phone: false, vars: "")
    #expect(!html.contains("<script>"))
    #expect(html.contains("[data-changed] { background: none"))
    #expect(html.contains("Content-Security-Policy"))
}

@Test func pageBlockerRulesAreJSON() throws {
    let rules = try JSONSerialization.jsonObject(with: Data(PageBlocker.rules.utf8)) as? [[String: Any]]
    let filter = (rules?.first?["trigger"] as? [String: Any])?["url-filter"] as? String
    #expect(filter == "^(https?|wss?|ftp)://")
    #expect((rules?.first?["action"] as? [String: Any])?["type"] as? String == "block")
}

@Test func pageChartsDrawFromData() {
    let html = #"<p data-b="a">antes</p><figure data-b="c" data-chart='{"type":"bar","title":"Entregas","labels":["S41","S42"],"series":[{"name":"Episódios","values":[3,5]}]}'></figure>"#
    let out = PageCharts.render(html)
    #expect(out.contains("<svg"))
    #expect(out.contains("<figcaption>Entregas</figcaption>"))
    #expect(out.contains(#"data-chart='{"type":"bar""#), "the data stays on the figure")
    #expect(out.contains(#"data-b="c""#))
    #expect(out.components(separatedBy: "<rect").count - 1 == 2)
    #expect(!out.contains("<script"))
    // In Editar the drawing can't be typed into; bad data is left alone.
    #expect(PageCharts.render(html, locked: true).contains(#"contenteditable="false""#))
    let bad = #"<figure data-chart='{nope'></figure>"#
    #expect(PageCharts.render(bad) == bad)
}

@Test func pageChartTypesAndEscaping() {
    let spec = { (t: String) in #"<figure data-chart='{"type":"\#(t)","title":"<b>x</b>","labels":["A&B","C"],"series":[{"values":[2,1]},{"name":"Meta","values":[3,3]}]}'></figure>"# }
    for t in ["bar", "hbar", "line", "donut"] {
        let out = PageCharts.render(spec(t))
        #expect(out.contains("<svg"), "\(t)")
        #expect(out.contains("&lt;b&gt;x&lt;/b&gt;"), "\(t): the title is escaped where it's drawn")
        #expect(!out.contains("<figcaption><b>"), "\(t)")
    }
    #expect(PageCharts.render(spec("line")).contains("<polyline"))
    #expect(PageCharts.render(spec("donut")).contains("<path"))
    // Entities from the browser's own serialising (double quotes) read back.
    let browser = #"<figure data-chart="{&quot;labels&quot;:[&quot;a&quot;],&quot;series&quot;:[{&quot;values&quot;:[1]}]}"></figure>"#
    #expect(PageCharts.render(browser).contains("<svg"))
    #expect(PageCharts.niceMax(37) == 40)
    #expect(PageCharts.niceMax(4) == 4)
    #expect(PageCharts.niceStep(4) == 1)
    #expect(PageCharts.number(1.5, "%") == "1,5%")
}

@Test func pageBlocksSplitAtTheTop() {
    let b = PageMerge.blocks(#"<p data-b="a">um <b>forte</b></p><div data-b="d"><div>dentro</div><p>x</p></div><hr>solto<ul data-b="u"><li>1</li></ul>"#)
    #expect(b.map(\.id) == ["a", "d", nil, nil, "u"])
    #expect(b[1].html == #"<div data-b="d"><div>dentro</div><p>x</p></div>"#)
    #expect(b[3].html == "solto")
}

@Test func pageEditsTogetherMergeByBlock() {
    let base = #"<p data-b="a">A</p><p data-b="b">B</p><p data-b="c">C</p>"#
    // You changed A; the Bot changed C and added N after B.
    let mine = #"<p data-b="a">A meu</p><p data-b="b">B</p><p data-b="c">C</p>"#
    let theirs = #"<p data-b="a">A</p><p data-b="b">B</p><p data-b="n">novo</p><p data-b="c">C dele</p>"#
    let r = PageMerge.merge(base: base, mine: mine, theirs: theirs)
    #expect(r.html == #"<p data-b="a">A meu</p><p data-b="b">B</p><p data-b="n">novo</p><p data-b="c">C dele</p>"#)
    #expect(r.conflicts.isEmpty)
    // Both changed B: yours stays, it's a conflict.
    let both = PageMerge.merge(base: base, mine: #"<p data-b="a">A</p><p data-b="b">B meu</p><p data-b="c">C</p>"#,
                               theirs: #"<p data-b="a">A</p><p data-b="b">B dele</p><p data-b="c">C</p>"#)
    #expect(both.html.contains("B meu") && !both.html.contains("B dele"))
    #expect(both.conflicts == ["b"])
    // You deleted C, the Bot didn't touch it: gone. The Bot deleted A, you didn't touch it: gone.
    let gone = PageMerge.merge(base: base, mine: #"<p data-b="a">A</p><p data-b="b">B</p>"#, theirs: #"<p data-b="b">B</p><p data-b="c">C</p>"#)
    #expect(gone.html == #"<p data-b="b">B</p>"#)
    // A new paragraph of yours (no id yet) stays where you put it.
    let typed = PageMerge.merge(base: base, mine: #"<p data-b="a">A</p><p>meu novo</p><p data-b="b">B</p><p data-b="c">C</p>"#, theirs: base)
    #expect(typed.html == #"<p data-b="a">A</p><p>meu novo</p><p data-b="b">B</p><p data-b="c">C</p>"#)
}

@Test func pageBarsGetTheirLengths() {
    let html = #"<ul class="bars"><li data-value="5.4"><span>Norte</span><b>$5,4M</b></li><li data-value="2,7"><span>Sul</span><b>$2,7M</b></li></ul><ul><li data-value="9">x</li></ul>"#
    let out = PageCharts.bars(html)
    #expect(out.contains(#"style="--v:1.000""#))
    #expect(out.contains(#"style="--v:0.500""#))
    #expect(out.hasSuffix(#"<ul><li data-value="9">x</li></ul>"#), "only lists of class bars")
}

@Test func pageBlocksHaveTheirLookAndTabsOnlyWhenReading() {
    let read = PageDocument.html(page, mode: .read, phone: true, vars: "")
    #expect(read.contains(".stats {") && read.contains("ul.bars li::after") && read.contains(".tabbar"))
    #expect(read.contains("tabbar"))
    #expect(PageDocument.html(page, mode: .print, phone: false, vars: "").contains(".tabs:not(.ready) > section[data-tab]::before"))
}

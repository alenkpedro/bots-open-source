// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The avatar popover (AvatarEditor in Pickers.swift): mascot shapes and colours, a random draw, or a photo.
import { useState } from "react";
import { setAvatarSeed, setAvatarPhoto, useApp } from "../../lib/store.ts";
import type { BotRow } from "../../lib/models.ts";
import { hueIndex, shapeIndex } from "../../lib/mascot.ts";
import { primaryBot } from "../../lib/derive.ts";
import { ACCESSORIES, ACCESSORY_LABEL, EYES, EYES_LABEL, bare, lookSeed, parseLook, slotOf, toggle, withEyes } from "../../lib/mascotLook.ts";
import { native } from "../../lib/native.ts";
import { Button } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Mascot, HUES, SHAPE_NAMES, pickableShapes, useStableRandomSeeds } from "../../ui/Mascot.tsx";

type Tab = "mascot" | "random" | "photo";

export function AvatarEditor({ bot }: { bot: BotRow }) {
  const [tab, setTab] = useState<Tab>("mascot");
  const [nonce, setNonce] = useState(0);
  const randoms = useStableRandomSeeds(8, nonce);
  const live = useApp((s) => s.bots[bot.id]) ?? bot;
  const shape = shapeIndex(live.avatar_seed), hue = hueIndex(live.avatar_seed);
  const hasPhoto = !!live.avatar_url;
  // A new shape or colour keeps what it wears and its eyes (the seed's fourth part, mascotLook.ts).
  const look = parseLook(live.avatar_seed);
  const crowned = useApp((s) => primaryBot(s)?.id) === bot.id;
  return (
    <div className="avatar-editor">
      <div className="row" style={{ gap: 4 }}>
        <Button size="sm" variant={tab === "mascot" ? "secondary" : "ghost"} onClick={() => setTab("mascot")}>Mascote</Button>
        <Button size="sm" variant={tab === "random" ? "secondary" : "ghost"} onClick={() => setTab("random")}>Sortear</Button>
        <Button size="sm" variant={tab === "photo" ? "secondary" : "ghost"} onClick={() => setTab("photo")}>Foto</Button>
        <span className="grow" />
        <Button size="sm" variant="ghost" title="Volta ao mascote com que o Bot nasceu" onClick={() => void setAvatarSeed(bot.id, `m:${shapeIndex(bot.id)}:${hueIndex(bot.id)}`)}>Padrão</Button>
      </div>
      {tab === "mascot" && (
        <>
          <div className="t-small muted">Personagens</div>
          <button type="button" className="col" style={{ alignItems: "center", gap: 2, width: 60 }} onClick={() => void setAvatarSeed(bot.id, lookSeed({ ...look, shape: 12 }))}>
            <span className={`pick-ring${shape === 12 && !hasPhoto ? " on" : ""}`}><Mascot seed={lookSeed({ ...look, shape: 12 })} size={40} /></span>
            <span className="t-caption muted" style={{ fontWeight: 400 }}>Bix</span>
          </button>
          <div className="grid6">
            {pickableShapes().map((i) => (
              <button key={i} type="button" title={SHAPE_NAMES[i]} className={`pick-ring${shape === i && !hasPhoto ? " on" : ""}`} onClick={() => void setAvatarSeed(bot.id, lookSeed({ ...look, shape: i }))}>
                <Mascot seed={lookSeed({ ...look, shape: i })} size={30} />
              </button>
            ))}
          </div>
          <div className="grid6">
            {HUES.map((c, i) => (
              <button key={i} type="button" className={`hue-dot${hue === i ? " on" : ""}`} style={{ background: c }} onClick={() => void setAvatarSeed(bot.id, lookSeed({ ...look, hue: i }))} />
            ))}
          </div>
          {/* Eyes and things to wear (Alex, 14/11), drawn on the Bot itself; its avatar above shows the result. Bix has its own face. */}
          {shape !== 12 && <>
            <div className="t-small muted">Olhos</div>
            <div className="grid6">
              {EYES.map((e) => {
                const next = lookSeed(withEyes(look, e));
                return <button key={e} type="button" title={EYES_LABEL[e]} aria-label={EYES_LABEL[e]} aria-pressed={look.eyes === e}
                  className={`pick-ring${look.eyes === e ? " on" : ""}`} onClick={() => void setAvatarSeed(bot.id, next)}><Mascot seed={next} size={30} /></button>;
              })}
            </div>
          </>}
          <div className="t-small muted">Acessórios</div>
          <div className="grid6">
            <button type="button" title="Nenhum" aria-label="Nenhum" aria-pressed={!look.accessories.length} className={`pick-ring${!look.accessories.length ? " on" : ""}`}
              onClick={() => void setAvatarSeed(bot.id, lookSeed(bare(look)))}><span className="muted" style={{ width: 30, height: 30, display: "inline-grid", placeItems: "center" }}><Icon name="circle.slash" size={16} /></span></button>
            {ACCESSORIES.map((a) => {
              const on = look.accessories.includes(a), next = toggle(look, a);
              // The main Bot wears the crown: a hat would be hidden under it.
              const hidden = crowned && slotOf(a) === "head";
              return <button key={a} type="button" disabled={hidden} title={hidden ? `${ACCESSORY_LABEL[a]}. O Bot principal usa a coroa na cabeça` : ACCESSORY_LABEL[a]}
                aria-label={ACCESSORY_LABEL[a]} aria-pressed={on} style={hidden ? { opacity: 0.4 } : undefined}
                className={`pick-ring${on ? " on" : ""}`} onClick={() => void setAvatarSeed(bot.id, lookSeed(next))}><Mascot seed={lookSeed(on ? look : next)} size={30} /></button>;
            })}
          </div>
        </>
      )}
      {tab === "random" && (
        <>
          <div className="grid4">
            {randoms.map((seed) => <button key={seed + nonce} type="button" className="pick-ring" onClick={() => void setAvatarSeed(bot.id, seed)}><Mascot seed={seed} size={44} blinks /></button>)}
          </div>
          <Button size="sm" onClick={() => setNonce(nonce + 1)}><span className="row" style={{ gap: 6 }}><Icon name="dice" size={13} />Sortear de novo</span></Button>
        </>
      )}
      {tab === "photo" && (
        <div className="col" style={{ gap: 8 }}>
          <Button size="sm" onClick={async () => {
            const [p] = await native.files.pickFiles({ images: true, message: `Escolha uma foto para ${bot.name}`, buttonLabel: "Usar foto" });
            if (p) await setAvatarPhoto(bot.id, await native.files.imageDataURL(p, 256, "png"));
          }}>Escolher foto…</Button>
          {hasPhoto && <Button size="sm" variant="ghost" onClick={() => void setAvatarPhoto(bot.id, null)}>Remover foto</Button>}
        </div>
      )}
    </div>
  );
}

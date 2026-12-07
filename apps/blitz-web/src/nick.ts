import { PAL } from "@kto/assets";
import type { Dict } from "./locale";

/**
 * Смена ника: поверх холста — обычное поле ввода (на телефоне нужна системная клавиатура, на canvas её не вызвать).
 * Шрифт поля 16px — иначе iOS приближает страницу. Сервер чистит ник сам (ссылки, @, мат, лимит смен).
 */
export function editNick(
  t: Dict,
  current: string,
  done: (nick: string | null) => void,
): void {
  const wrap = document.createElement("div");
  wrap.style.cssText = `position:fixed;inset:0;z-index:10;display:flex;align-items:flex-start;justify-content:center;padding-top:18vh;background:${PAL.ink}e6;font-family:'Press Start 2P',monospace`;
  const box = document.createElement("form");
  box.style.cssText = `width:min(320px,88vw);background:${PAL.night};border:4px solid ${PAL.amber};padding:16px;box-shadow:0 6px 0 ${PAL.ink};display:flex;flex-direction:column;gap:12px`;
  const title = document.createElement("div");
  title.textContent = t.nickTitle;
  title.style.cssText = `color:${PAL.amber};font-size:12px;line-height:1.4`;
  const input = document.createElement("input");
  input.value = current;
  input.maxLength = 16;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.enterKeyHint = "done";
  input.style.cssText = `font:16px 'Press Start 2P',monospace;color:${PAL.white};background:${PAL.ink};border:2px solid ${PAL.dusk};padding:10px 8px;outline:none;width:100%;box-sizing:border-box;border-radius:0`;
  const hint = document.createElement("div");
  hint.textContent = t.nickHint;
  hint.style.cssText = `color:${PAL.slate};font-size:8px;line-height:1.6`;
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px";
  const btn = (label: string, fill: string, color: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = `flex:1;font:10px 'Press Start 2P',monospace;padding:12px 4px;background:${fill};color:${color};border:2px solid ${PAL.ink};box-shadow:0 3px 0 ${PAL.ink};border-radius:0;touch-action:manipulation`;
    return b;
  };
  const ok = btn(t.nickSave, PAL.amber, PAL.ink);
  ok.type = "submit";
  const cancel = btn(t.nickCancel, PAL.dusk, PAL.white);
  const tg = btn(t.nickFromTg, "transparent", PAL.mist);
  tg.style.border = "none";
  tg.style.boxShadow = "none";
  tg.style.fontSize = "8px";
  row.append(cancel, ok);
  box.append(title, input, hint, row, tg);
  wrap.append(box);
  document.body.append(wrap);
  setTimeout(() => input.focus(), 50);
  let closed = false;
  const close = (v: string | null) => {
    if (closed) return;
    closed = true;
    input.blur();
    wrap.remove();
    done(v);
  };
  box.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = input.value.trim();
    close(v && v !== current ? v : null);
  });
  cancel.addEventListener("click", () => close(null));
  tg.addEventListener("click", () => close(""));
  wrap.addEventListener("pointerdown", (e) => {
    if (e.target === wrap) close(null);
  });
}

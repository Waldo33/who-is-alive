import { PAL } from '@kto/assets';
import { PM_DAILY, PM_PLAN } from '@kto/blitz-core';
import type { PmView } from '@kto/blitz-core';
import type { Dict } from './locale';
import { backButton, openLink } from './tg';

const CHANNEL = 'https://t.me/benobody_app';

export function openGiveaway(
  pm: PmView,
  t: Dict['pm'],
  actions: { daily?: () => void; plan?: () => void; close: () => void },
): () => void {
  const dialog = document.createElement('dialog');
  dialog.className = 'blitz-giveaway';
  dialog.setAttribute('aria-labelledby', 'blitz-giveaway-title');
  const style = document.createElement('style');
  style.textContent = `
    .blitz-giveaway {
      box-sizing: border-box; width: min(400px, calc(100% - 24px)); max-width: none;
      top: calc(var(--tg-top, 0px) + env(safe-area-inset-top));
      bottom: calc(var(--tg-bottom, 0px) + env(safe-area-inset-bottom));
      max-height: calc(100% - var(--tg-top, 0px) - var(--tg-bottom, 0px) - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 20px);
      padding: 12px; border: 2px solid ${PAL.amber}; background: ${PAL.navy}; color: ${PAL.white};
      box-shadow: 0 4px ${PAL.ink}; font: 15px/1.3 system-ui, sans-serif; overflow: auto;
    }
    .blitz-giveaway::backdrop { background: ${PAL.night}cc; }
    .blitz-giveaway h2 {
      margin: 0 34px 8px 0; color: ${PAL.amber}; font: 11px/1.55 'Press Start 2P', monospace;
    }
    .blitz-giveaway h2:focus { outline: none; }
    .blitz-giveaway p { margin: 4px 0 0; }
    .blitz-giveaway .muted { color: ${PAL.mist}; font-size: 14px; }
    .blitz-giveaway ol { margin: 8px 0 0; padding-left: 21px; }
    .blitz-giveaway li { padding: 0 0 0 3px; }
    .blitz-giveaway li + li { margin-top: 7px; border-top: 1px solid ${PAL.mist}4d; padding-top: 6px; }
    .blitz-giveaway li::marker { color: ${PAL.amber}; font-weight: 800; }
    .blitz-giveaway h3 { margin: 0; font-size: 16px; }
    .blitz-giveaway button {
      box-sizing: border-box; min-height: 44px; font: inherit; font-weight: 700;
      border: 1px solid ${PAL.ink}; color: inherit; cursor: pointer; touch-action: manipulation;
    }
    .blitz-giveaway .close {
      position: absolute; top: 2px; right: 2px; width: 44px; border: 0; background: transparent; font-size: 24px;
    }
    .blitz-giveaway .channel {
      width: 100%; margin-top: 6px; background: ${PAL.amber}; color: ${PAL.ink}; box-shadow: 0 2px ${PAL.ink};
    }
    .blitz-giveaway .reward {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      width: 100%; min-height: 44px; margin-top: 4px; padding: 5px 8px; text-align: left; background: ${PAL.night};
    }
    .blitz-giveaway .reward b { white-space: nowrap; color: ${PAL.yellow}; }
    .blitz-giveaway .reward .earned { color: ${PAL.green}; font-size: 13px; }
    .blitz-giveaway progress { display: block; width: 100%; height: 8px; margin: 5px 0; accent-color: ${PAL.amber}; }
    .blitz-giveaway .count { color: ${PAL.yellow}; font-weight: 800; }
    .blitz-giveaway details { margin-top: 2px; }
    .blitz-giveaway summary { display: list-item; padding: 7px 0; color: ${PAL.mist}; cursor: pointer; }
    .blitz-giveaway button:focus-visible, .blitz-giveaway summary:focus-visible { outline: 2px solid ${PAL.white}; outline-offset: 1px; }
  `;
  dialog.append(style);

  const append = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, label = '', className = '') => {
    const el = document.createElement(tag);
    el.textContent = label;
    if (className) el.className = className;
    parent.append(el);
    return el;
  };
  const button = (parent: HTMLElement, label: string, className: string, onClick: () => void) => {
    const el = append(parent, 'button', label, className);
    el.type = 'button';
    el.addEventListener('click', onClick);
    return el;
  };
  const close = () => {
    dialog.close();
    dialog.remove();
    backButton(null);
    actions.close();
  };
  const closeButton = button(dialog, '×', 'close', close);
  closeButton.setAttribute('aria-label', t.close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('pointerdown', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) close();
  });
  const title = append(dialog, 'h2', t.title);
  title.id = 'blitz-giveaway-title';
  title.tabIndex = -1;
  title.autofocus = true;
  append(dialog, 'p', t.prize);
  append(dialog, 'p', t.dates, 'muted');

  const channel = (parent: HTMLElement) => button(parent, t.channel, 'channel', () => openLink(CHANNEL));
  if (pm.phase === 'on') {
    const steps = append(dialog, 'ol');
    const subscribe = append(steps, 'li');
    append(subscribe, 'h3', t.subscribe);
    append(subscribe, 'p', t.subscribeHint, 'muted');
    channel(subscribe);

    const earn = append(steps, 'li');
    append(earn, 'h3', t.earn);
    const reward = (label: string, points: number, earned: boolean, action?: () => void) => {
      const row = !earned && action ? button(earn, '', 'reward', () => { close(); action(); }) : append(earn, 'div', '', 'reward');
      append(row, 'span', label);
      append(row, 'b', earned ? t.earned : `+${points}`, earned ? 'earned' : '');
    };
    const multiplier = pm.double ? 2 : 1;
    reward(t.daily, PM_DAILY * multiplier, pm.dailyToday, actions.daily);
    reward(t.plan, PM_PLAN * multiplier, pm.planToday, actions.plan);

    const enter = append(steps, 'li');
    append(enter, 'h3', t.entry(pm.entry));
    const enough = pm.tickets >= pm.entry;
    const count = enough ? t.tickets(pm.tickets) : t.progress(pm.tickets, pm.entry);
    append(enter, 'p', count, 'count');
    const progress = append(enter, 'progress');
    progress.max = pm.entry;
    progress.value = Math.min(pm.tickets, pm.entry);
    progress.setAttribute('aria-label', count);
    append(enter, 'p', enough ? t.enough : t.remaining(pm.entry - pm.tickets), 'muted');

    const details = append(dialog, 'details');
    append(details, 'summary', t.bonuses);
    for (const rule of [t.double, t.streakBonus, t.friendBonus, t.odds]) append(details, 'p', rule, 'muted');
  } else {
    append(dialog, 'p', pm.phase === 'before' ? t.before : t.after);
    if (pm.phase === 'after') append(dialog, 'p', t.tickets(pm.tickets), 'count');
    channel(dialog);
  }

  document.body.append(dialog);
  dialog.showModal();
  backButton(close);
  return close;
}

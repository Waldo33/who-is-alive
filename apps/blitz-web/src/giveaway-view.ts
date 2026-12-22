import { PAL } from '@kto/assets';
import { PM_DAILY, PM_PLAN } from '@kto/blitz-core';
import type { PmView } from '@kto/blitz-core';
import { TICKET, TICKET_PAL, drawMask } from './art';
import { measure, para, text, wrap } from './font';
import { W } from './gfx';
import type { Gfx } from './gfx';
import type { Dict } from './locale';
import type { UI } from './ui';

export type Membership = boolean | null | 'checking' | 'organizer';

export function giveawayStatus(t: Dict['pm'], need: number, membership: Membership): string {
  if (membership === 'organizer') return t.organizer;
  if (need) return t.remaining(need);
  if (membership === true) return t.ready;
  return membership === false ? t.enough : t.ticketsReady;
}

interface Actions {
  membership: Membership;
  check: () => void;
  close: () => void;
  bonuses: () => void;
  channel: () => void;
  daily?: () => void;
  plan?: () => void;
}

export function drawGiveaway(gx: Gfx, ui: UI, pm: PmView, t: Dict['pm'], ok: string, bonuses: boolean, actions: Actions): void {
  const g = gx.g;
  const x = 28;
  const w = W - 2 * x;
  const half = (w - 8) / 2;
  const line = 13;
  const organizer = actions.membership === 'organizer';
  const active = pm.phase === 'on' && !organizer;
  const need = Math.max(0, pm.entry - pm.tickets);
  const { membership } = actions;
  const joined = membership === true;
  const hint = joined ? t.stay : membership === false ? t.subscribeHint : membership === 'checking' ? t.checking : t.unavailable;
  const status = giveawayStatus(t, need, membership);
  const rules = [t.double, t.streakBonus, t.friendBonus, t.odds];
  const phaseText = organizer ? status : pm.phase === 'before' ? t.before : t.after;
  const lines = (s: string, width = w) => wrap(s, width).length * line;
  const bodyHeight = bonuses
    ? rules.reduce((height, rule) => height + lines(rule, w - 16) + 10, 0)
    : active
      ? 232 + lines(hint) + lines(status)
      : lines(phaseText) + (organizer || pm.phase === 'after' ? 22 : 0);
  const headerHeight = bonuses ? 42 : 52 + lines(t.prize) + lines(t.dates);
  const height = headerHeight + bodyHeight + 54;
  const top = Math.floor((gx.h - height) / 2);
  let y = top + 14;

  g.save();
  g.globalAlpha = 0.75;
  gx.box(0, 0, W, gx.h, PAL.night);
  g.restore();
  ui.add({ id: 'pmBg', x: 0, y: 0, w: W, h: gx.h, on: actions.close });
  gx.panel(16, top, W - 32, height, PAL.navy, PAL.amber);
  ui.add({ id: 'pmBox', x: 16, y: top, w: W - 32, h: height, on: () => undefined });

  text(g, bonuses ? t.bonuses : t.title, x, y, { color: PAL.amber, scale: 2 });
  y += 28;
  if (bonuses) {
    for (const rule of rules) {
      drawMask(g, TICKET, x, y, TICKET_PAL, 1);
      y += para(g, rule, x + 16, y, w - 16, { lh: line, color: PAL.white }) + 10;
    }
    ui.button(gx, 'pmBack', x, top + height - 52, w, 38, t.back, actions.bonuses, 'second');
    return;
  }

  y += para(g, t.prize, x, y, w, { lh: line });
  y += para(g, t.dates, x, y, w, { lh: line, color: PAL.mist }) + 10;
  if (active) {
    const step = (n: number, label: string) => {
      gx.box(x, y, w, 1, PAL.dusk);
      text(g, `${n}.`, x, y + 9, { color: PAL.amber });
      text(g, label, x + 24, y + 9);
      y += 24;
    };
    step(1, joined ? t.subscribed : membership === false ? t.subscribe : t.membership);
    y += para(g, hint, x, y, w, { lh: line, color: joined ? PAL.green : PAL.mist }) + 4;
    if (joined) {
      ui.button(gx, 'pmChannel', x, y, w, 38, t.channel, actions.channel, 'second');
    } else {
      ui.button(gx, 'pmChannel', x, y, half, 38, t.channel, actions.channel, 'main', 1);
      ui.button(gx, 'pmCheck', x + half + 8, y, half, 38, t.check, actions.check, 'second', 1, membership === 'checking');
    }
    y += 49;
    step(2, t.earn);
    const reward = (id: string, label: string, points: number, earned: boolean, action?: () => void) => {
      if (!earned && action) {
        const amount = `+${points} >`;
        const gap = Math.max(1, (w - 24 - measure(label) - measure(amount)) / 8);
        ui.button(gx, id, x, y, w, 30, label + ' '.repeat(gap) + amount, action, 'second', 1);
      } else {
        gx.panel(x, y, w, 30, PAL.night, PAL.dusk, null);
        const amount = earned ? t.earned : `+${points}`;
        text(g, label, x + 12, y + 11, { color: PAL.mist });
        text(g, amount, x + w - 12, y + 11, { align: 'right', color: earned ? PAL.green : PAL.slate });
      }
      y += 36;
    };
    const multiplier = pm.double ? 2 : 1;
    reward('pmDaily', t.daily, PM_DAILY * multiplier, pm.dailyToday, actions.daily);
    reward('pmPlan', t.plan, PM_PLAN * multiplier, pm.planToday, actions.plan);
    step(3, t.entry(pm.entry));
    const count = need ? t.progress(pm.tickets, pm.entry) : t.tickets(pm.tickets);
    text(g, count, x, y, { color: need ? PAL.yellow : PAL.green, scale: 2 });
    y += 23;
    gx.box(x, y, w, 6, PAL.ink);
    gx.box(x + 1, y + 1, Math.round((w - 2) * Math.min(pm.tickets / pm.entry, 1)), 4, need ? PAL.amber : PAL.green);
    para(g, status, x, y + 12, w, { lh: line, color: joined && !need ? PAL.green : PAL.mist });
  } else {
    y += para(g, phaseText, x, y, w, { lh: line });
    if (organizer || pm.phase === 'after') text(g, t.tickets(pm.tickets), x, y + 4, { color: PAL.yellow, scale: 2 });
  }

  const footer = top + height - 46;
  ui.button(gx, active ? 'pmBonuses' : 'pmChannel', x, footer, half, 34, active ? t.bonuses : t.channel, active ? actions.bonuses : actions.channel, 'second', active ? 2 : 1);
  ui.button(gx, 'pmOk', x + half + 8, footer, half, 34, ok, actions.close, 'ghost');
}

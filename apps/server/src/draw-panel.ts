import { randomBytes } from 'node:crypto';
import { PREMIERE, premierePhase } from '@kto/game-core';
import { PRIZES, drandTime, drawSender, drawVersion } from './premiere-draw';
import type { DrawRecord, Entrant } from './premiere-draw';
import { TelegramRefusal, type Shop, type ShopDeps, type ShopReply } from './shop';

type Sender = Exclude<NonNullable<DrawRecord['sender']>, 'manual'>;
type Action = { action: 'freeze'; digest: string } | { action: 'draw' }
  | { action: 'gift'; sender: Sender; slot?: number; expected: string };
type Button = [string, (() => Promise<void>) | string];
type Callback = { id: string; from: { id: number }; data?: string; message?: { message_id: number; chat: { id: number; type?: string } } };
const profileUrl = (tg: number, username?: string) => username ? `https://t.me/${username}?profile` : `tg://user?id=${tg}`;
const profileRefused = (e: unknown) => e instanceof TelegramRefusal &&
  /BUTTON_USER|BUTTON_URL|USER_ID_INVALID|PRIVACY|user not found|PEER_ID_INVALID/i.test(e.message);
const label = { blitz: 'Блиц-клуб', massovka: 'Массовка', manual: 'организатор' };
const msk = (t: number) => new Date(t).toLocaleString('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
}) + ' МСК';
const errors: Record<string, string> = {
  owner_unavailable: 'Не удалось определить организатора. Попробуй позже.',
  owner_in_draw: 'Организатор в зафиксированном списке. Жеребьёвка и выдача остановлены.',
  no_channel: 'Проверь настройки канала.', no_blitz: 'Не удалось получить список из Блица.',
  subscription_unavailable: 'Не все подписки подтверждены. Проверь права бота и повтори проверку.',
  season_on: 'Сбор билетов ещё идёт.', list_changed: 'Список изменился. Проверь участников заново.',
  too_early: 'Раунд ещё не вышел.', no_beacon: 'Нет ответа drand. Повтори жеребьёвку через минуту.',
  low_balance: 'Не хватает звёзд. Списание не началось.', no_balance: 'Баланс недоступен. Списания нет.',
  sender_locked: 'Отправитель уже выбран.', draw_changed: 'Данные изменились. Проверь статус.',
  not_drawn: 'Сначала проведи жеребьёвку.',
  needs_reconciliation: 'Останови выдачу и сверь операции Telegram.',
};

/** Личная панель владельца. В callback_data нет ни id игрока, ни суммы, ни команды. */
export class DrawPanel {
  private buttons = new Map<string, () => Promise<void>>();
  private message = 0;
  private expires = 0;
  private busy = false;

  constructor(private shop: Shop, private api: ShopDeps['api']) {}

  private async send(text: string, rows: Button[][] = [], protect = true) {
    const buttons = new Map<string, () => Promise<void>>();
    const keyboard = rows.map(row => row.map(([text, fn]) => {
      if (typeof fn === 'string') return { text, url: fn };
      const key = 'draw:' + randomBytes(12).toString('hex');
      buttons.set(key, fn);
      return { text, callback_data: key };
    }));
    const msg = await this.api<{ message_id: number }>('sendMessage', {
      chat_id: await this.shop.drawOwner(), text, protect_content: protect, disable_web_page_preview: true,
      ...(rows.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    });
    if (rows.length) {
      this.buttons = buttons;
      this.message = msg.message_id;
      this.expires = Date.now() + 5 * 60_000;
    }
  }

  async open(id: number, view: 'main' | 'participants' = 'main') {
    if (id !== await this.shop.drawOwner()) return;
    if (this.busy) return this.send('Предыдущий шаг ещё выполняется. Дождись отчёта.');
    if (view === 'participants') {
      // Не держим вебхук открытым во время проверки подписок.
      void this.run(() => this.participants());
      return;
    }
    await this.run(() => this.show());
  }

  async click(q: Callback) {
    const chat = q.message?.chat;
    const allowed = chat?.type === 'private' && chat.id === q.from.id && chat.id === await this.shop.drawOwner();
    const fn = allowed && !this.busy && q.message?.message_id === this.message && Date.now() < this.expires
      ? this.buttons.get(q.data ?? '') : undefined;
    const ack = (text: string) => this.api('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => undefined);
    if (!fn) {
      await ack(!allowed ? 'Недоступно' : this.busy ? 'Шаг уже выполняется' : 'Открой свежую панель командой /draw');
      return;
    }
    // Проверка подписок может занять минуты. Вебхук сразу освобождаем.
    void ack('Принято');
    void this.run(fn);
  }

  private async run(fn: () => Promise<void>) {
    this.busy = true;
    this.buttons.clear();
    try {
      await fn();
    } catch {
      await this.send('Не удалось получить результат. Проверь /draw перед повтором.').catch(() => undefined);
    } finally {
      this.busy = false;
    }
  }

  /** Отчёт и при ручном запуске из Actions. Ошибка доставки не меняет результат шага. */
  async report(action: string, result: ShopReply) {
    if (this.busy || !['freeze', 'draw', 'gift'].includes(action)) return;
    await this.run(() => this.show(this.notice(action, result)));
  }

  private notice(action: string, result: ShopReply) {
    if (result.status === 200) return ({ freeze: 'Список зафиксирован.', draw: 'Жеребьёвка завершена.', gift: 'Выдача завершена.' } as Record<string, string>)[action];
    const code = (result.body as { error?: string }).error ?? '';
    return '⚠️ ' + (errors[code] ?? 'Шаг не завершён. Проверь статус.');
  }

  private async execute(action: Action) {
    const result = await this.shop.premiereAdmin(action, Date.now());
    await this.show(this.notice(action.action, result));
  }

  private async preview() {
    await this.send('Проверяю билеты и подписки. Дождись отчёта.');
    const r = await this.shop.premiereAdmin({ action: 'preview' }, Date.now());
    if (r.status !== 200) return this.show(this.notice('preview', r));
    const { count, tickets, digest } = r.body as { count: number; tickets: number; digest: string };
    const rows: Button[][] = [];
    const lines = ['Предпросмотр · список ещё не зафиксирован', 'Твои билеты исключены из подсчёта.', `Участников — ${count} · билетов — ${tickets}`];
    if (count < PRIZES.length) lines.push('⚠️ Участников меньше, чем призов.');
    if (count && premierePhase(Date.now()) === 'after') {
      lines.push('При подтверждении ещё раз проверю подписки. После фиксации изменить список нельзя.');
      rows.push([['🔒 Подтвердить фиксацию', () => this.execute({ action: 'freeze', digest })]]);
    }
    rows.push([['Назад', () => this.show()]]);
    await this.send(lines.join('\n'), rows);
  }

  private async participants() {
    const owner = await this.shop.drawOwner();
    const record = await this.shop.drawRecord();
    if (record) {
      if (record.list.some(e => e.tg === owner)) return this.send(errors.owner_in_draw);
      return this.participantPage(record.list, null, 0);
    }
    await this.send('Проверяю билеты и подписки. Список останется открытым.');
    const checked = await this.shop.checkedEntrants(owner);
    if ('status' in checked) return this.send(this.notice('preview', checked));
    return this.participantPage(checked.list, checked.unsubscribed, 0);
  }

  private async participantPage(list: Entrant[], missing: Entrant[] | null, start: number) {
    const size = 6;
    const lines = [
      missing === null ? '🔒 Зафиксированный список' : '🎟 Предпросмотр · список ещё не зафиксирован',
      `Участников — ${list.length} · билетов — ${list.reduce((sum, e) => sum + e.tickets, 0)}`,
    ];
    if (missing) lines.push(`Набрали 5+ билетов, но без подписки — ${missing.length}`);
    const all = [...(missing ?? []), ...list];
    const page = await Promise.all(all.slice(start, start + size).map(async ({ tg, tickets }, i) => {
      const profile = await this.shop.drawProfile(tg).catch(() => null);
      const n = start + i + 1;
      const status = n <= (missing?.length ?? 0) ? '🔔 Без подписки' : '✅ Участвует';
      const text = `${n}. ${status} · 🎟 ${tickets}\nID ${tg} · ${profile?.name || 'Игрок'}`;
      const url = profileUrl(tg, profile?.username);
      const button: Button = [`${n}. Открыть профиль · ${profile?.username ? '@' + profile.username : tg}`, url];
      return { text, button, byId: !profile?.username };
    }));
    const nav: Button[] = [];
    if (start > 0) nav.push(['← Назад', () => this.participantPage(list, missing, start - size)]);
    if (start + size < all.length) nav.push(['Далее →', () => this.participantPage(list, missing, start + size)]);
    const rows: Button[][] = nav.length ? [nav] : [];
    rows.push([['К розыгрышу', () => this.show()]]);
    const text = [lines.join('\n'), ...page.map(p => p.text)].join('\n\n');
    try {
      await this.send(text, [...page.map(p => [p.button]), ...rows]);
    } catch (e) {
      // Telegram может отклонить всю клавиатуру из-за одной ссылки по ID.
      if (!profileRefused(e) || !page.some(p => p.byId)) throw e;
      for (const p of page.filter(p => p.byId)) {
        try {
          await this.send(p.text, [[p.button]]);
        } catch (err) {
          if (!profileRefused(err)) throw err;
          await this.send(p.text + '\nTelegram не разрешил ссылку на этот профиль.');
        }
      }
      await this.send(text, [...page.filter(p => !p.byId).map(p => [p.button]), ...rows]);
    }
  }

  private async winners(r: DrawRecord): Promise<string[]> {
    return Promise.all((r.winners ?? []).map(async (tg, i) => {
      const name = await this.shop.drawProfile(tg).then(p => p.name).catch(() => '');
      const status = r.gifted?.[tg] ? (r.sender === 'manual' ? '✅ вручён лично' : '✅ выдан') : r.pending?.[tg] ? '⚠️ сверить' : 'ожидает';
      return `${i + 1}. ${name || 'Игрок'} · ID ${tg}\n🎟 ${r.list.find(e => e.tg === tg)?.tickets} · ${PRIZES[i].months} мес. · ${status}`;
    }));
  }

  private async manual(r: DrawRecord, slot?: number) {
    const mark = slot === undefined ? undefined : { slot, tg: r.winners![slot] };
    const result = await this.shop.manualDraw(drawVersion(r), mark);
    if (result.status !== 200) return this.show(this.notice('manual', result));
    await this.show(mark ? `✅ Место ${mark.slot + 1} отмечено как вручённое.` : 'Ручная выдача включена. Боты не отправляют призы.');
  }

  private async manualCard(r: DrawRecord, slot: number) {
    const current = await this.shop.drawRecord();
    if (!current || drawVersion(current) !== drawVersion(r) || current.sender !== 'manual') {
      return this.show(errors.draw_changed);
    }
    const tg = r.winners![slot];
    const profile = await this.shop.drawProfile(tg).catch(() => null);
    const title = `Место ${slot + 1} · Premium на ${PRIZES[slot].months} мес.\n${profile?.name || 'Игрок'} · ID ${tg}`;
    const url = profileUrl(tg, profile?.username);
    const rows: Button[][] = [
      [['✅ Отметить вручённым', () => this.send(
        title + '\n\nПроверил в Telegram, что подписка отправлена этому победителю? Бот только сохранит отметку.', [
          [['Да, я вручил приз', () => this.manual(r, slot)]],
          [['Назад', () => this.manualCard(r, slot)]],
        ])]],
      [['К победителям', () => this.show()]],
    ];
    const help = '\n\nСверь получателя и историю подарков. В профиле нажми «…» → «Отправить подарок» → Telegram Premium. После оплаты вернись сюда. Если кнопки устарели, открой /draw и отметь тот же приз без повторной оплаты.';
    const privacy = '\nЕсли профиль недоступен, свяжись с победителем и проверь его ID до оплаты.';
    try {
      await this.send(title + help + (profile?.username ? '' : privacy), [[['Открыть профиль', url]], ...rows]);
    } catch (e) {
      // Telegram может отклонить всю клавиатуру с tg://user из-за приватности победителя.
      if (!profileRefused(e)) throw e;
      await this.send(title + help + privacy, rows);
    }
  }

  private async choose(r: DrawRecord, sender: Sender, slot?: number) {
    const recipients = r.winners!.map((tg, i) => ({ tg, i })).filter(p => !r.gifted?.[p.tg] && (slot === undefined || p.i === slot));
    const cost = recipients.reduce((n, p) => n + PRIZES[p.i].stars, 0);
    const balance = await this.shop.drawBalance(sender).catch(() => null);
    const lines = [`🎁 Отправитель — ${label[sender]} · ${balance ?? '?'} ⭐`];
    const rows: Button[][] = [];
    if (slot === undefined && recipients.length > 1) {
      for (const { i } of recipients) {
        rows.push([[`Место ${i + 1} · ${PRIZES[i].stars} ⭐`, () => this.choose(r, sender, i)]]);
      }
    }
    lines.push(...recipients.map(({ tg, i }) => `Место ${i + 1} · ID ${tg} · ${PRIZES[i].months} мес.`));
    if (balance === null) lines.push('Баланс недоступен. Проверь подключение бота.');
    else if (balance < cost) lines.push(`Для выдачи выбранных призов не хватает ${cost - balance} ⭐.`);
    else {
      lines.push('Списание необратимо. После первой попытки сменить бота нельзя.');
      const action: Action = { action: 'gift', sender, slot, expected: drawVersion(r) };
      rows.push([[`Подтвердить · ${recipients.length > 1 ? 'всем · ' : ''}${cost} ⭐`, () => this.execute(action)]]);
    }
    rows.push([['Отмена', () => this.show()]]);
    await this.send(lines.join('\n'), rows);
  }

  private async post(r: DrawRecord, done: boolean) {
    const text = done
      ? `🏆 Розыгрыш Блиц-клуба завершён!\n\nПобедителей — ${r.winners!.length}. Все подписки Telegram Premium отправлены. Спасибо за игру! ♟`
      : '♟ Список участников Блиц-клуба зафиксирован!';
    await this.send(`${text}\n\nУчастников — ${r.list.length}\nБилетов — ${r.list.reduce((n, e) => n + e.tickets, 0)}\nРаунд drand №${r.round} · ${msk(drandTime(r.round))}\nSHA-256 списка\n${r.digest}`, [], false);
    await this.show('Черновик выше можно переслать в канал.');
  }

  private async show(notice?: string) {
    const r = await this.shop.drawRecord();
    const lines = ['♟ Блиц-клуб · розыгрыш Premium', notice, ''];
    const rows: Button[][] = [];
    const locked = r && drawSender(r);
    const cost = PRIZES.reduce((n, p, k) => {
      const tg = r?.winners?.[k];
      return n + (r?.winners && (!tg || r.gifted?.[tg] || r.pending?.[tg]) ? 0 : p.stars);
    }, 0);
    if (locked === 'manual') {
      const winners = r!.winners ?? [];
      lines.push(`Ручная выдача · вручено ${winners.filter(tg => r!.gifted?.[tg]).length} из ${winners.length}`);
    } else {
      if (locked) lines.push('Отправитель закреплён · ' + label[locked]);
      if (cost) lines.push(`Через бота · ${cost} ⭐`);
      const senders: Sender[] = locked ? [locked] : ['blitz', 'massovka'];
      lines.push(...await Promise.all(senders.map(async sender => {
        const balance = await this.shop.drawBalance(sender).catch(() => null);
        return label[sender] + (balance === null ? ' · баланс недоступен' :
          ` · ${balance} ⭐` + (balance < cost ? ` · не хватает ${cost - balance} ⭐` : ''));
      })));
      if (!locked && cost) lines.push('Для ручного вручения пополнять ботов не нужно.');
    }
    if (!r) {
      lines.push('', 'Ты организатор и не участвуешь в розыгрыше.', premierePhase(Date.now()) === 'after' ? 'Проверь список перед фиксацией.' :
        `Сбор до ${msk(Date.parse(PREMIERE.draw + 'T00:00:00+03:00'))}. Проверка не фиксирует список.`);
      rows.push([['🎟 Проверить участников', () => this.preview()]]);
    } else {
      lines.push('', `Участников — ${r.list.length} · билетов — ${r.list.reduce((n, e) => n + e.tickets, 0)}`,
        `drand №${r.round} · ${msk(drandTime(r.round))}`, r.digest);
      if (!r.winners) {
        rows.push([['📝 Текст для канала', () => this.post(r, false)]]);
        if (Date.now() >= drandTime(r.round) && r.list.length) {
          rows.push([['🎲 Провести жеребьёвку', () => this.send('Определить победителей? Списания не будет. Результат окончательный.', [
            [['Подтвердить жеребьёвку', () => this.execute({ action: 'draw' })]], [['Отмена', () => this.show()]],
          ])]]);
        } else lines.push('После выхода раунда нажми «Обновить».');
      } else {
        lines.push('', ...await this.winners(r));
        if (Object.keys(r.pending ?? {}).length) lines.push('⚠️ Выдача остановлена. Сверь операции Telegram. Не отправляй вручную.');
        else if (cost) {
          if (locked === 'manual') {
            lines.push('', 'Выбери место. Отмечай приз только после отправки в Telegram.');
            r.winners.forEach((tg, i) => {
              if (!r.gifted?.[tg]) rows.push([[`Место ${i + 1} · ${PRIZES[i].months} мес.`, () => this.manualCard(r, i)]]);
            });
          } else {
            if (!locked) rows.push([['🙋 Подарю сам', () => this.send(
              'Включить ручную выдачу для всех призов?\n\nПодарки оплачиваешь сам в профиле победителя. После подтверждения отправка через обоих ботов будет заблокирована до конца розыгрыша.', [
                [['Включить ручную выдачу', () => this.manual(r)]], [['Отмена', () => this.show()]],
              ])]]);
            for (const sender of ['blitz', 'massovka'] as const) {
              if (!locked || locked === sender) rows.push([[`🎁 Отправитель · ${label[sender]}`, () => this.choose(r, sender)]]);
            }
          }
        } else if (r.winners.length) rows.push([['📝 Итоги для канала', () => this.post(r, true)]]);
      }
    }
    rows.push([['👥 Список участников', () => this.participants()]]);
    rows.push([['🔄 Обновить', () => this.show()]]);
    await this.send(lines.filter(s => s !== undefined).join('\n'), rows);
  }
}

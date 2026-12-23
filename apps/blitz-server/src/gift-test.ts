import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Store } from './store';

/** Один реальный заказ на оба процесса Блица. Не связан с победителями и выдачей Premium. */
const LIMIT = 25;
const TTL = 10 * 60_000;
const TERMS = 'После оплаты бот отправит тебе один обычный подарок. Обменять его на звёзды нельзя. При подтверждённом отказе бот запросит возврат. При сбое нужна сверка. Статус и помощь — /paysupport.';
type Order = {
  user: number; gift: string; price: number; payload: string; expires: number;
  phase: 'invoice' | 'checkout' | 'paid' | 'sending' | 'sent' | 'refunding' | 'refunded' | 'review';
  checkout?: string; charge?: string; after?: number;
};
type Payment = { currency: string; total_amount: number; invoice_payload: string };
export type Checkout = Payment & { id: string; from: { id: number } };
export type Receipt = Payment & { telegram_payment_charge_id: string };
type Gift = {
  id: string; star_count: number; is_premium?: boolean; total_count?: number;
  remaining_count?: number; personal_remaining_count?: number; sticker?: { emoji?: string };
};
type Api = <T>(method: string, args: Record<string, unknown>, timeout?: number) => Promise<T>;

/** Только явный отказ Bot API, не обрыв связи или ошибка прокси. */
export class TelegramRejection extends Error {}

function matches(order: Order, user: number, payment: Payment) {
  return order.user === user && payment.invoice_payload === order.payload && payment.currency === 'XTR' &&
    payment.total_amount === order.price && Number.isSafeInteger(order.price) && order.price > 0 && order.price <= LIMIT;
}

export class GiftTest {
  constructor(private store: Store, private api: Api, private organizer: (id: number) => Promise<boolean>, private now: () => number) {}

  private read(): Order | null {
    const raw = this.store.giftTest();
    return raw === null ? null : JSON.parse(raw);
  }

  private save(before: Order | null, next: Order) {
    return this.store.saveGiftTest(before && JSON.stringify(before), JSON.stringify(next));
  }

  private async tell(user: number, text: string) {
    await this.api('sendMessage', { chat_id: user, text }).catch(() => undefined);
  }

  private async balance() {
    const b = await this.api<{ amount: number; nanostar_amount?: number }>('getMyStarBalance', {}, 4000);
    if (!Number.isSafeInteger(b.amount) || b.nanostar_amount) throw Error('balance');
    return b.amount;
  }

  /** Telegram может обновить баланс чуть позже чека. Повторяем только чтение. */
  private async settledBalance(expected: number) {
    let n = await this.balance().catch(() => undefined);
    for (const ms of [500, 1500]) {
      if (n === expected) break;
      await delay(ms);
      n = await this.balance().catch(() => undefined);
    }
    return n;
  }

  private async gifts() {
    const { gifts } = await this.api<{ gifts: Gift[] }>('getAvailableGifts', {}, 4000);
    return gifts.filter(g => g.id && !g.is_premium && g.total_count == null && g.remaining_count == null &&
      (g.personal_remaining_count ?? 1) > 0 && Number.isSafeInteger(g.star_count) && g.star_count > 0 && g.star_count <= LIMIT)
      .sort((a, b) => a.star_count - b.star_count);
  }

  private async topics() {
    const me = await this.api<{ is_bot: boolean; has_topics_enabled?: boolean }>('getMe', {}, 4000);
    return !me.is_bot || !!me.has_topics_enabled;
  }

  async command(user: number, mode: 'invoice' | 'support' | 'terms') {
    const support = mode === 'support';
    const current = this.read();
    if (support && current?.user === user && current.phase !== 'invoice') return this.status(current);
    try {
      if (!await this.organizer(user)) return;
      if (mode === 'terms') return this.tell(user, 'Разовый заказ до 25 ⭐. ' + TERMS);
      if (current && (current.phase !== 'invoice' || this.now() < current.expires)) {
        if (user === current.user) return this.status(current);
        return;
      }
      if (support) return this.tell(user, 'Активного заказа нет. История платежей — в разделе «Мои звёзды» Telegram.');
      const [topics, balance, gifts, chat] = await Promise.all([
        this.topics(), this.balance(), this.gifts(),
        this.api<{ accepted_gift_types?: { unlimited_gifts: boolean } }>('getChat', { chat_id: user }),
      ]);
      if (topics) return this.tell(user, 'Включены темы в личных чатах бота. Из-за комиссии 15% тест остановлен.');
      if (balance !== 0) return this.tell(user, 'Для проверки новых звёзд нужен нулевой баланс бота. Счёт не создан.');
      if (chat.accepted_gift_types?.unlimited_gifts === false) return this.tell(user, 'Включи приём обычных подарков в Telegram.');
      const gift = gifts[0];
      if (!gift) return this.tell(user, 'Нет доступных обычных подарков до 25 ⭐. Счёт не создан.');
      const order: Order = { user, price: gift.star_count, gift: gift.id, expires: this.now() + TTL,
        payload: 'testgift_' + randomBytes(18).toString('hex'), phase: 'invoice' };
      if (!this.save(current, order)) return;
      await this.api('sendInvoice', {
        chat_id: user, title: 'Подарок от Блиц-клуба',
        description: `${gift.sticker?.emoji ?? '🎁'} Реальное списание ${order.price} ⭐. Счёт действует 10 минут. ${TERMS}`,
        payload: order.payload, currency: 'XTR', provider_token: '', start_parameter: 'testgift',
        reply_markup: { inline_keyboard: [[{ text: `Принимаю условия · Оплатить ${order.price} ⭐`, pay: true }]] },
        protect_content: true, prices: [{ label: 'Подарок себе', amount: order.price }],
      });
    } catch {
      await this.tell(user, 'Не удалось подготовить тест. Проверь /paysupport перед повтором.');
    }
  }

  async checkout(q: Checkout) {
    const o = this.read();
    let ok = false;
    if (o && matches(o, q.from.id, q) && this.now() < o.expires &&
        (o.phase === 'invoice' || (o.phase === 'checkout' && o.checkout === q.id))) {
      try {
        const [owner, topics, balance, gifts] = await Promise.all([
          this.organizer(o.user), this.topics(), this.balance(), this.gifts(),
        ]);
        if (owner && !topics && balance === 0 && this.now() < o.expires &&
            gifts.some(g => g.id === o.gift && g.star_count === o.price)) {
          ok = this.save(o, { ...o, phase: 'checkout', checkout: q.id });
        }
      } catch { /* при недоступности Telegram не разрешаем оплату */ }
    }
    await this.api('answerPreCheckoutQuery', { pre_checkout_query_id: q.id, ok,
      error_message: ok ? undefined : 'Проверка не пройдена. Уточни состояние через /paysupport.' }, 3500);
  }

  async paid(user: number, p: Receipt) {
    const o = this.read();
    if (!o || !matches(o, user, p) || !p.telegram_payment_charge_id) return;
    if (o.phase === 'checkout') {
      const paid: Order = { ...o, phase: 'paid', charge: p.telegram_payment_charge_id };
      if (this.save(o, paid)) await this.deliver(paid);
    } else if (o.phase === 'paid' && o.charge === p.telegram_payment_charge_id) await this.deliver(o);
  }

  private async deliver(o: Order) {
    // Расходуем только что полученную сумму. До первого запроса sendGift возврат безопасен.
    const balance = await this.settledBalance(o.price);
    const gifts = await this.gifts().catch(() => []);
    if (balance !== o.price || !gifts.some(g => g.id === o.gift && g.star_count === o.price)) return this.refund(o);
    const sending: Order = { ...o, phase: 'sending' };
    if (!this.save(o, sending)) return;
    let sent = false;
    try {
      sent = await this.api('sendGift', { user_id: o.user, gift_id: o.gift, pay_for_upgrade: false,
        text: '♟ Подарок от Блиц-клуба' }) === true;
    } catch (e) {
      if (e instanceof TelegramRejection) return this.refund(sending);
    }
    const after = sent ? await this.settledBalance(0) : undefined;
    const done: Order = { ...sending, phase: sent ? 'sent' : 'review', after };
    if (this.save(sending, done)) await this.status(done);
  }

  private async refund(o: Order) {
    const pending: Order = { ...o, phase: 'refunding' };
    if (!this.save(o, pending)) return;
    const refunded = await this.api('refundStarPayment', {
      user_id: o.user, telegram_payment_charge_id: o.charge,
    }).catch(() => false);
    const done: Order = { ...pending, phase: refunded === true ? 'refunded' : 'review' };
    if (this.save(pending, done)) await this.status(done);
  }

  private status(o: Order) {
    const status = {
      invoice: 'Счёт создан. Если он не пришёл, повтори /testgift через 10 минут.',
      checkout: 'Оплата пока не подтверждена. Сверь чек в «Моих звёздах». Повторно не плати.',
      paid: 'Платёж получен. Проверь статус ещё раз через минуту.',
      sending: 'Ожидаю подтверждения подарка. Не повторяй оплату.',
      sent: `✅ Telegram подтвердил обычный подарок. Баланс бота в ⭐ — 0 → ${o.price} → ${o.after ?? 'неизвестно'}. Выдача Premium не проверялась.`,
      refunding: 'Ожидаю подтверждения возврата. Не повторяй оплату.',
      refunded: `Подарок не отправлен. Telegram подтвердил возврат ${o.price} ⭐.`,
      review: 'Нет подтверждения операции. Сверь подарок, чек и баланс бота. Повтор и автоматический возврат остановлены.',
    };
    return this.tell(o.user, status[o.phase]);
  }
}

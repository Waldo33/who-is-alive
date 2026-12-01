'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DICTS, EFFECTS, EMOJI_BASE, MY_MAX, REWARDS, STICKER_LIST, fmt, planShown, shopItem } from '@kto/game-core';
import type { EffectId, Lang, PlanTask, PlanTaskId } from '@kto/game-core';
import { track } from '@/lib/analytics';
import { careerChip, nextRank, planOf, planTaskText, rewardIcon, rewardKey, stepText, waitCount } from '@/lib/plan-view';
import { Ladder } from '@/ui/Career';
import { MatchHaul } from '@/ui/MatchHaul';
import { detectLang } from '@/lib/lang';
import { usePremiereOn } from '@/lib/premiere-on';
import { bootTelegram, linkTelegramOnce, premiereOn, shopCached, shopSignedIn, shopState, tgLink } from '@/lib/telegram';
import type { ShopState } from '@/lib/telegram';
import { TopBar } from '@/ui/TopBarView';
import { ST_FRAMES, ST_FRAME_MS, STICKERS, stickerFrame } from '@/game/skins/stickers';
import { withFx } from '@/game/skins/shine';
import { starsIcon } from '@/game/skins/wardrobe';
import WardrobeClient from '../wardrobe/WardrobeClient';
import PremiereClient from '../premiere/PremiereClient';

export type PlanTab = 'tasks' | 'wardrobe' | 'fx' | 'premiere';
const TABS: readonly PlanTab[] = ['tasks', 'wardrobe', 'fx', 'premiere'];
/** Высота строки задания и зазор (как в CSS `.plan-list`): по ним считаем, сколько строк влезает без прокрутки. */
const ROW_H = 64;
const ROW_GAP = 8;

const png = (c: HTMLCanvasElement) => c.toDataURL();
const key = rewardKey;

/**
 * «Съёмочный план» (/plan): одно место для всех наград (решение владельца 28.11.2026). Вкладки: «Задания» —
 * действие в матче и всё, что оно открывает (стикеры, эмодзи, значки); «Гардероб» — скины; «Эффекты» — эффекты
 * стикеров; в сезон — «Премьера». Экран без прокрутки: задания листаются страницами.
 */
export default function PlanClient({ initial = 'tasks' }: { initial?: PlanTab }) {
  const router = useRouter();
  const prOn = usePremiereOn();
  const [lang, setLang] = useState<Lang>('ru');
  const t = DICTS[lang].plan;
  const [tab, setTab] = useState<PlanTab>(initial);
  const [st, setSt] = useState<ShopState | null>(null);
  const [signed, setSigned] = useState(true);
  const [known, setKnown] = useState(false);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [fxPics, setFxPics] = useState<Record<string, string[]>>({});
  // кадр анимации эффектов (по 100 мс, как в паке Telegram)
  const [fxT, setFxT] = useState(0);
  const [star, setStar] = useState('');
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(5);
  // задание, на которое пришли из стикерпака (?task=): его страница и подсветка
  const [focus, setFocus] = useState<PlanTaskId | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const l = detectLang();
    setLang(l);
    document.documentElement.lang = l;
    document.title = `${DICTS[l].plan.title} · ${DICTS[l].meta.title}`;
    const q = new URLSearchParams(location.search).get('tab');
    const task = new URLSearchParams(location.search).get('task');
    if (task && /^[a-zA-Z]{1,16}$/.test(task)) setFocus(task as PlanTaskId);
    const want = task ? 'tasks' : TABS.includes(q as PlanTab) ? (q as PlanTab) : initial;
    // вне сезона вкладки премьеры нет — старые ссылки /premiere открывают задания
    setTab(want === 'premiere' && !premiereOn() ? 'tasks' : want);
    const on = shopSignedIn();
    setSigned(on);
    track('plan_view', { signed: on, tab: q ?? initial });
    void (async () => {
      try {
        await Promise.race([document.fonts.load('8px "Press Start 2P"', 'План ABC'), new Promise((r) => setTimeout(r, 2500))]);
      } catch {
        /* системный моноширинный */
      }
      setStar(png(starsIcon()));
      if (on) {
        await bootTelegram();
        const c = shopCached();
        if (c) setSt(c);
        setKnown(true);
        void linkTelegramOnce();
        const s = await shopState();
        if (s) setSt(s);
      }
      setKnown(true);
    })();
  }, [initial]);

  // вкладка — в адресе: «Назад» из стикерпака и обновление страницы возвращают туда же
  const pick = (k: PlanTab) => {
    setTab(k);
    track('plan_tab', { tab: k });
    const u = new URL(location.href);
    u.searchParams.set('tab', k);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  };

  const tasks = useMemo(() => planOf(st), [st]);
  // награды за матчи ждут «Забрать» (не забрал после матча): кнопка над списком открывает «Снято за матч»
  const waitN = waitCount(st);
  const [haul, setHaul] = useState(false);

  // сколько строк влезает: поле списка берёт всё место между вкладками и листалкой
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || tab !== 'tasks') return;
    const fit = () => setPerPage(Math.max(3, Math.floor((el.clientHeight + ROW_GAP) / (ROW_H + ROW_GAP))));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tab]);
  // пришли к заданию — держим его страницу (строк на странице может стать больше после замера), пока игрок не листнёт сам
  const jumped = useRef(false);
  useEffect(() => {
    if (!focus || jumped.current || !known) return;
    const i = tasks.findIndex((x) => x.id === focus);
    if (i >= 0) setPage(Math.floor(i / perPage));
  }, [focus, known, tasks, perPage]);
  const pages = Math.max(1, Math.ceil(tasks.length / perPage));
  const cur = Math.min(page, pages - 1);
  const shown = tasks.slice(cur * perPage, cur * perPage + perPage);

  // картинки наград — только для видимой страницы (рисовать весь каталог на телефоне долго)
  useEffect(() => {
    if (!known || tab !== 'tasks') return;
    const need = shown.flatMap((x) => planShown(x)).filter((r) => r.kind !== 'slot' && !(key(r) in icons));
    if (!need.length) return;
    const add: Record<string, string> = {};
    for (const r of need) {
      const src = rewardIcon(r, lang);
      if (src) add[key(r)] = src;
    }
    setIcons((m) => ({ ...m, ...add }));
  }, [known, tab, cur, perPage, tasks, lang]);

  // витрина эффектов: «Привет!» с эффектом, в движении — как стикер в Telegram. Сначала по кадру на каждый
  // (экран сразу полный), остальные кадры дорисовываются по эффекту за раз, не подвешивая телефон
  const fxDrawn = useRef(false);
  useEffect(() => {
    if (tab !== 'fx' || fxDrawn.current) return;
    fxDrawn.current = true;
    const hi = STICKERS.find((x) => x.id === 'hi')!;
    setFxPics(Object.fromEntries(EFFECTS.map((fx) => [fx, [png(stickerFrame(withFx(hi, fx), 0, lang))]])));
    let i = 0;
    const id = window.setInterval(() => {
      const fx = EFFECTS[i++];
      if (!fx) return clearInterval(id);
      const def = withFx(hi, fx);
      const frames = Array.from({ length: ST_FRAMES }, (_, f) => png(stickerFrame(def, f, lang)));
      setFxPics((m) => ({ ...m, [fx]: frames }));
    }, 60);
  }, [tab, lang]);
  useEffect(() => {
    if (tab !== 'fx') return;
    const id = window.setInterval(() => setFxT((n) => n + 1), ST_FRAME_MS);
    return () => clearInterval(id);
  }, [tab]);

  // счёт — как в сетке стикерпака: все стикеры игры (и наборов, которых ещё нет) плюс места под свои,
  // открытые — те, что там без замка («Премьера!» — только в сезон или если получен)
  const openSet = new Set(st?.open ?? []);
  const stickerList = STICKER_LIST.filter((s) => s.id !== 'premiere' || openSet.has(s.id) || prOn);
  const stickerTotal = stickerList.length + MY_MAX;
  const stickerHave = stickerList.filter((s) => openSet.has(s.id)).length + (st?.my?.length ?? 0);
  const emojiHave = st?.emoji?.claimed ? EMOJI_BASE.length + st.emoji.open.length : 0;
  const badges = st?.badges ?? [];
  const tabs = TABS.filter((k) => k !== 'premiere' || prOn);
  // премьера в декабре — первой вкладкой
  if (prOn) tabs.sort((a, b) => Number(b === 'premiere') - Number(a === 'premiere'));

  const taskText = (x: PlanTask) => planTaskText(DICTS[lang], lang, x);
  const career = st?.career ?? null;
  const rankNext = nextRank(st);
  const open = (x: PlanTask) => {
    track('plan_task', { task: x.id });
    if (x.id === 'free' || x.id === 'slot') return router.push('/stickers');
    if (x.rewards.every((r) => r.kind === 'badge')) return router.push('/badges');
  };

  return (
    <main className={`daily plan${tab === 'wardrobe' ? ' wardrobe' : tab === 'premiere' ? ' premiere' : ''}`}>
      <TopBar lang={lang} onBack={() => router.push('/')} />
      {/* на вкладке гардероба заголовок уступает место витрине скина */}
      {tab !== 'wardrobe' && <h1 className="daily-title">{t.title}</h1>}
      <div className={tabs.length > 3 ? 'plan-tabs four' : 'plan-tabs'} role="tablist">
        {tabs.map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`${tab === k ? 'on' : ''}${k === 'premiere' ? ' season' : ''}`} onClick={() => pick(k)}>
            {t.tabs[k]}
          </button>
        ))}
      </div>
      {tab === 'tasks' && (
        <>
          <div className="plan-counters">
            <Link href="/stickers" onClick={() => track('plan_counter', { what: 'stickers' })}>
              <b>
                {stickerHave}/{stickerTotal}
              </b>
              <span>{t.counters.stickers}</span>
            </Link>
            <Link href="/emoji" onClick={() => track('plan_counter', { what: 'emoji' })}>
              <b>
                {emojiHave}/{EMOJI_BASE.length + REWARDS.length}
              </b>
              <span>{t.counters.emoji}</span>
            </Link>
            <Link href="/badges" onClick={() => track('plan_counter', { what: 'badges' })}>
              <b>
                {badges.filter((b) => b.have).length}/{badges.length || '–'}
              </b>
              <span>{t.counters.badges}</span>
            </Link>
          </div>
          {/* «Карьера»: звание сейчас и к какому ведёт ближайшая ступень */}
          {career && (
            <div className="career-strip">
              <b>{t.career.title}</b>
              {career.rank ? <span className={`rank-pill r-${career.rank}`}>{t.career.ranks[career.rank]}</span> : <span className="career-none">{t.career.none}</span>}
              {career.rank && rankNext && <span className="career-next">{fmt(t.career.next, { rank: t.career.ranks[rankNext as keyof typeof t.career.ranks] })}</span>}
            </div>
          )}
          {waitN > 0 ? (
            <button className="btn plan-take pulse" onClick={() => (track('plan_take_open', { n: waitN }), setHaul(true))}>
              {fmt(t.haul.take, { n: waitN })}
            </button>
          ) : st?.earnNext ? (
            <p className="plan-note hot">{st.later?.length ? t.limitLater : t.limit}</p>
          ) : !signed ? (
            <p className="plan-note">{t.noTg}</p>
          ) : null}
          <div className="plan-list" ref={listRef} style={{ visibility: known ? 'visible' : 'hidden' }}>
            {shown.map((x) => (
              <button key={x.id} className={['plan-row', x.done ? 'done' : '', x.id === focus ? 'hot' : ''].join(' ').trim()} onClick={() => open(x)}>
                <span className="plan-text">
                  {taskText(x)}
                  {x.step ? (
                    <>
                      <small>{stepText(DICTS[lang], x)}</small>
                      <Ladder n={x.step.n} of={x.step.of} part={(x.n ?? 0) / (x.of ?? 1)} />
                    </>
                  ) : x.id === 'slot' ? <small>{t.slotSub}</small> : x.done ? <small>✓ {t.have}</small> : x.later ? <small>✓ {t.later}</small> : x.n !== null && x.of !== null ? <small>{fmt(t.page, { n: x.n, of: x.of })}</small> : null}
                </span>
                <span className="plan-rew">
                  {planShown(x).map((r) =>
                    r.kind === 'slot' ? (
                      <i key="slot" className="plan-slot">
                        +1
                      </i>
                    ) : r.kind === 'career' ? (
                      <i key={key(r)} className={`plan-chip ${r.r.kind}`}>
                        {careerChip(DICTS[lang], r)}
                      </i>
                    ) : (
                      icons[key(r)] && <img key={key(r)} src={icons[key(r)]} alt="" className={`${r.kind}${r.have ? '' : ' locked'}`} />
                    ),
                  )}
                </span>
              </button>
            ))}
            {!tasks.some((x) => !x.done) && <p className="plan-note">{t.allDone}</p>}
          </div>
          {pages > 1 && (
            <div className="plan-pager">
              <button aria-label={t.prev} disabled={cur === 0} onClick={() => ((jumped.current = true), setPage(cur - 1))}>
                ‹
              </button>
              <span>{fmt(t.page, { n: cur + 1, of: pages })}</span>
              <button aria-label={t.more} disabled={cur >= pages - 1} onClick={() => ((jumped.current = true), setPage(cur + 1))}>
                ›
              </button>
            </div>
          )}
          {!signed && tgLink('plan') && (
            <button className="btn small tg" onClick={() => (location.href = tgLink('plan')!)}>
              {t.openTg}
            </button>
          )}
        </>
      )}
      {tab === 'wardrobe' && <WardrobeClient embedded />}
      {tab === 'fx' && (
        <>
          <div className="plan-fx">
            {/* награды премьеры (снегопад, гирлянда) не продаются — в витрине, только если уже получены */}
            {EFFECTS.filter((fx) => !shopItem(fx)?.earn || !!st?.effects?.includes(fx)).map((fx: EffectId) => {
              const mine = !!st?.effects?.includes(fx);
              return (
                <button key={fx} className={mine ? 'mine' : ''} onClick={() => (track('plan_fx', { fx }), router.push(`/stickers?fx=${fx}`))}>
                  {fxPics[fx]?.length ? <img src={fxPics[fx][fxT % fxPics[fx].length]} alt="" /> : null}
                  <span>{DICTS[lang].shop.items[fx].title}</span>
                  <em>
                    {mine ? (
                      t.fxOwned
                    ) : (
                      <>
                        {shopItem(fx)?.stars}
                        {star && <img className="plan-star" src={star} alt="" />}
                      </>
                    )}
                  </em>
                </button>
              );
            })}
          </div>
          <p className="plan-note">{t.fxHint}</p>
        </>
      )}
      {tab === 'premiere' && prOn && <PremiereClient embedded />}
      {haul && (
        <MatchHaul
          t={DICTS[lang]}
          lang={lang}
          before={null}
          onDone={() => {
            setHaul(false);
            void shopState().then((x) => x && setSt(x));
          }}
        />
      )}
    </main>
  );
}

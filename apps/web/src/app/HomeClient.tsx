'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { DICTS, dailyNumber, fmt, localDateKey } from '@kto/game-core';
import type { Lang } from '@kto/game-core';
import { getAudio } from '@/game/audio';
import { markTutorialDone, tutorialDone } from '@/game/tutorial';
import { detectLang } from '@/lib/lang';
import { TopBar } from '@/ui/TopBarView';
import type { TopBar as Bar } from '@/ui/topbar';
import { playerName } from '@/lib/name';
import { track } from '@/lib/analytics';
import { featureOn } from '@/lib/features';
import { bootTelegram, inTelegram, linkTelegramOnce, openTelegram, premiereCached, premiereOn, premiereRef, premiereState, shopCached, shopClaim, shopSignedIn, shopState, telegramStartTarget, tgLink } from '@/lib/telegram';
import { TG_APP } from '@/lib/env';
import { Garland, Snow, useNewYear } from '@/ui/Festive';
import { shareContent, withLang } from '@/lib/share';
import { AuthError } from '@/lib/game-server';
import { DEFAULT_SETTINGS, createRoom } from '@/net/room';
import { fetchShift } from '@/lib/shift';
import type { ShiftInfo } from '@/lib/shift';
import { shiftHomeLine } from '@/ui/ShiftStrip';

const CROWD = Array.from({ length: 11 }, (_, i) => i);
const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;

export default function HomeClient() {
  const router = useRouter();
  const [lang, setLang] = useState<Lang>('ru');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState('');
  const [toast, setToast] = useState('');
  const [newbie, setNewbie] = useState(false);
  // на сайте (не внутри Telegram) — кнопка «Играть в Telegram»: там приглашения и клипы удобнее
  const [web, setWeb] = useState(false);
  // кастинг дня: номер и пройден ли сегодня (localStorage — как на /daily)
  const [daily, setDaily] = useState({ on: false, n: 0, done: false });
  // бесплатный стикерпак с актёром — плашкой после первого матча, пока не забран (за тем же флагом)
  const [stickers, setStickers] = useState<'off' | 'offer' | 'busy' | 'sub' | 'match'>('off');
  // «Новогодняя премьера»: счётчик контрамарок в углу (null — не сезон); запрос заодно привязывает друга по ссылке
  const [tickets, setTickets] = useState<number | null>(null);
  // награды за матч ждут «Забрать»: число на плитке «Съёмочного плана» (из последнего ответа гардероба)
  const [waitN, setWaitN] = useState(0);
  useEffect(() => {
    const count = (w: { stickers: string[]; rewards: string[]; career?: string[] } | undefined) => setWaitN((w?.stickers.length ?? 0) + (w?.rewards.length ?? 0) + (w?.career?.length ?? 0));
    count(shopCached()?.waiting);
    // после матча (ушёл, не дождавшись «Ещё раз») кэш ещё старый — спросить сервер
    if (shopSignedIn()) void shopState().then((st) => st && count(st.waiting));
  }, []);
  useEffect(() => {
    if (!premiereOn()) return;
    setTickets(premiereCached()?.tickets ?? 0);
    if (shopSignedIn()) void premiereState().then((v) => v && setTickets(v.tickets));
  }, []);
  useEffect(() => {
    const n = dailyNumber(localDateKey(new Date()));
    let done = false;
    try {
      done = !!JSON.parse(localStorage.getItem('kto:daily') ?? '{}')?.days?.[String(n)];
    } catch {
      /* нет записей */
    }
    setDaily({ on: featureOn('casting'), n, done });
    try {
      const p = localStorage.getItem('kto:played') === '1';
      if (p && !localStorage.getItem('kto:stickers')) setStickers('offer');
    } catch {
      /* приватный режим */
    }
  }, []);
  // «Смена» и «План на день»: серия и план — строкой под слоганом (учёт — на игровом сервере, lib/shift.ts)
  const [shift, setShift] = useState<ShiftInfo | null>(null);
  // уже играл, но в другом браузере: у Safari, PWA, Telegram и второго телефона своё хранилище, и по нему
  // человек каждый раз выглядел новичком. Поэтому сначала связать игрока с аккаунтом Telegram (в Mini App или
  // после входа на сайте): у аккаунта уже есть свой игрок — телефон переходит на него (серия, план, награды),
  // и сервер знает, что человек уже играл (`played` в /v1/shift)
  const veteran = useRef<Promise<boolean>>(Promise.resolve(false));
  // «Играть» уже создаёт комнату: переходить на другого игрока поздно (комнату создал этот)
  const committed = useRef(false);
  useEffect(() => {
    let local = false;
    try {
      local = localStorage.getItem('kto:played') === '1';
    } catch {
      /* приватный режим */
    }
    veteran.current = (shopSignedIn() ? linkTelegramOnce(() => !committed.current).then((moved) => moved && track('player_merged')) : Promise.resolve())
      .then(fetchShift)
      .then((s) => {
        setShift(s);
        if (s?.risk) track('shift_risk_seen', { streak: s.streak });
        if (!s?.played || local) return !!s?.played;
        try {
          localStorage.setItem('kto:played', '1');
        } catch {
          /* приватный режим */
        }
        markTutorialDone();
        setNewbie(false);
        track('veteran_seen', { app: inTelegram() ? 'telegram' : 'web' });
        return true;
      })
      .catch(() => false);
  }, []);
  const bar = useRef<Bar | null>(null);
  const ny = useNewYear();
  const creating = useRef(false);
  // для автосоздания комнаты из эффекта (?create): самая свежая версия create
  const createRef = useRef<(invite?: string) => Promise<void>>(async () => {});
  useEffect(() => {
    const l = detectLang();
    setLang(l);
    document.documentElement.lang = l;
    document.title = DICTS[l].meta.title;
    // открыли из Telegram по ссылке-приглашению (?startapp=r_КОД / daily) — сразу туда, без обучения
    premiereRef(); // кто позвал (хвост _f<id> ссылки) — запомнить до перехода в комнату
    const tgTarget = telegramStartTarget();
    if (tgTarget) {
      location.replace(tgTarget);
      return;
    }
    // музыка меню: заиграет после первого касания экрана (раньше браузер звук не пустит)
    // первый запуск — без обязательного обучения: «Играть» сразу в матч (подсказки — в первом матче),
    // «Пробный дубль» — по желанию ссылкой под кнопками (обучение пропускали 7 из 9, 20–22.11)
    const first = !tutorialDone();
    setNewbie(first);
    setWeb(!inTelegram());
    track('page_view', first ? { page: 'home', first: true } : { page: 'home' });
    getAudio().setMusic('menu');
    // «С друзьями» в конце матча с ИИ: сразу создать комнату и позвать
    const q = new URLSearchParams(location.search);
    // адрес чистим, но хвост #tgWebAppData… оставляем: SDK Telegram читает его при загрузке (грузится позже),
    // без него нет initData — приложение не разворачивается на весь экран и не знает игрока
    const clean = '/' + location.hash;
    if (q.has('create')) {
      history.replaceState(null, '', clean);
      track('invite_create', { from: 'sandbox' });
      void createRef.current();
    } else if (q.get('invite')) {
      // карточка бота «Собрать комнату»: первый нажавший создаёт лобби, остальные — в него же
      const invite = q.get('invite')!;
      history.replaceState(null, '', clean);
      track('invite_create', { from: 'tg_card' });
      void createRef.current(invite);
    }
  }, []);
  const t = DICTS[lang];
  const shiftLine = shift && (shift.streak > 0 || shift.playedToday) ? shiftHomeLine(t, lang, shift) : '';

  const create = async (invite?: string) => {
    if (creating.current) return;
    creating.current = true;
    setBusy(true);
    setError('');
    try {
      // новичок: на этом телефоне ни доигранного матча, ни «Пробного дубля», и «Играть» ещё ни разу не
      // запускало дубль сразу. Только тогда первый матч мягкий (GameConfig.newbie) и без лобби. Раньше хватало
      // «нет доигранного матча» — и кто бросал матчи или играл в PWA/Telegram с отдельным хранилищем, тот при
      // каждом «Играть» попадал в матч с ботами, а лобби для друзей не видел (жалоба владельца 03.12.2026)
      let fresh = false;
      try {
        fresh = localStorage.getItem('kto:played') !== '1' && localStorage.getItem('kto:quick') !== '1' && !tutorialDone();
      } catch {
        /* приватный режим */
      }
      // и сервер не помнит его матчей под тем же Telegram (ответ ждём недолго: нет сети — значит новичок);
      // ждём и не новичка: связь может сменить игрока, комнату должен создать уже он
      const vet = await Promise.race([veteran.current, new Promise<boolean>((r) => setTimeout(() => r(false), 2500))]);
      committed.current = true;
      if (fresh) fresh = !vet;
      const c = await createRoom(playerName(t), fresh ? { ...DEFAULT_SETTINGS, newbie: true } : undefined, lang, invite);
      track('room_create', { code: c, ...(fresh ? { first: true } : {}) });
      // новичок: из лобби сразу в дубль (RoomClient › quickGo) — один тап от главной до «Мотор!»
      if (fresh && !invite) {
        try {
          sessionStorage.setItem('kto:go', c);
          // сразу в дубль — только один раз: дальше «Играть» ведёт в лобби, куда можно позвать друзей
          localStorage.setItem('kto:quick', '1');
        } catch {
          /* приватный режим — обычное лобби */
        }
      }
      // в Telegram — дождаться SDK до перехода: он сохранит параметры запуска (полный экран, профиль)
      if (inTelegram()) await bootTelegram();
      router.push(`/r/${c}`);
    } catch (e) {
      const key = e instanceof AuthError ? 'auth' : ((e as Error).message as keyof typeof t.lobby.errors);
      track('room_create_fail', { error: String(key) });
      creating.current = false;
      committed.current = false;
      setError(t.lobby.errors[key] ?? t.lobby.errors.unknown);
      setBusy(false);
    }
  };

  createRef.current = create;

  /** Ссылка на игру — из PWA адресной строки нет, поэтому своя кнопка. Вызывать прямо из нажатия. */
  const shareGame = async () => {
    const r = await shareContent({ text: t.lobby.shareGameText, url: withLang(`${location.origin}/`, 'share') });
    track('share', { what: 'game', result: r });
    if (r === 'copied' || r === 'failed') {
      setToast(r === 'copied' ? t.lobby.copied : location.origin);
      setTimeout(() => setToast(''), 2000);
    }
  };

  const clean = code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  return (
    <main className={ny ? 'home ny' : 'home'}>
      {ny && <Snow />}
      <TopBar
        lang={lang}
        barRef={bar}
        onShare={() => void shareGame()}
        // на сайте — значок Telegram в углу (вместо большой кнопки «Играть в Telegram»)
        onTelegram={
          web
            ? () => {
                track('tg_tap', { what: 'home', from: 'corner' });
                location.href = tgLink('home') ?? 'https://t.me/be_nobody_bot';
              }
            : undefined
        }
        onLang={(l) => {
          setLang(l);
          document.documentElement.lang = l;
          document.title = DICTS[l].meta.title;
        }}
      />
      {ny && <Garland />}
      {tickets !== null && (
        <Link className="pr-chip" href="/plan?tab=premiere" onClick={() => track('premiere_tap', { from: 'home' })} aria-label={t.premiere.title}>
          <i className="pr-ticket" aria-hidden />
          <b>{tickets}</b>
          <span>{t.premiere.chip}</span>
        </Link>
      )}
      <div className="crowd" aria-hidden>
        {CROWD.map((i) => (
          <i key={i} className={i === 7 ? 'me' : undefined} style={{ animationDelay: `${(i * 137) % 900}ms` }} />
        ))}
      </div>
      <h1>{t.meta.title}</h1>
      <p className="tag">{t.meta.tagline}</p>
      {/* первый заход: суть игры одной строкой — кто прячется и что делать (казуальность, 02.12.2026) */}
      {newbie && <p className="pitch">{t.start.pitch}</p>}
      {/* у новичка на её месте — суть игры (иначе на iPhone SE не влезает без прокрутки); идёт смена — она */}
      {shiftLine ? (
        <p className={`shift-line${shift?.risk ? ' risk' : ''}`}>{shiftLine}</p>
      ) : (
        ny && !newbie && <p className="ny-line">{t.start.newYear}</p>
      )}
      {/* один вход: «Играть» — лобби на сервере (друзья по ссылке, пустые места — ИИ-актёры; матч засчитывается
          для стикерпака). Матч с ботами без сети — только в дев-режиме (/sandbox?dev) */}
      <div className="home-actions">
        <button
          className="btn"
          onClick={() => {
            track('quick_play_tap');
            void create();
          }}
          disabled={busy}
        >
          {busy ? t.lobby.connecting : t.start.quickPlay}
        </button>
{daily.on && (
        <Link className="daily-tile" href="/daily" onClick={() => track('daily_tap', { from: 'home' })}>
            <span className="daily-tile-title">
              {t.daily.title}
              {daily.n > 0 && ` ${fmt(t.daily.numShort, { n: daily.n })}`}
            </span>
            <span className="daily-tile-sub">{daily.done ? t.start.dailyDone : t.daily.task}</span>
          </Link>
        )}
        {/* одна плитка за раз: пока не забран бесплатный стикерпак — он, потом «Съёмочный план» — задания, награды,
            гардероб и эффекты в одном месте (решение владельца 28.11.2026; иначе не влезает в iPhone SE) */}
        {stickers === 'off' && (
          <Link className={`daily-tile${waitN ? ' hot' : ''}`} href="/plan" onClick={() => track('plan_tap', { from: 'home', waiting: waitN })}>
            <span className="daily-tile-title">{t.plan.title}</span>
            <span className={`daily-tile-sub${waitN ? ' hot' : ''}`}>{waitN ? t.plan.haul.waiting : t.plan.tile}</span>
            {waitN > 0 && <i className="tile-dot">{waitN}</i>}
          </Link>
        )}
        {stickers !== 'off' && (
          <a
            className="daily-tile"
            href={`https://t.me/${(TG_APP || 'be_nobody_bot/play').split('/')[0]}?start=stickers`}
            onClick={(e) => {
              track('stickers_tap', { from: 'home' });
              const done = () => {
                try {
                  localStorage.setItem('kto:stickers', '1');
                } catch {
                  /* приватный режим */
                }
              };
              e.preventDefault();
              // вне Telegram — страница стикерпака: там «Открыть в Telegram» или «Войти через Telegram»; внутри — пак сразу
              if (!inTelegram()) {
                done();
                return router.push('/stickers?src=home');
              }
              if (stickers === 'busy') return;
              setStickers('busy');
              void shopClaim().then((s) => {
                if (s?.pack) {
                  done();
                  setStickers('off');
                  openTelegram(s.pack);
                } else if (s?.error === 'need_sub' && s.channel) {
                  // матч сыгран, подписки нет: открыть канал, следующее нажатие проверит снова
                  setStickers('sub');
                  openTelegram(s.channel);
                } else setStickers(s?.error === 'need_match' ? 'match' : 'offer');
              });
            }}
          >
            <span className="daily-tile-title">{t.shop.freeTitle}</span>
            <span className="daily-tile-sub">{stickers === 'busy' ? t.shop.sending : stickers === 'sub' ? t.shop.needSub : stickers === 'match' ? t.shop.needMatch : t.shop.freeText}</span>
          </a>
        )}
      </div>
      {/* после пробного дубля — обратно на главную, к «Играть» (не в матч с ботами: решение владельца 29.11.2026) */}
      {newbie && (
        <Link className="link" href="/learn" onClick={() => track('learn_tap', { from: 'home' })}>
          {t.start.learnFirst}
        </Link>
      )}
      {showCode ? (
        <form
          className="code-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (CODE_RE.test(clean)) router.push(`/r/${clean}`);
          }}
        >
          <input
            className="code-input"
            value={clean}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t.lobby.codePlaceholder}
            autoCapitalize="characters"
            autoComplete="off"
            autoFocus
            inputMode="text"
            aria-label={t.lobby.codeLabel}
          />
          <button className="btn small" disabled={!CODE_RE.test(clean)}>
            {t.lobby.join}
          </button>
        </form>
      ) : (
        <button className="link" onClick={() => setShowCode(true)}>
          {t.lobby.haveCode}
        </button>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}

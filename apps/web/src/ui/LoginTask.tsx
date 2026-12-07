'use client';

import { useEffect, useState } from 'react';
import type { Dict } from '@kto/game-core';
import { track } from '@/lib/analytics';
import { linkTelegramOnce } from '@/lib/telegram';
import { prepareWebLogin, startWebLogin } from '@/lib/tg-login';

/**
 * Сайт без входа через Telegram: после матча (раз в день, Room › afterTriumph) вместо «Снято за матч» — задание
 * «Войди через Telegram». Награды за матчи на сайте ждут входа (tg_pending_earn), после входа этот браузер —
 * тот же человек, что в Telegram (один игрок на все телефоны). «Позже» — до завтра.
 */
export function LoginTask({ t, onDone }: { t: Dict; onDone: () => void }) {
  const l = t.plan.loginTask;
  const [ready, setReady] = useState(false);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'wait' | 'done'>('idle');
  useEffect(() => {
    track('login_task_view');
    // код входа — заранее: Telegram надо открыть прямо в нажатии, иначе Safari не отдаст ссылку приложению
    void prepareWebLogin().then(setReady);
  }, []);
  const go = async () => {
    if (!ready || state !== 'idle') return;
    track('tg_login_tap', { from: 'login_task' });
    setState('wait');
    setNote(l.wait);
    const who = await startWebLogin();
    track('tg_login', { ok: !!who, from: 'login_task' });
    if (!who) {
      setState('idle');
      setNote(l.fail);
      setReady(false);
      void prepareWebLogin().then(setReady);
      return;
    }
    // связать этот браузер с аккаунтом: матчи, сыгранные здесь, засчитаются (в комнате игрок не меняется)
    await linkTelegramOnce();
    setState('done');
    setNote(l.done);
  };
  return (
    <div className="haul" role="dialog" aria-label={l.title}>
      <h1 className="haul-title">{l.title}</h1>
      <p className="plan-note">{l.sub}</p>
      <div className="haul-list">
        {l.perks.map((p) => (
          <div key={p} className={`plan-row haul-row${state === 'done' ? ' lit' : ''}`}>
            <span className="plan-text">
              {p}
              {state === 'done' && <small>✓</small>}
            </span>
          </div>
        ))}
      </div>
      <div className="haul-fill" />
      <div className="haul-dock">
        {note && <p className={`plan-note${state === 'idle' ? ' hot' : ''}`}>{note}</p>}
        {state !== 'done' && (
          <button className="btn tg" disabled={!ready || state === 'wait'} onClick={() => void go()}>
            {l.go}
          </button>
        )}
        <button
          className={`btn${state === 'done' ? '' : ' alt'}`}
          onClick={() => {
            if (state !== 'done') track('login_task_later');
            onDone();
          }}
        >
          {state === 'done' ? t.plan.haul.done : l.later}
        </button>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react'
import { formatCode } from '../lib/advent'
import { api, ApiError, errorText, isDemo } from '../lib/api'
import type { CashierShift, RedeemCheck } from '../lib/types'
import { Cta, Emoji, Tap } from '../ui'

const SESSION = `elaz-ed-cashier-v2:${isDemo ? 'demo' : 'live'}`
const FIELD = 'mt-1.5 h-12 w-full rounded-[16px] border border-line bg-card px-4 text-[16px] text-ink'

function savedShift(): CashierShift | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION) ?? 'null')
    if (typeof value?.token === 'string' && typeof value.name === 'string') return value
  } catch {
    /* Private mode or an expired local entry. */
  }
  return null
}

/** The point key and PIN open a shift. Only the shift token stays in the tab. */
export function RedeemScreen() {
  const [shift, setShift] = useState(savedShift)
  const [key, setKey] = useState(isDemo ? 'demo' : '')
  const [pin, setPin] = useState('')
  const [code, setCode] = useState('')
  const [check, setCheck] = useState<RedeemCheck | null>(null)
  const [done, setDone] = useState<{ title: string; emoji: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  useEffect(() => {
    try {
      sessionStorage.removeItem('elaz-ed-cashier')
    } catch {
      /* Session storage can be unavailable. */
    }
  }, [])

  const remember = (value: CashierShift | null) => {
    setShift(value)
    try {
      if (value) sessionStorage.setItem(SESSION, JSON.stringify(value))
      else sessionStorage.removeItem(SESSION)
    } catch {
      /* Private mode still keeps the active shift in memory. */
    }
  }

  const run = async (fn: () => Promise<void>) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      if (e instanceof ApiError && e.code === 'cashier_session_expired') {
        remember(null)
        setCheck(null)
      }
      setError(errorText(e))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const login = () => run(async () => {
    remember(await api.redeemLogin(key.trim(), pin))
    setKey(isDemo ? 'demo' : '')
    setPin('')
  })

  const verify = () => shift && run(async () => setCheck(await api.redeemCheck(shift.token, code)))

  const redeem = () => shift && run(async () => {
    setCheck(null)
    setDone(await api.redeem(shift.token, code))
  })

  const next = () => {
    setDone(null)
    setCheck(null)
    setCode('')
    setError(null)
  }

  const ready = code.replace('-', '').length === 8
  const canLogin = (isDemo ? key === 'demo' : /^[a-f0-9]{32}$/i.test(key.trim())) && pin.length >= 6

  return (
    <div className="scroll relative z-10 h-full px-5" style={{ paddingTop: 'calc(var(--top) + 28px)', paddingBottom: 'calc(40px + var(--bottom))' }}>
      <p className="text-[12px] font-semibold uppercase tracking-wider text-mute">Погашение кодов{isDemo ? ' · демо: PIN 123456' : ''}</p>
      <h1 className="mt-1 font-display text-[26px] font-semibold leading-tight">Касса</h1>

      {!shift ? (
        <form className="mt-6 space-y-3" onSubmit={event => { event.preventDefault(); if (canLogin) void login() }}>
          <label className="block">
            <span className="text-[13px] font-semibold text-mute">Ключ кассы</span>
            <input type="password" value={key} onChange={event => setKey(event.target.value)} disabled={busy}
              autoComplete="off" maxLength={40} className={FIELD} />
          </label>
          <label className="block">
            <span className="text-[13px] font-semibold text-mute">PIN кассы</span>
            <input type="password" value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 8))}
              disabled={busy} inputMode="numeric" autoComplete="off" className={FIELD} />
          </label>
          {error && <p role="alert" className="rounded-[16px] bg-rose/12 p-3.5 text-sm text-rose">{error}</p>}
          <Cta type="submit" className="w-full" busy={busy} disabled={!canLogin}>Начать смену</Cta>
        </form>
      ) : done ? (
        <div className="mt-8 rounded-[28px] border border-mint/40 bg-mint/10 p-6 text-center">
          <Emoji char={done.emoji} size={84} animated className="mx-auto" />
          <p className="mt-4 font-display text-[22px] font-semibold">Погашено</p>
          <p className="mt-1 text-[17px]">{done.title}</p>
          <p className="mt-2 text-[14px] text-mute">Выдай награду. Повторно этот код не сработает.</p>
          <Cta className="mt-6 w-full" onClick={next}>
            Следующий код
          </Cta>
        </div>
      ) : (
        <>
          <div className="mt-5 flex items-center justify-between gap-3">
            <p className="min-w-0 break-words text-sm font-semibold">{shift.name}</p>
            <Tap disabled={busy} onClick={() => { remember(null); next() }} className="min-h-12 shrink-0 px-2 text-sm text-violet">
              Закончить смену
            </Tap>
          </div>
          <div className="mt-2">
            <label className="block">
              <span className="text-[13px] font-semibold text-mute">Код гостя</span>
              <input
                value={code}
                disabled={busy}
                onChange={(e) => {
                  setCode(formatCode(e.target.value))
                  setCheck(null)
                }}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder="ABCD-EF23"
                className="mt-1.5 h-16 w-full rounded-[18px] border border-line bg-card px-4 text-center font-mono text-[28px] font-bold tracking-[0.2em] text-ink placeholder:text-faint"
              />
            </label>
          </div>

          {error && <p role="alert" className="mt-4 rounded-[16px] bg-rose/12 p-3.5 text-center text-[14.5px] font-semibold text-rose">{error}</p>}

          {check && (
            <div className={`mt-4 rounded-[22px] border p-4 ${check.status === 'issued' ? 'border-violet/40 bg-violet/10' : 'border-line bg-card'}`}>
              <div className="flex items-center gap-3">
                <Emoji char={check.emoji} size={40} />
                <div>
                  <p className="font-display text-[17px] font-semibold">{check.title}</p>
                  <p className={`text-[14px] font-semibold ${check.status === 'issued' ? 'text-mint' : 'text-rose'}`}>
                    {check.status === 'issued' ? 'Код действует' : `Уже погашен${check.redeemed_at ? ` ${new Date(check.redeemed_at).toLocaleString('ru-RU')}` : ''}`}
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="mt-5 space-y-2.5">
            {check?.status === 'issued' ? (
              <Cta className="w-full" busy={busy} onClick={redeem}>
                Погасить и выдать
              </Cta>
            ) : (
              <Cta className="w-full" busy={busy} disabled={!ready} onClick={verify}>
                Проверить код
              </Cta>
            )}
            {check && (
              <Tap onClick={next} disabled={busy} className="h-12 w-full rounded-[18px] border border-line bg-card font-display text-[14px] font-semibold">
                Другой код
              </Tap>
            )}
          </div>
          <p className="mt-6 text-center text-[12.5px] leading-snug text-faint">Проверь код перед выдачей награды.</p>
        </>
      )}
    </div>
  )
}

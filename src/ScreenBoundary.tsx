import { Component, Suspense, lazy, type ReactNode } from 'react'
import { reportClientError } from './lib/track'
import { ScreenLoading } from './ScreenLoading'

class ScreenImportError extends Error {
  constructor(cause: unknown) {
    super('Screen module failed to load', {cause})
  }
}

export const lazyScreen: typeof lazy = load => lazy(() => load().catch(error => {
  throw new ScreenImportError(error)
}))

type ScreenFailure = {failed: boolean; reload: boolean}

type ScreenProps = {children: ReactNode; onBack: () => void; resetKey?: string}

export class ScreenBoundary extends Component<ScreenProps, ScreenFailure> {
  state: ScreenFailure = {failed:false, reload:false}

  static getDerivedStateFromError(error: unknown): ScreenFailure {
    return {failed:true, reload:error instanceof ScreenImportError}
  }

  componentDidCatch(error: unknown) {
    reportClientError('boundary', error instanceof ScreenImportError ? error.cause : error, 'ScreenBoundary')
  }

  componentDidUpdate(previous: ScreenProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({failed:false, reload:false})
  }

  retry = () => {
    // Browsers can cache a rejected dynamic import for the life of this document.
    if (this.state.reload) window.location.reload()
    else this.setState({failed:false, reload:false})
  }

  render() {
    if (!this.state.failed) return <Suspense fallback={<ScreenLoading/>}>{this.props.children}</Suspense>
    return <section className="px-5 pb-5" style={{paddingTop:'calc(var(--top, 0px) + 24px)'}}>
      <h2 role="alert" className="font-display text-lg font-semibold">Не удалось открыть экран</h2>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={this.retry} className="min-h-11 rounded-xl bg-violet px-4 text-sm font-semibold text-on-violet">Повторить</button>
        <button type="button" onClick={this.props.onBack} className="min-h-11 px-4 text-sm font-semibold text-violet">Назад</button>
      </div>
    </section>
  }
}

/**
 * Host half of the relay dispatch bundle.
 *
 * The bar itself is pure client UI; this half exists so the bundle has a Host
 * row and so its activation is visible in the desktop log.
 */
export function apply(ctx) {
  const say = (msg) => {
    try {
      ctx.logger.info(`[relay-dispatch] ${msg}`)
    } catch {
      try { console.log(`[relay-dispatch] ${msg}`) } catch { /* no console available */ }
    }
  }
  say('host plugin loaded')
  return ctx.effect(() => {
    say('effect mounted')
    return () => { say('effect disposed') }
  }, 'relay-dispatch: probe')
}

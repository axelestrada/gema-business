import { EventEmitter } from 'node:events'
export type DomainEvent = {
	topic:
		| 'accounts'
		| 'memberships'
		| 'businesses'
		| 'entitlements'
		| 'devices'
		| 'categories'
	business: string | null
}
export class Changes {
	private readonly bus = new EventEmitter()
	constructor() {
		this.bus.setMaxListeners(0)
	}
	publish(event: DomainEvent) {
		this.bus.emit('change', event)
	}
	listen(fn: (event: DomainEvent) => void) {
		this.bus.on('change', fn)
		return () => this.bus.off('change', fn)
	}
}

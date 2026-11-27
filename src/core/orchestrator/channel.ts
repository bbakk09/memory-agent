/**
 * A tiny single-consumer async channel.
 *
 * The provider pushes deltas from a callback; the orchestrator has to *yield*
 * them. Rather than buffering the whole answer (which would defeat streaming),
 * we bridge callback -> async iterator with this.
 */
export class Channel<T> {
  private readonly buffer: T[] = [];
  private resolveNext: ((value: T | undefined) => void) | undefined;
  private closed = false;

  push(value: T): void {
    if (this.closed) return;
    const resolve = this.resolveNext;
    if (resolve !== undefined) {
      this.resolveNext = undefined;
      resolve(value);
    } else {
      this.buffer.push(value);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const resolve = this.resolveNext;
    if (resolve !== undefined) {
      this.resolveNext = undefined;
      resolve(undefined);
    }
  }

  async next(): Promise<T | undefined> {
    if (this.buffer.length > 0) return this.buffer.shift();
    if (this.closed) return undefined;
    return new Promise<T | undefined>((resolve) => {
      this.resolveNext = resolve;
    });
  }
}

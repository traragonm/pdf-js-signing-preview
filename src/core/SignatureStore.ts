/**
 * SignatureStore — THE source of truth (docs §3.2, §11.1).
 *
 * Every signature lives here as a record with normalized coordinates, fully
 * decoupled from the DOM. DraggableSignature elements are merely views rebuilt
 * from these records when a page mounts. When virtualization unmounts a page,
 * the element is destroyed but the record survives — so export never loses a
 * signature on an off-screen page.
 *
 * Rule: "If you can place it, you can export it — whether or not its page is
 * currently visible."
 */

import type { SignatureRecord } from '../types';
import { EventEmitter } from './EventEmitter';

interface StoreEvents extends Record<string, unknown> {
  add: SignatureRecord;
  update: SignatureRecord;
  remove: { id: string; record: SignatureRecord };
  clear: void;
}

export class SignatureStore {
  private records = new Map<string, SignatureRecord>();
  private emitter = new EventEmitter<StoreEvents>();

  readonly on = this.emitter.on.bind(this.emitter);
  readonly off = this.emitter.off.bind(this.emitter);

  add(record: SignatureRecord): SignatureRecord {
    this.records.set(record.id, record);
    this.emitter.emit('add', record);
    return record;
  }

  get(id: string): SignatureRecord | undefined {
    return this.records.get(id);
  }

  has(id: string): boolean {
    return this.records.has(id);
  }

  /**
   * Apply a partial patch to a record. Returns the updated record, or undefined
   * if the id is unknown.
   */
  update(id: string, patch: Partial<Omit<SignatureRecord, 'id'>>): SignatureRecord | undefined {
    const existing = this.records.get(id);
    if (!existing) return undefined;
    const next = { ...existing, ...patch };
    this.records.set(id, next);
    this.emitter.emit('update', next);
    return next;
  }

  remove(id: string): boolean {
    const record = this.records.get(id);
    if (!record) return false;
    this.records.delete(id);
    this.emitter.emit('remove', { id, record });
    return true;
  }

  clear(): void {
    this.records.clear();
    this.emitter.emit('clear', undefined);
  }

  /** All records (insertion order). */
  all(): SignatureRecord[] {
    return [...this.records.values()];
  }

  /** Records belonging to a given 1-based page. */
  byPage(page: number): SignatureRecord[] {
    return this.all().filter((r) => r.page === page);
  }

  get size(): number {
    return this.records.size;
  }
}

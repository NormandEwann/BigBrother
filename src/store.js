// Tiny JSON persistence: one file, debounced atomic writes.
import fs from 'node:fs';
import path from 'node:path';

const SAVE_DELAY_MS = 2_000;

export class Store {
  constructor(file) {
    this.file = file;
    this.timer = null;
    this.data = this.#load();
  }

  #load() {
    const empty = { version: 1, guilds: {} };
    if (!fs.existsSync(this.file)) return empty;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!parsed || typeof parsed.guilds !== 'object') throw new Error('unexpected shape');
      return parsed;
    } catch (err) {
      // Keep the broken file aside instead of overwriting it.
      const backup = `${this.file}.broken-${Date.now()}`;
      fs.renameSync(this.file, backup);
      console.warn(`[store] Unreadable data file moved to ${backup}: ${err.message}`);
      return empty;
    }
  }

  // Per-guild state. `anchor` stays undefined until a channel was ever guarded,
  // and becomes null once an admin released the bot.
  guild(guildId) {
    this.data.guilds[guildId] ??= { announce: true, users: {}, record: null };
    return this.data.guilds[guildId];
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
    this.timer.unref?.();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

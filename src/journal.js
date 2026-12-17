import { createReadStream } from 'node:fs';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';

export function createJournal(file) {
  let tail = Promise.resolve();
  return {
    async init() {
      await mkdir(dirname(file), { recursive: true });
      await appendFile(file, '', { mode: 0o600 });
    },
    append(entry) {
      const write = tail.then(() => appendFile(file, JSON.stringify(entry) + '\n', 'utf8'));
      tail = write.catch(() => {});
      return write;
    },
    async recent(limit = 100) {
      await tail;
      const entries = [];
      const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line) continue;
        // A truncated final record after interruption must not hide earlier operations.
        try {
          entries.push(JSON.parse(line));
          if (entries.length > limit) entries.shift();
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      return entries.reverse();
    },
  };
}

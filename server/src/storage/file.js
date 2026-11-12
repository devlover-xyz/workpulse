// Screenshot storage on the local filesystem (development / self-hosting).
import fs from 'node:fs/promises';
import path from 'node:path';

export function fileStorage(root) {
  const resolve = (key) => {
    const abs = path.resolve(root, key);
    if (!abs.startsWith(path.resolve(root) + path.sep)) throw new Error('Invalid storage key');
    return abs;
  };
  return {
    async put(key, bytes) {
      const abs = resolve(key);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, bytes);
    },
    async get(key) {
      try {
        return await fs.readFile(resolve(key));
      } catch {
        return null;
      }
    },
    async delete(key) {
      await fs.rm(resolve(key), { force: true });
    },
  };
}


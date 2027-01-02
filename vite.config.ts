import { defineConfig, type Plugin } from 'vite';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import apiPlugin from './server/vite-plugin-api.js';

/** Worlds from schematics (public/worlds) hold bought builds and game pictures: for this computer, never in a build that is shared. */
const leaveWorldsOut = (): Plugin => {
  let out = 'dist';
  return {
    name: 'leave-worlds-out',
    apply: 'build',
    configResolved: (config) => void (out = resolve(config.root, config.build.outDir)),
    closeBundle: () => rmSync(resolve(out, 'worlds'), { recursive: true, force: true }),
  };
};

export default defineConfig({
  plugins: [apiPlugin(), leaveWorldsOut()],
  server: {
    host: '0.0.0.0'
  },
  build: {
    sourcemap: true
  }
});

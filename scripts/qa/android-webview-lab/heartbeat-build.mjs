// Run from the extracted candidate tree with its own locked React and Vite dependencies.
import path from 'node:path';
import { build } from 'vite';

await build({
  configFile: false,
  resolve: { alias: { '@': process.cwd() } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    target: 'chrome113',
    outDir: path.resolve('dist'),
    lib: { entry: 'heartbeat-entry.mjs', name: 'TabletHeartbeatFixture', formats: ['iife'], fileName: () => 'heartbeat.js' },
  },
});

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const panel = resolve('node_modules/cpa-panel/src');
const revision = JSON.parse(readFileSync('package.json','utf8')).dependencies['cpa-panel'].split('/').pop();
const license = readFileSync(resolve(panel, '../LICENSE'), 'utf8');

export default defineConfig({
  plugins: [
    react(),
    viteSingleFile(),
    {
      name: 'cpa-quota',
      transformIndexHtml: { order: 'post', handler: html => html.replace('</html>', `<!-- CPA Management Center\n${license}--></html>`) },
      closeBundle() {
        const source = readFileSync(resolve(panel, 'utils/quota/constants.ts'), 'utf8');
        const version = source.match(/ANTIGRAVITY_HUB_VERSION = '(\d+\.\d+\.\d+)'/);
        const platform = source.match(/ANTIGRAVITY_HUB_PLATFORM = '([\w]+\/[\w]+)'/);
        if (!version || !platform || !source.includes('antigravity/hub/${version} ${platform}'))
          throw Error('CPA Hub UA definition changed');
        writeFileSync('../../quotaactivation/hub-ua.txt', `antigravity/hub/${version[1]} ${platform[1]}`);
      },
    },
  ],
  define: { __APP_VERSION__: JSON.stringify(revision.slice(0,8)) },
  resolve: { alias: { '@': panel }, dedupe: ['react','react-dom','react-i18next','i18next'] },
  css: { modules: { localsConvention: 'camelCase' }, preprocessorOptions: { scss: {
    additionalData: `@use "@/styles/variables.scss" as *;`
  } } },
  build: { cssCodeSplit: false, assetsInlineLimit: 100000000 },
});

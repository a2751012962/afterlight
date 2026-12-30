import { readdirSync, readFileSync } from 'node:fs';
import { modelPlanes } from './src/render/modelPlanes.js';
import { gzipSync } from 'node:zlib';

// Keep the standard GLBs available for authoring and older browsers. Static
// hosts need no special Content-Encoding rules for the extra binary streams.
export default {
  // Keep the engine cacheable across changes to tracks, shaders and game rules.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'phaser', test: /node_modules[\\/]phaser[\\/]/ }] },
      },
    },
  },
  plugins: [{
    name: 'pack-road-assets',
    apply: 'build',
    buildStart() {
      for (const dir of ['car','props']) {
        for (const name of readdirSync('public/assets/'+dir)) {
          if (!/\.(glb|bin)$/.test(name)) continue;
          const file = dir+'/'+name;
          const bytes = readFileSync('public/assets/'+file);
          const glb = name.endsWith('.glb');
          const content = glb ? new Uint8Array(modelPlanes(Uint8Array.from(bytes).buffer, true)) : bytes;
          const source = gzipSync(content, { level:9 });
          this.emitFile({ type:'asset', fileName:'assets/packed/'+file+(glb ? '.v1' : '')+'.gz.bin', source });
        }
      }
    },
  }],
};

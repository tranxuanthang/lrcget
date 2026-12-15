import { readdirSync, readFileSync } from 'fs'
import { fileURLToPath, URL } from 'url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import Icons from 'unplugin-icons/vite'

// Serves and bundles kuromoji's Japanese dictionary under /kuromoji/. The files
// are sent as plain bytes: a Content-Encoding header would unzip them early.
const kuromojiDictionary = () => {
  const directory = new URL('./node_modules/kuromoji/dict/', import.meta.url)
  const files = readdirSync(directory).filter(name => name.endsWith('.dat.gz'))

  return {
    name: 'kuromoji-dictionary',
    configureServer(server) {
      server.middlewares.use('/kuromoji/', (request, response, next) => {
        const name = request.url.slice(1).split('?')[0]
        if (!files.includes(name)) {
          next()
          return
        }
        response.setHeader('Content-Type', 'application/octet-stream')
        response.end(readFileSync(new URL(name, directory)))
      })
    },
    generateBundle() {
      for (const name of files) {
        this.emitFile({
          type: 'asset',
          fileName: `kuromoji/${name}`,
          source: readFileSync(new URL(name, directory)),
        })
      }
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    Icons({
      compiler: 'vue3',
    }),
    kuromojiDictionary(),
  ],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  // prevent vite from obscuring rust errors
  clearScreen: false,
  // tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // Cargo locks object files under src-tauri/target while compiling.
      // Watching them on Windows throws EBUSY and kills the dev server.
      ignored: ['**/src-tauri/**'],
    },
  },
  // to make use of `TAURI_DEBUG` and other env variables
  // https://tauri.studio/v1/api/config#buildconfig.beforedevcommand
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    // Tauri supports es2021
    target: ['es2021', 'chrome100', 'safari13'],
    // don't minify for debug builds
    minify: !process.env.TAURI_DEBUG ? 'esbuild' : false,
    // produce sourcemaps for debug builds
    sourcemap: true,
  },
  // resolve: {
  //   alias: {
  //     path: "path-browserify"
  //   }
  // },
  resolve: {
    alias: [
      // kuromoji uses Node's path module
      { find: /^path$/, replacement: 'path-browserify' },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      {
        find: '@assets',
        replacement: fileURLToPath(new URL('./src/shared/assets', import.meta.url)),
      },
      { find: '@cmp', replacement: fileURLToPath(new URL('./src/shared/cmp', import.meta.url)) },
      {
        find: '@stores',
        replacement: fileURLToPath(new URL('./src/shared/stores', import.meta.url)),
      },
      { find: '@use', replacement: fileURLToPath(new URL('./src/shared/use', import.meta.url)) },
    ],
  },
})

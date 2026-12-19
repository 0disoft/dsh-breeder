import { readFileSync } from 'node:fs'
const html = readFileSync('manager/index.html','utf8').split('<body>')[1].split('</body>')[0]
const css = readFileSync('manager/style.css','utf8').replace(':root',':host').replace('body {',':host {')
const settings = readFileSync('client/settings.css','utf8')
const icon = 'data:image/png;base64,' + readFileSync('icon.png').toString('base64')
const version = readFileSync('VERSION','utf8').trim()
const result = await Bun.build({
  entrypoints: ['client/index.js'], target: 'browser', format: 'iife', outdir: 'dist',
  naming: 'client.js', define: {
    MANAGER_HTML: JSON.stringify(html), MANAGER_CSS: JSON.stringify(css),
    BREEDER_CSS: JSON.stringify(settings), BREEDER_ICON: JSON.stringify(icon), BREEDER_VERSION: JSON.stringify(version),
  },
  plugins: [{
    name: 'manager-imports',
    setup(builder) {
      builder.onLoad({filter: /client[\\/]index\.js$/}, ({path}) => ({
        loader: 'js',
        contents: "import { mountEmbedded } from './embedded.js'; import { translate } from '../src/messages';\n" + readFileSync(path,'utf8'),
      }))
    },
  }],
})
if (!result.success) throw new AggregateError(result.logs, 'Client build failed')

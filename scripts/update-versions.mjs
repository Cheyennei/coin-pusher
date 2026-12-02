// 为每个前端模块按内容生成短哈希，写入 index.html 的 import map。
// 模块之间的 import 不带 ?v=，浏览器通过 import map 拿到带哈希的地址；
// Node（服务器 Worker、测试）直接加载无查询串的同一份模块，不会出现双份单例。
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10);

export function expectedHtml(html) {
  const imports = {};
  for (const name of readdirSync('js').filter(n => n.endsWith('.js')).sort()) {
    imports[`./js/${name}`] = `./js/${name}?v=${hash(`js/${name}`)}`;
  }
  const map = `<script type="importmap">\n${JSON.stringify({ imports }, null, 2)}\n  </script>`;
  const begin = '<!-- import-map:begin -->', end = '<!-- import-map:end -->';
  const start = html.indexOf(begin), stop = html.indexOf(end);
  if (start < 0 || stop < 0) throw new Error('index.html is missing the import-map markers');
  return html.slice(0, start + begin.length) + '\n  ' + map + '\n  ' + html.slice(stop)
    .replace(/src="js\/main\.js(\?v=[^"]*)?"/, `src="js/main.js?v=${hash('js/main.js')}"`)
    .replace(/href="style\.css(\?v=[^"]*)?"/, `href="style.css?v=${hash('style.css')}"`);
}

if (import.meta.url === new URL(process.argv[1], 'file:').href || process.argv[1]?.endsWith('update-versions.mjs')) {
  const html = readFileSync('index.html', 'utf8');
  const next = expectedHtml(html);
  if (process.argv.includes('--check')) {
    if (next !== html) { console.error('index.html 版本号已过期，请运行 npm run versions'); process.exit(1); }
    console.log('Versions OK');
  } else {
    writeFileSync('index.html', next);
    console.log(next === html ? 'Versions unchanged' : 'index.html versions updated');
  }
}
